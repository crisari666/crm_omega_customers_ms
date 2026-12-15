export const LEAD_VOICE_FAILURE_REASONS = ['no_capacity', 'dial_error', 'no_answer', 'poor_connection'] as const;

/**
 * Why a lead voice call did not reach a conversation: `no_answer` = no-answer/busy/canceled,
 * `poor_connection` = answered but the lead could not hear/understand (found by the AI analysis).
 */
export type LeadVoiceFailureReason = (typeof LEAD_VOICE_FAILURE_REASONS)[number];
