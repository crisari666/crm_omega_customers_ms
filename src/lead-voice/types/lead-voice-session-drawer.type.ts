/** `GET admin/customer/lead-voice-calls/calls/by-session/:sessionId`. */
export type LeadVoiceSessionDrawer = {
  readonly sessionId: string;
  /** Latest `lead_voice_calls` attempt, or null when the session has never been dialed. */
  readonly latestCallId: string | null;
  readonly customerName: string;
  readonly phone: string;
  readonly hasWhatsappConversation: boolean;
};
