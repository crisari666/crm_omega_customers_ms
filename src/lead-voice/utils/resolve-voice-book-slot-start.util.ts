export type ResolveVoiceBookSlotStartInput = {
  readonly scheduledAt: string;
  readonly pendingBookAt?: Date | null;
};

export type ResolveVoiceBookSlotStartResult =
  | {
      readonly ok: true;
      readonly slotStart: Date;
      readonly usedPending: boolean;
      readonly llmMismatched: boolean;
    }
  | { readonly ok: false; readonly message: string };

/**
 * Prefers the session pending confirm slot over a possibly invented LLM ISO.
 */
export function resolveVoiceBookSlotStart(
  input: ResolveVoiceBookSlotStartInput,
): ResolveVoiceBookSlotStartResult {
  const llmStart = new Date(input.scheduledAt);
  const llmValid = !Number.isNaN(llmStart.getTime());
  const pending =
    input.pendingBookAt != null ? new Date(input.pendingBookAt) : null;
  const pendingValid =
    pending != null && !Number.isNaN(pending.getTime());
  if (pendingValid && pending != null) {
    const llmMismatched = !llmValid || llmStart.getTime() !== pending.getTime();
    return {
      ok: true,
      slotStart: pending,
      usedPending: true,
      llmMismatched,
    };
  }
  if (!llmValid) {
    return { ok: false, message: 'scheduledAt inválido' };
  }
  return {
    ok: true,
    slotStart: llmStart,
    usedPending: false,
    llmMismatched: false,
  };
}
