export const LEAD_VOICE_CALL_TRIGGERS = ['auto', 'manual', 'retry'] as const;

/** `auto` = Meta ingest delayed dial, `manual` = admin "Llamar ahora" (ignores the calling window),
 * `retry` = automatic re-dial after an unanswered call. */
export type LeadVoiceCallTrigger = (typeof LEAD_VOICE_CALL_TRIGGERS)[number];
