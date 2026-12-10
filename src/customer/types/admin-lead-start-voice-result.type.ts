/** Admin response after enqueueing an AI voice dial from the leads inbox. */
export type AdminLeadStartVoiceResult = {
  readonly queued: true;
  readonly sessionId: string;
  readonly createdSession: boolean;
};
