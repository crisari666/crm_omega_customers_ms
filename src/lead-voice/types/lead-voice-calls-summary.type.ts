import type { LeadVoiceCallStatus } from './lead-voice-call-status.type';
import type { LeadVoiceInterestLevel } from './lead-voice-interest-level.type';

/** Aggregates of the filtered range for the summary strip. */
export type LeadVoiceCallsSummary = {
  readonly totalCalls: number;
  readonly uniqueLeads: number;
  readonly avgDurationSeconds: number;
  readonly byStatus: ReadonlyArray<{ readonly key: LeadVoiceCallStatus; readonly count: number }>;
  /** Calls with an AI analysis; the averages below only consider them. */
  readonly analyzedCalls: number;
  readonly avgFlowScore: number;
  readonly avgInterestScore: number;
  /** Analyzed calls where the lead asked at least one project question. */
  readonly callsWithProjectQuestions: number;
  /** Analyzed calls where the lead could not hear (`poor`) or never spoke (`none`). */
  readonly poorConnectionCalls: number;
  readonly byInterest: ReadonlyArray<{ readonly key: LeadVoiceInterestLevel; readonly count: number }>;
};
