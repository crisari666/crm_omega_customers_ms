import {
  buildLeadVoicePrompt,
  normalizeProjectTitle,
} from './build-lead-voice-prompt.util';
import { formatVoicePeriodWindowAsk } from './format-voice-period-window-ask.util';

function bogotaNow(hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 9, hour + 5, minute, 0));
}

describe('normalizeProjectTitle', () => {
  it('strips all quotes from embedded titles', () => {
    expect(normalizeProjectTitle('"Valle del Sol" Condominio Campestre')).toBe(
      'Valle del Sol Condominio Campestre',
    );
  });
});

describe('buildLeadVoicePrompt', () => {
  const baseInput = {
    brand: 'La Ceiba',
    location: 'Carmen de Apicalá',
    contactName: 'Test 01',
  };

  it('starts with the greeting marker carrying the brand title', () => {
    const actual = buildLeadVoicePrompt({ ...baseInput, brand: 'GTower', now: bogotaNow(16, 0) });
    expect(actual.split('\n')[0]).toBe(
      'SALUDO_INICIAL: ¡Hola, Test 01! Habla Verónica, asistente comercial de GTower.',
    );
  });

  it('asks schedule vs info before motivation and cleans project title', () => {
    const actual = buildLeadVoicePrompt({
      ...baseInput,
      projectTitle: '"Valle del Sol" Condominio Campestre',
      now: bogotaNow(16, 0),
    });
    expect(actual).toContain('interés en Valle del Sol Condominio Campestre');
    expect(actual).not.toContain('Sol"');
    expect(actual).toContain('Saludo según hora Bogotá ahora: "Buenas tardes"');
    expect(actual).toContain(
      'NUNCA digas "buenas noches" antes de las 18:00 Bogotá',
    );
    const forkIdx = actual.indexOf(
      '¿Agendamos una llamada de 15 minutos con un asesor, o te doy más información del proyecto?',
    );
    const motivationIdx = actual.indexOf('setBuyerMotivation');
    expect(forkIdx).toBeGreaterThan(-1);
    expect(motivationIdx).toBeGreaterThan(forkIdx);
    expect(actual).toContain('Si elige AGENDAR: no preguntes aún construir/inversión ni pago');
    expect(actual).toContain('Si elige MÁS INFORMACIÓN');
    expect(actual).toContain('dayPreference=today SIN preferredTime');
    expect(actual).toContain('NUNCA preguntes "¿A las X o a las Y?"');
    expect(actual).toContain('UNA sola frase');
    expect(actual).toContain('slots[0].scheduledAt');
    expect(actual).toContain('no inventes fecha, hora ni año');
    expect(actual).toContain(
      'Listo, ya quedó agendada y te llamará el asesor Jenny Arias, que tengas buena tarde',
    );
    expect(actual).toContain(formatVoicePeriodWindowAsk('morning'));
    expect(actual).toContain('Buenas noches');
    expect(actual).toContain('continueOnWhatsapp');
    expect(actual).toContain('YA le enviaste la información por WhatsApp');
    expect(actual).toContain(
      'Dame un momento mientras te la envío inmediatamente.',
    );
    expect(actual).toContain('Nunca digas que WhatsApp no es posible');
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
