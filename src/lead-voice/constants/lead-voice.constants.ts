export const LEAD_VOICE_OUTBOUND_QUEUE = 'lead-voice-outbound' as const;
export const LEAD_VOICE_OUTBOUND_JOB = 'lead-voice-outbound-dial' as const;
export const LEAD_VOICE_FLOW_ID_PREFIX = 'lead-voice:' as const;
export const LEAD_VOICE_EVENT_PATTERN = 'customers.lead_voice.event.v1' as const;
/** Sync RPC from crm_voice_agent tools during the live call. */
export const LEAD_VOICE_BOOK_PATTERN = 'customers.lead_voice.book.v1' as const;
export const LEAD_VOICE_DECLINE_PATTERN = 'customers.lead_voice.decline.v1' as const;
export const LEAD_VOICE_LIST_SLOTS_PATTERN = 'customers.lead_voice.list_slots.v1' as const;
export const LEAD_VOICE_SET_MOTIVATION_PATTERN = 'customers.lead_voice.set_motivation.v1' as const;
export const LEAD_VOICE_SET_PAYMENT_PATTERN = 'customers.lead_voice.set_payment_method.v1' as const;
export const LEAD_VOICE_CONTINUE_WHATSAPP_PATTERN = 'customers.lead_voice.continue_whatsapp.v1' as const;
/** First prompt line carrying the spoken greeting; crm_voice_agent extracts and strips it. */
export const LEAD_VOICE_GREETING_MARKER = 'SALUDO_INICIAL:' as const;
/** Delay before re-trying a dial that found every Twilio voice number busy. */
export const LEAD_VOICE_CAPACITY_RETRY_MS = 20_000;
/** Max time a lead waits in the dial queue for a free number before failing. */
export const LEAD_VOICE_MAX_QUEUE_WAIT_MS = 20 * 60_000;
/** A session left in dialing/in_progress this long is considered orphaned. */
export const LEAD_VOICE_STALE_CALL_MS = 10 * 60_000;
export const LEAD_VOICE_MAX_SLOT_OPTIONS = 10;
export const LEAD_VOICE_CALL_PERIODS = ['morning', 'afternoon', 'night'] as const;
export type LeadVoiceBuyerMotivation = 'build' | 'invest';
export const LEAD_VOICE_BUYER_MOTIVATIONS = ['build', 'invest'] as const;
export type LeadVoicePaymentMethod = 'financed' | 'cash';
export const LEAD_VOICE_PAYMENT_METHODS = ['financed', 'cash'] as const;

export function buildLeadVoiceFlowId(sessionId: string): string {
  return `${LEAD_VOICE_FLOW_ID_PREFIX}${sessionId}`;
}

export function buildLeadVoiceOutboundJobId(sessionId: string): string {
  return `lead-voice-outbound-${sessionId}`;
}

export function parseLeadVoiceSessionId(flowId: string): string | null {
  const trimmed = flowId.trim();
  if (!trimmed.startsWith(LEAD_VOICE_FLOW_ID_PREFIX)) {
    return null;
  }
  const sessionId = trimmed.slice(LEAD_VOICE_FLOW_ID_PREFIX.length).trim();
  return sessionId.length > 0 ? sessionId : null;
}

export const LEAD_VOICE_RETRY_MAX_DELAYS = 10;
export const LEAD_VOICE_RETRY_MAX_DELAY_MINUTES = 10_080;
/** 2 calls now, 2 calls 3h later, 2 calls 3h after that (10 min between the calls of a round). */
export const LEAD_VOICE_DEFAULT_RETRY_DELAYS_MINUTES: readonly number[] = [10, 180, 10, 180, 10];
export const LEAD_VOICE_DEFAULT_WINDOW_START_HOUR = 8;
export const LEAD_VOICE_DEFAULT_WINDOW_END_HOUR = 20;
