import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Customer, CustomerDocument } from '../customer/schemas/customer.schema';
import { MetaLeadCampaign, MetaLeadCampaignDocument } from '../customer/schemas/meta-lead-campaign.schema';
import { LeadAssistantSettingsService } from '../lead-assistant/lead-assistant-settings.service';
import { LEAD_VOICE_TRANSCRIPT_KIND } from '../lead-conversation/constants/lead-conversation.constants';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from '../lead-conversation/schemas/lead-conversation-message.schema';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { buildLeadAgentSessionReset } from '../lead-conversation/utils/build-lead-agent-session-reset.util';
import { isInsideCustomerServiceWindow } from '../lead-conversation/utils/is-inside-customer-service-window.util';
import { resolveLaterDate } from '../lead-conversation/utils/resolve-later-date.util';
import { LeadAgentProactiveTurnService } from '../lead-conversation/v2/lead-agent-proactive-turn.service';
import { MetaLeadFormQualificationScheduler } from '../meta-lead-forms/meta-lead-form-qualification.scheduler';
import type { MetaLeadFormQualificationJobData } from '../meta-lead-forms/types/meta-lead-form-qualification-job.type';
import type { LeadVoiceHandoffOutcome } from './types/lead-voice-handoff-outcome.type';
import type { LeadVoiceHandoffReason } from './types/lead-voice-handoff-reason.type';
import { resolveDialablePhoneDigits } from './utils/resolve-dialable-phone-digits.util';

const HANDOFF_NOTES: Readonly<Record<LeadVoiceHandoffReason, string>> = {
  ladder_exhausted: 'Sin respuesta en las llamadas de voz: la conversación continúa por WhatsApp con la IA.',
  whatsapp_request: 'El lead pidió continuar por WhatsApp: la conversación sigue con la IA.',
};

/**
 * Moves a voice lead to the V2 WhatsApp AI conversation: the session becomes a clean V2 one
 * (transcript kept). A live WhatsApp request sends the V2 flow when the last inbound is inside
 * 24h, otherwise the welcome template; ladder fallback still schedules the welcome.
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
    @Inject(forwardRef(() => LeadAgentProactiveTurnService))
    private readonly proactiveTurn: LeadAgentProactiveTurnService,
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
    if (leadgenId.length === 0) return 'not_applicable';
    if (reason !== 'whatsapp_request' && !(await this.isWelcomePending(leadgenId))) return 'not_applicable';
    if (reason === 'whatsapp_request' && !(await this.hasLeadgenCampaign(leadgenId))) return 'not_applicable';
    const phone = resolveDialablePhoneDigits({ customerPhone: customer?.phone, sessionWaId: session.waId });
    if (phone == null) return 'not_applicable';
    const job = {
      leadgenId,
      customerId: String(session.customerId),
      phone,
      contactName: [customer?.name, customer?.lastName].filter(Boolean).join(' ').trim() || session.profileName || phone,
      flowStrategy: 'lead_conversation_v2' as const,
      forceSend: true,
      ...(session.formId ? { formId: session.formId } : {}),
    };
    const lastWhatsappInbound = await this.findLatestWhatsappInbound(session._id);
    await this.convertSessionToAgentFlow(session._id, reason, session.formId, lastWhatsappInbound?._id);
    if (reason === 'whatsapp_request') {
      const sent = await this.executeWhatsappRequestSend({
        sessionId: session._id,
        job,
        lastInboundAt: resolveLaterDate(session.lastInboundAt, lastWhatsappInbound?.timestamp),
        hasWhatsappInbound: lastWhatsappInbound != null,
      });
      if (!sent) return 'not_applicable';
    } else {
      await this.qualificationScheduler.executeSchedule(job);
    }
    this.logger.log(
      `Voice lead handed off to the V2 agent sessionId=${String(sessionId)} leadgenId=${leadgenId} reason=${reason}`,
    );
    return 'handed_off';
  }

  /** The lead-form campaign must exist. Ladder fallback also needs the welcome still pending. */
  private async isWelcomePending(leadgenId: string): Promise<boolean> {
    const campaign = await this.campaignModel
      .findOne({ leadgenId })
      .select({ qualificationOutboundSentAt: 1 })
      .lean()
      .exec();
    return campaign != null && campaign.qualificationOutboundSentAt == null;
  }

  /** WhatsApp requests may confirm even when the welcome was already sent. */
  private async hasLeadgenCampaign(leadgenId: string): Promise<boolean> {
    const campaign = await this.campaignModel.findOne({ leadgenId }).select({ _id: 1 }).lean().exec();
    return campaign != null;
  }

  private async executeWhatsappRequestSend(input: {
    readonly sessionId: Types.ObjectId;
    readonly job: MetaLeadFormQualificationJobData;
    readonly lastInboundAt?: Date;
    readonly hasWhatsappInbound: boolean;
  }): Promise<boolean> {
    if (input.hasWhatsappInbound && isInsideCustomerServiceWindow(input.lastInboundAt)) {
      return this.proactiveTurn.executeSendLatestTurn(String(input.sessionId));
    }
    const sent = await this.qualificationScheduler.executeSendNow(input.job);
    if (sent) return true;
    await this.qualificationScheduler.executeSchedule(input.job);
    return false;
  }

  private async findLatestWhatsappInbound(
    sessionId: Types.ObjectId,
  ): Promise<{ readonly _id: Types.ObjectId; readonly timestamp?: Date } | null> {
    return this.messageModel
      .findOne({ sessionId, direction: 'inbound', kind: { $ne: LEAD_VOICE_TRANSCRIPT_KIND } })
      .sort({ _id: -1 })
      .select({ _id: 1, timestamp: 1 })
      .lean()
      .exec() as Promise<{ readonly _id: Types.ObjectId; readonly timestamp?: Date } | null>;
  }

  private async convertSessionToAgentFlow(
    sessionId: Types.ObjectId,
    reason: LeadVoiceHandoffReason,
    formId?: string,
    lastWhatsappInboundId?: Types.ObjectId,
  ): Promise<void> {
    const reset = buildLeadAgentSessionReset({
      ...(formId ? { formId } : {}),
      ...(lastWhatsappInboundId ? { lastTurnMessageId: String(lastWhatsappInboundId) } : {}),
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
