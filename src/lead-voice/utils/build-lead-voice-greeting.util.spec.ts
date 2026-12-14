import { buildLeadVoiceGreeting } from './build-lead-voice-greeting.util';

describe('buildLeadVoiceGreeting', () => {
  it('greets the contact and names the brand', () => {
    expect(buildLeadVoiceGreeting({ brand: 'GTower', contactName: 'Ana' })).toBe(
      '¡Hola, Ana! Habla Verónica, asistente comercial de GTower.',
    );
  });

  it('omits the name when unknown', () => {
    expect(buildLeadVoiceGreeting({ brand: ' GTower ', contactName: '  ' })).toBe(
      '¡Hola! Habla Verónica, asistente comercial de GTower.',
    );
  });

  it('omits the brand when empty', () => {
    expect(buildLeadVoiceGreeting({ brand: '', contactName: 'Ana' })).toBe(
      '¡Hola, Ana! Habla Verónica, asistente comercial.',
    );
  });
});
