import { isInsideCallWindow, resolveNextCallWindowStart } from './resolve-next-call-window-start.util';

const window = { windowStartHour: 8, windowEndHour: 20 } as const;
// Bogota is UTC-5: 08:00 Bogota = 13:00Z.
describe('resolveNextCallWindowStart', () => {
  it('keeps an instant inside the window', () => {
    const inputInstant = new Date('2026-12-14T15:30:00.000Z');
    expect(resolveNextCallWindowStart({ instant: inputInstant, ...window })).toEqual(inputInstant);
  });
  it('moves an early-morning instant to 8am the same Bogota day', () => {
    const inputInstant = new Date('2026-12-14T10:00:00.000Z');
    expect(resolveNextCallWindowStart({ instant: inputInstant, ...window })).toEqual(
      new Date('2026-12-14T13:00:00.000Z'),
    );
  });
  it('moves a night instant to 8am the next Bogota day', () => {
    const inputInstant = new Date('2026-12-15T01:30:00.000Z');
    expect(resolveNextCallWindowStart({ instant: inputInstant, ...window })).toEqual(
      new Date('2026-12-15T13:00:00.000Z'),
    );
  });
  it('treats the end hour as closed and the start hour as open', () => {
    expect(isInsideCallWindow({ instant: new Date('2026-12-14T13:00:00.000Z'), ...window })).toBe(true);
    expect(isInsideCallWindow({ instant: new Date('2026-12-15T01:00:00.000Z'), ...window })).toBe(false);
  });
});
