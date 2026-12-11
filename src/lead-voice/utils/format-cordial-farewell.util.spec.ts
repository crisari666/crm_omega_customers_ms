import { formatCordialFarewell } from './format-cordial-farewell.util';

function bogotaNow(hour: number): Date {
  return new Date(Date.UTC(2026, 11, 9, hour + 5, 0, 0));
}

describe('formatCordialFarewell', () => {
  it('picks farewell by Bogotá hour', () => {
    expect(formatCordialFarewell(bogotaNow(10))).toBe('Que tengas buen día');
    expect(formatCordialFarewell(bogotaNow(16))).toBe('Que tengas buena tarde');
    expect(formatCordialFarewell(bogotaNow(20))).toBe('Buenas noches');
  });
});
