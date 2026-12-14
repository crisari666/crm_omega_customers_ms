import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { LeadVoiceCall, LeadVoiceCallDocument } from './schemas/lead-voice-call.schema';
import type { LeadVoiceCallTransitionInput } from './types/lead-voice-call-transition-input.type';
import {
  isTerminalLeadVoiceCallStatus,
  resolveNextLeadVoiceCallStatus,
} from './utils/resolve-lead-voice-call-status.util';

const MS_PER_SECOND = 1000;

/** Persists one `lead_voice_calls` row per dial attempt and its status timeline. */
@Injectable()
export class LeadVoiceCallRecordService {
  private readonly logger = new Logger(LeadVoiceCallRecordService.name);

  constructor(
    @InjectModel(LeadVoiceCall.name)
    private readonly callModel: Model<LeadVoiceCallDocument>,
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
  ) {}

  /**
   * `dialing` opens a new attempt, `scheduled` is ignored (no call yet), any other status
   * is appended to the latest attempt. Never throws: auditing must not break a live call.
   */
  async executeRecordTransition(input: LeadVoiceCallTransitionInput): Promise<void> {
    try {
      if (!Types.ObjectId.isValid(input.sessionId) || input.status === 'scheduled') return;
      if (input.status === 'dialing') {
        await this.openAttempt(input);
        return;
      }
      await this.appendToLatestAttempt(input);
    } catch (err: unknown) {
      this.logger.warn(`Voice call record failed sessionId=${input.sessionId}: ${String(err)}`);
    }
  }

  /** Id of the latest attempt of the session, or null. */
  async findLatestCallId(sessionId: string): Promise<Types.ObjectId | null> {
    if (!Types.ObjectId.isValid(sessionId)) return null;
    const latest = await this.callModel
      .findOne({ sessionId: new Types.ObjectId(sessionId) })
      .sort({ startedAt: -1 })
      .select({ _id: 1 })
      .lean()
      .exec();
    return latest?._id ?? null;
  }

  /** Flags the call as having a stored transcript. */
  async executeMarkTranscript(callId: Types.ObjectId): Promise<void> {
    await this.callModel.updateOne({ _id: callId }, { $set: { hasTranscript: true } }).exec();
  }

  private async openAttempt(input: LeadVoiceCallTransitionInput): Promise<void> {
    const sessionId = new Types.ObjectId(input.sessionId);
    const session = await this.sessionModel.findById(sessionId).lean().exec();
    if (session == null) return;
    const attempt = (await this.callModel.countDocuments({ sessionId }).exec()) + 1;
    const now = new Date();
    await this.callModel.create({
      sessionId,
      customerId: session.customerId,
      attempt,
      trigger: input.trigger ?? 'auto',
      phone: session.waId,
      ...(session.projectId ? { projectId: session.projectId } : {}),
      ...(session.projectTitle ? { projectTitle: session.projectTitle } : {}),
      status: 'dialing',
      startedAt: now,
      events: [{ status: 'dialing', at: now }],
    });
  }

  private async appendToLatestAttempt(input: LeadVoiceCallTransitionInput): Promise<void> {
    const latest = await this.callModel
      .findOne({ sessionId: new Types.ObjectId(input.sessionId) })
      .sort({ startedAt: -1 })
      .lean()
      .exec();
    if (latest == null) return;
    const now = new Date();
    const isTerminal = isTerminalLeadVoiceCallStatus(input.status);
    const set: Record<string, unknown> = {
      status: resolveNextLeadVoiceCallStatus(latest.status, input.status),
      ...(input.fromNumber != null ? { fromNumber: input.fromNumber } : {}),
      ...(input.callSid != null ? { callSid: input.callSid } : {}),
      ...(input.scheduledAt != null ? { scheduledAt: input.scheduledAt } : {}),
      ...(input.assignedVentorId != null ? { assignedVentorId: input.assignedVentorId } : {}),
      ...(input.advisorName != null ? { advisorName: input.advisorName } : {}),
      ...(input.failureReason != null ? { failureReason: input.failureReason } : {}),
      ...(isTerminal
        ? {
            endedAt: now,
            durationSeconds: Math.max(
              0,
              Math.round((now.getTime() - new Date(latest.startedAt).getTime()) / MS_PER_SECOND),
            ),
          }
        : {}),
    };
    await this.callModel
      .updateOne({ _id: latest._id }, { $set: set, $push: { events: { status: input.status, at: now } } })
      .exec();
  }
}
