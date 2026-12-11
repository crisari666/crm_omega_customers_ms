import { formatBookedAdvisorSpeakMessage } from './format-booked-advisor-speak-message.util';

function bogotaNow(hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 9, hour + 5, minute, 0));
}

describe('formatBookedAdvisorSpeakMessage', () => {
  it('keeps advisor and farewell in one speak clause', () => {
    const actual = formatBookedAdvisorSpeakMessage(
      'Jenny Arias',
      bogotaNow(16, 0),
    );
    expect(actual).toContain('UNA sola intervención');
    expect(actual).toContain(
      'Listo, ya quedó agendada y te llamará el asesor Jenny Arias, que tengas buena tarde',
    );
    expect(actual).not.toMatch(/agendada\.\s/);
  });

  it('includes night farewell when name is missing', () => {
    const actual = formatBookedAdvisorSpeakMessage(undefined, bogotaNow(20, 0));
    expect(actual).toContain(
      'Listo, ya quedó agendada y te llamará un asesor, buenas noches',
    );
  });
});
