import {
  LEAD_VOICE_FLOW_STEP_KEYS,
  LEAD_VOICE_INFO_ONLY_STEP_KEYS,
  LEAD_VOICE_INTEREST_WEIGHTS,
  LEAD_VOICE_MAX_PERCENT,
} from '../../constants/lead-voice-analysis.constants';
import type { LeadVoiceCallKpis } from '../../types/lead-voice-call-kpis.type';
import type { LeadVoiceCallSignals } from '../../types/lead-voice-call-signals.type';
import type { LeadVoiceFlowStepKey } from '../../types/lead-voice-flow-step-key.type';
import type { LeadVoiceFlowStepResult } from '../../types/lead-voice-flow-step-result.type';
import { resolveLeadVoiceInterestLevel } from './resolve-lead-voice-interest-level.util';

export type ComputeLeadVoiceCallKpisInput = {
  readonly signals: LeadVoiceCallSignals;
  /** Truth from the call record: the booking tool succeeded. */
  readonly isBooked: boolean;
  /** Truth from the call record: the decline tool ran. */
  readonly isDeclined: boolean;
};

const isInfoOnlyStep = (key: LeadVoiceFlowStepKey): boolean =>
  (LEAD_VOICE_INFO_ONLY_STEP_KEYS as readonly string[]).includes(key);

const clampPercent = (value: number): number => Math.max(0, Math.min(LEAD_VOICE_MAX_PERCENT, Math.round(value)));

function buildSteps(input: ComputeLeadVoiceCallKpisInput): LeadVoiceFlowStepResult[] {
  const { signals, isBooked } = input;
  const skipsInfoSteps = signals.leadChoice === 'schedule';
  return LEAD_VOICE_FLOW_STEP_KEYS.map((key) => {
    const signal = signals.steps[key];
    const answered = key === 'booked' ? isBooked : signal.answered;
    return {
      key,
      applicable: !(skipsInfoSteps && isInfoOnlyStep(key)),
      asked: signal.asked || answered,
      answered,
    };
  });
}

function isStepAnswered(steps: readonly LeadVoiceFlowStepResult[], key: LeadVoiceFlowStepKey): boolean {
  return steps.some((step) => step.key === key && step.answered);
}

function sumInterestPoints(input: ComputeLeadVoiceCallKpisInput, steps: readonly LeadVoiceFlowStepResult[]): number {
  const { signals } = input;
  const weights = LEAD_VOICE_INTEREST_WEIGHTS;
  const questionCount = signals.projectQuestions.length;
  let points = 0;
  if (questionCount > 0) points += weights.projectQuestion;
  if (questionCount >= weights.manyProjectQuestionsThreshold) points += weights.manyProjectQuestionsBonus;
  if (signals.leadChoice !== 'none') points += weights.chosePlan[signals.leadChoice];
  if (isStepAnswered(steps, 'motivation')) points += weights.motivation;
  if (isStepAnswered(steps, 'payment')) points += weights.payment;
  if (isStepAnswered(steps, 'period') || isStepAnswered(steps, 'preferredTime')) points += weights.schedulingProgress;
  if (input.isBooked) points += weights.booked;
  if (signals.hostile) points -= weights.hostilePenalty;
  return points;
}

function resolveInterestScore(input: ComputeLeadVoiceCallKpisInput, steps: readonly LeadVoiceFlowStepResult[]): number {
  if (input.signals.connection === 'none') return 0;
  const raw = clampPercent(sumInterestPoints(input, steps));
  if (input.isBooked) return Math.max(raw, LEAD_VOICE_INTEREST_WEIGHTS.bookedFloor);
  if (input.isDeclined || input.signals.declined) return Math.min(raw, LEAD_VOICE_INTEREST_WEIGHTS.declinedCap);
  return raw;
}

/**
 * Derives the audit KPIs of a call: project interest (questions asked), script completion
 * (flow score) and a weighted interest score. Booked/declined come from the call record.
 */
export function computeLeadVoiceCallKpis(input: ComputeLeadVoiceCallKpisInput): LeadVoiceCallKpis {
  const steps = buildSteps(input);
  const applicable = steps.filter((step) => step.applicable);
  const completedSteps = applicable.filter((step) => step.answered).length;
  const interestScore = resolveInterestScore(input, steps);
  const projectQuestionCount = input.signals.projectQuestions.length;
  return {
    projectQuestionCount,
    hasProjectInterest: projectQuestionCount > 0,
    steps,
    applicableSteps: applicable.length,
    completedSteps,
    flowScore: applicable.length === 0 ? 0 : clampPercent((completedSteps / applicable.length) * LEAD_VOICE_MAX_PERCENT),
    interestScore,
    interestLevel: resolveLeadVoiceInterestLevel(interestScore),
  };
}
