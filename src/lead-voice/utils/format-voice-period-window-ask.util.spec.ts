import { formatVoicePeriodWindowAsk } from './format-voice-period-window-ask.util';

describe('formatVoicePeriodWindowAsk', () => {
  it('uses VOICE_CALL_PERIOD_WINDOWS for spoken asks', () => {
    expect(formatVoicePeriodWindowAsk('morning')).toBe(
      'Entre la franja horaria de 9 a 12, ¿a qué hora te gustaría recibir la llamada?',
    );
    expect(formatVoicePeriodWindowAsk('afternoon')).toBe(
      'Entre la franja horaria de 2 a 5 de la tarde, ¿a qué hora te gustaría recibir la llamada?',
    );
    expect(formatVoicePeriodWindowAsk('night')).toBe(
      'Entre la franja horaria de 6 a 8 de la noche, ¿a qué hora te gustaría recibir la llamada?',
    );
  });
});
