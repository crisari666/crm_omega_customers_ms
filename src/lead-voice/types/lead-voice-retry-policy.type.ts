/** How unanswered AI voice calls are re-dialed. */
export type LeadVoiceRetryPolicy = {
  /** Minutes to wait after unanswered attempt `k` before attempt `k + 1` (index `k - 1`). */
  readonly retryDelaysMinutes: readonly number[];
  /** Calling window in Bogota wall hours: dials happen in `[start, end)`. */
  readonly windowStartHour: number;
  readonly windowEndHour: number;
};
