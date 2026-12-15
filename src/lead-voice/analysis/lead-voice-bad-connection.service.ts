import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../../lead-conversation/schemas/lead-conversation-session.schema';
import { LeadVoiceCallRecordService } from '../lead-voice-call-record.service';
import { LeadVoiceRetryService } from '../lead-voice-retry.service';
import { LeadVoiceCall, LeadVoiceCallDocument } from '../schemas/lead-voice-call.schema';
import type { LeadVoiceBadConnectionOutcome } from '../types/lead-voice-bad-connection-outcome.type';
import type { LeadVoiceCallStatus } from '../types/lead-voice-call-status.type';
import type { LeadVoiceConnectionQuality } from '../types/lead-voice-connection-quality.type';

export type ReactToLeadVoiceConnectionInput = {
  readonly callId: Types.ObjectId;
  readonly sessionId: Types.ObjectId;
  readonly callStatus: LeadVoiceCallStatus;
  readonly connection: LeadVoiceConnectionQuality;
};

const ANSWERED_CALL_STATUSES: readonly LeadVoiceCallStatus[] = ['completed', 'in_progress'];

/**
 * A call the lead answered but could not hear (or never spoke in) is retried through the ladder;
 * a healthy conversation restarts the ladder. Voicemail/failed/booked/declined calls are handled elsewhere.
 */
@Injectable()
export class LeadVoiceBadConnectionService {
  private readonly logger = new Logger(LeadVoiceBadConnectionService.name);

  constructor(
    @InjectModel(LeadVoiceCall.name)
    private readonly callModel: Model<LeadVoiceCallDocument>,
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    private readonly callRecordService: LeadVoiceCallRecordService,
    private readonly retryService: LeadVoiceRetryService,
  ) {}

  /** Never throws: the analysis must not break the call event pipeline. */
  async executeReact(input: ReactToLeadVoiceConnectionInput): Promise<LeadVoiceBadConnectionOutcome> {
    try {
      return await this.react(input);
    } catch (err: unknown) {
      this.logger.warn(`Bad connection check failed sessionId=${String(input.sessionId)}: ${String(err)}`);
      return 'ignored';
    }
  }

  private async react(input: ReactToLeadVoiceConnectionInput): Promise<LeadVoiceBadConnectionOutcome> {
    const currentStatus = await this.readCurrentStatus(input);
    if (!ANSWERED_CALL_STATUSES.includes(currentStatus)) return 'ignored';
    const sessionId = String(input.sessionId);
    const latestCallId = await this.callRecordService.findLatestCallId(sessionId);
    if (latestCallId == null || !latestCallId.equals(input.callId)) return 'ignored';
    const session = await this.sessionModel
      .findById(input.sessionId)
      .select({ status: 1, flowVersion: 1, voiceNextRetryAt: 1 })
      .lean()
      .exec();
    if (session == null || session.flowVersion !== 'voice' || session.status !== 'active') return 'ignored';
    if (input.connection === 'good') return this.resetLadder(input.sessionId);
    if (session.voiceNextRetryAt != null && new Date(session.voiceNextRetryAt).getTime() > Date.now()) {
      return 'ignored';
    }
    return this.redial(input);
  }

  /** Status may have moved (late voicemail/booked event) while the LLM was working. */
  private async readCurrentStatus(input: ReactToLeadVoiceConnectionInput): Promise<LeadVoiceCallStatus> {
    const call = await this.callModel.findById(input.callId).select({ status: 1 }).lean().exec();
    return call?.status ?? input.callStatus;
  }

  private async resetLadder(sessionId: Types.ObjectId): Promise<LeadVoiceBadConnectionOutcome> {
    await this.sessionModel.updateOne({ _id: sessionId }, { $set: { voiceRetryIndex: 0 } }).exec();
    return 'reset';
  }

  private async redial(input: ReactToLeadVoiceConnectionInput): Promise<LeadVoiceBadConnectionOutcome> {
    await this.callModel.updateOne({ _id: input.callId }, { $set: { failureReason: 'poor_connection' } }).exec();
    const retry = await this.retryService.executeHandleUnanswered(String(input.sessionId));
    this.logger.log(`Poor connection sessionId=${String(input.sessionId)} retry=${retry.outcome}`);
    return 'redial';
  }
}
