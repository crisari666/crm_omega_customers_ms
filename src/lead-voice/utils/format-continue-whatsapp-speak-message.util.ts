import { formatCordialFarewell } from './format-cordial-farewell.util';

/**
 * Spoken line after the lead asks to continue on WhatsApp. One utterance: confirmation + farewell.
 */
export function formatContinueWhatsappSpeakMessage(now: Date = new Date()): string {
  const farewell = formatCordialFarewell(now);
  const spoken = `Perfecto, te envío la información del proyecto por WhatsApp, ${farewell.toLowerCase()}`;
  return `Di TODO esto en UNA sola intervención (mismo turno, una sola frase, sin partir en varios mensajes): ${spoken}`;
}
