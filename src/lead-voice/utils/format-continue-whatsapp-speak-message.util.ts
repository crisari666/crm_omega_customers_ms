import { formatCordialFarewell } from './format-cordial-farewell.util';

/**
 * Spoken line after the WhatsApp project information was sent. One utterance: confirmation + farewell.
 */
export function formatContinueWhatsappSpeakMessage(now: Date = new Date()): string {
  const farewell = formatCordialFarewell(now);
  const spoken = `Listo, ya te envié la información del proyecto por WhatsApp, ${farewell.toLowerCase()}`;
  return `Di TODO esto en UNA sola intervención (mismo turno, una sola frase, sin partir en varios mensajes): ${spoken}`;
}
