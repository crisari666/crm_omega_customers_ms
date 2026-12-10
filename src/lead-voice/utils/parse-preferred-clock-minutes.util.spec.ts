import { parsePreferredClockMinutes } from './parse-preferred-clock-minutes.util';

describe('parsePreferredClockMinutes', () => {
  it('parses HH:mm and bare afternoon hours', () => {
    expect(parsePreferredClockMinutes('14:00')).toBe(14 * 60);
    expect(parsePreferredClockMinutes('2:30')).toBe(14 * 60 + 30);
    expect(parsePreferredClockMinutes('2')).toBe(14 * 60);
    expect(parsePreferredClockMinutes('9:00')).toBe(9 * 60);
  });

  it('parses light Spanish forms', () => {
    expect(parsePreferredClockMinutes('a las 2')).toBe(14 * 60);
    expect(parsePreferredClockMinutes('las 3 y media')).toBe(15 * 60 + 30);
  });

  it('returns null for empty or invalid input', () => {
    expect(parsePreferredClockMinutes('')).toBeNull();
    expect(parsePreferredClockMinutes('tarde')).toBeNull();
  });
});
