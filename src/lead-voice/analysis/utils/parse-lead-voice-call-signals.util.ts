import {
  LEAD_VOICE_ANALYSIS_MAX_PROJECT_QUESTIONS,
  LEAD_VOICE_CONNECTION_QUALITIES,
  LEAD_VOICE_FLOW_STEP_KEYS,
  LEAD_VOICE_LEAD_CHOICES,
} from '../../constants/lead-voice-analysis.constants';
import type { LeadVoiceCallSignals } from '../../types/lead-voice-call-signals.type';
import type { LeadVoiceConnectionQuality } from '../../types/lead-voice-connection-quality.type';
import type { LeadVoiceFlowStepKey } from '../../types/lead-voice-flow-step-key.type';
import type { LeadVoiceFlowStepSignal } from '../../types/lead-voice-flow-step-signal.type';
import type { LeadVoiceLeadChoice } from '../../types/lead-voice-lead-choice.type';

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function extractJsonObject(raw: string): JsonRecord | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(raw.slice(start, end + 1));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

function readStep(value: unknown): LeadVoiceFlowStepSignal {
  const record = isRecord(value) ? value : {};
  const answered = record.answered === true;
  return { asked: record.asked === true || answered, answered };
}

function readQuestions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, LEAD_VOICE_ANALYSIS_MAX_PROJECT_QUESTIONS);
}

/**
 * Validates the LLM answer into typed signals. Returns null when the JSON is unusable or has no
 * valid `connection`, so the caller can retry or record the failure.
 */
export function parseLeadVoiceCallSignals(raw: string): LeadVoiceCallSignals | null {
  const json = extractJsonObject(raw);
  if (json === null) return null;
  const connection: LeadVoiceConnectionQuality | null = pickEnum(json.connection, LEAD_VOICE_CONNECTION_QUALITIES);
  if (connection === null) return null;
  const leadChoice: LeadVoiceLeadChoice = pickEnum(json.leadChoice, LEAD_VOICE_LEAD_CHOICES) ?? 'none';
  const rawSteps = isRecord(json.steps) ? json.steps : {};
  const steps = Object.fromEntries(
    LEAD_VOICE_FLOW_STEP_KEYS.map((key: LeadVoiceFlowStepKey) => [key, readStep(rawSteps[key])]),
  ) as Record<LeadVoiceFlowStepKey, LeadVoiceFlowStepSignal>;
  return {
    connection,
    connectionReason: typeof json.connectionReason === 'string' ? json.connectionReason.trim() : '',
    projectQuestions: readQuestions(json.projectQuestions),
    leadChoice,
    steps,
    declined: json.declined === true,
    hostile: json.hostile === true,
    whatsappRequested: json.whatsappRequested === true,
  };
}
