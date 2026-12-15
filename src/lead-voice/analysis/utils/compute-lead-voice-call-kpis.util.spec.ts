import type { LeadVoiceCallSignals } from '../../types/lead-voice-call-signals.type';
import { buildSilentLeadVoiceSignals } from './build-silent-lead-voice-signals.util';
import { computeLeadVoiceCallKpis } from './compute-lead-voice-call-kpis.util';

const buildSignals = (overrides: Partial<LeadVoiceCallSignals> = {}): LeadVoiceCallSignals => ({
  ...buildSilentLeadVoiceSignals(),
  connection: 'good',
  connectionReason: 'ok',
  ...overrides,
});

const answered = { asked: true, answered: true };

describe('computeLeadVoiceCallKpis', () => {
  it('scores a lead that never spoke as no interest and zero flow', () => {
    const actual = computeLeadVoiceCallKpis({ signals: buildSilentLeadVoiceSignals(), isBooked: false, isDeclined: false });
    expect(actual.interestScore).toBe(0);
    expect(actual.interestLevel).toBe('none');
    expect(actual.flowScore).toBe(0);
    expect(actual.hasProjectInterest).toBe(false);
  });

  it('counts project questions as interest', () => {
    const inputSignals = buildSignals({ projectQuestions: ['¿Precio?'] });
    const actual = computeLeadVoiceCallKpis({ signals: inputSignals, isBooked: false, isDeclined: false });
    expect(actual.hasProjectInterest).toBe(true);
    expect(actual.projectQuestionCount).toBe(1);
    expect(actual.interestScore).toBe(25);
    expect(actual.interestLevel).toBe('low');
  });

  it('adds a bonus for many questions and the info flow answers', () => {
    const inputSignals = buildSignals({
      projectQuestions: ['a', 'b', 'c'],
      leadChoice: 'info',
      steps: { ...buildSilentLeadVoiceSignals().steps, choice: answered, motivation: answered, payment: answered },
    });
    const actual = computeLeadVoiceCallKpis({ signals: inputSignals, isBooked: false, isDeclined: false });
    expect(actual.interestScore).toBe(25 + 10 + 15 + 10 + 10);
    expect(actual.interestLevel).toBe('high');
  });

  it('skips motivation and payment when the lead goes straight to scheduling', () => {
    const inputSignals = buildSignals({
      leadChoice: 'schedule',
      steps: { ...buildSilentLeadVoiceSignals().steps, choice: answered, period: answered },
    });
    const actual = computeLeadVoiceCallKpis({ signals: inputSignals, isBooked: false, isDeclined: false });
    expect(actual.applicableSteps).toBe(4);
    expect(actual.completedSteps).toBe(2);
    expect(actual.flowScore).toBe(50);
  });

  it('takes booked from the call record and floors the interest', () => {
    const inputSignals = buildSignals({ leadChoice: 'schedule' });
    const actual = computeLeadVoiceCallKpis({ signals: inputSignals, isBooked: true, isDeclined: false });
    expect(actual.steps.find((step) => step.key === 'booked')?.answered).toBe(true);
    expect(actual.interestScore).toBeGreaterThanOrEqual(80);
    expect(actual.interestLevel).toBe('high');
  });

  it('caps a declined call and penalises hostility', () => {
    const inputDeclined = buildSignals({ projectQuestions: ['a', 'b', 'c'], leadChoice: 'info' });
    const declined = computeLeadVoiceCallKpis({ signals: inputDeclined, isBooked: false, isDeclined: true });
    expect(declined.interestScore).toBeLessThanOrEqual(10);
    const inputHostile = buildSignals({ projectQuestions: ['a'], hostile: true });
    const hostile = computeLeadVoiceCallKpis({ signals: inputHostile, isBooked: false, isDeclined: false });
    expect(hostile.interestScore).toBe(0);
  });
});
