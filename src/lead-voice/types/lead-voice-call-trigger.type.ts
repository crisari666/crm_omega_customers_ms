export const LEAD_VOICE_CALL_TRIGGERS = ['auto', 'manual'] as const;

/** `auto` = Meta ingest delayed dial, `manual` = admin "Llamar ahora". */
export type LeadVoiceCallTrigger = (typeof LEAD_VOICE_CALL_TRIGGERS)[number];
