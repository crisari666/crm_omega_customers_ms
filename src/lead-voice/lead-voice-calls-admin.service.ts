import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Customer, CustomerDocument } from '../customer/schemas/customer.schema';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from '../lead-conversation/schemas/lead-conversation-message.schema';
import { escapeRegex } from '../lead-conversation/utils/escape-regex.util';
import type { LeadVoiceCallsQueryDto } from './dto/lead-voice-calls-query.dto';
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
import { buildLeadVoiceCallsMatch } from './utils/build-lead-voice-calls-match.util';

const DEFAULT_PAGE_SIZE = 20;
const MAX_SEARCH_CUSTOMERS = 200;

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
  readonly attempts: Array<{
    readonly callId: Types.ObjectId;
    readonly attempt: number;
    readonly status: LeadVoiceCallStatus;
    readonly trigger?: LeadVoiceCallAttempt['trigger'];
    readonly startedAt: Date;
    readonly durationSeconds?: number;
    readonly hasTranscript?: boolean;
  }>;
};
type GroupFacet = { readonly items: GroupRow[]; readonly total: Array<{ readonly count: number }> };
type SummaryFacet = {
  readonly byStatus: Array<{ readonly _id: LeadVoiceCallStatus; readonly count: number }>;
  readonly totals: Array<{ readonly totalCalls: number; readonly avgDuration: number | null }>;
  readonly leads: Array<{ readonly count: number }>;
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
    const labels = await this.findCustomerLabels(rows.map((row) => row.customerId));
    return { items: (rows as CallRow[]).map((row) => toCallItem(row, labels)), total, page, limit };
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
            attempts: {
              $push: {
                callId: '$_id',
                attempt: '$attempt',
                status: '$status',
                trigger: '$trigger',
                startedAt: '$startedAt',
                durationSeconds: '$durationSeconds',
                hasTranscript: '$hasTranscript',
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
    const labels = await this.findCustomerLabels(rows.map((row) => row.customerId));
    return { items: rows.map((row) => toLeadGroup(row, labels)), total: facet?.total[0]?.count ?? 0, page, limit };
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
          },
        },
      ])
      .exec();
    return {
      totalCalls: facet?.totals[0]?.totalCalls ?? 0,
      uniqueLeads: facet?.leads[0]?.count ?? 0,
      avgDurationSeconds: Math.round(facet?.totals[0]?.avgDuration ?? 0),
      byStatus: (facet?.byStatus ?? []).map((row) => ({ key: row._id, count: row.count })),
    };
  }

  /** One call plus every attempt of the same lead. */
  async getCallDetail(callId: string): Promise<LeadVoiceCallDetail> {
    const row = (await this.callModel.findById(callId).lean().exec()) as CallRow | null;
    if (row == null) throw new NotFoundException('Voice call not found');
    const [labels, siblings] = await Promise.all([
      this.findCustomerLabels([row.customerId]),
      this.callModel.find({ sessionId: row.sessionId }).sort({ startedAt: 1 }).lean().exec(),
    ]);
    return {
      call: toCallItem(row, labels),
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
  };
}

function toCallItem(row: CallRow, labels: Map<string, CustomerLabel>): LeadVoiceCallItem {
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
    events: (row.events ?? []).map((event) => ({ status: event.status, at: new Date(event.at).toISOString() })),
  };
}

function toLeadGroup(row: GroupRow, labels: Map<string, CustomerLabel>): LeadVoiceCallLeadGroup {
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
    attempts: row.attempts.map((attempt) => ({
      callId: String(attempt.callId),
      attempt: attempt.attempt,
      status: attempt.status,
      trigger: attempt.trigger ?? 'auto',
      startedAt: new Date(attempt.startedAt).toISOString(),
      ...(attempt.durationSeconds != null ? { durationSeconds: attempt.durationSeconds } : {}),
      hasTranscript: attempt.hasTranscript === true,
    })),
  };
}
