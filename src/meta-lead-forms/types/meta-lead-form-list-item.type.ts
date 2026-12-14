import type { LeadTemplateRef } from '../../lead-conversation/types/lead-template-ref.type';
import type { MetaLeadFormDistributionEntry } from './meta-lead-form-distribution-entry.type';
import type { MetaLeadFormFlowStrategy } from './meta-lead-form-flow-strategy.type';

export type MetaLeadFormListItem = {
  readonly id: string;
  readonly formId: string;
  readonly formName: string;
  readonly flowStrategy: MetaLeadFormFlowStrategy;
  readonly enabled: boolean;
  readonly notes: string;
  readonly leadsDistributionEnabled: boolean;
  readonly leadsDistribution: readonly MetaLeadFormDistributionEntry[];
  readonly voiceBookingTemplate?: LeadTemplateRef;
  readonly createdByOfficeUserId?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
};

export type MetaLeadFormSettingsView = {
  readonly outboundDelayMinutes: number;
};
