/**
 * Result of one dial attempt: `done` (dispatched, skipped or failed for good) or `requeue`
 * (no free Twilio number yet; retry later within the max wait).
 */
export type LeadVoiceDialOutcome = {
  readonly outcome: 'done' | 'requeue';
  /** Epoch ms of the first `no_capacity` answer; set only when requeueing. */
  readonly capacityWaitStartedAt?: number;
};
