import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { isMetaCapiStepChangeEvent } from '../../customer-steps/types/meta-capi-step-event.type';
import { Customer, CustomerDocument } from '../schemas/customer.schema';
import {
  MetaLeadCampaign,
  MetaLeadCampaignDocument,
} from '../schemas/meta-lead-campaign.schema';
import {
  MetaCapiEventPayload,
  MetaCapiUserData,
  SendMetaCapiEventInput,
} from './types/meta-capi-event.type';
import {
  buildMetaFbcFromFbclid,
  hashMetaCapiValue,
} from './utils/hash-meta-capi-value.util';

type RagProjectPriceRow = {
  readonly _id?: string;
  readonly id?: string;
  readonly priceSell?: number;
  readonly lotOptions?: readonly { area?: number; price?: number }[];
};

/**
 * Sends CRM funnel events to Meta Conversions API (pixel /events).
 */
@Injectable()
export class MetaConversionsApiService {
  private readonly logger = new Logger(MetaConversionsApiService.name);

  constructor(
    private readonly configService: ConfigService,
    @InjectModel(Customer.name)
    private readonly customerModel: Model<CustomerDocument>,
    @InjectModel(MetaLeadCampaign.name)
    private readonly metaLeadCampaignModel: Model<MetaLeadCampaignDocument>,
  ) {}

  /**
   * Fire-and-forget CAPI event. Never throws to callers; logs failures.
   */
  executeSendEventForCustomer(input: SendMetaCapiEventInput): void {
    void this.executeSendEventForCustomerAsync(input).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `Meta CAPI ${input.eventName} failed customerId=${input.customerId}: ${message}`,
      );
    });
  }

  /**
   * Resolves whether a pipeline step change should fire a Meta event.
   * Purchase is never fired from step changes (payment upload owns Purchase).
   */
  resolveStepChangeEventName(params: {
    readonly metaCapiEvent?: string;
  }): 'Lead' | 'Contact' | 'Schedule' | undefined {
    const mapped = params.metaCapiEvent?.trim() ?? '';
    if (mapped.length === 0 || !isMetaCapiStepChangeEvent(mapped)) {
      return undefined;
    }
    return mapped;
  }

  /**
   * Resolves project sale value (COP) from omega_rag for Purchase events.
   * Prefers lot option price when lotNumber matches an area string; else priceSell.
   */
  async resolveProjectPurchaseValue(params: {
    readonly projectId: string;
    readonly lotNumber?: string;
  }): Promise<number | undefined> {
    const projectId = params.projectId.trim();
    if (projectId.length === 0) {
      return undefined;
    }
    const rows = await this.fetchRagProjects();
    const row = rows.find(
      (entry) => String(entry._id ?? entry.id ?? '').trim() === projectId,
    );
    if (row == null) {
      this.logger.warn(`Meta CAPI Purchase: project ${projectId} not found in RAG`);
      return undefined;
    }
    const lotNumber = (params.lotNumber ?? '').trim();
    if (lotNumber.length > 0 && Array.isArray(row.lotOptions)) {
      const lotPrice = this.matchLotPrice(row.lotOptions, lotNumber);
      if (lotPrice !== undefined) {
        return lotPrice;
      }
    }
    if (typeof row.priceSell === 'number' && Number.isFinite(row.priceSell) && row.priceSell > 0) {
      return row.priceSell;
    }
    this.logger.warn(`Meta CAPI Purchase: no priceSell for project ${projectId}`);
    return undefined;
  }

  private async executeSendEventForCustomerAsync(
    input: SendMetaCapiEventInput,
  ): Promise<void> {
    if (!this.isEnabled()) {
      this.logger.debug('Meta CAPI skipped: disabled or missing access token');
      return;
    }
    const customer = await this.customerModel.findById(input.customerId).exec();
    if (customer == null) {
      this.logger.warn(`Meta CAPI: customer ${input.customerId} not found`);
      return;
    }
    const leadgenId = await this.resolveLeadgenId(customer);
    const userData = this.buildUserData(customer, leadgenId);
    if (Object.keys(userData).length === 0) {
      this.logger.warn(
        `Meta CAPI: no matchable user_data for customerId=${input.customerId}; skip send`,
      );
      return;
    }
    if (
      input.eventName === 'Purchase' &&
      (input.purchaseValue == null ||
        !Number.isFinite(input.purchaseValue) ||
        input.purchaseValue <= 0)
    ) {
      this.logger.warn(
        `Meta CAPI Purchase skipped: missing project value customerId=${input.customerId}`,
      );
      return;
    }
    const leadEventSource = this.configService.get<string>(
      'metaCapi.leadEventSource',
      'Omega CRM',
    );
    const eventSourceUrl = this.configService
      .get<string>('metaCapi.eventSourceUrl', '')
      .trim();
    const currency = this.configService.get<string>('metaCapi.defaultCurrency', 'COP');
    const customData =
      input.eventName === 'Purchase'
        ? {
            currency,
            value: input.purchaseValue as number,
            ...(input.projectId !== undefined &&
              input.projectId.trim() !== '' && {
                content_ids: [input.projectId.trim()],
                content_type: 'product',
              }),
            event_source: 'crm',
          }
        : input.eventName === 'Lead'
          ? {
              event_source: 'crm',
              lead_event_source: leadEventSource,
            }
          : { event_source: 'crm' };
    const payload: MetaCapiEventPayload = {
      data: [
        {
          event_name: input.eventName,
          event_time: Math.floor(Date.now() / 1000),
          event_id: input.eventId,
          ...(eventSourceUrl.length > 0 && { event_source_url: eventSourceUrl }),
          action_source: 'system_generated',
          custom_data: customData,
          user_data: userData,
        },
      ],
    };
    await this.postEvents(payload);
    this.logger.log(
      `Meta CAPI ${input.eventName} event sent customerId=${input.customerId}`,
    );
  }

  private isEnabled(): boolean {
    const enabledFlag = this.configService.get<boolean>('metaCapi.enabled', true);
    if (!enabledFlag) {
      return false;
    }
    const token = this.configService.get<string>('metaCapi.accessToken', '').trim();
    return token.length > 0;
  }

  private async resolveLeadgenId(customer: CustomerDocument): Promise<string> {
    const denormalized =
      typeof customer.metaLeadgenId === 'string' ? customer.metaLeadgenId.trim() : '';
    if (denormalized.length > 0) {
      return denormalized;
    }
    const campaign = await this.metaLeadCampaignModel
      .findOne({ customerId: customer._id as Types.ObjectId })
      .sort({ createdAt: -1 })
      .select('leadgenId')
      .lean()
      .exec();
    return typeof campaign?.leadgenId === 'string' ? campaign.leadgenId.trim() : '';
  }

  private buildUserData(customer: CustomerDocument, leadgenId: string): MetaCapiUserData {
    const userData: {
      lead_id?: number;
      em?: string[];
      ph?: string[];
      fn?: string[];
      ln?: string[];
      external_id?: string[];
      ctwa_clid?: string;
      fbc?: string;
    } = {};
    const leadIdNumber = this.parseLeadId(leadgenId);
    if (leadIdNumber !== undefined) {
      userData.lead_id = leadIdNumber;
    }
    const emailHash = hashMetaCapiValue(customer.email ?? '', 'email');
    if (emailHash.length > 0) {
      userData.em = [emailHash];
    }
    const phoneHash = hashMetaCapiValue(customer.phone ?? '', 'phone');
    if (phoneHash.length > 0) {
      userData.ph = [phoneHash];
    }
    const firstNameHash = hashMetaCapiValue(customer.name ?? '', 'name');
    if (firstNameHash.length > 0) {
      userData.fn = [firstNameHash];
    }
    const lastNameHash = hashMetaCapiValue(customer.lastName ?? '', 'name');
    if (lastNameHash.length > 0) {
      userData.ln = [lastNameHash];
    }
    const externalIdHash = hashMetaCapiValue(String(customer._id), 'external_id');
    if (externalIdHash.length > 0) {
      userData.external_id = [externalIdHash];
    }
    const ctwaClid =
      typeof customer.metaCtwaClid === 'string' ? customer.metaCtwaClid.trim() : '';
    if (ctwaClid.length > 0) {
      userData.ctwa_clid = ctwaClid;
    }
    const fbclid =
      typeof customer.metaFbclid === 'string' ? customer.metaFbclid.trim() : '';
    const fbc = buildMetaFbcFromFbclid(fbclid);
    if (fbc.length > 0) {
      userData.fbc = fbc;
    }
    return userData;
  }

  private parseLeadId(leadgenId: string): number | undefined {
    if (!/^\d{15,17}$/.test(leadgenId)) {
      return undefined;
    }
    const parsed = Number(leadgenId);
    return Number.isSafeInteger(parsed) ? parsed : undefined;
  }

  private matchLotPrice(
    lotOptions: readonly { area?: number; price?: number }[],
    lotNumber: string,
  ): number | undefined {
    const normalizedLot = lotNumber.replace(/\s+/g, '').toLowerCase();
    for (const option of lotOptions) {
      if (typeof option.area !== 'number' || typeof option.price !== 'number') {
        continue;
      }
      if (!Number.isFinite(option.price) || option.price <= 0) {
        continue;
      }
      const areaKey = String(option.area).replace(/\s+/g, '').toLowerCase();
      if (areaKey === normalizedLot || lotNumber.includes(String(option.area))) {
        return option.price;
      }
    }
    return undefined;
  }

  private async fetchRagProjects(): Promise<readonly RagProjectPriceRow[]> {
    const base = this.configService
      .get<string>('leadConversation.ragUrl', '')
      .replace(/\/$/, '');
    if (base.length === 0) {
      return [];
    }
    const distribution = this.configService
      .get<string>('leadConversation.ragProjectsDistribution', '')
      .trim()
      .toLowerCase();
    const distributionQuery =
      distribution === 'external' || distribution === 'internal'
        ? `&distribution=${distribution}`
        : '';
    const catalogUrl = `${base}/rag/projects?enable=true${distributionQuery}`;
    try {
      const response = await fetch(catalogUrl);
      if (!response.ok) {
        this.logger.warn(`Meta CAPI RAG projects HTTP ${response.status}`);
        return [];
      }
      const rows = (await response.json()) as RagProjectPriceRow[];
      return Array.isArray(rows) ? rows : [];
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Meta CAPI RAG projects fetch failed: ${message}`);
      return [];
    }
  }

  private async postEvents(payload: MetaCapiEventPayload): Promise<void> {
    const accessToken = this.configService.get<string>('metaCapi.accessToken', '').trim();
    const pixelId = this.configService
      .get<string>('metaCapi.pixelId', '7399429630115923')
      .trim();
    const apiVersion = this.configService.get<string>('metaCapi.apiVersion', 'v26.0').trim();
    const url = new URL(`https://graph.facebook.com/${apiVersion}/${pixelId}/events`);
    const endpoint = url.toString();
    url.searchParams.set('access_token', accessToken);
    const body = JSON.stringify(payload);
    const isProd = this.isProd();
    if (!isProd) {
      this.logger.log(`Meta CAPI request POST ${endpoint} body=${body}`);
    } else {
      this.logger.log(`Meta CAPI request POST ${endpoint}`);
    }
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    const bodyText = await response.text();
    if (!response.ok) {
      throw new Error(`Meta CAPI HTTP ${response.status}: ${bodyText.slice(0, 500)}`);
    }
    if (!isProd) {
      this.logger.log(
        `Meta CAPI response ok status=${response.status} body=${bodyText}`,
      );
    } else {
      this.logger.log(`Meta CAPI response ok status=${response.status}`);
    }
  }

  private isProd(): boolean {
    return (process.env.IS_PROD ?? '').trim().toLowerCase() === 'true';
  }
}
