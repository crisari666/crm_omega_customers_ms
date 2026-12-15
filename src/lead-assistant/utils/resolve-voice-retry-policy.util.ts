import {
  LEAD_VOICE_DEFAULT_RETRY_DELAYS_MINUTES,
  LEAD_VOICE_DEFAULT_WINDOW_END_HOUR,
  LEAD_VOICE_DEFAULT_WINDOW_START_HOUR,
} from '../../lead-voice/constants/lead-voice.constants';
import type { LeadVoiceRetryPolicy } from '../../lead-voice/types/lead-voice-retry-policy.type';

/** Stored policy with defaults for whatever is missing (nothing stored yet = all defaults). */
export function resolveVoiceRetryPolicy(stored?: Partial<LeadVoiceRetryPolicy> | null): LeadVoiceRetryPolicy {
  return {
    retryDelaysMinutes: [...(stored?.retryDelaysMinutes ?? LEAD_VOICE_DEFAULT_RETRY_DELAYS_MINUTES)],
    windowStartHour: stored?.windowStartHour ?? LEAD_VOICE_DEFAULT_WINDOW_START_HOUR,
    windowEndHour: stored?.windowEndHour ?? LEAD_VOICE_DEFAULT_WINDOW_END_HOUR,
    fallbackToAgent: stored?.fallbackToAgent ?? true,
  };
}
