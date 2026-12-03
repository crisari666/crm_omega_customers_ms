import type { MetaCapiStepEvent } from '../../../customer-steps/types/meta-capi-step-event.type';

export type MetaCapiUserData = {
  readonly lead_id?: number;
  readonly em?: readonly string[];
  readonly ph?: readonly string[];
  readonly fn?: readonly string[];
  readonly ln?: readonly string[];
  readonly external_id?: readonly string[];
  readonly ctwa_clid?: string;
  readonly fbc?: string;
};

export type MetaCapiCustomData = {
  readonly event_source?: string;
  readonly lead_event_source?: string;
  readonly currency?: string;
  readonly value?: number;
  readonly content_ids?: readonly string[];
  readonly content_type?: string;
};

export type MetaCapiEventName = MetaCapiStepEvent;

export type MetaCapiEventPayload = {
  readonly data: readonly {
    readonly event_name: MetaCapiEventName;
    readonly event_time: number;
    readonly event_id?: string;
    readonly event_source_url?: string;
    readonly action_source: 'system_generated';
    readonly custom_data?: MetaCapiCustomData;
    readonly user_data: MetaCapiUserData;
  }[];
};

export type SendMetaCapiEventInput = {
  readonly customerId: string;
  readonly eventName: MetaCapiEventName;
  readonly eventId: string;
  readonly purchaseValue?: number;
  readonly projectId?: string;
};
