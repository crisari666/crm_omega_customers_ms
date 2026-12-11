import { formatCordialFarewell } from './format-cordial-farewell.util';

/**
 * Spoken line after a successful voice booking. One utterance: advisor + farewell.
 */
export function formatBookedAdvisorSpeakMessage(
  advisorName?: string,
  now: Date = new Date(),
): string {
  const name = advisorName?.trim() ?? '';
  const farewell = formatCordialFarewell(now);
  const spoken =
    name.length === 0
      ? `Listo, ya quedó agendada y te llamará un asesor, ${farewell.toLowerCase()}`
      : `Listo, ya quedó agendada y te llamará el asesor ${name}, ${farewell.toLowerCase()}`;
  return `Di TODO esto en UNA sola intervención (mismo turno, una sola frase, sin partir en varios mensajes): ${spoken}`;
}

export function formatAdvisorDisplayName(input: {
  readonly name?: string;
  readonly lastName?: string;
}): string {
  return `${input.name?.trim() ?? ''} ${input.lastName?.trim() ?? ''}`.trim();
}
