import { formatCallSlotDay, formatCallSlotTime } from './format-call-slot-date.util';

describe('formatCallSlotDate day and time', () => {
  const inputDate = new Date('2026-12-11T14:00:00.000Z');

  it('formats the Bogota day without time', () => {
    const actual = formatCallSlotDay(inputDate);
    expect(actual).toBe('viernes 11 de diciembre');
  });

  it('formats the Bogota time as 12-hour clock', () => {
    const actual = formatCallSlotTime(inputDate);
    expect(actual).toMatch(/^9:00 a\.\s?m\.$/);
  });
});
