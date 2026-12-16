import { parseLeadVoiceCallSignals } from './parse-lead-voice-call-signals.util';

describe('parseLeadVoiceCallSignals', () => {
  const inputValid = JSON.stringify({
    connection: 'good',
    connectionReason: 'Conversó normal',
    projectQuestions: ['¿Cuánto cuesta?', '  ', 42],
    leadChoice: 'info',
    steps: { choice: { asked: true, answered: true }, payment: { answered: true } },
    declined: false,
    hostile: true,
    whatsappRequested: true,
  });

  it('parses a valid answer and fills the missing steps', () => {
    const actual = parseLeadVoiceCallSignals(inputValid);
    expect(actual?.connection).toBe('good');
    expect(actual?.projectQuestions).toEqual(['¿Cuánto cuesta?']);
    expect(actual?.leadChoice).toBe('info');
    expect(actual?.hostile).toBe(true);
    expect(actual?.whatsappRequested).toBe(true);
    expect(actual?.steps.choice).toEqual({ asked: true, answered: true });
    expect(actual?.steps.payment).toEqual({ asked: true, answered: true });
    expect(actual?.steps.booked).toEqual({ asked: false, answered: false });
  });

  it('extracts the json from a markdown fenced answer', () => {
    const actual = parseLeadVoiceCallSignals(`\`\`\`json\n${inputValid}\n\`\`\``);
    expect(actual?.connection).toBe('good');
  });

  it('defaults an unknown leadChoice to none', () => {
    const actual = parseLeadVoiceCallSignals('{"connection":"poor","leadChoice":"maybe"}');
    expect(actual?.leadChoice).toBe('none');
    expect(actual?.connection).toBe('poor');
    expect(actual?.whatsappRequested).toBe(false);
  });

  it.each(['', 'not json', '{"connection":"excellent"}', '[1,2]', '{"leadChoice":"info"}'])(
    'returns null for unusable answer %p',
    (inputRaw) => {
      expect(parseLeadVoiceCallSignals(inputRaw)).toBeNull();
    },
  );

  it('caps the number of project questions', () => {
    const inputQuestions = Array.from({ length: 30 }, (_, index) => `pregunta ${index}`);
    const actual = parseLeadVoiceCallSignals(JSON.stringify({ connection: 'good', projectQuestions: inputQuestions }));
    expect(actual?.projectQuestions).toHaveLength(10);
  });
});
