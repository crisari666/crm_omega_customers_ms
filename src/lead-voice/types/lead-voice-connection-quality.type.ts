import type { LEAD_VOICE_CONNECTION_QUALITIES } from '../constants/lead-voice-analysis.constants';

/** How well the lead and the agent could talk: `none` = the lead never spoke, `poor` = could not hear/understand. */
export type LeadVoiceConnectionQuality = (typeof LEAD_VOICE_CONNECTION_QUALITIES)[number];
