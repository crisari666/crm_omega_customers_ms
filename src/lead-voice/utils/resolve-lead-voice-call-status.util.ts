import type { LeadVoiceCallStatus } from '../types/lead-voice-call-status.type';

export const LEAD_VOICE_TERMINAL_CALL_STATUSES: readonly LeadVoiceCallStatus[] = [
  'booked',
  'declined',
  'voicemail',
  'failed',
  'completed',
];

const OUTCOME_STATUSES: readonly LeadVoiceCallStatus[] = ['booked', 'declined', 'voicemail', 'failed'];

/** True when the status ends (or settles) a call attempt. */
export function isTerminalLeadVoiceCallStatus(status: LeadVoiceCallStatus): boolean {
  return LEAD_VOICE_TERMINAL_CALL_STATUSES.includes(status);
}

/** `completed` is the generic hang-up marker: it never replaces a concrete outcome. */
export function resolveNextLeadVoiceCallStatus(
  current: LeadVoiceCallStatus,
  incoming: LeadVoiceCallStatus,
): LeadVoiceCallStatus {
  if (incoming === 'completed' && OUTCOME_STATUSES.includes(current)) return current;
  return incoming;
}
