export type LeadVoiceOutboundJobData = {
  readonly leadgenId: string;
  readonly customerId: string;
  readonly sessionId: string;
  readonly phone: string;
  readonly contactName: string;
  readonly formId?: string;
  readonly projectId?: string;
  readonly projectTitle?: string;
};
