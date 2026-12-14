import type { LeadVoiceCallTrigger } from './lead-voice-call-trigger.type';

export type LeadVoiceOutboundJobData = {
  readonly leadgenId: string;
  readonly customerId: string;
  readonly sessionId: string;
  readonly phone: string;
  readonly contactName: string;
  readonly formId?: string;
  readonly projectId?: string;
  readonly projectTitle?: string;
  /** Defaults to `auto` (Meta ingest); admin dials send `manual`. */
  readonly trigger?: LeadVoiceCallTrigger;
  /** Epoch ms of the first `no_capacity` answer; written by the processor while queued. */
  readonly capacityWaitStartedAt?: number;
};
