/**
 * Spoken line after a successful voice booking. Copy for TTS via tool message.
 */
export function formatBookedAdvisorSpeakMessage(
  advisorName?: string,
): string {
  const name = advisorName?.trim() ?? '';
  if (name.length === 0) {
    return 'Di exactamente: Listo, ya quedó agendada. Te llamará un asesor. ¡Que tengas un buen día!';
  }
  return `Di exactamente: Listo, ya quedó agendada. Te llamará el asesor ${name}. ¡Que tengas un buen día!`;
}

export function formatAdvisorDisplayName(input: {
  readonly name?: string;
  readonly lastName?: string;
}): string {
  return `${input.name?.trim() ?? ''} ${input.lastName?.trim() ?? ''}`.trim();
}
