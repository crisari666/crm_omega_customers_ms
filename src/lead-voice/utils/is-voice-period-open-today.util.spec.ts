import { isVoicePeriodOpenToday } from './is-voice-period-open-today.util';

/** Instant that is `hour:minute` Bogotá (UTC-5). */
function bogotaNow(hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 9, hour + 5, minute, 0));
}

describe('isVoicePeriodOpenToday', () => {
  it('at 18:00 Bogotá morning and afternoon are closed; night is open', () => {
    const now = bogotaNow(18, 0);
    expect(isVoicePeriodOpenToday('morning', now)).toBe(false);
    expect(isVoicePeriodOpenToday('afternoon', now)).toBe(false);
    expect(isVoicePeriodOpenToday('night', now)).toBe(true);
  });

  it('at 10:00 Bogotá morning is still open', () => {
    const now = bogotaNow(10, 0);
    expect(isVoicePeriodOpenToday('morning', now)).toBe(true);
    expect(isVoicePeriodOpenToday('afternoon', now)).toBe(true);
    expect(isVoicePeriodOpenToday('night', now)).toBe(true);
  });

  it('at 20:00 Bogotá night is closed', () => {
    expect(isVoicePeriodOpenToday('night', bogotaNow(20, 0))).toBe(false);
  });
});
