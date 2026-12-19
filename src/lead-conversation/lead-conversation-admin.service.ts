import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';
import { Customer, CustomerDocument } from '../customer/schemas/customer.schema';
import { LeadAssistantSettingsService } from '../lead-assistant/lead-assistant-settings.service';
import { LeadRecoveryScheduler } from '../lead-assistant/lead-recovery.scheduler';
import type { LeadVoiceCallStatus } from '../lead-voice/types/lead-voice-call-status.type';
import { LeadVoiceOutboundScheduler } from '../lead-voice/lead-voice-outbound.scheduler';
import { LeadVoiceSessionService } from '../lead-voice/lead-voice-session.service';
import { MetaLeadFormQualificationService } from '../meta-lead-forms/meta-lead-form-qualification.service';
import { MAX_SCORE, MAX_SCORE_V2 } from './constants/lead-conversation.constants';
import type { LeadConversationStatsQueryDto } from './dto/lead-conversation-stats-query.dto';
import type { ListLeadConversationsQueryDto } from './dto/list-lead-conversations-query.dto';
import type { LeadSessionSnapshot } from './lead-conversation-session.service';
import { LeadFlowTransitionsService } from './lead-flow-transitions.service';
import { LeadMessageDispatcherService } from './lead-message-dispatcher.service';
import { LeadReminderScheduler } from './lead-reminder.scheduler';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from './schemas/lead-conversation-message.schema';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from './schemas/lead-conversation-session.schema';
import type { LeadConversationAdminListItem } from './types/lead-conversation-admin-list-item.type';
import type { LeadConversationAdminListPage } from './types/lead-conversation-admin-list-page.type';
import type { LeadConversationRestartResult } from './types/lead-conversation-restart-result.type';
import type { LeadConversationStartVoiceResult } from './types/lead-conversation-start-voice-result.type';
import type { LeadConversationStatsBucket } from './types/lead-conversation-stats-bucket.type';
import type { LeadConversationStats } from './types/lead-conversation-stats.type';
import type { LeadFlowVersion } from './types/lead-flow-version.type';
import type { LeadTemperature } from './types/lead-temperature.type';
import { buildLeadAgentSessionReset } from './utils/build-lead-agent-session-reset.util';
import { buildLeadSessionReset } from './utils/build-lead-session-reset.util';
import { escapeRegex } from './utils/escape-regex.util';
import { formatLeadContactDisplay } from './utils/format-lead-contact-display.util';
import { isInsideCustomerServiceWindow } from './utils/is-inside-customer-service-window.util';
import { isSendableLeadPhone } from './utils/lead-identity-key.util';
import { resolveDialablePhoneDigits } from '../lead-voice/utils/resolve-dialable-phone-digits.util';

/** Only treat dial as busy for this window; stale `in_progress` must not block redial. */
const VOICE_CALL_ACTIVE_TTL_MS = 3 * 60 * 1000;
const VOICE_CALL_ACTIVE_STATUSES: ReadonlySet<string> = new Set(['dialing', 'in_progress']);

const DEFAULT_PAGE_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const UNSET_TEMPERATURE_KEY = 'unset';

type AggregateBucketRow = { readonly _id: string | null; readonly count: number };
type StatsFacetResult = {
  readonly byStep: AggregateBucketRow[];
  readonly byTemperature: AggregateBucketRow[];
  readonly total: Array<{ readonly count: number }>;
};

type SessionWithTimestamps = LeadSessionSnapshot & { readonly createdAt?: Date };
type CustomerContact = Pick<Customer, 'name' | 'lastName' | 'phone' | 'whatsappUsername'> & {
  readonly _id: Types.ObjectId;
};

const toIso = (value?: Date): string | undefined => (value ? new Date(value).toISOString() : undefined);

/** Admin operations on lead qualification conversations: browse, delete and restart the flow. */
@Injectable()
export class LeadConversationAdminService {
  private readonly logger = new Logger(LeadConversationAdminService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(LeadConversationMessage.name)
    private readonly messageModel: Model<LeadConversationMessageDocument>,
    @InjectModel(Customer.name)
    private readonly customerModel: Model<CustomerDocument>,
    private readonly reminderScheduler: LeadReminderScheduler,
    private readonly transitions: LeadFlowTransitionsService,
    private readonly dispatcher: LeadMessageDispatcherService,
    private readonly recoveryScheduler: LeadRecoveryScheduler,
    private readonly settingsService: LeadAssistantSettingsService,
    private readonly leadVoiceOutboundScheduler: LeadVoiceOutboundScheduler,
    private readonly leadVoiceSessionService: LeadVoiceSessionService,
    private readonly qualificationService: MetaLeadFormQualificationService,
  ) {}

  async listSessions(query: ListLeadConversationsQueryDto): Promise<LeadConversationAdminListPage> {
    const page = query.page ?? 0;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const filter = buildListFilter(query);
    const [sessions, total] = await Promise.all([
      this.sessionModel.find(filter).sort({ updatedAt: -1 }).skip(page * limit).limit(limit).lean().exec(),
      this.sessionModel.countDocuments(filter).exec(),
    ]);
    const contacts = await this.findCustomerContacts(sessions as SessionWithTimestamps[]);
    const items = (sessions as SessionWithTimestamps[]).map((session) =>
      toListItem(session, contacts.get(String(session.customerId))),
    );
    return { items, total, page, limit };
  }

  /**
   * Aggregates sessions by step and temperature for admin charts.
   * Range is inclusive on UTC calendar days of `from` / `to` (`createdAt`).
   */
  async getSessionStats(query: LeadConversationStatsQueryDto): Promise<LeadConversationStats> {
    const { start, endExclusive } = resolveUtcDayRange(query.from, query.to);
    const [facet] = await this.sessionModel
      .aggregate<StatsFacetResult>([
        { $match: { createdAt: { $gte: start, $lt: endExclusive } } },
        {
          $facet: {
            byStep: [{ $group: { _id: '$step', count: { $sum: 1 } } }, { $sort: { count: -1 } }],
            byTemperature: [
              {
                $group: {
                  _id: { $ifNull: ['$temperature', UNSET_TEMPERATURE_KEY] },
                  count: { $sum: 1 },
                },
              },
              { $sort: { count: -1 } },
            ],
            total: [{ $count: 'count' }],
          },
        },
      ])
      .exec();
    return {
      total: facet?.total[0]?.count ?? 0,
      byStep: mapAggregateBuckets(facet?.byStep ?? []),
      byTemperature: mapAggregateBuckets(facet?.byTemperature ?? []),
    };
  }

  /** Deletes the session and its transcript; the next inbound message starts a fresh flow. */
  async deleteSession(sessionId: string): Promise<{ deleted: true }> {
    const session = await this.findSessionOrThrow(sessionId);
    await this.reminderScheduler.executeCancel(sessionId);
    await this.recoveryScheduler.executeCancel(sessionId);
    await this.clearCampaignWelcomeSent(session);
    await this.messageModel.deleteMany({ sessionId: session._id }).exec();
    await this.sessionModel.deleteOne({ _id: session._id }).exec();
    this.logger.log(`Lead conversation ${sessionId} deleted`);
    return { deleted: true };
  }

  /**
   * When the lead assistant is enabled (or the session is already V2): reset to a clean V2 conversation
   * and wait for the next customer message (no project list).
   * When the assistant is disabled: V1 reset; re-sends welcome + project list inside Meta's 24h window.
   */
  async restartSession(sessionId: string): Promise<LeadConversationRestartResult> {
    const session = await this.findSessionOrThrow(sessionId);
    await this.clearCampaignWelcomeSent(session);
    if (session.flowVersion === 'v2') return this.restartAgentSession(session);
    const settings = await this.settingsService.executeGetOrCreate();
    if (settings.enabled) return this.restartAgentSession(session);
    await this.reminderScheduler.executeCancel(sessionId);
    const canSend =
      isSendableLeadPhone(session.waId) && isInsideCustomerServiceWindow(session.lastInboundAt);
    const transition = canSend ? await this.transitions.buildAskProject(session) : undefined;
    const question = transition?.outbound[transition.outbound.length - 1];
    const now = new Date();
    const { $set, $unset } = buildLeadSessionReset(question, now);
    await this.sessionModel.updateOne({ _id: session._id }, { $set, $unset, $inc: { version: 1 } }).exec();
    if (!transition) {
      return { restarted: true, sent: false, reason: 'outside_customer_service_window' };
    }
    await this.dispatcher.executeDispatch({
      sessionId,
      customerId: String(session.customerId),
      to: session.waId,
      messages: transition.outbound,
      questionAt: now,
    });
    this.logger.log(`Lead conversation ${sessionId} restarted`);
    return { restarted: true, sent: true };
  }

  /**
   * Enqueues an immediate AI voice dial for a voice session (admin “Llamar ahora”).
   * Blocks only a fresh dialing/in_progress window; stale status can be redialed.
   */
  async startVoiceCall(sessionId: string): Promise<LeadConversationStartVoiceResult> {
    const session = await this.findSessionOrThrow(sessionId);
    if (session.flowVersion !== 'voice') {
      throw new BadRequestException('Session is not a voice lead conversation');
    }
    const voiceStatus = (session.voiceCallStatus ?? '').trim();
    if (isVoiceCallActivelyBusy(voiceStatus, session.lastVoiceCallAt)) {
      throw new BadRequestException(
        `Cannot start voice call while status is ${voiceStatus || 'unknown'}`,
      );
    }
    const customer = await this.customerModel
      .findById(session.customerId)
      .select({ phone: 1, name: 1, lastName: 1, metaLeadgenId: 1 })
      .lean()
      .exec();
    if (customer == null) {
      throw new NotFoundException('Customer not found for lead conversation');
    }
    const phoneDigits = resolveDialablePhoneDigits({
      customerPhone: customer.phone,
      sessionWaId: session.waId,
    });
    if (phoneDigits == null) {
      throw new BadRequestException('Customer has no dialable phone for voice call');
    }
    const contactName =
      [customer.name, customer.lastName].filter(Boolean).join(' ').trim() ||
      session.profileName ||
      phoneDigits;
    await this.leadVoiceSessionService.executePatchVoiceStatus({
      sessionId,
      voiceCallStatus: 'scheduled',
    });
    const leadgenId =
      (customer.metaLeadgenId ?? '').trim() ||
      (session.formId ?? '').trim() ||
      `admin-manual:${sessionId}`;
    await this.leadVoiceOutboundScheduler.executeScheduleImmediate({
      leadgenId,
      customerId: String(session.customerId),
      sessionId,
      phone: phoneDigits,
      contactName,
      trigger: 'manual',
      ...(session.formId ? { formId: session.formId } : {}),
      ...(session.projectId ? { projectId: session.projectId } : {}),
      ...(session.projectTitle ? { projectTitle: session.projectTitle } : {}),
    });
    this.logger.log(`Lead voice call queued immediately sessionId=${sessionId}`);
    return { queued: true, sessionId };
  }

  /** Clean V2 conversation that waits for the customer (no outbound; templates only work inside the 24h window). */
  private async restartAgentSession(session: LeadSessionSnapshot): Promise<LeadConversationRestartResult> {
    const sessionId = String(session._id);
    await this.reminderScheduler.executeCancel(sessionId);
    await this.recoveryScheduler.executeCancel(sessionId);
    const lastInbound = await this.messageModel
      .findOne({ sessionId: session._id, direction: 'inbound' })
      .sort({ _id: -1 })
      .select({ _id: 1 })
      .lean()
      .exec();
    const { $set, $unset } = buildLeadAgentSessionReset({
      ...(lastInbound ? { lastTurnMessageId: String(lastInbound._id) } : {}),
    });
    await this.sessionModel.updateOne({ _id: session._id }, { $set, $unset, $inc: { version: 1 } }).exec();
    this.logger.log(`Lead conversation ${sessionId} (v2) restarted; waiting for the customer`);
    return { restarted: true, sent: false, reason: 'v2_waits_for_customer' };
  }

  /** Lets the next delayed welcome or WhatsApp request send again after admin reset. */
  private async clearCampaignWelcomeSent(session: LeadSessionSnapshot): Promise<void> {
    const customer = await this.customerModel
      .findById(session.customerId)
      .select({ metaLeadgenId: 1 })
      .lean()
      .exec();
    await this.qualificationService.executeClearQualificationOutbound({
      customerId: String(session.customerId),
      leadgenId: customer?.metaLeadgenId,
    });
  }

  private async findSessionOrThrow(sessionId: string): Promise<LeadSessionSnapshot> {
    const session = (await this.sessionModel.findById(sessionId).lean().exec()) as LeadSessionSnapshot | null;
    if (!session) throw new NotFoundException('Lead conversation not found');
    return session;
  }

  private async findCustomerContacts(sessions: readonly SessionWithTimestamps[]): Promise<Map<string, CustomerContact>> {
    const ids = [...new Set(sessions.map((session) => String(session.customerId)))].map((id) => new Types.ObjectId(id));
    if (ids.length === 0) return new Map();
    const customers = (await this.customerModel
      .find({ _id: { $in: ids } }, { name: 1, lastName: 1, phone: 1, whatsappUsername: 1 })
      .lean()
      .exec()) as unknown as CustomerContact[];
    return new Map(customers.map((customer) => [String(customer._id), customer]));
  }
}

/** Inclusive UTC calendar-day range from ISO or `YYYY-MM-DD` strings. */
function resolveUtcDayRange(from: string, to: string): { start: Date; endExclusive: Date } {
  const start = toUtcDayStart(from);
  const endDay = toUtcDayStart(to);
  if (Number.isNaN(start.getTime()) || Number.isNaN(endDay.getTime()) || start.getTime() > endDay.getTime()) {
    throw new BadRequestException('Invalid date range: from must be on or before to');
  }
  return { start, endExclusive: new Date(endDay.getTime() + DAY_MS) };
}

function toUtcDayStart(isoOrDate: string): Date {
  const day = isoOrDate.slice(0, 10);
  return new Date(`${day}T00:00:00.000Z`);
}

function mapAggregateBuckets(rows: readonly AggregateBucketRow[]): LeadConversationStatsBucket[] {
  return rows.map((row) => ({
    key: row._id == null || row._id === '' ? UNSET_TEMPERATURE_KEY : String(row._id),
    count: row.count,
  }));
}

function buildListFilter(query: ListLeadConversationsQueryDto): QueryFilter<LeadConversationSessionDocument> {
  const filter: QueryFilter<LeadConversationSessionDocument> = {};
  if (query.status) filter.status = query.status;
  if (query.step) filter.step = query.step;
  if (query.flow === 'v2') filter.flowVersion = 'v2';
  if (query.flow === 'voice') filter.flowVersion = 'voice';
  if (query.flow === 'v1') filter.flowVersion = { $nin: ['v2', 'voice'] };
  if (query.search) {
    const raw = query.search.trim();
    const withoutAt = raw.replace(/^@+/u, '');
    const pattern = new RegExp(escapeRegex(raw), 'i');
    const usernamePattern = new RegExp(escapeRegex(withoutAt), 'i');
    filter.$or = [
      { waId: pattern },
      { profileName: pattern },
      { projectTitle: pattern },
      { whatsappUsername: usernamePattern },
      { metaWhatsappUserId: pattern },
    ];
  }
  if (query.projectId) {
    filter.projectId = query.projectId;
  }
  return filter;
}

function resolveFlowVersion(raw: string | undefined): LeadFlowVersion {
  if (raw === 'v2') return 'v2';
  if (raw === 'voice') return 'voice';
  return 'v1';
}

function isVoiceCallActivelyBusy(
  voiceStatus: string,
  lastVoiceCallAt: Date | undefined,
): boolean {
  if (!VOICE_CALL_ACTIVE_STATUSES.has(voiceStatus)) {
    return false;
  }
  if (lastVoiceCallAt == null) {
    return false;
  }
  const ageMs = Date.now() - new Date(lastVoiceCallAt).getTime();
  return ageMs >= 0 && ageMs < VOICE_CALL_ACTIVE_TTL_MS;
}

function toListItem(session: SessionWithTimestamps, contact?: CustomerContact): LeadConversationAdminListItem {
  const fullName = [contact?.name, contact?.lastName].filter(Boolean).join(' ').trim();
  const flowVersion = resolveFlowVersion(session.flowVersion);
  const isAgentFlow = flowVersion === 'v2';
  const whatsappUsername =
    (session.whatsappUsername ?? '').trim() || (contact?.whatsappUsername ?? '').trim() || undefined;
  const voiceCallStatus = (session.voiceCallStatus ?? '').trim() as LeadVoiceCallStatus;
  return {
    sessionId: String(session._id),
    customerId: String(session.customerId),
    customerName: fullName || session.profileName || '',
    phone: formatLeadContactDisplay({
      phone: contact?.phone,
      waId: session.waId,
      ...(whatsappUsername ? { whatsappUsername } : {}),
    }),
    ...(whatsappUsername ? { whatsappUsername } : {}),
    projectTitle: session.projectTitle,
    isAllProjects: session.isAllProjects,
    step: session.step,
    status: session.status,
    score: session.score,
    maxScore: isAgentFlow ? MAX_SCORE_V2 : MAX_SCORE,
    priority: session.priority,
    flowVersion,
    ...(flowVersion === 'voice' && voiceCallStatus.length > 0 ? { voiceCallStatus } : {}),
    ...(isAgentFlow && session.temperature ? { temperature: session.temperature as LeadTemperature } : {}),
    ...(isAgentFlow && session.leadProfile?.stage ? { stage: session.leadProfile.stage } : {}),
    lastInboundAt: toIso(session.lastInboundAt),
    startedAt: toIso(session.createdAt),
  };
}
