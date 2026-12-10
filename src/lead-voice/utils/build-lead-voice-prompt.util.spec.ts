import { buildLeadVoicePrompt } from './build-lead-voice-prompt.util';
import { formatVoicePeriodWindowAsk } from './format-voice-period-window-ask.util';

/** Instant that is `hour:minute` Bogotá (UTC-5). */
function bogotaNow(hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 9, hour + 5, minute, 0));
}

describe('buildLeadVoicePrompt', () => {
  const baseInput = {
    brand: 'La Ceiba',
    location: 'Carmen de Apicalá',
    contactName: 'Test 01',
  };

  it('includes confirm phrase and franja windows', () => {
    const actual = buildLeadVoicePrompt({
      ...baseInput,
      projectTitle: 'Valle del Sol',
      now: bogotaNow(10, 0),
    });
    expect(actual).toContain('Verónica, asistente comercial');
    expect(actual).toContain('interés en Valle del Sol');
    expect(actual).toContain(
      'Para confirmar tu respuesta, ¿quieres que te llame el asesor mañana a las 9 de la mañana?',
    );
    expect(actual).toContain('Te llamará el asesor');
    expect(actual).toContain('No inventes un nombre');
    expect(actual).toContain(formatVoicePeriodWindowAsk('morning'));
    expect(actual).toContain('hoy o mañana');
    expect(actual).toContain('Franjas aún abiertas hoy');
    expect(actual).not.toContain('Horarios disponibles:');
  });

  it('at 18:00 Bogotá tells the agent not to offer hoy for morning or afternoon', () => {
    const actual = buildLeadVoicePrompt({
      ...baseInput,
      now: bogotaNow(18, 0),
    });
    expect(actual).toContain('Hora aproximada Bogotá: 18:00');
    expect(actual).toContain('en la noche');
    expect(actual).toContain('Franjas ya cerradas hoy (en la mañana, en la tarde)');
    expect(actual).toContain('NO ofrezcas hoy');
    expect(actual).toContain('NO preguntes "hoy"');
  });

  it('asks for project interest when no project title is known', () => {
    const actual = buildLeadVoicePrompt({
      ...baseInput,
      now: bogotaNow(10, 0),
    });
    expect(actual).toContain(
      'pregunta brevemente en qué tipo de lote o proyecto está interesado',
    );
    expect(actual).not.toContain('YA tiene interés');
  });
});
