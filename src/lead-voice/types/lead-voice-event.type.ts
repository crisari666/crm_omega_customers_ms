export type LeadVoiceEventAction =
  | 'call.transcript_complete'
  | 'call.completed_successfully'
  | 'call.user_declined_onboarding'
  | 'call.voicemail_detected'
  | 'call.init_failed'
  | 'call.voice_connection_closed';

export type LeadVoiceEventPayload = {
  readonly action: LeadVoiceEventAction | string;
  readonly flowId?: string;
  readonly candidateId?: string;
  readonly customerId?: string;
  readonly callSid?: string;
  /** Twilio final leg status on `call.voice_connection_closed` (`completed`, `no-answer`, `busy`...). */
  readonly callStatus?: string;
  readonly transcript?: string;
  readonly segments?: ReadonlyArray<{ readonly role?: string; readonly content?: string }>;
  readonly reason?: string;
  readonly leadVoice?: boolean;
};
