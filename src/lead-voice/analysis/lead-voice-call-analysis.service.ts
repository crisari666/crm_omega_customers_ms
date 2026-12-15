import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from '../../lead-conversation/schemas/lead-conversation-message.schema';
import { LeadVoiceCall, LeadVoiceCallDocument } from '../schemas/lead-voice-call.schema';
import type { LeadVoiceCallAnalysis } from '../types/lead-voice-call-analysis.type';
import type { LeadVoiceCallSignals } from '../types/lead-voice-call-signals.type';
import { LeadVoiceAnalysisLlmService } from './lead-voice-analysis-llm.service';
import { LeadVoiceBadConnectionService } from './lead-voice-bad-connection.service';
import type { LeadVoiceTranscriptLine } from './utils/build-lead-voice-analysis-prompt.util';
import { buildSilentLeadVoiceSignals } from './utils/build-silent-lead-voice-signals.util';
import { computeLeadVoiceCallKpis } from './utils/compute-lead-voice-call-kpis.util';

const SILENT_MODEL = 'none' as const;
const NO_TRANSCRIPT_ERROR = 'no_transcript' as const;

export type AnalyzeLeadVoiceCallInput = {
  readonly callId: Types.ObjectId;
  /** `pipeline` (live call events) may trigger re-dials; `manual` (admin/backfill) never does. */
  readonly source: 'pipeline' | 'manual';
};

/**
 * Reads a call transcript with DeepSeek, stores the signals plus the code-computed KPIs on the
 * `lead_voice_calls` row and, for live calls, redials bad connections.
 */
@Injectable()
export class LeadVoiceCallAnalysisService {
  private readonly logger = new Logger(LeadVoiceCallAnalysisService.name);

  constructor(
    @InjectModel(LeadVoiceCall.name)
    private readonly callModel: Model<LeadVoiceCallDocument>,
    @InjectModel(LeadConversationMessage.name)
    private readonly messageModel: Model<LeadConversationMessageDocument>,
    private readonly llmService: LeadVoiceAnalysisLlmService,
    private readonly badConnectionService: LeadVoiceBadConnectionService,
  ) {}

  /** Analyzes one call. Never throws; returns null when there was nothing to analyze or the LLM failed. */
  async executeAnalyzeCall(input: AnalyzeLeadVoiceCallInput): Promise<LeadVoiceCallAnalysis | null> {
    try {
      return await this.analyze(input);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Voice call analysis failed callId=${String(input.callId)}: ${message}`);
      await this.saveFailure(input, message);
      return null;
    }
  }

  private async analyze(input: AnalyzeLeadVoiceCallInput): Promise<LeadVoiceCallAnalysis | null> {
    const call = await this.callModel.findById(input.callId).lean().exec();
    if (call == null) return null;
    const lines = await this.loadTranscriptLines(input.callId);
    if (lines.length === 0) {
      await this.saveFailure(input, NO_TRANSCRIPT_ERROR);
      return null;
    }
    const { signals, model } = await this.extractSignals(lines);
    const analysis = this.buildAnalysis({
      signals,
      model,
      isBooked: call.status === 'booked',
      isDeclined: call.status === 'declined',
    });
    await this.saveAnalysis(input.callId, analysis);
    if (input.source === 'pipeline') {
      await this.badConnectionService.executeReact({
        callId: input.callId,
        sessionId: call.sessionId,
        callStatus: call.status,
        connection: analysis.connection,
      });
    }
    return analysis;
  }

  private async loadTranscriptLines(callId: Types.ObjectId): Promise<LeadVoiceTranscriptLine[]> {
    const messages = await this.messageModel
      .find({ voiceCallId: callId, kind: 'voice_transcript' })
      .sort({ _id: 1 })
      .select({ direction: 1, body: 1 })
      .lean()
      .exec();
    return messages
      .filter((message) => message.body.trim().length > 0)
      .map((message) => ({ direction: message.direction, body: message.body }));
  }

  private async extractSignals(
    lines: readonly LeadVoiceTranscriptLine[],
  ): Promise<{ readonly signals: LeadVoiceCallSignals; readonly model: string }> {
    const hasLeadSpeech = lines.some((line) => line.direction === 'inbound');
    if (!hasLeadSpeech) return { signals: buildSilentLeadVoiceSignals(), model: SILENT_MODEL };
    return this.llmService.executeExtractSignals(lines);
  }

  private buildAnalysis(input: {
    readonly signals: LeadVoiceCallSignals;
    readonly model: string;
    readonly isBooked: boolean;
    readonly isDeclined: boolean;
  }): LeadVoiceCallAnalysis {
    const { signals } = input;
    return {
      ...computeLeadVoiceCallKpis({ signals, isBooked: input.isBooked, isDeclined: input.isDeclined }),
      connection: signals.connection,
      connectionReason: signals.connectionReason,
      projectQuestions: signals.projectQuestions,
      leadChoice: signals.leadChoice,
      declined: signals.declined || input.isDeclined,
      hostile: signals.hostile,
      analyzedAt: new Date().toISOString(),
      model: input.model,
    };
  }

  private async saveAnalysis(callId: Types.ObjectId, analysis: LeadVoiceCallAnalysis): Promise<void> {
    await this.callModel
      .updateOne(
        { _id: callId },
        {
          $set: { analysis, analyzedAt: new Date(analysis.analyzedAt), analysisModel: analysis.model },
          $unset: { analysisError: '' },
        },
      )
      .exec();
  }

  /** Stores the failure; an unreadable live call is treated as healthy so the ladder restarts as before. */
  private async saveFailure(input: AnalyzeLeadVoiceCallInput, reason: string): Promise<void> {
    try {
      await this.callModel.updateOne({ _id: input.callId }, { $set: { analysisError: reason.slice(0, 300) } }).exec();
      if (input.source !== 'pipeline') return;
      const call = await this.callModel.findById(input.callId).select({ sessionId: 1, status: 1 }).lean().exec();
      if (call == null) return;
      await this.badConnectionService.executeReact({
        callId: input.callId,
        sessionId: call.sessionId,
        callStatus: call.status,
        connection: 'good',
      });
    } catch (err: unknown) {
      this.logger.warn(`Could not store analysis error callId=${String(input.callId)}: ${String(err)}`);
    }
  }
}
