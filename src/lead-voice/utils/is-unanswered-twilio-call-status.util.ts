const UNANSWERED_TWILIO_CALL_STATUSES: readonly string[] = ['no-answer', 'busy', 'failed', 'canceled'];

/** True when Twilio's final leg status means nobody picked up (no conversation took place). */
export function isUnansweredTwilioCallStatus(callStatus: string | undefined): boolean {
  return callStatus != null && UNANSWERED_TWILIO_CALL_STATUSES.includes(callStatus.trim().toLowerCase());
}
