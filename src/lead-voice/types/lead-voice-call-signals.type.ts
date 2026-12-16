import type { LeadVoiceConnectionQuality } from './lead-voice-connection-quality.type';
import type { LeadVoiceFlowStepKey } from './lead-voice-flow-step-key.type';
import type { LeadVoiceFlowStepSignal } from './lead-voice-flow-step-signal.type';
import type { LeadVoiceLeadChoice } from './lead-voice-lead-choice.type';

/** Raw facts extracted from one call transcript by the LLM; the KPIs are computed from them in code. */
export type LeadVoiceCallSignals = {
  readonly connection: LeadVoiceConnectionQuality;
  readonly connectionReason: string;
  /** Verbatim questions the lead asked about the project (price, location, size, financing...). */
  readonly projectQuestions: readonly string[];
  readonly leadChoice: LeadVoiceLeadChoice;
  readonly steps: Readonly<Record<LeadVoiceFlowStepKey, LeadVoiceFlowStepSignal>>;
  readonly declined: boolean;
  readonly hostile: boolean;
  /** Lead asked for WhatsApp or said they cannot talk on the call. */
  readonly whatsappRequested: boolean;
};
