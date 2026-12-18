import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Customer, CustomerDocument } from '../customer/schemas/customer.schema';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from '../lead-conversation/schemas/lead-conversation-message.schema';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { escapeRegex } from '../lead-conversation/utils/escape-regex.util';
import { LeadVoiceCallAnalysisService } from './analysis/lead-voice-call-analysis.service';
import { resolveLeadVoiceInterestLevel } from './analysis/utils/resolve-lead-voice-interest-level.util';
import type { LeadVoiceCallsQueryDto } from './dto/lead-voice-calls-query.dto';
import { LeadVoiceCallRecordService } from './lead-voice-call-record.service';
import type { LeadVoiceAnalyzePendingResult } from './types/lead-voice-analyze-pending-result.type';
import type { LeadVoiceConnectionQuality } from './types/lead-voice-connection-quality.type';
import type { LeadVoiceInterestLevel } from './types/lead-voice-interest-level.type';
import { LeadVoiceCall, LeadVoiceCallDocument } from './schemas/lead-voice-call.schema';
import type { LeadVoiceCallAttempt } from './types/lead-voice-call-attempt.type';
import type { LeadVoiceCallDetail } from './types/lead-voice-call-detail.type';
import type { LeadVoiceCallGroupsPage } from './types/lead-voice-call-groups-page.type';
import type { LeadVoiceCallItem } from './types/lead-voice-call-item.type';
import type { LeadVoiceCallLeadGroup } from './types/lead-voice-call-lead-group.type';
import type { LeadVoiceCallStatus } from './types/lead-voice-call-status.type';
import type { LeadVoiceCallTranscript } from './types/lead-voice-call-transcript.type';
import type { LeadVoiceCallsPage } from './types/lead-voice-calls-page.type';
import type { LeadVoiceCallsSummary } from './types/lead-voice-calls-summary.type';
import type { LeadVoiceSessionDrawer } from './types/lead-voice-session-drawer.type';
import { buildLeadVoiceCallsMatch } from './utils/build-lead-voice-calls-match.util';

const DEFAULT_PAGE_SIZE = 20;
const MAX_SEARCH_CUSTOMERS = 200;
const MAX_ANALYZE_PENDING = 100;

type CallRow = LeadVoiceCall & { readonly _id: Types.ObjectId };
type CustomerLabel = { readonly name: string; readonly phone: string };
type GroupRow = {
  readonly _id: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly phone?: string;
  readonly projectTitle?: string;
  readonly attemptCount: number;
  readonly latestStatus: LeadVoiceCallStatus;
  readonly firstCallAt: Date;
  readonly lastCallAt: Date;
  readonly totalDuration: number;
  readonly statuses: LeadVoiceCallStatus[];
  readonly maxInterestScore?: number | null;
  readonly maxFlowScore?: number | null;
  readonly projectQuestionCount?: number | null;
  readonly attempts: Array<{
    readonly callId: Types.ObjectId;
    readonly attempt: number;
    readonly status: LeadVoiceCallStatus;
    readonly trigger?: LeadVoiceCallAttempt['trigger'];
    readonly startedAt: Date;
    readonly durationSeconds?: number;
    readonly hasTranscript?: boolean;
    readonly connection?: LeadVoiceConnectionQuality | null;
    readonly interestLevel?: LeadVoiceInterestLevel | null;
    readonly flowScore?: number | null;
  }>;
};
type GroupFacet = { readonly items: GroupRow[]; readonly total: Array<{ readonly count: number }> };
type SummaryFacet = {
  readonly byStatus: Array<{ readonly _id: LeadVoiceCallStatus; readonly count: number }>;
  readonly totals: Array<{ readonly totalCalls: number; readonly avgDuration: number | null }>;
  readonly leads: Array<{ readonly count: number }>;
  readonly analysis: Array<{
    readonly analyzed: number;
    readonly avgFlow: number | null;
    readonly avgInterest: number | null;
    readonly withQuestions: number;
    readonly poorConnection: number;
  }>;
  readonly byInterest: Array<{ readonly _id: LeadVoiceInterestLevel; readonly count: number }>;
};

const toIso = (value?: Date): string | undefined => (value ? new Date(value).toISOString() : undefined);

/** Read side of the "Llamadas leads AI" audit view (JWT via `/admin/customer`). */
@Injectable()
export class LeadVoiceCallsAdminService {
  constructor(
    @InjectModel(LeadVoiceCall.name)
    private readonly callModel: Model<LeadVoiceCallDocument>,
    @InjectModel(LeadConversationMessage.name)
    private readonly messageModel: Model<LeadConversationMessageDocument>,
    @InjectModel(Customer.name)
    private readonly customerModel: Model<CustomerDocument>,
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    private readonly analysisService: LeadVoiceCallAnalysisService,
    private readonly callRecordService: LeadVoiceCallRecordService,
  ) {}

  /** Flat list: one row per call attempt, newest first. */
  async listCalls(query: LeadVoiceCallsQueryDto): Promise<LeadVoiceCallsPage> {
    assertValidRange(query);
    const page = query.page ?? 0;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const match = buildLeadVoiceCallsMatch({ query, searchCustomerIds: await this.findSearchCustomerIds(query) });
    const [rows, total] = await Promise.all([
      this.callModel.find(match).sort({ startedAt: -1 }).skip(page * limit).limit(limit).lean().exec(),
      this.callModel.countDocuments(match).exec(),
    ]);
    const typedRows = rows as CallRow[];
    const [labels, whatsappSessions] = await Promise.all([
      this.findCustomerLabels(typedRows.map((row) => row.customerId)),
      this.findSessionsWithWhatsapp(typedRows.map((row) => row.sessionId)),
    ]);
    return {
      items: typedRows.map((row) => toCallItem(row, labels, whatsappSessions.has(String(row.sessionId)))),
      total,
      page,
      limit,
    };
  }

  /** One row per lead with its attempts inside the range, most recently called first. */
  async listCallsGroupedByLead(query: LeadVoiceCallsQueryDto): Promise<LeadVoiceCallGroupsPage> {
    assertValidRange(query);
    const page = query.page ?? 0;
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const match = buildLeadVoiceCallsMatch({
      query,
      searchCustomerIds: await this.findSearchCustomerIds(query),
      ignoreStatus: true,
    });
    const [facet] = await this.callModel
      .aggregate<GroupFacet>([
        { $match: match },
        { $sort: { startedAt: 1 } },
        {
          $group: {
            _id: '$sessionId',
            customerId: { $first: '$customerId' },
            phone: { $last: '$phone' },
            projectTitle: { $last: '$projectTitle' },
            attemptCount: { $sum: 1 },
            latestStatus: { $last: '$status' },
            firstCallAt: { $first: '$startedAt' },
            lastCallAt: { $last: '$startedAt' },
            totalDuration: { $sum: { $ifNull: ['$durationSeconds', 0] } },
            statuses: { $addToSet: '$status' },
            maxInterestScore: { $max: '$analysis.interestScore' },
            maxFlowScore: { $max: '$analysis.flowScore' },
            projectQuestionCount: { $sum: { $ifNull: ['$analysis.projectQuestionCount', 0] } },
            attempts: {
              $push: {
                callId: '$_id',
                attempt: '$attempt',
                status: '$status',
                trigger: '$trigger',
                startedAt: '$startedAt',
                durationSeconds: '$durationSeconds',
                hasTranscript: '$hasTranscript',
                connection: '$analysis.connection',
                interestLevel: '$analysis.interestLevel',
                flowScore: '$analysis.flowScore',
              },
            },
          },
        },
        ...(query.status != null ? [{ $match: { statuses: query.status } }] : []),
        { $sort: { lastCallAt: -1 } },
        {
          $facet: {
            items: [{ $skip: page * limit }, { $limit: limit }],
            total: [{ $count: 'count' }],
          },
        },
      ])
      .exec();
    const rows = facet?.items ?? [];
    const [labels, whatsappSessions] = await Promise.all([
      this.findCustomerLabels(rows.map((row) => row.customerId)),
      this.findSessionsWithWhatsapp(rows.map((row) => row._id)),
    ]);
    return {
      items: rows.map((row) => toLeadGroup(row, labels, whatsappSessions.has(String(row._id)))),
      total: facet?.total[0]?.count ?? 0,
      page,
      limit,
    };
  }

  /** Totals, distinct leads, average duration and status distribution of the range. */
  async getSummary(query: LeadVoiceCallsQueryDto): Promise<LeadVoiceCallsSummary> {
    assertValidRange(query);
    const match = buildLeadVoiceCallsMatch({
      query,
      searchCustomerIds: await this.findSearchCustomerIds(query),
      ignoreStatus: true,
    });
    const [facet] = await this.callModel
      .aggregate<SummaryFacet>([
        { $match: match },
        {
          $facet: {
            byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }, { $sort: { count: -1 } }],
            totals: [
              {
                $group: {
                  _id: null,
                  totalCalls: { $sum: 1 },
                  avgDuration: { $avg: '$durationSeconds' },
                },
              },
            ],
            leads: [{ $group: { _id: '$sessionId' } }, { $count: 'count' }],
            analysis: [
              { $match: { 'analysis.interestScore': { $exists: true } } },
              {
                $group: {
                  _id: null,
                  analyzed: { $sum: 1 },
                  avgFlow: { $avg: '$analysis.flowScore' },
                  avgInterest: { $avg: '$analysis.interestScore' },
                  withQuestions: { $sum: { $cond: [{ $gt: ['$analysis.projectQuestionCount', 0] }, 1, 0] } },
                  poorConnection: { $sum: { $cond: [{ $in: ['$analysis.connection', ['poor', 'none']] }, 1, 0] } },
                },
              },
            ],
            byInterest: [
              { $match: { 'analysis.interestLevel': { $exists: true } } },
              { $group: { _id: '$analysis.interestLevel', count: { $sum: 1 } } },
            ],
          },
        },
      ])
      .exec();
    return {
      totalCalls: facet?.totals[0]?.totalCalls ?? 0,
      uniqueLeads: facet?.leads[0]?.count ?? 0,
      avgDurationSeconds: Math.round(facet?.totals[0]?.avgDuration ?? 0),
      byStatus: (facet?.byStatus ?? []).map((row) => ({ key: row._id, count: row.count })),
      analyzedCalls: facet?.analysis[0]?.analyzed ?? 0,
      avgFlowScore: Math.round(facet?.analysis[0]?.avgFlow ?? 0),
      avgInterestScore: Math.round(facet?.analysis[0]?.avgInterest ?? 0),
      callsWithProjectQuestions: facet?.analysis[0]?.withQuestions ?? 0,
      poorConnectionCalls: facet?.analysis[0]?.poorConnection ?? 0,
      byInterest: (facet?.byInterest ?? []).map((row) => ({ key: row._id, count: row.count })),
    };
  }

  /** Back-fill: analyzes the newest calls with a transcript and no analysis (never re-dials). */
  async executeAnalyzePending(limit: number): Promise<LeadVoiceAnalyzePendingResult> {
    const size = Math.max(1, Math.min(MAX_ANALYZE_PENDING, Math.trunc(limit)));
    const pending = await this.callModel
      .find({ hasTranscript: true, analysis: { $exists: false } })
      .sort({ startedAt: -1 })
      .limit(size)
      .select({ _id: 1 })
      .lean()
      .exec();
    let analyzed = 0;
    for (const call of pending) {
      const result = await this.analysisService.executeAnalyzeCall({ callId: call._id, source: 'manual' });
      if (result != null) analyzed += 1;
    }
    return { processed: pending.length, analyzed, failed: pending.length - analyzed };
  }

  /** Re-runs the AI analysis of one call (never triggers a re-dial) and returns the refreshed detail. */
  async executeAnalyzeCall(callId: string): Promise<LeadVoiceCallDetail> {
    const exists = await this.callModel.exists({ _id: new Types.ObjectId(callId) }).exec();
    if (exists == null) throw new NotFoundException('Voice call not found');
    await this.analysisService.executeAnalyzeCall({ callId: new Types.ObjectId(callId), source: 'manual' });
    return this.getCallDetail(callId);
  }

  /**
   * Identity + latest dial for opening the WhatsApp/VoIP drawer from a lead session
   * (leads inbox). Does not depend on the audit date range.
   */
  async getSessionDrawer(sessionId: string): Promise<LeadVoiceSessionDrawer> {
    const session = await this.sessionModel
      .findById(sessionId)
      .select({ customerId: 1, waId: 1 })
      .lean()
      .exec();
    if (session == null) throw new NotFoundException('Lead session not found');
    const sessionObjectId = new Types.ObjectId(sessionId);
    const [labels, latestCallId, whatsappSessions] = await Promise.all([
      this.findCustomerLabels([session.customerId]),
      this.callRecordService.findLatestCallId(sessionId),
      this.findSessionsWithWhatsapp([sessionObjectId]),
    ]);
    const label = labels.get(String(session.customerId));
    const waId = (session.waId ?? '').trim();
    return {
      sessionId,
      latestCallId: latestCallId != null ? String(latestCallId) : null,
      customerName: label?.name ?? '',
      phone: label?.phone || waId,
      hasWhatsappConversation: whatsappSessions.has(sessionId),
    };
  }

  /** One call plus every attempt of the same lead. */
  async getCallDetail(callId: string): Promise<LeadVoiceCallDetail> {
    const row = (await this.callModel.findById(callId).lean().exec()) as CallRow | null;
    if (row == null) throw new NotFoundException('Voice call not found');
    const [labels, siblings, whatsappSessions] = await Promise.all([
      this.findCustomerLabels([row.customerId]),
      this.callModel.find({ sessionId: row.sessionId }).sort({ startedAt: 1 }).lean().exec(),
      this.findSessionsWithWhatsapp([row.sessionId]),
    ]);
    return {
      call: toCallItem(row, labels, whatsappSessions.has(String(row.sessionId))),
      attempts: (siblings as CallRow[]).map(toAttempt),
    };
  }

  /** Transcript lines stamped with this call (`voiceCallId`). */
  async getCallTranscript(callId: string): Promise<LeadVoiceCallTranscript> {
    const exists = await this.callModel.exists({ _id: new Types.ObjectId(callId) }).exec();
    if (exists == null) throw new NotFoundException('Voice call not found');
    const rows = await this.messageModel
      .find({ voiceCallId: new Types.ObjectId(callId), kind: 'voice_transcript' })
      .sort({ timestamp: 1, _id: 1 })
      .lean()
      .exec();
    return {
      items: rows.map((row) => ({
        id: String(row._id),
        direction: row.direction === 'inbound' ? 'inbound' : 'outbound',
        body: row.body ?? '',
        timestamp: new Date(row.timestamp).toISOString(),
      })),
    };
  }

  private async findSearchCustomerIds(query: LeadVoiceCallsQueryDto): Promise<Types.ObjectId[]> {
    if (!query.search) return [];
    const pattern = new RegExp(escapeRegex(query.search), 'i');
    const customers = await this.customerModel
      .find({ $or: [{ name: pattern }, { lastName: pattern }, { phone: pattern }] })
      .select({ _id: 1 })
      .limit(MAX_SEARCH_CUSTOMERS)
      .lean()
      .exec();
    return customers.map((customer) => customer._id as Types.ObjectId);
  }

  private async findCustomerLabels(ids: readonly Types.ObjectId[]): Promise<Map<string, CustomerLabel>> {
    const uniqueIds = [...new Set(ids.map(String))].map((id) => new Types.ObjectId(id));
    if (uniqueIds.length === 0) return new Map();
    const customers = await this.customerModel
      .find({ _id: { $in: uniqueIds } })
      .select({ name: 1, lastName: 1, phone: 1 })
      .lean()
      .exec();
    return new Map(
      customers.map((customer) => [
        String(customer._id),
        {
          name: [customer.name, customer.lastName].filter(Boolean).join(' ').trim(),
          phone: (customer.phone ?? '').trim(),
        },
      ]),
    );
  }

  /**
   * Session ids that already have at least one non-voice WhatsApp message
   * (booking template, V2 hand-off, inbound, etc.).
   */
  private async findSessionsWithWhatsapp(sessionIds: readonly Types.ObjectId[]): Promise<Set<string>> {
    const uniqueIds = [...new Set(sessionIds.map(String))].map((id) => new Types.ObjectId(id));
    if (uniqueIds.length === 0) return new Set();
    const rows = await this.messageModel
      .distinct('sessionId', { sessionId: { $in: uniqueIds }, kind: { $ne: 'voice_transcript' } })
      .exec();
    return new Set(rows.map((id) => String(id)));
  }
}

function assertValidRange(query: LeadVoiceCallsQueryDto): void {
  const from = new Date(query.from).getTime();
  const to = new Date(query.to).getTime();
  if (Number.isNaN(from) || Number.isNaN(to) || from > to) {
    throw new BadRequestException('Invalid date range: from must be on or before to');
  }
}

function toAttempt(row: CallRow): LeadVoiceCallAttempt {
  return {
    callId: String(row._id),
    attempt: row.attempt,
    status: row.status,
    trigger: row.trigger ?? 'auto',
    startedAt: new Date(row.startedAt).toISOString(),
    ...(row.durationSeconds != null ? { durationSeconds: row.durationSeconds } : {}),
    hasTranscript: row.hasTranscript === true,
    ...(row.analysis
      ? {
          connection: row.analysis.connection,
          interestLevel: row.analysis.interestLevel,
          flowScore: row.analysis.flowScore,
        }
      : {}),
  };
}

function toCallItem(
  row: CallRow,
  labels: Map<string, CustomerLabel>,
  hasWhatsappConversation: boolean,
): LeadVoiceCallItem {
  const label = labels.get(String(row.customerId));
  const endedAt = toIso(row.endedAt);
  const scheduledAt = toIso(row.scheduledAt);
  return {
    callId: String(row._id),
    sessionId: String(row.sessionId),
    customerId: String(row.customerId),
    customerName: label?.name ?? '',
    phone: row.phone || label?.phone || '',
    ...(row.projectTitle ? { projectTitle: row.projectTitle } : {}),
    attempt: row.attempt,
    trigger: row.trigger ?? 'auto',
    status: row.status,
    ...(row.fromNumber ? { fromNumber: row.fromNumber } : {}),
    ...(row.callSid ? { callSid: row.callSid } : {}),
    startedAt: new Date(row.startedAt).toISOString(),
    ...(endedAt ? { endedAt } : {}),
    ...(row.durationSeconds != null ? { durationSeconds: row.durationSeconds } : {}),
    ...(scheduledAt ? { scheduledAt } : {}),
    ...(row.advisorName ? { advisorName: row.advisorName } : {}),
    ...(row.failureReason ? { failureReason: row.failureReason } : {}),
    hasTranscript: row.hasTranscript === true,
    hasWhatsappConversation,
    ...(row.analysis ? { analysis: row.analysis } : {}),
    ...(row.analysisError ? { analysisError: row.analysisError } : {}),
    events: (row.events ?? []).map((event) => ({ status: event.status, at: new Date(event.at).toISOString() })),
  };
}

function toLeadGroup(
  row: GroupRow,
  labels: Map<string, CustomerLabel>,
  hasWhatsappConversation: boolean,
): LeadVoiceCallLeadGroup {
  const label = labels.get(String(row.customerId));
  return {
    sessionId: String(row._id),
    customerId: String(row.customerId),
    customerName: label?.name ?? '',
    phone: row.phone || label?.phone || '',
    ...(row.projectTitle ? { projectTitle: row.projectTitle } : {}),
    attemptCount: row.attemptCount,
    latestStatus: row.latestStatus,
    isBooked: row.statuses.includes('booked'),
    firstCallAt: new Date(row.firstCallAt).toISOString(),
    lastCallAt: new Date(row.lastCallAt).toISOString(),
    totalDurationSeconds: row.totalDuration,
    ...(row.maxInterestScore != null
      ? { interestScore: row.maxInterestScore, interestLevel: resolveLeadVoiceInterestLevel(row.maxInterestScore) }
      : {}),
    ...(row.maxFlowScore != null ? { flowScore: row.maxFlowScore } : {}),
    projectQuestionCount: row.projectQuestionCount ?? 0,
    hasWhatsappConversation,
    attempts: row.attempts.map((attempt) => ({
      callId: String(attempt.callId),
      attempt: attempt.attempt,
      status: attempt.status,
      trigger: attempt.trigger ?? 'auto',
      startedAt: new Date(attempt.startedAt).toISOString(),
      ...(attempt.durationSeconds != null ? { durationSeconds: attempt.durationSeconds } : {}),
      hasTranscript: attempt.hasTranscript === true,
      ...(attempt.connection != null ? { connection: attempt.connection } : {}),
      ...(attempt.interestLevel != null ? { interestLevel: attempt.interestLevel } : {}),
      ...(attempt.flowScore != null ? { flowScore: attempt.flowScore } : {}),
    })),
  };
}
