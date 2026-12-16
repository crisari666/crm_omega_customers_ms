import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Customer, CustomerDocument } from '../customer/schemas/customer.schema';
import { MetaLeadCampaign, MetaLeadCampaignDocument } from '../customer/schemas/meta-lead-campaign.schema';
import { LeadAssistantSettingsService } from '../lead-assistant/lead-assistant-settings.service';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from '../lead-conversation/schemas/lead-conversation-message.schema';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { buildLeadAgentSessionReset } from '../lead-conversation/utils/build-lead-agent-session-reset.util';
import { MetaLeadFormQualificationScheduler } from '../meta-lead-forms/meta-lead-form-qualification.scheduler';
import type { LeadVoiceHandoffOutcome } from './types/lead-voice-handoff-outcome.type';
import type { LeadVoiceHandoffReason } from './types/lead-voice-handoff-reason.type';
import { resolveDialablePhoneDigits } from './utils/resolve-dialable-phone-digits.util';

const HANDOFF_NOTES: Readonly<Record<LeadVoiceHandoffReason, string>> = {
  ladder_exhausted: 'Sin respuesta en las llamadas de voz: la conversación continúa por WhatsApp con la IA.',
  whatsapp_request: 'El lead pidió continuar por WhatsApp: la conversación sigue con la IA.',
};

/**
 * Moves a voice lead to the V2 WhatsApp AI conversation: the session becomes a clean V2 one
 * (transcript kept) and the V2 welcome template is scheduled.
 */
@Injectable()
export class LeadVoiceAgentHandoffService {
  private readonly logger = new Logger(LeadVoiceAgentHandoffService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(LeadConversationMessage.name)
    private readonly messageModel: Model<LeadConversationMessageDocument>,
    @InjectModel(Customer.name)
    private readonly customerModel: Model<CustomerDocument>,
    @InjectModel(MetaLeadCampaign.name)
    private readonly campaignModel: Model<MetaLeadCampaignDocument>,
    private readonly assistantSettings: LeadAssistantSettingsService,
    @Inject(forwardRef(() => MetaLeadFormQualificationScheduler))
    private readonly qualificationScheduler: MetaLeadFormQualificationScheduler,
  ) {}

  /** Best effort and idempotent per lead: never throws, `not_applicable` means "abandon as before". */
  async executeHandoff(
    sessionId: Types.ObjectId,
    reason: LeadVoiceHandoffReason = 'ladder_exhausted',
  ): Promise<LeadVoiceHandoffOutcome> {
    try {
      return await this.handoff(sessionId, reason);
    } catch (err: unknown) {
      this.logger.warn(`Voice hand-off failed sessionId=${String(sessionId)}: ${String(err)}`);
      return 'not_applicable';
    }
  }

  private async handoff(
    sessionId: Types.ObjectId,
    reason: LeadVoiceHandoffReason,
  ): Promise<LeadVoiceHandoffOutcome> {
    const settings = await this.assistantSettings.executeGetOrCreate();
    if (!settings.enabled || settings.welcomeTemplate == null) return 'not_applicable';
    if (reason !== 'whatsapp_request' && !settings.voiceRetryPolicy.fallbackToAgent) return 'not_applicable';
    const session = await this.sessionModel.findById(sessionId).lean().exec();
    if (session == null || session.flowVersion !== 'voice') return 'not_applicable';
    const customer = await this.customerModel
      .findById(session.customerId)
      .select({ phone: 1, name: 1, lastName: 1, metaLeadgenId: 1 })
      .lean()
      .exec();
    const leadgenId = (customer?.metaLeadgenId ?? '').trim();
    if (leadgenId.length === 0 || !(await this.isWelcomePending(leadgenId))) return 'not_applicable';
    const phone = resolveDialablePhoneDigits({ customerPhone: customer?.phone, sessionWaId: session.waId });
    if (phone == null) return 'not_applicable';
    await this.qualificationScheduler.executeSchedule({
      leadgenId,
      customerId: String(session.customerId),
      phone,
      contactName: [customer?.name, customer?.lastName].filter(Boolean).join(' ').trim() || session.profileName || phone,
      flowStrategy: 'lead_conversation_v2',
      forceSend: true,
      ...(session.formId ? { formId: session.formId } : {}),
    });
    await this.convertSessionToAgentFlow(session._id, reason, session.formId);
    this.logger.log(
      `Voice lead handed off to the V2 agent sessionId=${String(sessionId)} leadgenId=${leadgenId} reason=${reason}`,
    );
    return 'handed_off';
  }

  /** The lead-form campaign must exist and not have received a welcome yet (hand-off happens once). */
  private async isWelcomePending(leadgenId: string): Promise<boolean> {
    const campaign = await this.campaignModel
      .findOne({ leadgenId })
      .select({ qualificationOutboundSentAt: 1 })
      .lean()
      .exec();
    return campaign != null && campaign.qualificationOutboundSentAt == null;
  }

  private async convertSessionToAgentFlow(
    sessionId: Types.ObjectId,
    reason: LeadVoiceHandoffReason,
    formId?: string,
  ): Promise<void> {
    const lastInbound = await this.messageModel
      .findOne({ sessionId, direction: 'inbound' })
      .sort({ _id: -1 })
      .select({ _id: 1 })
      .lean()
      .exec();
    const reset = buildLeadAgentSessionReset({
      ...(formId ? { formId } : {}),
      ...(lastInbound ? { lastTurnMessageId: String(lastInbound._id) } : {}),
    });
    await this.sessionModel
      .updateOne(
        { _id: sessionId },
        { $set: reset.$set, $unset: { ...reset.$unset, voiceNextRetryAt: '' }, $inc: { version: 1 } },
      )
      .exec();
    const session = await this.sessionModel.findById(sessionId).select({ customerId: 1 }).lean().exec();
    if (session == null) return;
    await this.messageModel.create({
      sessionId,
      customerId: session.customerId,
      direction: 'outbound',
      kind: 'text',
      body: HANDOFF_NOTES[reason],
      delivered: true,
      timestamp: new Date(),
    });
  }
}
