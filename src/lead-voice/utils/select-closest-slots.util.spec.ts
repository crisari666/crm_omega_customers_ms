import { selectClosestSlots } from './select-closest-slots.util';

/** Bogotá local wall time as a UTC Date (UTC = Bogotá + 5h). */
function bogotaLocal(hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 10, hour + 5, minute, 0));
}

describe('selectClosestSlots', () => {
  const starts = [
    bogotaLocal(13, 0),
    bogotaLocal(14, 0),
    bogotaLocal(15, 30),
    bogotaLocal(16, 0),
  ];

  it('returns the closest slot to preferredMinutes plus one alternate', () => {
    const actual = selectClosestSlots({
      starts,
      preferredMinutes: 14 * 60 + 15,
      maxSlots: 2,
    });
    expect(actual).toHaveLength(2);
    expect(actual[0].toISOString()).toBe(bogotaLocal(14, 0).toISOString());
    // Tied distance (75m): earliest start wins as alternate.
    expect(actual[1].toISOString()).toBe(bogotaLocal(13, 0).toISOString());
  });

  it('returns earliest starts when preferredMinutes is omitted', () => {
    const actual = selectClosestSlots({ starts, maxSlots: 2 });
    expect(actual).toHaveLength(2);
    expect(actual[0].toISOString()).toBe(bogotaLocal(13, 0).toISOString());
    expect(actual[1].toISOString()).toBe(bogotaLocal(14, 0).toISOString());
  });
});
