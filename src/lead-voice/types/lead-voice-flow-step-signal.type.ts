/** The agent asked the step question / the lead answered it (read from the transcript). */
export type LeadVoiceFlowStepSignal = {
  readonly asked: boolean;
  readonly answered: boolean;
};
