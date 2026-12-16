import type { LeadVoiceCallKpis } from './lead-voice-call-kpis.type';
import type { LeadVoiceConnectionQuality } from './lead-voice-connection-quality.type';
import type { LeadVoiceLeadChoice } from './lead-voice-lead-choice.type';

/** Stored on `lead_voice_calls.analysis`: LLM signals plus the KPIs derived from them. */
export type LeadVoiceCallAnalysis = LeadVoiceCallKpis & {
  readonly connection: LeadVoiceConnectionQuality;
  readonly connectionReason: string;
  readonly projectQuestions: readonly string[];
  readonly leadChoice: LeadVoiceLeadChoice;
  readonly declined: boolean;
  readonly hostile: boolean;
  readonly whatsappRequested: boolean;
  readonly analyzedAt: string;
  /** `none` when the call had no lead speech and the LLM was skipped. */
  readonly model: string;
};
