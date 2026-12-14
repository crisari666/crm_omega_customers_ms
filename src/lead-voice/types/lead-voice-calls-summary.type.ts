import type { LeadVoiceCallStatus } from './lead-voice-call-status.type';

/** Aggregates of the filtered range for the summary strip. */
export type LeadVoiceCallsSummary = {
  readonly totalCalls: number;
  readonly uniqueLeads: number;
  readonly avgDurationSeconds: number;
  readonly byStatus: ReadonlyArray<{ readonly key: LeadVoiceCallStatus; readonly count: number }>;
};
