/** Transcript of one call (`direction` inbound = lead, outbound = AI agent). */
export type LeadVoiceCallTranscript = {
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly direction: 'inbound' | 'outbound';
    readonly body: string;
    readonly timestamp: string;
  }>;
};
