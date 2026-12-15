import type { LeadVoiceFlowStepResult } from './lead-voice-flow-step-result.type';
import type { LeadVoiceInterestLevel } from './lead-voice-interest-level.type';

/** Auditable indicators of a call, computed in code from `LeadVoiceCallSignals`. */
export type LeadVoiceCallKpis = {
  readonly projectQuestionCount: number;
  /** True when the lead asked at least one question about the project. */
  readonly hasProjectInterest: boolean;
  readonly steps: readonly LeadVoiceFlowStepResult[];
  readonly applicableSteps: number;
  readonly completedSteps: number;
  /** Completed over applicable script questions, 0-100. */
  readonly flowScore: number;
  /** Weighted interest signals, 0-100. */
  readonly interestScore: number;
  readonly interestLevel: LeadVoiceInterestLevel;
};
