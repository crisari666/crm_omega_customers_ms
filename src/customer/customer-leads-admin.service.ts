import { BadRequestException, Inject, Injectable, Logger, NotFoundException, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';
import { LeadConversationAdminService } from '../lead-conversation/lead-conversation-admin.service';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import {
  VentorScheduleEvent,
  VentorScheduleEventDocument,
  VentorScheduleEventStatus,
  VentorScheduleEventType,
} from '../ventor-schedule/schemas/ventor-schedule-event.schema';
import { MAX_SCORE, MAX_SCORE_V2 } from '../lead-conversation/constants/lead-conversation.constants';
import { LeadVoiceSessionService } from '../lead-voice/lead-voice-session.service';
import { CustomerService } from './customer.service';
import { CustomerVentorAssignmentService } from './customer-ventor-assignment.service';
import { formatOfficeUserDisplayName } from './utils/format-office-user-display-name.util';
import type { ConvertAdminLeadDto } from './dto/convert-admin-lead.dto';
import type { ListAdminLeadsQueryDto } from './dto/list-admin-leads.query.dto';
import {
  MetaLeadCampaign,
  MetaLeadCampaignDocument,
} from './schemas/meta-lead-campaign.schema';
import { Customer, CustomerDocument } from './schemas/customer.schema';
import type { CustomerLeadSource } from './types/customer-lead-source.type';
import type { CustomerLifecycleStatus } from './types/customer-lifecycle-status.type';
import { formatLeadContactDisplay } from '../lead-conversation/utils/format-lead-contact-display.util';
import type {
  AdminLeadListItem,
  AdminLeadListPage,
  AdminLeadScheduledCall,
} from './types/admin-lead-list-item.type';
import type { AdminLeadStartVoiceResult } from './types/admin-lead-start-voice-result.type';

const DEFAULT_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

const LEAD_INGRESS_ACTORS = [
  'meta-leadgen-ingest',
  'lead-conversation-bot',
  'meta-gateway-ingest',
] as const;

const CREATED_BY_TO_SOURCE: Readonly<Record<string, CustomerLeadSource>> = {
  'meta-leadgen-ingest': 'meta_form',
  'lead-conversation-bot': 'whatsapp_lead_conversation',
  'meta-gateway-ingest': 'whatsapp_inbound',
};

type SessionLean = {
  readonly _id: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly status: string;
  readonly score?: number;
  readonly priority?: number;
  readonly step?: string;
  readonly flowVersion?: string;
  readonly voiceCallStatus?: string;
  readonly temperature?: string;
  readonly lastInboundAt?: Date;
};

type ScheduleLean = {
  readonly _id: Types.ObjectId;
  readonly customerId: Types.ObjectId;
  readonly scheduledAt: Date;
  readonly status: string;
  readonly userId?: string;
  readonly note?: string;
};

type CustomerLeadLean = {
  readonly _id: Types.ObjectId;
  readonly name?: string;
  readonly lastName?: string;
  readonly phone: string;
  readonly whatsappUsername?: string;
  readonly metaWhatsappUserId?: string;
  readonly lifecycleStatus?: CustomerLifecycleStatus;
  readonly leadSources?: CustomerLeadSource[];
  readonly assignedTo?: string;
  readonly metaLeadgenId?: string;
  readonly createdAt?: Date;
  readonly isProspect?: boolean;
  readonly interestedProjects?: readonly { readonly projectId?: string }[];
};

type CampaignFormLean = {
  readonly leadgenId?: string;
  readonly customerId?: Types.ObjectId;
  readonly formId?: string;
  readonly graphFormId?: string;
  readonly graphFormName?: string;
};

type LeadFormMeta = {
  readonly metaFormId?: string;
  readonly metaFormName?: string;
};

/**
 * Admin inbox for Customer rows with lead lifecycle / source tags.
 */
@Injectable()
export class CustomerLeadsAdminService {
  private readonly logger = new Logger(CustomerLeadsAdminService.name);

  constructor(
    @InjectModel(Customer.name) private readonly customerModel: Model<CustomerDocument>,
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(VentorScheduleEvent.name)
    private readonly scheduleModel: Model<VentorScheduleEventDocument>,
    @InjectModel(MetaLeadCampaign.name)
    private readonly metaLeadCampaignModel: Model<MetaLeadCampaignDocument>,
    private readonly customerService: CustomerService,
    private readonly ventorAssignment: CustomerVentorAssignmentService,
    private readonly leadVoiceSessionService: LeadVoiceSessionService,
    @Inject(forwardRef(() => LeadConversationAdminService))
    private readonly leadConversationAdminService: LeadConversationAdminService,
  ) {}

  async listLeads(query: ListAdminLeadsQueryDto): Promise<AdminLeadListPage> {
    const page = query.page ?? 0;
    const limit = query.limit ?? DEFAULT_LIMIT;
    const filter = await this.buildFilter(query);
    const [rows, total] = await Promise.all([
      this.customerModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(page * limit)
        .limit(limit)
        .lean<CustomerLeadLean[]>()
        .exec(),
      this.customerModel.countDocuments(filter).exec(),
    ]);
    const customerIds = rows.map((row) => row._id);
    const [sessions, schedules, formByCustomerId] = await Promise.all([
      this.findLatestSessions(customerIds),
      this.findNextScheduledCalls(customerIds),
      this.findFormMetaForCustomers(rows),
    ]);
    const items = rows.map((row) =>
      this.toItem(
        row,
        sessions.get(String(row._id)),
        schedules.get(String(row._id)),
        formByCustomerId.get(String(row._id)),
      ),
    );
    return { items, total, page, limit };
  }

  /**
   * Inbox “Llamar ahora”: ensure a voice session exists (adopt/upgrade), then enqueue dial.
   */
  async startVoiceCallForCustomer(customerId: string): Promise<AdminLeadStartVoiceResult> {
    if (!Types.ObjectId.isValid(customerId)) {
      throw new NotFoundException('Lead not found');
    }
    const customer = await this.customerModel
      .findById(customerId)
      .select({ phone: 1, name: 1, lastName: 1, metaLeadgenId: 1 })
      .lean()
      .exec();
    if (customer == null) {
      throw new NotFoundException('Lead not found');
    }
    const phoneDigits = (customer.phone ?? '').replace(/\D/g, '');
    if (phoneDigits.length < 7) {
      throw new BadRequestException('Customer has no dialable phone for voice call');
    }
    const contactName =
      [customer.name, customer.lastName].filter(Boolean).join(' ').trim() || phoneDigits;
    const existingVoice = await this.sessionModel
      .findOne({ customerId: new Types.ObjectId(customerId), flowVersion: 'voice' })
      .sort({ updatedAt: -1 })
      .select({ _id: 1 })
      .lean()
      .exec();
    let sessionId = existingVoice != null ? String(existingVoice._id) : '';
    let createdSession = false;
    if (sessionId.length === 0) {
      const campaign = await this.metaLeadCampaignModel
        .findOne({ customerId: new Types.ObjectId(customerId) })
        .sort({ createdAt: -1 })
        .select({ leadgenId: 1, formId: 1, graphFormId: 1 })
        .lean()
        .exec();
      const leadgenId =
        (customer.metaLeadgenId ?? '').trim() ||
        (campaign?.leadgenId ?? '').trim() ||
        `admin-manual:${customerId}`;
      const formId =
        (campaign?.formId ?? '').trim() || (campaign?.graphFormId ?? '').trim() || leadgenId;
      const adopted = await this.leadVoiceSessionService.executeAdopt({
        customerId,
        phone: phoneDigits,
        contactName,
        formId,
        leadgenId,
      });
      if (adopted == null) {
        throw new BadRequestException('Voice session could not be created');
      }
      sessionId = adopted.sessionId;
      createdSession = true;
    }
    await this.leadConversationAdminService.startVoiceCall(sessionId);
    this.logger.log(
      `Inbox voice call queued customerId=${customerId} sessionId=${sessionId} createdSession=${createdSession}`,
    );
    return { queued: true, sessionId, createdSession };
  }

  async convertLead(
    customerId: string,
    body: ConvertAdminLeadDto,
    actorUserId: string,
  ): Promise<AdminLeadListItem> {
    if (!Types.ObjectId.isValid(customerId)) {
      throw new NotFoundException('Lead not found');
    }
    const customer = await this.customerModel.findById(customerId).exec();
    if (!customer) {
      throw new NotFoundException('Lead not found');
    }
    if (customer.lifecycleStatus === 'customer') {
      throw new BadRequestException('Already converted to customer');
    }
    customer.lifecycleStatus = 'customer';
    customer.isProspect = false;
    if (!customer.leadSources?.length) {
      const inferredSource = CREATED_BY_TO_SOURCE[customer.createdBy ?? ''];
      if (inferredSource) {
        customer.leadSources = [inferredSource];
      }
    }
    customer.$locals['__auditActorUserId'] = actorUserId;
    await customer.save();
    if (body.assignToUserId?.trim()) {
      await this.customerService.assignCustomerAssignee(
        customerId,
        { assignedTo: body.assignToUserId.trim() },
        actorUserId,
      );
    }
    this.logger.log(`Converted lead ${customerId} to customer by ${actorUserId}`);
    const refreshed = await this.customerModel.findById(customerId).lean<CustomerLeadLean>().exec();
    if (!refreshed) {
      throw new NotFoundException('Lead not found');
    }
    const [sessions, schedules] = await Promise.all([
      this.findLatestSessions([refreshed._id]),
      this.findNextScheduledCalls([refreshed._id]),
    ]);
    const formByCustomerId = await this.findFormMetaForCustomers([refreshed]);
    return this.toItem(
      refreshed,
      sessions.get(String(refreshed._id)),
      schedules.get(String(refreshed._id)),
      formByCustomerId.get(String(refreshed._id)),
    );
  }

  private async buildFilter(
    query: ListAdminLeadsQueryDto,
  ): Promise<QueryFilter<CustomerDocument>> {
    const filter: QueryFilter<CustomerDocument> = {};
    if (query.lifecycleStatus) {
      filter.lifecycleStatus = query.lifecycleStatus;
    } else {
      // Default inbox: open leads, any row with source tags, Meta/WA ingress creators (incl. converted), legacy prospects
      filter.$or = [
        { lifecycleStatus: 'lead' },
        { 'leadSources.0': { $exists: true } },
        { createdBy: { $in: [...LEAD_INGRESS_ACTORS] } },
        { lifecycleStatus: { $exists: false }, isProspect: true },
      ];
    }
    if (query.source) {
      filter.leadSources = query.source;
    }
    if (query.assignedTo?.trim()) {
      filter.assignedTo = query.assignedTo.trim();
    }
    if (query.search?.trim()) {
      const q = query.search.trim();
      const withoutAt = q.replace(/^@+/u, '');
      const searchOr = [
        { phone: { $regex: escapeRegex(q), $options: 'i' } },
        { name: { $regex: escapeRegex(q), $options: 'i' } },
        { lastName: { $regex: escapeRegex(q), $options: 'i' } },
        { whatsappUsername: { $regex: escapeRegex(withoutAt), $options: 'i' } },
        { metaWhatsappUserId: { $regex: escapeRegex(q), $options: 'i' } },
      ];
      filter.$and = [...(filter.$and ?? []), { $or: searchOr }];
    }
    if (query.from || query.to) {
      const createdAt: { $gte?: Date; $lt?: Date } = {};
      if (query.from) {
        createdAt.$gte = new Date(`${query.from}T00:00:00.000Z`);
      }
      if (query.to) {
        createdAt.$lt = new Date(new Date(`${query.to}T00:00:00.000Z`).getTime() + DAY_MS);
      }
      filter.createdAt = createdAt;
    }
    const formId = query.formId?.trim() ?? '';
    if (formId.length > 0) {
      const formScope = await this.resolveCustomerScopeForFormId(formId);
      filter.$and = [
        ...(filter.$and ?? []),
        {
          $or: [
            ...(formScope.customerIds.length > 0
              ? [{ _id: { $in: formScope.customerIds } }]
              : []),
            ...(formScope.leadgenIds.length > 0
              ? [{ metaLeadgenId: { $in: formScope.leadgenIds } }]
              : []),
            // Force empty result when no campaigns match this form.
            ...(formScope.customerIds.length === 0 && formScope.leadgenIds.length === 0
              ? [{ _id: { $in: [] } }]
              : []),
          ],
        },
      ];
    }
    const projectId = query.projectId?.trim() ?? '';
    if (projectId.length > 0) {
      filter['interestedProjects.projectId'] = projectId;
    }
    return filter;
  }

  private async resolveCustomerScopeForFormId(formId: string): Promise<{
    readonly customerIds: Types.ObjectId[];
    readonly leadgenIds: string[];
  }> {
    const campaigns = await this.metaLeadCampaignModel
      .find({
        $or: [{ formId }, { graphFormId: formId }],
      })
      .select({ customerId: 1, leadgenId: 1 })
      .lean<CampaignFormLean[]>()
      .exec();
    const customerIds: Types.ObjectId[] = [];
    const leadgenIds: string[] = [];
    for (const campaign of campaigns) {
      if (campaign.customerId != null) {
        customerIds.push(campaign.customerId);
      }
      const leadgenId = (campaign.leadgenId ?? '').trim();
      if (leadgenId.length > 0) {
        leadgenIds.push(leadgenId);
      }
    }
    return { customerIds, leadgenIds };
  }

  private async findFormMetaForCustomers(
    rows: readonly CustomerLeadLean[],
  ): Promise<Map<string, LeadFormMeta>> {
    const map = new Map<string, LeadFormMeta>();
    if (rows.length === 0) {
      return map;
    }
    const customerIds = rows.map((row) => row._id);
    const leadgenIds = rows
      .map((row) => (row.metaLeadgenId ?? '').trim())
      .filter((id) => id.length > 0);
    const campaigns = await this.metaLeadCampaignModel
      .find({
        $or: [
          ...(customerIds.length > 0 ? [{ customerId: { $in: customerIds } }] : []),
          ...(leadgenIds.length > 0 ? [{ leadgenId: { $in: leadgenIds } }] : []),
        ],
      })
      .select({ customerId: 1, leadgenId: 1, formId: 1, graphFormId: 1, graphFormName: 1 })
      .sort({ createdAt: -1 })
      .lean<CampaignFormLean[]>()
      .exec();
    const byLeadgenId = new Map<string, LeadFormMeta>();
    const byCustomerId = new Map<string, LeadFormMeta>();
    for (const campaign of campaigns) {
      const meta = resolveLeadFormMeta(campaign);
      if (meta.metaFormId == null && meta.metaFormName == null) {
        continue;
      }
      if (campaign.customerId != null) {
        const key = String(campaign.customerId);
        if (!byCustomerId.has(key)) {
          byCustomerId.set(key, meta);
        }
      }
      const leadgenId = (campaign.leadgenId ?? '').trim();
      if (leadgenId.length > 0 && !byLeadgenId.has(leadgenId)) {
        byLeadgenId.set(leadgenId, meta);
      }
    }
    for (const row of rows) {
      const byCustomer = byCustomerId.get(String(row._id));
      const byLeadgen = byLeadgenId.get((row.metaLeadgenId ?? '').trim());
      const meta = byCustomer ?? byLeadgen;
      if (meta != null) {
        map.set(String(row._id), meta);
      }
    }
    return map;
  }

  private async findLatestSessions(
    customerIds: readonly Types.ObjectId[],
  ): Promise<Map<string, SessionLean>> {
    if (customerIds.length === 0) {
      return new Map();
    }
    const rows = await this.sessionModel
      .find({ customerId: { $in: customerIds } })
      .select({
        customerId: 1,
        status: 1,
        score: 1,
        priority: 1,
        step: 1,
        flowVersion: 1,
        voiceCallStatus: 1,
        temperature: 1,
        lastInboundAt: 1,
      })
      .sort({ lastInboundAt: -1 })
      .lean<SessionLean[]>()
      .exec();
    const map = new Map<string, SessionLean>();
    for (const row of rows) {
      const key = String(row.customerId);
      if (!map.has(key)) {
        map.set(key, row);
      }
    }
    return map;
  }

  /**
   * Next upcoming pending call event per customer (earliest scheduledAt >= now).
   */
  private async findNextScheduledCalls(
    customerIds: readonly Types.ObjectId[],
  ): Promise<Map<string, AdminLeadScheduledCall>> {
    if (customerIds.length === 0) {
      return new Map();
    }
    const now = new Date();
    const rows = await this.scheduleModel
      .find({
        customerId: { $in: customerIds },
        eventType: VentorScheduleEventType.Call,
        status: VentorScheduleEventStatus.Pending,
        scheduledAt: { $gte: now },
      })
      .select({ customerId: 1, scheduledAt: 1, status: 1, userId: 1, note: 1 })
      .sort({ scheduledAt: 1 })
      .lean<ScheduleLean[]>()
      .exec();
    const userIds = rows
      .map((row) => row.userId?.trim() ?? '')
      .filter((userId) => userId.length > 0);
    const users = await this.ventorAssignment.executeFindUsersByIds(userIds);
    const ventorNames = new Map(
      users
        .map((user) => [user.id, formatOfficeUserDisplayName(user)] as const)
        .filter((entry) => entry[1].length > 0),
    );
    const map = new Map<string, AdminLeadScheduledCall>();
    for (const row of rows) {
      const key = String(row.customerId);
      if (map.has(key)) {
        continue;
      }
      const ventorName = ventorNames.get(row.userId?.trim() ?? '');
      map.set(key, {
        eventId: String(row._id),
        scheduledAt: toIso(row.scheduledAt),
        status: row.status,
        ...(ventorName ? { ventorName } : {}),
        ...(row.note?.trim() ? { note: row.note.trim() } : {}),
      });
    }
    return map;
  }

  private toItem(
    row: CustomerLeadLean,
    session?: SessionLean,
    scheduledCall?: AdminLeadScheduledCall,
    formMeta?: LeadFormMeta,
  ): AdminLeadListItem {
    const lifecycle = resolveLifecycle(row);
    const sources = row.leadSources ?? [];
    const interestedProjects = (row.interestedProjects ?? [])
      .map((entry) => ({ projectId: (entry.projectId ?? '').trim() }))
      .filter((entry) => entry.projectId.length > 0);
    const whatsappUsername = (row.whatsappUsername ?? '').trim() || undefined;
    return {
      id: String(row._id),
      name: row.name ?? '',
      lastName: row.lastName ?? '',
      phone: formatLeadContactDisplay({
        phone: row.phone,
        ...(whatsappUsername ? { whatsappUsername } : {}),
      }),
      ...(whatsappUsername ? { whatsappUsername } : {}),
      lifecycleStatus: lifecycle,
      leadSources: sources,
      isPromoted: lifecycle === 'customer',
      ...(row.assignedTo ? { assignedTo: row.assignedTo } : {}),
      ...(row.metaLeadgenId ? { metaLeadgenId: row.metaLeadgenId } : {}),
      ...(formMeta?.metaFormId ? { metaFormId: formMeta.metaFormId } : {}),
      ...(formMeta?.metaFormName ? { metaFormName: formMeta.metaFormName } : {}),
      createdAt: toIso(row.createdAt),
      ...(interestedProjects.length > 0 ? { interestedProjects } : {}),
      ...(session
        ? {
            leadSession: {
              sessionId: String(session._id),
              status: session.status,
              ...(session.score !== undefined ? { score: session.score } : {}),
              ...(session.priority !== undefined ? { priority: session.priority } : {}),
              ...(session.step ? { step: session.step } : {}),
              maxScore: session.flowVersion === 'v2' ? MAX_SCORE_V2 : MAX_SCORE,
              flowVersion:
                session.flowVersion === 'v2'
                  ? 'v2'
                  : session.flowVersion === 'voice'
                    ? 'voice'
                    : 'v1',
              ...(session.flowVersion === 'voice' && session.voiceCallStatus
                ? { voiceCallStatus: session.voiceCallStatus }
                : {}),
              ...(session.flowVersion === 'v2' && session.temperature ? { temperature: session.temperature } : {}),
            },
          }
        : {}),
      ...(scheduledCall ? { scheduledCall } : {}),
    };
  }
}

function resolveLeadFormMeta(campaign: CampaignFormLean): LeadFormMeta {
  const metaFormId =
    (campaign.formId ?? '').trim() || (campaign.graphFormId ?? '').trim() || undefined;
  const metaFormName = (campaign.graphFormName ?? '').trim() || undefined;
  return {
    ...(metaFormId ? { metaFormId } : {}),
    ...(metaFormName ? { metaFormName } : {}),
  };
}

function resolveLifecycle(row: CustomerLeadLean): CustomerLifecycleStatus {
  if (row.lifecycleStatus === 'customer' || row.lifecycleStatus === 'lead') {
    return row.lifecycleStatus;
  }
  // Legacy docs without lifecycleStatus: non-prospects are already customers in CRM terms.
  if (row.isProspect === false) {
    return 'customer';
  }
  return 'lead';
}

function toIso(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
  }
  return new Date(0).toISOString();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
