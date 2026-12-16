import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Customer, CustomerDocument } from './schemas/customer.schema';
import type { OfficeUserDisplayName } from './types/office-user-display-name.type';
import {
  VentorAssignmentCandidate,
  VentorLoadBalancePickResult,
} from './types/ventor-assignment-candidate.type';

const USERS_BY_IDS_MAX = 200;

/**
 * Load-balances {@link Customer} assignment across physical ventors from omega_office_back.
 */
@Injectable()
export class CustomerVentorAssignmentService {
  private readonly logger = new Logger(CustomerVentorAssignmentService.name);

  constructor(
    private readonly configService: ConfigService,
    @InjectModel(Customer.name) private readonly customerModel: Model<CustomerDocument>,
  ) {}

  /**
   * Picks ventor with fewest assignments in a time window.
   * Use {@link windowHours} for rolling window, or explicit ISO bounds (WhatsApp flow: 28 local midnights).
   */
  async executePickVentorByLoadBalance(input: {
    readonly windowHours?: number;
    readonly windowStartIso?: string;
    readonly windowEndIso?: string;
    /** When set, prefer a ventor not in this list (falls back to full pool if none left). */
    readonly excludeVentorIds?: readonly string[];
  }): Promise<VentorLoadBalancePickResult | null> {
    const ventors = await this.executeFetchPhysicalVentors();
    if (ventors.length === 0) {
      this.logger.warn('No physical ventors from office_back; skip assignment pick');
      return null;
    }
    let startIso: string;
    let endIso: string;
    if (input.windowStartIso != null && input.windowEndIso != null) {
      startIso = input.windowStartIso;
      endIso = input.windowEndIso;
    } else {
      const windowHours = (input.windowHours ?? 24) > 0 ? (input.windowHours ?? 24) : 24;
      const windowEnd = new Date();
      const windowStart = new Date(windowEnd.getTime() - windowHours * 60 * 60 * 1000);
      startIso = windowStart.toISOString();
      endIso = windowEnd.toISOString();
    }
    const countsByVentorId: Record<string, number> = {};
    for (const ventor of ventors) {
      const count = await this.customerModel.countDocuments({
        assignedTo: ventor.id,
        assignedDate: { $gte: startIso, $lte: endIso },
      });
      countsByVentorId[ventor.id] = count;
    }
    this.logger.log(
      `Ventor load balance ${startIso}..${endIso} counts=${JSON.stringify(countsByVentorId)}`,
    );
    const excludedIds = new Set(
      (input.excludeVentorIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0),
    );
    const sortedVentors = [...ventors].sort((a, b) => a.id.localeCompare(b.id));
    const eligibleVentors =
      excludedIds.size > 0
        ? sortedVentors.filter((ventor) => !excludedIds.has(ventor.id))
        : sortedVentors;
    const pickPool = eligibleVentors.length > 0 ? eligibleVentors : sortedVentors;
    let chosen: VentorAssignmentCandidate | null = null;
    let bestCount = Number.POSITIVE_INFINITY;
    for (const ventor of pickPool) {
      const assignmentCount = countsByVentorId[ventor.id] ?? 0;
      if (assignmentCount < bestCount) {
        bestCount = assignmentCount;
        chosen = ventor;
      }
    }
    if (chosen == null) {
      return null;
    }
    return {
      ventor: chosen,
      countsByVentorId,
      windowStartIso: startIso,
      windowEndIso: endIso,
    };
  }

  /**
   * Assigns customer to ventor when not already assigned; returns updated document or null if skipped.
   */
  async executeAssignCustomerIfUnassigned(input: {
    readonly customer: CustomerDocument;
    readonly windowHours: number;
    readonly actorUserId: string;
    readonly onAssigned?: (customer: CustomerDocument, ventor: VentorAssignmentCandidate) => Promise<void>;
  }): Promise<CustomerDocument | null> {
    const existingAssignee = (input.customer.assignedTo ?? '').trim();
    if (existingAssignee.length > 0) {
      this.logger.log(
        `Customer ${String(input.customer._id)} already assigned to ${existingAssignee}; skip`,
      );
      return null;
    }
    const pick = await this.executePickVentorByLoadBalance({
      windowHours: input.windowHours,
    });
    if (pick == null) {
      return null;
    }
    input.customer.assignedTo = pick.ventor.id;
    input.customer.assignedDate = new Date().toISOString();
    input.customer.$locals['__auditActorUserId'] = input.actorUserId;
    await input.customer.save();
    if (input.onAssigned != null) {
      await input.onAssigned(input.customer, pick.ventor);
    }
    this.logger.log(
      `Assigned customer ${String(input.customer._id)} to ventor ${pick.ventor.id} (window ${pick.windowStartIso}..${pick.windowEndIso})`,
    );
    return input.customer;
  }

  /**
   * Reassigns customer to load-balanced ventor (prefers a different ventor than current assignee).
   */
  async executeReassignCustomerByLoadBalance(input: {
    readonly customer: CustomerDocument;
    readonly windowHours: number;
    readonly actorUserId: string;
  }): Promise<CustomerDocument | null> {
    const previousAssignee = (input.customer.assignedTo ?? '').trim();
    const pick = await this.executePickVentorByLoadBalance({
      windowHours: input.windowHours,
      excludeVentorIds: previousAssignee.length > 0 ? [previousAssignee] : [],
    });
    if (pick == null) {
      return null;
    }
    const nextAssignee = pick.ventor.id;
    input.customer.assignedTo = nextAssignee;
    input.customer.assignedDate = new Date().toISOString();
    input.customer.$locals['__auditActorUserId'] = input.actorUserId;
    await input.customer.save();
    this.logger.log(
      `Reassigned customer ${String(input.customer._id)} from ventor ${previousAssignee || '(none)'} to ${nextAssignee} (window ${pick.windowStartIso}..${pick.windowEndIso})`,
    );
    return input.customer;
  }

  getMetaCampaignAssignmentWindowHours(): number {
    const raw = this.configService.get<number>('ventorAssignment.metaCampaignWindowHours', 24);
    return typeof raw === 'number' && raw > 0 ? raw : 24;
  }

  /** Rolling window for omega_gateway ingress (WhatsApp messages + Meta leadgen). */
  getGatewayIngressAssignmentWindowHours(): number {
    const gatewayRaw = this.configService.get<number>('ventorAssignment.gatewayWindowHours', 0);
    if (typeof gatewayRaw === 'number' && gatewayRaw > 0) {
      return gatewayRaw;
    }
    return this.getMetaCampaignAssignmentWindowHours();
  }

  /**
   * Physical assignment pool only (WhatsApp inbound reply / load-balance eligibility).
   */
  async executeFindPhysicalVentorById(
    ventorId: string,
  ): Promise<VentorAssignmentCandidate | null> {
    const trimmed = ventorId.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const ventors = await this.executeFetchPhysicalVentors();
    return ventors.find((row) => row.id === trimmed) ?? null;
  }

  async executeFindVentorById(ventorId: string): Promise<VentorAssignmentCandidate | null> {
    return this.executeFindPhysicalVentorById(ventorId);
  }

  getFlowCompletedAssignmentWindowDays(): number {
    const raw = this.configService.get<number>('ventorAssignment.flowCompletedWindowDays', 28);
    return typeof raw === 'number' && raw > 0 ? raw : 28;
  }

  buildFlowCompletedWindowStart(): { readonly startIso: string; readonly endIso: string } {
    const days = this.getFlowCompletedAssignmentWindowDays();
    const windowEnd = new Date();
    const windowStart = new Date(windowEnd);
    windowStart.setHours(0, 0, 0, 0);
    windowStart.setDate(windowStart.getDate() - days);
    return { startIso: windowStart.toISOString(), endIso: windowEnd.toISOString() };
  }

  /** Office users flagged `assignAdvanceLeads` ("Asignar Leads Calificados") — pool for AI-qualified lead calls. */
  async executeFetchAdvanceLeadVentors(): Promise<VentorAssignmentCandidate[]> {
    return this.executeFetchInternalVentors('advance-leads-candidates');
  }

  /**
   * Display names for office users by id, including assignees outside the advance-leads pool.
   */
  async executeFindUsersByIds(
    userIds: readonly string[],
  ): Promise<OfficeUserDisplayName[]> {
    const uniqueIds = [
      ...new Set(
        userIds
          .map((id) => id.trim())
          .filter((id) => id.length > 0 && Types.ObjectId.isValid(id)),
      ),
    ];
    if (uniqueIds.length === 0) {
      return [];
    }
    const credentials = this.resolveOfficeInternalCredentials();
    if (credentials == null) {
      return [];
    }
    const chunks = this.chunkUserIds(uniqueIds, USERS_BY_IDS_MAX);
    const users: OfficeUserDisplayName[] = [];
    for (const chunk of chunks) {
      const rows = await this.executeFetchUsersByIdsChunk(credentials, chunk);
      users.push(...rows);
    }
    return users;
  }

  private async executeFetchPhysicalVentors(): Promise<VentorAssignmentCandidate[]> {
    return this.executeFetchInternalVentors('physical-assignment-candidates');
  }

  private chunkUserIds(
    userIds: readonly string[],
    size: number,
  ): string[][] {
    const chunks: string[][] = [];
    for (let index = 0; index < userIds.length; index += size) {
      chunks.push(userIds.slice(index, index + size));
    }
    return chunks;
  }

  private async executeFetchUsersByIdsChunk(
    credentials: { readonly normalizedBase: string; readonly apiKey: string },
    userIds: readonly string[],
  ): Promise<OfficeUserDisplayName[]> {
    const url = `${credentials.normalizedBase}internal/users/by-ids`;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Key': credentials.apiKey,
        },
        body: JSON.stringify({ userIds }),
      });
      if (!response.ok) {
        this.logger.warn(`User display-name fetch HTTP ${response.status}`);
        return [];
      }
      const data = (await response.json()) as { users?: OfficeUserDisplayName[] };
      const rows = Array.isArray(data.users) ? data.users : [];
      return rows
        .map((row) => this.mapOfficeUserDisplayName(row))
        .filter((row): row is OfficeUserDisplayName => row != null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`User display-name fetch failed: ${message}`);
      return [];
    }
  }

  private mapOfficeUserDisplayName(
    row: OfficeUserDisplayName | undefined,
  ): OfficeUserDisplayName | null {
    if (row == null || typeof row.id !== 'string' || row.id.length === 0) {
      return null;
    }
    return {
      id: row.id,
      name: typeof row.name === 'string' ? row.name : '',
      lastName: typeof row.lastName === 'string' ? row.lastName : '',
    };
  }

  private async executeFetchInternalVentors(pathSegment: string): Promise<VentorAssignmentCandidate[]> {
    const credentials = this.resolveOfficeInternalCredentials();
    if (credentials == null) {
      return [];
    }
    const url = `${credentials.normalizedBase}internal/ventors/${pathSegment}`;
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { 'X-Internal-Key': credentials.apiKey },
      });
      if (!response.ok) {
        this.logger.warn(`Ventor fetch HTTP ${response.status}`);
        return [];
      }
      const data = (await response.json()) as { ventors?: VentorAssignmentCandidate[] };
      const rows = Array.isArray(data.ventors) ? data.ventors : [];
      return rows
        .map((row) => this.mapVentorCandidate(row))
        .filter((row): row is VentorAssignmentCandidate => row != null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Ventor fetch failed: ${message}`);
      return [];
    }
  }

  private resolveOfficeInternalCredentials(): {
    readonly normalizedBase: string;
    readonly apiKey: string;
  } | null {
    const baseUrl = (this.configService.get<string>('officeBackInternal.baseUrl', '') ?? '').trim();
    const apiKey = (this.configService.get<string>('officeBackInternal.apiKey', '') ?? '').trim();
    if (baseUrl === '' || apiKey === '') {
      return null;
    }
    return {
      normalizedBase: baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`,
      apiKey,
    };
  }

  private mapVentorCandidate(
    row: VentorAssignmentCandidate | undefined,
  ): VentorAssignmentCandidate | null {
    if (row == null || typeof row.id !== 'string' || row.id.length === 0) {
      return null;
    }
    return {
      id: row.id,
      name: typeof row.name === 'string' ? row.name : '',
      lastName: typeof row.lastName === 'string' ? row.lastName : '',
      phone: typeof row.phone === 'string' ? row.phone : '',
      phoneJob: typeof row.phoneJob === 'string' ? row.phoneJob : '',
      voipPhone: typeof row.voipPhone === 'string' ? row.voipPhone : '',
    };
  }
}
