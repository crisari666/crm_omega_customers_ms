import { formatContinueWhatsappSpeakMessage } from './format-continue-whatsapp-speak-message.util';

describe('formatContinueWhatsappSpeakMessage', () => {
  it('tells the lead the project information was already sent on WhatsApp', () => {
    const actual = formatContinueWhatsappSpeakMessage(new Date('2026-12-18T21:00:00.000Z'));
    expect(actual).toContain('ya te envié la información del proyecto por WhatsApp');
    expect(actual).toContain('UNA sola intervención');
  });
});
