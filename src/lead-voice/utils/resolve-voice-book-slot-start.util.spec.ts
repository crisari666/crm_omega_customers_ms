import { resolveVoiceBookSlotStart } from './resolve-voice-book-slot-start.util';

describe('resolveVoiceBookSlotStart', () => {
  const pendingIso = '2026-12-12T21:30:00.000Z';
  const pending = new Date(pendingIso);

  it('prefers pending when LLM invents a past ISO', () => {
    const actual = resolveVoiceBookSlotStart({
      scheduledAt: '2023-10-20T16:15:00-05:00',
      pendingBookAt: pending,
    });
    expect(actual.ok).toBe(true);
    if (!actual.ok) return;
    expect(actual.usedPending).toBe(true);
    expect(actual.llmMismatched).toBe(true);
    expect(actual.slotStart.toISOString()).toBe(pendingIso);
  });

  it('uses pending when LLM ISO matches', () => {
    const actual = resolveVoiceBookSlotStart({
      scheduledAt: pendingIso,
      pendingBookAt: pending,
    });
    expect(actual.ok).toBe(true);
    if (!actual.ok) return;
    expect(actual.usedPending).toBe(true);
    expect(actual.llmMismatched).toBe(false);
    expect(actual.slotStart.toISOString()).toBe(pendingIso);
  });

  it('falls back to LLM ISO when there is no pending', () => {
    const actual = resolveVoiceBookSlotStart({
      scheduledAt: pendingIso,
      pendingBookAt: null,
    });
    expect(actual.ok).toBe(true);
    if (!actual.ok) return;
    expect(actual.usedPending).toBe(false);
    expect(actual.llmMismatched).toBe(false);
    expect(actual.slotStart.toISOString()).toBe(pendingIso);
  });

  it('rejects invalid LLM ISO when there is no pending', () => {
    const actual = resolveVoiceBookSlotStart({
      scheduledAt: 'not-a-date',
      pendingBookAt: undefined,
    });
    expect(actual).toEqual({ ok: false, message: 'scheduledAt inválido' });
  });

  it('uses pending even when LLM ISO is invalid', () => {
    const actual = resolveVoiceBookSlotStart({
      scheduledAt: 'not-a-date',
      pendingBookAt: pending,
    });
    expect(actual.ok).toBe(true);
    if (!actual.ok) return;
    expect(actual.usedPending).toBe(true);
    expect(actual.llmMismatched).toBe(true);
    expect(actual.slotStart.toISOString()).toBe(pendingIso);
  });
});
