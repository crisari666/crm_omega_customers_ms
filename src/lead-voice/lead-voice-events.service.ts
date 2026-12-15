import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CustomerCallLogsService } from '../customer/customer-call-logs.service';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from '../lead-conversation/schemas/lead-conversation-message.schema';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { parseLeadVoiceSessionId } from './constants/lead-voice.constants';
import { LeadVoiceCallAnalysisService } from './analysis/lead-voice-call-analysis.service';
import { LeadVoiceCallRecordService } from './lead-voice-call-record.service';
import { LeadVoiceSessionService } from './lead-voice-session.service';
import type { LeadVoiceEventPayload } from './types/lead-voice-event.type';
import { isUnansweredTwilioCallStatus } from './utils/is-unanswered-twilio-call-status.util';

/**
 * Persists lead-voice outcomes forwarded from omega_office_back.
 */
@Injectable()
export class LeadVoiceEventsService {
  private readonly logger = new Logger(LeadVoiceEventsService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(LeadConversationMessage.name)
    private readonly messageModel: Model<LeadConversationMessageDocument>,
    private readonly voiceSessionService: LeadVoiceSessionService,
    private readonly callRecordService: LeadVoiceCallRecordService,
    private readonly callAnalysisService: LeadVoiceCallAnalysisService,
    @Inject(forwardRef(() => CustomerCallLogsService))
    private readonly customerCallLogsService: CustomerCallLogsService,
  ) {}

  async executeHandle(payload: LeadVoiceEventPayload): Promise<void> {
    const flowId = payload.flowId?.trim() ?? '';
    const sessionId = parseLeadVoiceSessionId(flowId);
    if (sessionId == null) {
      this.logger.debug(`Lead voice event ignored: not a lead-voice flowId=${flowId}`);
      return;
    }
    const action = payload.action;
    this.logger.log(`Lead voice event action=${action} sessionId=${sessionId}`);
    if (action === 'call.transcript_complete') {
      await this.persistTranscript({ sessionId, payload });
      await this.executeMarkCompletedIfStillActive(sessionId, payload.callSid);
      await this.executeAnalyzeLatestCall(sessionId);
      return;
    }
    if (action === 'call.voicemail_detected') {
      await this.voiceSessionService.executePatchVoiceStatus({
        sessionId,
        voiceCallStatus: 'voicemail',
        callSid: payload.callSid,
      });
      return;
    }
    if (action === 'call.init_failed') {
      await this.voiceSessionService.executePatchVoiceStatus({
        sessionId,
        voiceCallStatus: 'failed',
      });
      return;
    }
    if (action === 'call.user_declined_onboarding') {
      await this.voiceSessionService.executePatchVoiceStatus({
        sessionId,
        voiceCallStatus: 'declined',
        status: 'disqualified',
      });
      return;
    }
    if (action === 'call.completed_successfully') {
      const session = await this.sessionModel.findById(sessionId).select({ voiceCallStatus: 1 }).lean().exec();
      if (session?.voiceCallStatus !== 'booked') {
        await this.voiceSessionService.executePatchVoiceStatus({
          sessionId,
          voiceCallStatus: 'completed',
        });
      }
      return;
    }
    if (action === 'call.voice_connection_closed') {
      if (isUnansweredTwilioCallStatus(payload.callStatus)) {
        await this.executeMarkUnansweredIfStillActive(sessionId, payload.callSid);
        return;
      }
      await this.executeMarkCompletedIfStillActive(sessionId, payload.callSid);
    }
  }

  /** Fire-and-forget: the LLM call must not delay the event ack; the service never throws. */
  private async executeAnalyzeLatestCall(sessionId: string): Promise<void> {
    const callId = await this.callRecordService.findLatestCallId(sessionId);
    if (callId == null) return;
    void this.callAnalysisService.executeAnalyzeCall({ callId, source: 'pipeline' });
  }

  /** The leg ended with no-answer/busy/canceled: close it as `failed` so the retry ladder takes over. */
  private async executeMarkUnansweredIfStillActive(
    sessionId: string,
    callSid: string | undefined,
  ): Promise<void> {
    const session = await this.sessionModel.findById(sessionId).select({ voiceCallStatus: 1 }).lean().exec();
    if (session?.voiceCallStatus !== 'dialing' && session?.voiceCallStatus !== 'in_progress') {
      return;
    }
    await this.voiceSessionService.executePatchVoiceStatus({
      sessionId,
      voiceCallStatus: 'failed',
      failureReason: 'no_answer',
      callSid,
    });
  }

  /** Clears stuck dialing/in_progress when the Twilio leg ends without a booked outcome. */
  private async executeMarkCompletedIfStillActive(
    sessionId: string,
    callSid: string | undefined,
  ): Promise<void> {
    const session = await this.sessionModel
      .findById(sessionId)
      .select({ voiceCallStatus: 1 })
      .lean()
      .exec();
    if (
      session?.voiceCallStatus !== 'dialing' &&
      session?.voiceCallStatus !== 'in_progress'
    ) {
      return;
    }
    await this.voiceSessionService.executePatchVoiceStatus({
      sessionId,
      voiceCallStatus: 'completed',
      callSid,
    });
  }

  private async persistTranscript(input: {
    readonly sessionId: string;
    readonly payload: LeadVoiceEventPayload;
  }): Promise<void> {
    const session = await this.sessionModel.findById(input.sessionId).lean().exec();
    if (session == null) {
      return;
    }
    const transcript = input.payload.transcript?.trim() ?? '';
    const segments = input.payload.segments ?? [];
    if (transcript.length === 0 && segments.length === 0) {
      return;
    }
    const now = new Date();
    const voiceCallId = await this.callRecordService.findLatestCallId(input.sessionId);
    const voiceCallRef = voiceCallId != null ? { voiceCallId } : {};
    if (segments.length > 0) {
      for (const segment of segments) {
        const role = (segment.role ?? '').toLowerCase();
        const content = (segment.content ?? '').trim();
        if (content.length === 0) {
          continue;
        }
        const direction = role === 'user' || role === 'customer' ? 'inbound' : 'outbound';
        await this.messageModel.create({
          sessionId: session._id,
          customerId: session.customerId,
          direction,
          kind: 'voice_transcript',
          body: content,
          delivered: true,
          timestamp: now,
          ...voiceCallRef,
        });
      }
    } else {
      await this.messageModel.create({
        sessionId: session._id,
        customerId: session.customerId,
        direction: 'outbound',
        kind: 'voice_transcript',
        body: transcript,
        delivered: true,
        timestamp: now,
        ...voiceCallRef,
      });
    }
    if (voiceCallId != null) {
      await this.callRecordService.executeMarkTranscript(voiceCallId);
    }
    const callSid =
      input.payload.callSid?.trim() ||
      session.voiceCallSid ||
      `lead-voice-${input.sessionId}-${now.getTime()}`;
    try {
      await this.customerCallLogsService.ingestVoiceCallEvent({
        provider: 'twilio',
        callSid,
        eventType: 'transcription-updated',
        timestamp: now.toISOString(),
        direction: 'outbound',
        status: 'completed',
        customerExternalRef: String(session.customerId),
        transcript: transcript.length > 0 ? transcript : undefined,
        text: transcript.length > 0 ? transcript : undefined,
        metadata: {
          source: 'lead_conversation_voice',
          sessionId: input.sessionId,
          flowId: input.payload.flowId,
        },
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Call log upsert failed sessionId=${input.sessionId}: ${message}`);
    }
  }
}
