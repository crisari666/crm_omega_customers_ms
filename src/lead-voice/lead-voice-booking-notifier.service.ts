import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { LeadAssistantSettingsService } from '../lead-assistant/lead-assistant-settings.service';
import { LeadTemplateRendererService } from '../lead-assistant/lead-template-renderer.service';
import type { VentorAssignmentCandidate } from '../customer/types/ventor-assignment-candidate.type';
import { LeadMessageComposerService } from '../lead-conversation/lead-message-composer.service';
import { LeadMessageDispatcherService } from '../lead-conversation/lead-message-dispatcher.service';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import type { LeadTemplateRef } from '../lead-conversation/types/lead-template-ref.type';
import type { OutboundMessagePlan } from '../lead-conversation/types/outbound-message-plan.type';
import { formatCallSlotDay, formatCallSlotTime } from '../lead-conversation/utils/format-call-slot-date.util';
import { isInsideCustomerServiceWindow } from '../lead-conversation/utils/is-inside-customer-service-window.util';
import { isSendableLeadPhone } from '../lead-conversation/utils/lead-identity-key.util';
import { formatLeadVentorDisplayName } from '../lead-conversation/utils/build-lead-ventor-contact-plan.util';
import { MetaLeadForm, MetaLeadFormDocument } from '../meta-lead-forms/schemas/meta-lead-form.schema';
import { resolveAdvisorWhatsappDigits } from './utils/resolve-advisor-whatsapp-digits.util';

export type NotifyVoiceBookedInput = {
  readonly sessionId: string;
  readonly scheduledAt: Date;
  readonly ventor?: VentorAssignmentCandidate;
};

/**
 * Sends the WhatsApp booking confirmation after a voice booking: the free-form text + advisor card
 * inside Meta's 24h window, otherwise the voice booking template (the lead form's override, else the assistant-wide default).
 */
@Injectable()
export class LeadVoiceBookingNotifierService {
  private readonly logger = new Logger(LeadVoiceBookingNotifierService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(MetaLeadForm.name)
    private readonly formModel: Model<MetaLeadFormDocument>,
    private readonly composer: LeadMessageComposerService,
    private readonly dispatcher: LeadMessageDispatcherService,
    private readonly settingsService: LeadAssistantSettingsService,
    private readonly templateRenderer: LeadTemplateRendererService,
  ) {}

  /** Best effort: never throws, a booking must not fail because WhatsApp could not be notified. */
  async executeNotifyBooked(input: NotifyVoiceBookedInput): Promise<void> {
    try {
      await this.sendConfirmation(input);
    } catch (err) {
      this.logger.warn(`Voice booking WhatsApp confirmation failed session=${input.sessionId}: ${String(err)}`);
    }
  }

  private async sendConfirmation(input: NotifyVoiceBookedInput): Promise<void> {
    const session = await this.sessionModel.findById(input.sessionId).lean().exec();
    if (session == null) return;
    if (!isSendableLeadPhone(session.waId)) {
      this.logger.log(`Voice booking confirmation skipped (no sendable phone) session=${input.sessionId}`);
      return;
    }
    const messages = isInsideCustomerServiceWindow(session.lastInboundAt)
      ? this.composer.composeConfirmation(session.firstName, input.scheduledAt, input.ventor)
      : await this.buildTemplateMessages(session, input);
    if (messages.length === 0) return;
    await this.dispatcher.executeDispatch({
      sessionId: input.sessionId,
      customerId: String(session.customerId),
      to: session.waId,
      messages,
    });
  }

  private async buildTemplateMessages(
    session: { readonly formId?: string; readonly firstName: string },
    input: NotifyVoiceBookedInput,
  ): Promise<OutboundMessagePlan[]> {
    const settings = await this.settingsService.executeGetOrCreate();
    const template = (await this.findFormVoiceBookingTemplate(session.formId)) ?? settings.voiceBookingTemplate ?? null;
    if (template == null) {
      this.logger.log(
        `Voice booking confirmation skipped (window closed, no template) session=${input.sessionId}`,
      );
      return [];
    }
    const { templateComponents, renderedBody } = this.templateRenderer.executeRender(template, {
      firstName: session.firstName,
      assistantName: settings.assistantName,
      businessName: settings.businessName,
      scheduleDate: formatCallSlotDay(input.scheduledAt),
      scheduleTime: formatCallSlotTime(input.scheduledAt),
      advisorName: input.ventor != null ? formatLeadVentorDisplayName(input.ventor) : '',
      advisorWhatsapp: resolveAdvisorWhatsappDigits(input.ventor),
    });
    return [
      {
        kind: 'template',
        body: renderedBody,
        templateName: template.name,
        languageCode: template.language,
        templateComponents,
      },
    ];
  }

  /** Optional per-form override of the global voice booking template. */
  private async findFormVoiceBookingTemplate(formId?: string): Promise<LeadTemplateRef | null> {
    if (formId == null || formId.length === 0) return null;
    const form = await this.formModel.findOne({ formId }).select({ voiceBookingTemplate: 1 }).lean().exec();
    return form?.voiceBookingTemplate ?? null;
  }
}
