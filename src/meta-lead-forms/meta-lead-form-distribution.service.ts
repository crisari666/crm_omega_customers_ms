import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CustomerDocument } from '../customer/schemas/customer.schema';
import { MetaLeadForm, MetaLeadFormDocument } from './schemas/meta-lead-form.schema';
import type { MetaLeadFormDistributionEntry } from './types/meta-lead-form-distribution-entry.type';
import type { MetaLeadFormMatch } from './meta-lead-form-lookup.service';

const MAX_COUNTER_RETRIES = 3;

/**
 * Assigns Meta Instant Form leads from a per-form user pool using least-total counters.
 */
@Injectable()
export class MetaLeadFormDistributionService {
  private readonly logger = new Logger(MetaLeadFormDistributionService.name);

  constructor(
    @InjectModel(MetaLeadForm.name)
    private readonly metaLeadFormModel: Model<MetaLeadFormDocument>,
  ) {}

  /**
   * When the registry form has distribution enabled and a non-empty pool, assigns the
   * least-loaded mapped user and bumps the form counter. No-ops when disabled or already assigned.
   */
  async executeAssignFromFormDistribution(input: {
    readonly registryForm: MetaLeadFormMatch;
    readonly customer: CustomerDocument;
    readonly actorUserId: string;
  }): Promise<boolean> {
    if (input.registryForm.leadsDistributionEnabled !== true) {
      return false;
    }
    const existingAssignee = (input.customer.assignedTo ?? '').trim();
    if (existingAssignee.length > 0) {
      this.logger.log(
        `Customer ${String(input.customer._id)} already assigned to ${existingAssignee}; skip form distribution`,
      );
      return false;
    }
    const freshPool = await this.executeLoadPool(input.registryForm.id);
    if (freshPool.length === 0) {
      this.logger.warn(
        `Form ${input.registryForm.formId} has distribution enabled but empty pool; skip`,
      );
      return false;
    }
    const chosen = pickLeastLoadedUser(freshPool);
    if (chosen == null) {
      return false;
    }
    const customerId = String(input.customer._id);
    input.customer.assignedTo = chosen.userId;
    input.customer.assignedDate = new Date().toISOString();
    input.customer.$locals['__auditActorUserId'] = input.actorUserId;
    await input.customer.save();
    let expectedTotal = chosen.total;
    for (let attempt = 0; attempt < MAX_COUNTER_RETRIES; attempt += 1) {
      const bumped = await this.executeBumpCounter({
        formMongoId: input.registryForm.id,
        userId: chosen.userId,
        customerId,
        expectedTotal,
      });
      if (bumped) {
        this.logger.log(
          `Form distribution assigned customer ${customerId} to ${chosen.userId} formId=${input.registryForm.formId}`,
        );
        return true;
      }
      const refreshed = await this.executeLoadUserTotal({
        formMongoId: input.registryForm.id,
        userId: chosen.userId,
      });
      if (refreshed == null) {
        break;
      }
      expectedTotal = refreshed;
      this.logger.warn(
        `Form distribution counter race for user ${chosen.userId}; retry ${attempt + 1}/${MAX_COUNTER_RETRIES}`,
      );
    }
    this.logger.warn(
      `Form distribution counter bump failed after retries for form ${input.registryForm.formId}; assignment kept`,
    );
    return true;
  }

  private async executeLoadPool(formMongoId: string): Promise<MetaLeadFormDistributionEntry[]> {
    const row = await this.metaLeadFormModel
      .findById(formMongoId)
      .select({ leadsDistribution: 1, leadsDistributionEnabled: 1 })
      .lean()
      .exec();
    if (row == null || row.leadsDistributionEnabled !== true) {
      return [];
    }
    return (row.leadsDistribution ?? []).map((entry) => ({
      userId: entry.userId,
      leads: [...(entry.leads ?? [])],
      total: entry.total ?? entry.leads?.length ?? 0,
    }));
  }

  private async executeLoadUserTotal(input: {
    readonly formMongoId: string;
    readonly userId: string;
  }): Promise<number | null> {
    const row = await this.metaLeadFormModel
      .findById(input.formMongoId)
      .select({ leadsDistribution: 1 })
      .lean()
      .exec();
    const entry = (row?.leadsDistribution ?? []).find((item) => item.userId === input.userId);
    if (entry == null) {
      return null;
    }
    return entry.total ?? entry.leads?.length ?? 0;
  }

  private async executeBumpCounter(input: {
    readonly formMongoId: string;
    readonly userId: string;
    readonly customerId: string;
    readonly expectedTotal: number;
  }): Promise<boolean> {
    const updated = await this.metaLeadFormModel
      .findOneAndUpdate(
        {
          _id: input.formMongoId,
          leadsDistribution: {
            $elemMatch: {
              userId: input.userId,
              total: input.expectedTotal,
            },
          },
        },
        {
          $push: { 'leadsDistribution.$.leads': input.customerId },
          $inc: { 'leadsDistribution.$.total': 1 },
        },
        { new: true },
      )
      .lean()
      .exec();
    return updated != null;
  }
}

function pickLeastLoadedUser(
  pool: readonly MetaLeadFormDistributionEntry[],
): MetaLeadFormDistributionEntry | null {
  if (pool.length === 0) {
    return null;
  }
  const sorted = [...pool].sort((a, b) => {
    if (a.total !== b.total) {
      return a.total - b.total;
    }
    return a.userId.localeCompare(b.userId);
  });
  return sorted[0] ?? null;
}
