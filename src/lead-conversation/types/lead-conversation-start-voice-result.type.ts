/** Admin response after enqueueing an immediate AI voice dial. */
export type LeadConversationStartVoiceResult = {
  readonly queued: true;
  readonly sessionId: string;
};
