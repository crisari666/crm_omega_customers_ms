import { BOGOTA_UTC_OFFSET_HOURS } from '../constants/lead-call-slots.constants';
import { buildPeriodSlotStarts } from './build-period-slot-starts.util';

const HOUR_MS = 60 * 60 * 1000;
const toBogotaWeekday = (date: Date): number =>
  new Date(date.getTime() + BOGOTA_UTC_OFFSET_HOURS * HOUR_MS).getUTCDay();

describe('buildPeriodSlotStarts', () => {
  /** Wednesday 2026-10-14 16:00 Bogota — lookahead covers Sat 17 and Sun 18. */
  const wednesdayAfternoon = new Date('2026-10-14T21:00:00.000Z');

  it('never includes Bogota Sunday starts across a 7-day lookahead', () => {
    const starts = buildPeriodSlotStarts({
      period: 'morning',
      now: wednesdayAfternoon,
      lookaheadDays: 7,
    });
    expect(starts.length).toBeGreaterThan(0);
    for (const start of starts) {
      expect(toBogotaWeekday(start)).not.toBe(0);
    }
  });

  it('includes Saturday morning slots in Bogota', () => {
    const starts = buildPeriodSlotStarts({
      period: 'morning',
      now: wednesdayAfternoon,
      lookaheadDays: 7,
    });
    const saturdayStarts = starts.filter((start) => toBogotaWeekday(start) === 6);
    expect(saturdayStarts.length).toBeGreaterThan(0);
    // 2026-10-17 09:00 Bogota = 14:00Z
    expect(saturdayStarts.map((start) => start.toISOString())).toContain('2026-10-17T14:00:00.000Z');
  });
});
