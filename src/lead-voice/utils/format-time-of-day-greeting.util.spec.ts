import { formatTimeOfDayGreeting } from './format-time-of-day-greeting.util';

function bogotaNow(hour: number): Date {
  return new Date(Date.UTC(2026, 11, 9, hour + 5, 0, 0));
}

describe('formatTimeOfDayGreeting', () => {
  it('maps Bogotá hour to the spoken greeting', () => {
    expect(formatTimeOfDayGreeting(bogotaNow(10))).toBe('Buenos días');
    expect(formatTimeOfDayGreeting(bogotaNow(16))).toBe('Buenas tardes');
    expect(formatTimeOfDayGreeting(bogotaNow(20))).toBe('Buenas noches');
  });
});
