import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { LeadAssistantSettingsService } from '../lead-assistant/lead-assistant-settings.service';
import { Customer, CustomerDocument } from '../customer/schemas/customer.schema';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { LeadVoiceAgentHandoffService } from './lead-voice-agent-handoff.service';
import { LeadVoiceOutboundScheduler } from './lead-voice-outbound.scheduler';
import type { LeadVoiceRetryOutcome } from './types/lead-voice-retry-outcome.type';
import { resolveDialablePhoneDigits } from './utils/resolve-dialable-phone-digits.util';

const MS_PER_MINUTE = 60_000;

/**
 * Re-dials AI voice leads that did not answer following the admin retry ladder. When the ladder
 * is exhausted the lead is handed to the V2 WhatsApp AI conversation (policy `fallbackToAgent`);
 * if that is off or impossible the session is abandoned.
 */
@Injectable()
export class LeadVoiceRetryService {
  private readonly logger = new Logger(LeadVoiceRetryService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(Customer.name)
    private readonly customerModel: Model<CustomerDocument>,
    private readonly assistantSettings: LeadAssistantSettingsService,
    private readonly scheduler: LeadVoiceOutboundScheduler,
    private readonly handoffService: LeadVoiceAgentHandoffService,
  ) {}

  /** Best effort: never throws, a retry problem must not break the call event pipeline. */
  async executeHandleUnanswered(sessionId: string): Promise<LeadVoiceRetryOutcome> {
    try {
      return await this.scheduleNextOrAbandon(sessionId);
    } catch (err: unknown) {
      this.logger.warn(`Voice retry scheduling failed sessionId=${sessionId}: ${String(err)}`);
      return { outcome: 'skipped' };
    }
  }

  private async scheduleNextOrAbandon(sessionId: string): Promise<LeadVoiceRetryOutcome> {
    if (!Types.ObjectId.isValid(sessionId)) return { outcome: 'skipped' };
    const session = await this.sessionModel.findById(sessionId).lean().exec();
    if (session == null || session.flowVersion !== 'voice') return { outcome: 'skipped' };
    if (session.status === 'scheduled' || session.status === 'disqualified' || session.status === 'abandoned') {
      return { outcome: 'skipped' };
    }
    const { voiceRetryPolicy } = await this.assistantSettings.executeGetOrCreate();
    const retryIndex = session.voiceRetryIndex ?? 0;
    const delayMinutes = voiceRetryPolicy.retryDelaysMinutes[retryIndex];
    if (delayMinutes == null) {
      if ((await this.handoffService.executeHandoff(session._id, 'ladder_exhausted')) === 'handed_off') {
        return { outcome: 'handed_off' };
      }
      await this.abandon(session._id);
      return { outcome: 'abandoned' };
    }
    const customer = await this.customerModel
      .findById(session.customerId)
      .select({ phone: 1, name: 1, lastName: 1, metaLeadgenId: 1 })
      .lean()
      .exec();
    const phone = resolveDialablePhoneDigits({ customerPhone: customer?.phone, sessionWaId: session.waId });
    if (phone == null) return { outcome: 'skipped' };
    const contactName =
      [customer?.name, customer?.lastName].filter(Boolean).join(' ').trim() || session.profileName || phone;
    const runAt = await this.scheduler.executeScheduleAt(
      {
        leadgenId: (customer?.metaLeadgenId ?? '').trim() || (session.formId ?? '').trim() || `retry:${sessionId}`,
        customerId: String(session.customerId),
        sessionId,
        phone,
        contactName,
        trigger: 'retry',
        ...(session.formId ? { formId: session.formId } : {}),
        ...(session.projectId ? { projectId: session.projectId } : {}),
        ...(session.projectTitle ? { projectTitle: session.projectTitle } : {}),
      },
      new Date(Date.now() + delayMinutes * MS_PER_MINUTE),
    );
    await this.sessionModel
      .updateOne({ _id: session._id }, { $set: { voiceRetryIndex: retryIndex + 1, voiceNextRetryAt: runAt } })
      .exec();
    this.logger.log(`Voice retry ${retryIndex + 1} scheduled sessionId=${sessionId} at=${runAt.toISOString()}`);
    return { outcome: 'scheduled', runAt };
  }

  private async abandon(sessionObjectId: Types.ObjectId): Promise<void> {
    await this.sessionModel
      .updateOne({ _id: sessionObjectId }, { $set: { status: 'abandoned' }, $unset: { voiceNextRetryAt: '' } })
      .exec();
    this.logger.log(`Voice retries exhausted, session abandoned sessionId=${String(sessionObjectId)}`);
  }
}
