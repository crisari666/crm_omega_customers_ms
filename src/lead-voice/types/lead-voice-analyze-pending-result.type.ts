/** Outcome of the manual back-fill of calls that have a transcript but no AI analysis yet. */
export type LeadVoiceAnalyzePendingResult = {
  readonly processed: number;
  readonly analyzed: number;
  readonly failed: number;
};
