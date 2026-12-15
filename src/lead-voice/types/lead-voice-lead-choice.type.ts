import type { LEAD_VOICE_LEAD_CHOICES } from '../constants/lead-voice-analysis.constants';

/** What the lead picked at the first question: schedule an advisor call, get more info, or nothing yet. */
export type LeadVoiceLeadChoice = (typeof LEAD_VOICE_LEAD_CHOICES)[number];
