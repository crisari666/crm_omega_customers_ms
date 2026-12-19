import { resolveLaterDate } from './resolve-later-date.util';

describe('resolveLaterDate', () => {
  const earlier = new Date('2026-12-18T10:00:00.000Z');
  const later = new Date('2026-12-18T12:00:00.000Z');

  it('returns the later date', () => {
    expect(resolveLaterDate(earlier, later)).toBe(later);
    expect(resolveLaterDate(later, earlier)).toBe(later);
  });

  it('returns the defined date when the other is missing', () => {
    expect(resolveLaterDate(earlier, undefined)).toBe(earlier);
    expect(resolveLaterDate(undefined, later)).toBe(later);
    expect(resolveLaterDate(undefined, undefined)).toBeUndefined();
  });
});
