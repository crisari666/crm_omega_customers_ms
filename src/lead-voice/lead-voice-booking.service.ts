import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { BOGOTA_UTC_OFFSET_HOURS } from '../lead-conversation/constants/lead-call-slots.constants';
import { LeadCallSlotService } from '../lead-conversation/lead-call-slot.service';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from '../lead-conversation/schemas/lead-conversation-message.schema';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import type { LeadCallPeriod } from '../lead-conversation/types/lead-call-period.type';
import { LeadConversationStep } from '../lead-conversation/types/lead-conversation-step.enum';
import { formatCallSlotDate } from '../lead-conversation/utils/format-call-slot-date.util';
import {
  LEAD_VOICE_BUYER_MOTIVATIONS,
  LEAD_VOICE_CALL_PERIODS,
  LEAD_VOICE_MAX_SLOT_OPTIONS,
  LEAD_VOICE_PAYMENT_METHODS,
  parseLeadVoiceSessionId,
  type LeadVoiceBuyerMotivation,
  type LeadVoicePaymentMethod,
} from './constants/lead-voice.constants';
import { VOICE_CALL_SLOT_OPTIONS } from './constants/lead-voice-slots.constants';
import { LeadVoiceAgentHandoffService } from './lead-voice-agent-handoff.service';
import { LeadVoiceBookingNotifierService } from './lead-voice-booking-notifier.service';
import { LeadVoiceOutboundScheduler } from './lead-voice-outbound.scheduler';
import { LeadVoiceSessionService } from './lead-voice-session.service';
import {
  formatAdvisorConfirmAsk,
  tomorrowBogotaDateKey,
} from './utils/format-advisor-confirm-ask.util';
import {
  formatAdvisorDisplayName,
  formatBookedAdvisorSpeakMessage,
} from './utils/format-booked-advisor-speak-message.util';
import { formatContinueWhatsappSpeakMessage } from './utils/format-continue-whatsapp-speak-message.util';
import { formatSpeakableCallSlot } from './utils/format-speakable-call-slot.util';
import { isVoicePeriodOpenToday } from './utils/is-voice-period-open-today.util';
import { parsePreferredClockMinutes } from './utils/parse-preferred-clock-minutes.util';
import { resolveVoiceBookSlotStart } from './utils/resolve-voice-book-slot-start.util';
import { selectClosestSlots } from './utils/select-closest-slots.util';

export type LeadVoiceSlotDto = {
  readonly scheduledAt: string;
  readonly label: string;
};

type LeadVoiceDayPreference = 'today' | 'tomorrow' | 'another_day';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const VOICE_SLOT_SEARCH_LIMIT = 200;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Internal booking surface used by crm_voice_agent tools during a lead-voice call.
 */
@Injectable()
export class LeadVoiceBookingService {
  private readonly logger = new Logger(LeadVoiceBookingService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(LeadConversationMessage.name)
    private readonly messageModel: Model<LeadConversationMessageDocument>,
    @Inject(forwardRef(() => LeadCallSlotService))
    private readonly callSlots: LeadCallSlotService,
    private readonly voiceSessionService: LeadVoiceSessionService,
    private readonly bookingNotifier: LeadVoiceBookingNotifierService,
    private readonly outboundScheduler: LeadVoiceOutboundScheduler,
    private readonly handoffService: LeadVoiceAgentHandoffService,
  ) {}

  async executeListSlots(
    sessionId: string,
  ): Promise<readonly LeadVoiceSlotDto[]> {
    const session = await this.findVoiceSession(sessionId);
    const slots = await this.collectFreeSlots(session.customerId);
    return slots.map((start) => ({
      scheduledAt: start.toISOString(),
      label: formatCallSlotDate(start, 'long'),
    }));
  }

  async executeListSlotsByPeriod(input: {
    readonly sessionId: string;
    readonly flowId: string;
    readonly period: string;
    readonly dayPreference: string;
    readonly requestedDate?: string;
    readonly preferredTime?: string;
  }): Promise<{
    readonly success: boolean;
    readonly message: string;
    readonly slots: readonly LeadVoiceSlotDto[];
  }> {
    const parsedSessionId =
      parseLeadVoiceSessionId(input.flowId) ?? input.sessionId;
    if (parsedSessionId !== input.sessionId) {
      this.logger.warn(
        `listSlots flowId/session mismatch flowId=${input.flowId} sessionId=${input.sessionId}`,
      );
    }
    const period = this.parseCallPeriod(input.period);
    if (period == null) {
      return { success: false, message: 'Periodo inválido', slots: [] };
    }
    const dayPreference = this.parseDayPreference(input.dayPreference);
    if (dayPreference == null) {
      return {
        success: false,
        message: 'Día inválido (usa today, tomorrow o another_day)',
        slots: [],
      };
    }
    const requestedDate = input.requestedDate?.trim();
    if (
      requestedDate != null &&
      requestedDate.length > 0 &&
      !DATE_KEY_PATTERN.test(requestedDate)
    ) {
      return {
        success: false,
        message: 'requestedDate debe usar YYYY-MM-DD',
        slots: [],
      };
    }
    const preferredMinutes = parsePreferredClockMinutes(
      input.preferredTime ?? '',
    );
    const isProbe = preferredMinutes == null;
    const session = await this.findVoiceSession(input.sessionId);
    const now = new Date();
    const periodSlots = await this.callSlots.findFreeSlots(
      period,
      now,
      session.customerId,
      { ...VOICE_CALL_SLOT_OPTIONS, maxOptions: VOICE_SLOT_SEARCH_LIMIT },
    );
    const todayKey = this.toBogotaDateKey(now);
    const todayStarts = periodSlots
      .filter((slot) => this.toBogotaDateKey(slot.start) === todayKey)
      .map((slot) => slot.start);
    const todayHasSlots =
      isVoicePeriodOpenToday(period, now) && todayStarts.length > 0;
    if (isProbe && dayPreference === 'today') {
      return {
        success: true,
        message: todayHasSlots
          ? 'todayAvailable=true. Puedes preguntar hoy o mañana. NO leas ni ofrezcas horarios al lead; slots vacíos a propósito.'
          : 'todayAvailable=false. NO ofrezcas hoy; usa dayPreference=tomorrow. No digas al lead que no hay cupos.',
        slots: [],
      };
    }
    if (isProbe) {
      return {
        success: true,
        message:
          'Sondeo interno. Pregunta la hora preferida del lead sin leer listas. slots vacíos a propósito.',
        slots: [],
      };
    }
    const effectiveDayPreference =
      dayPreference === 'today' && !todayHasSlots ? 'tomorrow' : dayPreference;
    const targetDate =
      dayPreference === 'today' && effectiveDayPreference === 'tomorrow'
        ? tomorrowBogotaDateKey(now)
        : this.resolveTargetDate({
            starts: periodSlots.map((slot) => slot.start),
            now,
            dayPreference: effectiveDayPreference,
            requestedDate,
          });
    const matchingStarts = periodSlots
      .filter(
        (slot) =>
          targetDate != null && this.toBogotaDateKey(slot.start) === targetDate,
      )
      .map((slot) => slot.start);
    if (matchingStarts.length > 0) {
      const selected = selectClosestSlots({
        starts: matchingStarts,
        preferredMinutes,
        maxSlots: 1,
      });
      return this.buildConfirmSlotsResponse(session._id as Types.ObjectId, selected, now);
    }
    const fallbackStarts = selectClosestSlots({
      starts: periodSlots.map((slot) => slot.start),
      preferredMinutes,
      maxSlots: 1,
    });
    if (fallbackStarts.length === 0) {
      return {
        success: true,
        message:
          'No hay horarios libres en esa franja; pide otra franja (en la mañana, en la tarde o en la noche).',
        slots: [],
      };
    }
    return this.buildConfirmSlotsResponse(
      session._id as Types.ObjectId,
      fallbackStarts,
      now,
    );
  }

  private async buildConfirmSlotsResponse(
    sessionId: Types.ObjectId,
    selected: readonly Date[],
    now: Date,
  ): Promise<{
    readonly success: boolean;
    readonly message: string;
    readonly slots: readonly LeadVoiceSlotDto[];
  }> {
    const offered = selected[0];
    await this.sessionModel
      .updateOne(
        { _id: sessionId },
        { $set: { voicePendingBookAt: offered } },
      )
      .exec();
    const iso = offered.toISOString();
    return {
      success: true,
      message: `Di exactamente: ${formatAdvisorConfirmAsk(offered, now)} Nunca preguntes "¿A las X o a las Y?". Para bookAdvisorSlot copia exactamente slots[0].scheduledAt=${iso} (no inventes fecha ni año).`,
      slots: selected.map((start) => this.toVoiceSlotDto(start)),
    };
  }

  private toVoiceSlotDto(start: Date): LeadVoiceSlotDto {
    return {
      scheduledAt: start.toISOString(),
      label: formatSpeakableCallSlot(start),
    };
  }

  async executeSetMotivation(input: {
    readonly sessionId: string;
    readonly flowId: string;
    readonly motivation: string;
  }): Promise<{
    readonly success: boolean;
    readonly message: string;
    readonly motivation?: LeadVoiceBuyerMotivation;
  }> {
    const parsedSessionId =
      parseLeadVoiceSessionId(input.flowId) ?? input.sessionId;
    if (parsedSessionId !== input.sessionId) {
      this.logger.warn(
        `setMotivation flowId/session mismatch flowId=${input.flowId} sessionId=${input.sessionId}`,
      );
    }
    const motivation = this.parseBuyerMotivation(input.motivation);
    if (motivation == null) {
      return {
        success: false,
        message: 'Motivación inválida (usa build o invest)',
      };
    }
    const session = await this.findVoiceSession(input.sessionId);
    await this.sessionModel
      .updateOne(
        { _id: session._id },
        { $set: { 'leadProfile.motivation': motivation } },
      )
      .exec();
    return {
      success: true,
      motivation,
      message:
        motivation === 'build'
          ? 'Motivación: construir'
          : 'Motivación: inversión',
    };
  }

  async executeSetPaymentMethod(input: {
    readonly sessionId: string;
    readonly flowId: string;
    readonly paymentMethod: string;
  }): Promise<{
    readonly success: boolean;
    readonly message: string;
    readonly paymentMethod?: LeadVoicePaymentMethod;
  }> {
    const parsedSessionId =
      parseLeadVoiceSessionId(input.flowId) ?? input.sessionId;
    if (parsedSessionId !== input.sessionId) {
      this.logger.warn(
        `setPaymentMethod flowId/session mismatch flowId=${input.flowId} sessionId=${input.sessionId}`,
      );
    }
    const paymentMethod = this.parsePaymentMethod(input.paymentMethod);
    if (paymentMethod == null) {
      return {
        success: false,
        message: 'Forma de pago inválida (usa financed o cash)',
      };
    }
    const session = await this.findVoiceSession(input.sessionId);
    await this.sessionModel
      .updateOne(
        { _id: session._id },
        { $set: { 'leadProfile.paymentMethod': paymentMethod } },
      )
      .exec();
    return {
      success: true,
      paymentMethod,
      message:
        paymentMethod === 'financed' ? 'Pago: financiado' : 'Pago: de contado',
    };
  }

  async executeBook(input: {
    readonly sessionId: string;
    readonly flowId: string;
    readonly scheduledAt: string;
  }): Promise<{
    readonly success: boolean;
    readonly scheduledAt?: string;
    readonly advisorName?: string;
    readonly message: string;
  }> {
    const parsedSessionId =
      parseLeadVoiceSessionId(input.flowId) ?? input.sessionId;
    if (parsedSessionId !== input.sessionId) {
      this.logger.warn(
        `book flowId/session mismatch flowId=${input.flowId} sessionId=${input.sessionId}`,
      );
    }
    const session = await this.findVoiceSession(input.sessionId);
    const resolved = resolveVoiceBookSlotStart({
      scheduledAt: input.scheduledAt,
      pendingBookAt: session.voicePendingBookAt,
    });
    if (resolved.ok === false) {
      return { success: false, message: resolved.message };
    }
    if (resolved.llmMismatched) {
      this.logger.warn(
        `book using voicePendingBookAt=${resolved.slotStart.toISOString()} instead of LLM scheduledAt=${input.scheduledAt}`,
      );
    }
    const result = await this.callSlots.bookSlot({
      sessionId: session._id as Types.ObjectId,
      customerId: session.customerId,
      waId: session.waId,
      profileName: session.profileName,
      slotStart: resolved.slotStart,
      options: VOICE_CALL_SLOT_OPTIONS,
    });
    if (!result.booked) {
      return { success: false, message: 'Ese horario ya no está disponible' };
    }
    const advisorName = result.ventor
      ? formatAdvisorDisplayName(result.ventor)
      : undefined;
    await this.sessionModel
      .updateOne(
        { _id: session._id },
        { $unset: { voicePendingBookAt: '' } },
      )
      .exec();
    await this.voiceSessionService.executePatchVoiceStatus({
      sessionId: input.sessionId,
      voiceCallStatus: 'booked',
      scheduledAt: result.scheduledAt,
      assignedVentorId: result.userId,
      status: 'scheduled',
      ...(advisorName != null && advisorName.length > 0 ? { advisorName } : {}),
    });
    await this.messageModel.create({
      sessionId: session._id,
      customerId: session.customerId,
      direction: 'outbound',
      kind: 'text',
      body: `Llamada con asesor agendada: ${formatCallSlotDate(result.scheduledAt, 'long')}${
        advisorName != null && advisorName.length > 0
          ? ` (${advisorName})`
          : ''
      }`,
      delivered: true,
      timestamp: new Date(),
    });
    void this.bookingNotifier.executeNotifyBooked({
      sessionId: input.sessionId,
      scheduledAt: result.scheduledAt,
      ventor: result.ventor,
    });
    return {
      success: true,
      scheduledAt: result.scheduledAt.toISOString(),
      ...(advisorName != null && advisorName.length > 0
        ? { advisorName }
        : {}),
      message: formatBookedAdvisorSpeakMessage(advisorName, new Date()),
    };
  }

  async executeDecline(input: {
    readonly sessionId: string;
    readonly flowId: string;
    readonly reason?: string;
  }): Promise<{ readonly success: boolean; readonly message: string }> {
    const session = await this.findVoiceSession(input.sessionId);
    await this.voiceSessionService.executePatchVoiceStatus({
      sessionId: input.sessionId,
      voiceCallStatus: 'declined',
      status: 'disqualified',
    });
    await this.sessionModel
      .updateOne(
        { _id: session._id },
        { $set: { step: LeadConversationStep.Closed, score: 1, priority: 1 } },
      )
      .exec();
    await this.messageModel.create({
      sessionId: session._id,
      customerId: session.customerId,
      direction: 'outbound',
      kind: 'text',
      body: `Lead declinó en llamada de voz${input.reason ? `: ${input.reason}` : ''}`,
      delivered: true,
      timestamp: new Date(),
    });
    return { success: true, message: 'Interés declinado' };
  }

  /** Lead asked to continue on WhatsApp: send the welcome now, then cancel pending re-dials. */
  async executeContinueOnWhatsapp(input: {
    readonly sessionId: string;
    readonly flowId: string;
  }): Promise<{ readonly success: boolean; readonly message: string }> {
    try {
      const session = await this.findVoiceSession(input.sessionId);
      const outcome = await this.handoffService.executeHandoff(session._id, 'whatsapp_request');
      if (outcome !== 'handed_off') {
        return {
          success: false,
          message:
            'No se pudo enviar WhatsApp ahora. Dile al lead que un asesor le escribirá. No digas que WhatsApp es imposible.',
        };
      }
      await this.outboundScheduler.executeCancelBySessionId(input.sessionId);
      return { success: true, message: formatContinueWhatsappSpeakMessage() };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`continueOnWhatsapp failed sessionId=${input.sessionId}: ${message}`);
      return {
        success: false,
        message:
          'No se pudo enviar WhatsApp ahora. Dile al lead que un asesor le escribirá. No digas que WhatsApp es imposible.',
      };
    }
  }

  async collectFreeSlots(customerId: Types.ObjectId): Promise<Date[]> {
    const now = new Date();
    const starts: Date[] = [];
    for (const period of LEAD_VOICE_CALL_PERIODS) {
      const periodSlots = await this.callSlots.findFreeSlots(
        period,
        now,
        customerId,
        VOICE_CALL_SLOT_OPTIONS,
      );
      for (const slot of periodSlots) {
        starts.push(slot.start);
      }
    }
    starts.sort((a, b) => a.getTime() - b.getTime());
    const unique: Date[] = [];
    for (const start of starts) {
      if (unique.some((existing) => existing.getTime() === start.getTime())) {
        continue;
      }
      unique.push(start);
      if (unique.length >= LEAD_VOICE_MAX_SLOT_OPTIONS) {
        break;
      }
    }
    return unique;
  }

  private parseCallPeriod(raw: string): LeadCallPeriod | null {
    const normalized = raw.trim().toLowerCase();
    if ((LEAD_VOICE_CALL_PERIODS as readonly string[]).includes(normalized)) {
      return normalized as LeadCallPeriod;
    }
    if (
      normalized === 'en la mañana' ||
      normalized === 'en la manana' ||
      normalized.includes('mañana') ||
      normalized.includes('manana')
    ) {
      return 'morning';
    }
    if (normalized === 'tarde' || normalized.includes('tarde'))
      return 'afternoon';
    if (normalized === 'noche' || normalized.includes('noche')) return 'night';
    return null;
  }

  private parseDayPreference(raw: string): LeadVoiceDayPreference | null {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'today' || normalized === 'hoy') return 'today';
    if (
      normalized === 'tomorrow' ||
      normalized === 'mañana' ||
      normalized === 'manana'
    ) {
      return 'tomorrow';
    }
    if (
      normalized === 'another_day' ||
      normalized === 'otro día' ||
      normalized === 'otro dia'
    ) {
      return 'another_day';
    }
    return null;
  }

  private resolveTargetDate(input: {
    readonly starts: readonly Date[];
    readonly now: Date;
    readonly dayPreference: LeadVoiceDayPreference;
    readonly requestedDate?: string;
  }): string | undefined {
    if (input.requestedDate != null && input.requestedDate.length > 0) {
      return input.requestedDate;
    }
    const today = this.toBogotaDateKey(input.now);
    if (input.dayPreference === 'today') return today;
    if (input.dayPreference === 'tomorrow') {
      return this.toBogotaDateKey(new Date(input.now.getTime() + DAY_MS));
    }
    return input.starts
      .map((start) => this.toBogotaDateKey(start))
      .find((dateKey) => dateKey !== today);
  }

  private toBogotaDateKey(instant: Date): string {
    const local = new Date(
      instant.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS,
    );
    return [
      local.getUTCFullYear(),
      String(local.getUTCMonth() + 1).padStart(2, '0'),
      String(local.getUTCDate()).padStart(2, '0'),
    ].join('-');
  }

  private parseBuyerMotivation(raw: string): LeadVoiceBuyerMotivation | null {
    const normalized = raw.trim().toLowerCase();
    if (
      (LEAD_VOICE_BUYER_MOTIVATIONS as readonly string[]).includes(normalized)
    ) {
      return normalized as LeadVoiceBuyerMotivation;
    }
    if (normalized.includes('constru') || normalized === 'build')
      return 'build';
    if (normalized.includes('invers') || normalized === 'invest')
      return 'invest';
    return null;
  }

  private parsePaymentMethod(raw: string): LeadVoicePaymentMethod | null {
    const normalized = raw.trim().toLowerCase();
    if (
      (LEAD_VOICE_PAYMENT_METHODS as readonly string[]).includes(normalized)
    ) {
      return normalized as LeadVoicePaymentMethod;
    }
    if (
      normalized.includes('financia') ||
      normalized === 'credito' ||
      normalized === 'crédito'
    ) {
      return 'financed';
    }
    if (
      normalized.includes('contado') ||
      normalized.includes('cash') ||
      normalized.includes('efectivo')
    ) {
      return 'cash';
    }
    return null;
  }

  private async findVoiceSession(
    sessionId: string,
  ): Promise<LeadConversationSessionDocument & { _id: Types.ObjectId }> {
    if (!Types.ObjectId.isValid(sessionId)) {
      throw new NotFoundException('Voice session not found');
    }
    const session = await this.sessionModel.findById(sessionId).exec();
    if (session == null || session.flowVersion !== 'voice') {
      throw new NotFoundException('Voice session not found');
    }
    return session as LeadConversationSessionDocument & { _id: Types.ObjectId };
  }
}
