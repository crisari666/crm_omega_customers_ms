/** What the post-call connection check did: re-dial via the ladder, reset the ladder, or nothing. */
export type LeadVoiceBadConnectionOutcome = 'redial' | 'reset' | 'ignored';
