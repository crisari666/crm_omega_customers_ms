import { LEAD_VOICE_INTEREST_LEVEL_MIN_SCORE } from '../../constants/lead-voice-analysis.constants';
import type { LeadVoiceInterestLevel } from '../../types/lead-voice-interest-level.type';

/** Interest level of a 0-100 interest score. */
export function resolveLeadVoiceInterestLevel(score: number): LeadVoiceInterestLevel {
  if (score >= LEAD_VOICE_INTEREST_LEVEL_MIN_SCORE.high) return 'high';
  if (score >= LEAD_VOICE_INTEREST_LEVEL_MIN_SCORE.medium) return 'medium';
  if (score >= LEAD_VOICE_INTEREST_LEVEL_MIN_SCORE.low) return 'low';
  return 'none';
}
