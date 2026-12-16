import { Controller, Logger } from '@nestjs/common';
import {
  Ctx,
  EventPattern,
  MessagePattern,
  Payload,
  RmqContext,
} from '@nestjs/microservices';
import {
  LEAD_VOICE_BOOK_PATTERN,
  LEAD_VOICE_CONTINUE_WHATSAPP_PATTERN,
  LEAD_VOICE_DECLINE_PATTERN,
  LEAD_VOICE_EVENT_PATTERN,
  LEAD_VOICE_LIST_SLOTS_PATTERN,
  LEAD_VOICE_SET_MOTIVATION_PATTERN,
  LEAD_VOICE_SET_PAYMENT_PATTERN,
  parseLeadVoiceSessionId,
} from './constants/lead-voice.constants';
import { LeadVoiceBookingService } from './lead-voice-booking.service';
import { LeadVoiceEventsService } from './lead-voice-events.service';
import type { LeadVoiceEventPayload } from './types/lead-voice-event.type';

type LeadVoiceBookRpcPayload = {
  readonly sessionId?: string;
  readonly flowId?: string;
  readonly scheduledAt?: string;
};

type LeadVoiceDeclineRpcPayload = {
  readonly sessionId?: string;
  readonly flowId?: string;
  readonly reason?: string;
};

type LeadVoiceListSlotsRpcPayload = {
  readonly sessionId?: string;
  readonly flowId?: string;
  readonly period?: string;
  readonly dayPreference?: string;
  readonly requestedDate?: string;
  readonly preferredTime?: string;
};

type LeadVoiceSetMotivationRpcPayload = {
  readonly sessionId?: string;
  readonly flowId?: string;
  readonly motivation?: string;
};

type LeadVoiceSetPaymentRpcPayload = {
  readonly sessionId?: string;
  readonly flowId?: string;
  readonly paymentMethod?: string;
};

type LeadVoiceContinueWhatsappRpcPayload = {
  readonly sessionId?: string;
  readonly flowId?: string;
};

@Controller()
export class LeadVoiceEventsRmqController {
  private readonly logger = new Logger(LeadVoiceEventsRmqController.name);

  constructor(
    private readonly eventsService: LeadVoiceEventsService,
    private readonly bookingService: LeadVoiceBookingService,
  ) {}

  @EventPattern(LEAD_VOICE_EVENT_PATTERN)
  async handleLeadVoiceEvent(
    @Payload() payload: LeadVoiceEventPayload,
    @Ctx() context: RmqContext,
  ): Promise<void> {
    const channel = context.getChannelRef();
    const originalMessage = context.getMessage();
    try {
      await this.eventsService.executeHandle(payload);
      channel.ack(originalMessage);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Lead voice event failed: ${message}`);
      channel.nack(originalMessage, false, false);
    }
  }

  @MessagePattern(LEAD_VOICE_BOOK_PATTERN)
  async bookAdvisorSlot(
    @Payload() payload: LeadVoiceBookRpcPayload,
    @Ctx() context: RmqContext,
  ): Promise<{
    readonly success: boolean;
    readonly scheduledAt?: string;
    readonly message: string;
  }> {
    try {
      const flowId = payload.flowId?.trim() ?? '';
      const sessionId =
        payload.sessionId?.trim() || parseLeadVoiceSessionId(flowId) || '';
      const scheduledAt = payload.scheduledAt?.trim() ?? '';
      if (
        sessionId.length === 0 ||
        scheduledAt.length === 0 ||
        flowId.length === 0
      ) {
        return {
          success: false,
          message: 'Missing sessionId, flowId, or scheduledAt',
        };
      }
      return await this.bookingService.executeBook({
        sessionId,
        flowId,
        scheduledAt,
      });
    } finally {
      this.safeAck(context);
    }
  }

  @MessagePattern(LEAD_VOICE_DECLINE_PATTERN)
  async declineInterest(
    @Payload() payload: LeadVoiceDeclineRpcPayload,
    @Ctx() context: RmqContext,
  ): Promise<{ readonly success: boolean; readonly message: string }> {
    try {
      const flowId = payload.flowId?.trim() ?? '';
      const sessionId =
        payload.sessionId?.trim() || parseLeadVoiceSessionId(flowId) || '';
      if (sessionId.length === 0 || flowId.length === 0) {
        return { success: false, message: 'Missing sessionId or flowId' };
      }
      return await this.bookingService.executeDecline({
        sessionId,
        flowId,
        reason: payload.reason,
      });
    } finally {
      this.safeAck(context);
    }
  }

  @MessagePattern(LEAD_VOICE_LIST_SLOTS_PATTERN)
  async listAdvisorSlots(
    @Payload() payload: LeadVoiceListSlotsRpcPayload,
    @Ctx() context: RmqContext,
  ): Promise<{
    readonly success: boolean;
    readonly message: string;
    readonly slots: readonly {
      readonly scheduledAt: string;
      readonly label: string;
    }[];
  }> {
    try {
      const flowId = payload.flowId?.trim() ?? '';
      const sessionId =
        payload.sessionId?.trim() || parseLeadVoiceSessionId(flowId) || '';
      const period = payload.period?.trim() ?? '';
      const dayPreference = payload.dayPreference?.trim() ?? '';
      if (
        sessionId.length === 0 ||
        flowId.length === 0 ||
        period.length === 0 ||
        dayPreference.length === 0
      ) {
        return {
          success: false,
          message: 'Missing sessionId, flowId, period, or dayPreference',
          slots: [],
        };
      }
      return await this.bookingService.executeListSlotsByPeriod({
        sessionId,
        flowId,
        period,
        dayPreference,
        requestedDate: payload.requestedDate?.trim(),
        preferredTime: payload.preferredTime?.trim(),
      });
    } finally {
      this.safeAck(context);
    }
  }

  @MessagePattern(LEAD_VOICE_SET_MOTIVATION_PATTERN)
  async setBuyerMotivation(
    @Payload() payload: LeadVoiceSetMotivationRpcPayload,
    @Ctx() context: RmqContext,
  ): Promise<{
    readonly success: boolean;
    readonly message: string;
    readonly motivation?: string;
  }> {
    try {
      const flowId = payload.flowId?.trim() ?? '';
      const sessionId =
        payload.sessionId?.trim() || parseLeadVoiceSessionId(flowId) || '';
      const motivation = payload.motivation?.trim() ?? '';
      if (
        sessionId.length === 0 ||
        flowId.length === 0 ||
        motivation.length === 0
      ) {
        return {
          success: false,
          message: 'Missing sessionId, flowId, or motivation',
        };
      }
      return await this.bookingService.executeSetMotivation({
        sessionId,
        flowId,
        motivation,
      });
    } finally {
      this.safeAck(context);
    }
  }

  @MessagePattern(LEAD_VOICE_SET_PAYMENT_PATTERN)
  async setPaymentMethod(
    @Payload() payload: LeadVoiceSetPaymentRpcPayload,
    @Ctx() context: RmqContext,
  ): Promise<{
    readonly success: boolean;
    readonly message: string;
    readonly paymentMethod?: string;
  }> {
    try {
      const flowId = payload.flowId?.trim() ?? '';
      const sessionId =
        payload.sessionId?.trim() || parseLeadVoiceSessionId(flowId) || '';
      const paymentMethod = payload.paymentMethod?.trim() ?? '';
      if (
        sessionId.length === 0 ||
        flowId.length === 0 ||
        paymentMethod.length === 0
      ) {
        return {
          success: false,
          message: 'Missing sessionId, flowId, or paymentMethod',
        };
      }
      return await this.bookingService.executeSetPaymentMethod({
        sessionId,
        flowId,
        paymentMethod,
      });
    } finally {
      this.safeAck(context);
    }
  }

  @MessagePattern(LEAD_VOICE_CONTINUE_WHATSAPP_PATTERN)
  async continueOnWhatsapp(
    @Payload() payload: LeadVoiceContinueWhatsappRpcPayload,
    @Ctx() context: RmqContext,
  ): Promise<{ readonly success: boolean; readonly message: string }> {
    try {
      const flowId = payload.flowId?.trim() ?? '';
      const sessionId =
        payload.sessionId?.trim() || parseLeadVoiceSessionId(flowId) || '';
      if (sessionId.length === 0 || flowId.length === 0) {
        return { success: false, message: 'Missing sessionId or flowId' };
      }
      return await this.bookingService.executeContinueOnWhatsapp({
        sessionId,
        flowId,
      });
    } finally {
      this.safeAck(context);
    }
  }

  private safeAck(context: RmqContext): void {
    try {
      const channel = context.getChannelRef();
      channel.ack(context.getMessage(), false);
    } catch {
      /* channel closed or message already acked */
    }
  }
}
