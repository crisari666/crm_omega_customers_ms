/** Result of handling an unanswered call: re-dial scheduled, ladder exhausted (abandoned or handed to the V2 agent), or nothing to do. */
export type LeadVoiceRetryOutcome =
  | { readonly outcome: 'scheduled'; readonly runAt: Date }
  | { readonly outcome: 'abandoned' }
  | { readonly outcome: 'handed_off' }
  | { readonly outcome: 'skipped' };
