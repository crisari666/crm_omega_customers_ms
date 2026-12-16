import { buildLeadVoiceAnalysisPrompt } from './build-lead-voice-analysis-prompt.util';

describe('buildLeadVoiceAnalysisPrompt', () => {
  it('asks for json (required by json_object mode) and labels the speakers', () => {
    const actual = buildLeadVoiceAnalysisPrompt([
      { direction: 'outbound', body: 'Hola, habla Verónica' },
      { direction: 'inbound', body: '  ¿Aló?  ' },
    ]);
    expect(actual.system.toLowerCase()).toContain('json');
    expect(actual.user).toContain('Agente: Hola, habla Verónica');
    expect(actual.user).toContain('Lead: ¿Aló?');
    expect(actual.user.toLowerCase()).toContain('json');
    expect(actual.system).toContain('whatsappRequested');
  });
});
