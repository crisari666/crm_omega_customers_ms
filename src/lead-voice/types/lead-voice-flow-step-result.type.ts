import type { LeadVoiceFlowStepKey } from './lead-voice-flow-step-key.type';

/** One script question with its outcome; non applicable steps are not counted in the flow score. */
export type LeadVoiceFlowStepResult = {
  readonly key: LeadVoiceFlowStepKey;
  readonly applicable: boolean;
  readonly asked: boolean;
  readonly answered: boolean;
};
