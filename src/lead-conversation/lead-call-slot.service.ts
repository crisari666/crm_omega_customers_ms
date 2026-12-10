import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CustomerVentorAssignmentService } from '../customer/customer-ventor-assignment.service';
import type { VentorAssignmentCandidate } from '../customer/types/ventor-assignment-candidate.type';
import {
  VentorScheduleEvent,
  VentorScheduleEventDocument,
  VentorScheduleEventSource,
  VentorScheduleEventStatus,
  VentorScheduleEventType,
} from '../ventor-schedule/schemas/ventor-schedule-event.schema';
import {
  BOGOTA_UTC_OFFSET_HOURS,
  CALL_PERIOD_WINDOWS,
  CALL_SLOT_MINUTES,
  CALL_SLOT_MS,
  DAY_MS,
  DEFAULT_CALL_SLOT_LOOKAHEAD_DAYS,
  MAX_CALL_SLOT_OPTIONS,
  MIN_SLOT_LEAD_MINUTES,
  MONGO_DUPLICATE_KEY_CODE,
} from './constants/lead-call-slots.constants';
import { LeadCustomerService } from './lead-customer.service';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from './schemas/lead-conversation-session.schema';
import type { BookCallSlotResult } from './types/book-call-slot-result.type';
import type { LeadCallPeriod } from './types/lead-call-period.type';
import type { LeadCallSlotOptions } from './types/lead-call-slot-options.type';
import type { LeadCallSlot } from './types/lead-call-slot.type';
import { buildPeriodSlotStarts } from './utils/build-period-slot-starts.util';
import { findCallPeriod } from './utils/find-call-period.util';
import { isCallSlotDayOpen } from './utils/is-call-slot-day-open.util';

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

type BusyEvent = { readonly userId: string; readonly scheduledAt: Date };

type BookSlotInput = {
  readonly sessionId: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly waId: string;
  readonly profileName?: string;
  readonly slotStart: Date;
  readonly now?: Date;
  readonly options?: LeadCallSlotOptions;
};

type ResolvedSlotConfig = {
  readonly slotMinutes: number;
  readonly slotMs: number;
  readonly periodWindows: NonNullable<LeadCallSlotOptions['periodWindows']>;
  readonly calendarMode: NonNullable<LeadCallSlotOptions['calendarMode']>;
  readonly maxOptions: number;
};

/**
 * Lead call slots backed by `ventor_schedule_events` (type `call`).
 * Default (WhatsApp): 30 min, assignee-only when `assignedTo` is set.
 * Voice can pass `pool_preferred` + shorter slot options.
 */
@Injectable()
export class LeadCallSlotService {
  private readonly logger = new Logger(LeadCallSlotService.name);

  constructor(
    @InjectModel(VentorScheduleEvent.name) private readonly eventModel: Model<VentorScheduleEventDocument>,
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    private readonly ventorAssignment: CustomerVentorAssignmentService,
    private readonly leadCustomer: LeadCustomerService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Free slots of the period, soonest first, within the lookahead days.
   * Default: when `customerId` has `assignedTo`, only that ventor's calendar.
   * `pool_preferred`: any advance-leads user free counts (preferred still used at book time).
   */
  async findFreeSlots(
    period: LeadCallPeriod,
    now: Date = new Date(),
    customerId?: Types.ObjectId,
    options?: LeadCallSlotOptions,
  ): Promise<LeadCallSlot[]> {
    const config = resolveSlotConfig(options);
    const userIds = await this.resolveBookableUserIds(customerId, undefined, config.calendarMode);
    if (userIds.length === 0) return [];
    const starts = buildPeriodSlotStarts({
      period,
      now,
      lookaheadDays: this.getLookaheadDays(),
      slotMinutes: config.slotMinutes,
      periodWindows: config.periodWindows,
    });
    if (starts.length === 0) return [];
    const busy = await this.findBusyEvents(
      userIds,
      starts[0],
      new Date(starts[starts.length - 1].getTime() + config.slotMs),
      config.slotMs,
    );
    return starts
      .filter((start) => findFreeUserIds(userIds, busy, start, config.slotMs).length > 0)
      .slice(0, config.maxOptions)
      .map((start) => ({ start, period }));
  }

  /**
   * Books the slot. Default assignee-only when `assignedTo` is set.
   * `pool_preferred`: prefer assignee when free, else least-loaded free advance-leads user.
   * Idempotent per session: an existing pending booking at the same start is returned as is.
   */
  async bookSlot({
    sessionId,
    customerId,
    waId,
    profileName,
    slotStart,
    now = new Date(),
    options,
  }: BookSlotInput): Promise<BookCallSlotResult> {
    const config = resolveSlotConfig(options);
    if (!this.isBookableStart(slotStart, now, config)) return { booked: false };
    const existing = await this.findPendingSessionCall(sessionId);
    if (existing && existing.scheduledAt.getTime() === slotStart.getTime()) {
      await this.executeUnifyCustomerOnBook({
        sessionId,
        eventId: existing._id,
        customerId,
        waId,
        profileName,
        ventorId: existing.userId,
      });
      return this.buildBookedResult({
        eventId: String(existing._id),
        userId: existing.userId,
        scheduledAt: existing.scheduledAt,
        customerId,
      });
    }
    const preferredVentorId = await this.resolvePreferredBookVentorId(customerId);
    const userIds = await this.resolveBookableUserIds(customerId, preferredVentorId, config.calendarMode);
    const busy = await this.findBusyEvents(
      userIds,
      slotStart,
      new Date(slotStart.getTime() + config.slotMs),
      config.slotMs,
    );
    const freeUserIds = findFreeUserIds(userIds, busy, slotStart, config.slotMs);
    const candidates = await this.resolveBookCandidates({
      preferredVentorId,
      freeUserIds,
      slotStart,
      calendarMode: config.calendarMode,
    });
    for (const userId of candidates) {
      const created = await this.tryCreateCall({ userId, sessionId, customerId, slotStart });
      if (!created) continue;
      if (existing) await this.cancelEvent(existing._id);
      await this.executeUnifyCustomerOnBook({
        sessionId,
        eventId: created._id,
        customerId,
        waId,
        profileName,
        ventorId: userId,
      });
      this.logger.log(`Lead call booked session=${String(sessionId)} user=${userId} at=${slotStart.toISOString()}`);
      return this.buildBookedResult({
        eventId: String(created._id),
        userId,
        scheduledAt: slotStart,
        customerId,
      });
    }
    return { booked: false };
  }

  /**
   * Re-resolve Customer by CO phone variants, rematch session/event.
   * Does not overwrite an existing Meta/CRM `assignedTo` with the call-slot pool user.
   */
  private async executeUnifyCustomerOnBook(input: {
    readonly sessionId: Types.ObjectId;
    readonly eventId: Types.ObjectId;
    readonly customerId: Types.ObjectId;
    readonly waId: string;
    readonly profileName?: string;
    readonly ventorId: string;
  }): Promise<Types.ObjectId> {
    const resolved = await this.leadCustomer.resolveCanonicalCustomerForSchedule({
      customerId: input.customerId,
      waId: input.waId,
      profileName: input.profileName,
    });
    if (resolved.rematched) {
      await this.eventModel
        .updateOne({ _id: input.eventId }, { $set: { customerId: resolved.customerId } })
        .exec();
      await this.sessionModel
        .updateOne({ _id: input.sessionId }, { $set: { customerId: resolved.customerId } })
        .exec();
    }
    await this.leadCustomer.assignToVentor(resolved.customerId, input.ventorId);
    return resolved.customerId;
  }

  /** Customer's existing Meta/CRM assignee, when set. */
  private async resolvePreferredBookVentorId(customerId: Types.ObjectId): Promise<string | undefined> {
    const customer = await this.leadCustomer.findById(customerId);
    const assignedTo = (customer?.assignedTo ?? '').trim();
    return assignedTo.length > 0 ? assignedTo : undefined;
  }

  /**
   * Bookable calendar owners.
   * `assignee_only`: preferred only when set; else advance-leads pool.
   * `pool_preferred`: always the full advance-leads pool (preferred is chosen at book time).
   */
  private async resolveBookableUserIds(
    customerId?: Types.ObjectId,
    preferredVentorId?: string,
    calendarMode: ResolvedSlotConfig['calendarMode'] = 'assignee_only',
  ): Promise<string[]> {
    if (calendarMode === 'pool_preferred') {
      return (await this.findAdvanceVentors()).map((ventor) => ventor.id);
    }
    const preferred =
      preferredVentorId ?? (customerId != null ? await this.resolvePreferredBookVentorId(customerId) : undefined);
    if (preferred != null) {
      return [preferred];
    }
    return (await this.findAdvanceVentors()).map((ventor) => ventor.id);
  }

  private async resolveBookCandidates(input: {
    readonly preferredVentorId?: string;
    readonly freeUserIds: readonly string[];
    readonly slotStart: Date;
    readonly calendarMode: ResolvedSlotConfig['calendarMode'];
  }): Promise<string[]> {
    const { preferredVentorId, freeUserIds, slotStart, calendarMode } = input;
    if (preferredVentorId != null && freeUserIds.includes(preferredVentorId)) {
      return [preferredVentorId];
    }
    if (calendarMode === 'pool_preferred') {
      return this.sortByDayLoad(freeUserIds, slotStart);
    }
    if (preferredVentorId != null) {
      return [];
    }
    return this.sortByDayLoad(freeUserIds, slotStart);
  }

  /** Free advance-leads users at a slot start (excluding `excludeUserId`), least loaded that day first. */
  async findFreeUserIdsAt(slotStart: Date, excludeUserId?: string): Promise<string[]> {
    const userIds = (await this.findAdvanceVentors())
      .map((ventor) => ventor.id)
      .filter((id) => id !== excludeUserId);
    const busy = await this.findBusyEvents(
      userIds,
      slotStart,
      new Date(slotStart.getTime() + CALL_SLOT_MS),
      CALL_SLOT_MS,
    );
    return this.sortByDayLoad(findFreeUserIds(userIds, busy, slotStart, CALL_SLOT_MS), slotStart);
  }

  /** Full advance-leads pool from office_back (id + contact phones). */
  async findAdvanceVentors(): Promise<VentorAssignmentCandidate[]> {
    const ventors = await this.ventorAssignment.executeFetchAdvanceLeadVentors();
    if (ventors.length === 0) {
      this.logger.warn('No assignAdvanceLeads users from office_back; no lead call slots available');
    }
    return ventors;
  }

  async findAdvanceUserIds(): Promise<string[]> {
    return (await this.findAdvanceVentors()).map((ventor) => ventor.id);
  }

  /**
   * Confirmation ventor follows customer ownership (`assignedTo`) when set;
   * otherwise the booked calendar user from the advance-leads pool.
   */
  private async buildBookedResult(input: {
    readonly eventId: string;
    readonly userId: string;
    readonly scheduledAt: Date;
    readonly customerId: Types.ObjectId;
  }): Promise<BookCallSlotResult> {
    const preferredVentorId = await this.resolvePreferredBookVentorId(input.customerId);
    const contactUserId = preferredVentorId ?? input.userId;
    const ventor = await this.resolveVentorContact(contactUserId);
    return {
      booked: true,
      eventId: input.eventId,
      userId: input.userId,
      scheduledAt: input.scheduledAt,
      ...(ventor ? { ventor } : {}),
    };
  }

  /** Advance-leads pool first, then physical candidates (for Meta-assigned ventors outside the call pool). */
  private async resolveVentorContact(ventorId: string): Promise<VentorAssignmentCandidate | undefined> {
    const advance = await this.findAdvanceVentors();
    const fromAdvance = advance.find((candidate) => candidate.id === ventorId);
    if (fromAdvance != null) {
      return fromAdvance;
    }
    const fromPhysical = await this.ventorAssignment.executeFindVentorById(ventorId);
    return fromPhysical ?? undefined;
  }

  private isBookableStart(slotStart: Date, now: Date, config: ResolvedSlotConfig): boolean {
    const isFarEnough = slotStart.getTime() >= now.getTime() + MIN_SLOT_LEAD_MINUTES * MINUTE_MS;
    const isWithinLookahead = slotStart.getTime() <= now.getTime() + this.getLookaheadDays() * DAY_MS;
    return (
      isFarEnough &&
      isWithinLookahead &&
      findCallPeriod(slotStart, {
        slotMinutes: config.slotMinutes,
        periodWindows: config.periodWindows,
      }) !== undefined &&
      isCallSlotDayOpen(slotStart, now, {
        slotMinutes: config.slotMinutes,
        periodWindows: config.periodWindows,
      })
    );
  }

  private async findBusyEvents(
    userIds: readonly string[],
    from: Date,
    to: Date,
    slotMs: number,
  ): Promise<BusyEvent[]> {
    if (userIds.length === 0) return [];
    const existingEventMs = Math.max(CALL_SLOT_MS, slotMs);
    return this.eventModel
      .find({
        userId: { $in: userIds },
        status: VentorScheduleEventStatus.Pending,
        scheduledAt: { $gt: new Date(from.getTime() - existingEventMs), $lt: to },
      })
      .select({ userId: 1, scheduledAt: 1 })
      .lean<BusyEvent[]>()
      .exec();
  }

  private findPendingSessionCall(sessionId: Types.ObjectId): Promise<(BusyEvent & { _id: Types.ObjectId }) | null> {
    return this.eventModel
      .findOne({
        leadConversationSessionId: sessionId,
        eventType: VentorScheduleEventType.Call,
        status: VentorScheduleEventStatus.Pending,
      })
      .select({ userId: 1, scheduledAt: 1 })
      .lean<BusyEvent & { _id: Types.ObjectId }>()
      .exec();
  }

  private async sortByDayLoad(userIds: readonly string[], slotStart: Date): Promise<string[]> {
    if (userIds.length <= 1) return [...userIds];
    const { dayStart, dayEnd } = buildBogotaDayBounds(slotStart);
    const rows = await this.eventModel
      .aggregate<{ _id: string; count: number }>([
        {
          $match: {
            userId: { $in: userIds },
            eventType: VentorScheduleEventType.Call,
            status: VentorScheduleEventStatus.Pending,
            scheduledAt: { $gte: dayStart, $lt: dayEnd },
          },
        },
        { $group: { _id: '$userId', count: { $sum: 1 } } },
      ])
      .exec();
    const countByUser = new Map(rows.map((row) => [row._id, row.count]));
    return [...userIds].sort((a, b) => (countByUser.get(a) ?? 0) - (countByUser.get(b) ?? 0) || a.localeCompare(b));
  }

  private async tryCreateCall(input: {
    readonly userId: string;
    readonly sessionId: Types.ObjectId;
    readonly customerId: Types.ObjectId;
    readonly slotStart: Date;
  }): Promise<VentorScheduleEventDocument | null> {
    try {
      return await this.eventModel.create({
        userId: input.userId,
        customerId: input.customerId,
        scheduledAt: input.slotStart,
        eventType: VentorScheduleEventType.Call,
        status: VentorScheduleEventStatus.Pending,
        source: VentorScheduleEventSource.LeadConversation,
        leadConversationSessionId: input.sessionId,
        note: 'Llamada agendada por el asistente IA de leads',
        callScheduledAtEncoding: 'true_utc',
      });
    } catch (err: unknown) {
      if ((err as { code?: number }).code === MONGO_DUPLICATE_KEY_CODE) return null;
      throw err;
    }
  }

  private async cancelEvent(eventId: Types.ObjectId): Promise<void> {
    await this.eventModel.updateOne({ _id: eventId }, { $set: { status: VentorScheduleEventStatus.Cancelled } }).exec();
  }

  private getLookaheadDays(): number {
    const raw = this.configService.get<number>('leadConversation.callSlotLookaheadDays', DEFAULT_CALL_SLOT_LOOKAHEAD_DAYS);
    return typeof raw === 'number' && raw > 0 ? raw : DEFAULT_CALL_SLOT_LOOKAHEAD_DAYS;
  }
}

function resolveSlotConfig(options?: LeadCallSlotOptions): ResolvedSlotConfig {
  const slotMinutes = options?.slotMinutes ?? CALL_SLOT_MINUTES;
  return {
    slotMinutes,
    slotMs: slotMinutes * MINUTE_MS,
    periodWindows: options?.periodWindows ?? CALL_PERIOD_WINDOWS,
    calendarMode: options?.calendarMode ?? 'assignee_only',
    maxOptions: options?.maxOptions ?? MAX_CALL_SLOT_OPTIONS,
  };
}

/** Users with no pending event overlapping `[start, start + slotMs)`. Existing events treated as WA length. */
function findFreeUserIds(
  userIds: readonly string[],
  busy: readonly BusyEvent[],
  start: Date,
  slotMs: number,
): string[] {
  const slotEnd = start.getTime() + slotMs;
  const existingEventMs = Math.max(CALL_SLOT_MS, slotMs);
  const busyUsers = new Set(
    busy
      .filter((event) => {
        const eventStart = new Date(event.scheduledAt).getTime();
        return eventStart < slotEnd && eventStart + existingEventMs > start.getTime();
      })
      .map((event) => event.userId),
  );
  return userIds.filter((id) => !busyUsers.has(id));
}

function buildBogotaDayBounds(instant: Date): { readonly dayStart: Date; readonly dayEnd: Date } {
  const local = new Date(instant.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);
  const localMidnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const dayStart = new Date(localMidnight - BOGOTA_UTC_OFFSET_HOURS * HOUR_MS);
  return { dayStart, dayEnd: new Date(dayStart.getTime() + DAY_MS) };
}
