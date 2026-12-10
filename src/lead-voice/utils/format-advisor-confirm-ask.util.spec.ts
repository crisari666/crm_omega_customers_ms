import { formatAdvisorConfirmAsk } from './format-advisor-confirm-ask.util';

function bogotaLocal(
  day: number,
  hour: number,
  minute = 0,
): Date {
  return new Date(Date.UTC(2026, 11, day, hour + 5, minute, 0));
}

describe('formatAdvisorConfirmAsk', () => {
  it('builds the fixed confirmation for tomorrow morning', () => {
    const now = bogotaLocal(9, 18, 0);
    const slot = bogotaLocal(10, 9, 0);
    expect(formatAdvisorConfirmAsk(slot, now)).toBe(
      'Para confirmar tu respuesta, ¿quieres que te llame el asesor mañana a las 9 de la mañana?',
    );
  });

  it('uses hoy when the slot is today', () => {
    const now = bogotaLocal(9, 10, 0);
    const slot = bogotaLocal(9, 11, 0);
    expect(formatAdvisorConfirmAsk(slot, now)).toBe(
      'Para confirmar tu respuesta, ¿quieres que te llame el asesor hoy a las 11 de la mañana?',
    );
  });
});
