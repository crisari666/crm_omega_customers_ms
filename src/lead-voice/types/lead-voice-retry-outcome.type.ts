/** Result of handling an unanswered call: re-dial scheduled, ladder exhausted, or nothing to do. */
export type LeadVoiceRetryOutcome =
  | { readonly outcome: 'scheduled'; readonly runAt: Date }
  | { readonly outcome: 'abandoned' }
  | { readonly outcome: 'skipped' };
