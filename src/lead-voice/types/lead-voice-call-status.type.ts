export const LEAD_VOICE_CALL_STATUSES = [
  'scheduled',
  'dialing',
  'in_progress',
  'booked',
  'declined',
  'voicemail',
  'failed',
  'completed',
] as const;

export type LeadVoiceCallStatus = (typeof LEAD_VOICE_CALL_STATUSES)[number];
