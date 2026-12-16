import { LEAD_VOICE_FLOW_STEP_KEYS } from '../../constants/lead-voice-analysis.constants';
import type { LeadVoiceCallSignals } from '../../types/lead-voice-call-signals.type';
import type { LeadVoiceFlowStepKey } from '../../types/lead-voice-flow-step-key.type';
import type { LeadVoiceFlowStepSignal } from '../../types/lead-voice-flow-step-signal.type';

const SILENT_REASON = 'El lead no habló durante la llamada.';
const EMPTY_STEP: LeadVoiceFlowStepSignal = { asked: false, answered: false };

/** Signals of a call where the lead never spoke: no LLM needed. */
export function buildSilentLeadVoiceSignals(): LeadVoiceCallSignals {
  const steps = Object.fromEntries(
    LEAD_VOICE_FLOW_STEP_KEYS.map((key: LeadVoiceFlowStepKey) => [key, EMPTY_STEP]),
  ) as Record<LeadVoiceFlowStepKey, LeadVoiceFlowStepSignal>;
  return {
    connection: 'none',
    connectionReason: SILENT_REASON,
    projectQuestions: [],
    leadChoice: 'none',
    steps,
    declined: false,
    hostile: false,
    whatsappRequested: false,
  };
}
