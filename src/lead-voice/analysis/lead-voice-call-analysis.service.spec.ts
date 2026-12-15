import { Types } from 'mongoose';
import { LeadVoiceCallAnalysisService } from './lead-voice-call-analysis.service';
import { buildSilentLeadVoiceSignals } from './utils/build-silent-lead-voice-signals.util';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['sort', 'select', 'lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadVoiceCallAnalysisService', () => {
  const callId = new Types.ObjectId();
  const sessionId = new Types.ObjectId();
  let callDoc: Record<string, unknown>;
  let lines: Array<{ direction: string; body: string }>;
  let callModel: { findById: jest.Mock; updateOne: jest.Mock };
  let messageModel: { find: jest.Mock };
  let llmService: { executeExtractSignals: jest.Mock };
  let badConnection: { executeReact: jest.Mock };
  let service: LeadVoiceCallAnalysisService;

  beforeEach(() => {
    callDoc = { _id: callId, sessionId, status: 'completed' };
    lines = [
      { direction: 'outbound', body: 'Hola, habla Verónica' },
      { direction: 'inbound', body: '¿Cuánto cuesta el lote?' },
    ];
    callModel = {
      findById: jest.fn().mockImplementation(() => chain(callDoc)),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    messageModel = { find: jest.fn().mockImplementation(() => chain(lines)) };
    llmService = {
      executeExtractSignals: jest.fn().mockResolvedValue({
        model: 'deepseek-chat',
        signals: { ...buildSilentLeadVoiceSignals(), connection: 'good', projectQuestions: ['¿Cuánto cuesta el lote?'] },
      }),
    };
    badConnection = { executeReact: jest.fn().mockResolvedValue('reset') };
    service = new LeadVoiceCallAnalysisService(
      callModel as never,
      messageModel as never,
      llmService as never,
      badConnection as never,
    );
  });

  it('stores the analysis with code-computed KPIs and reacts for live calls', async () => {
    const actual = await service.executeAnalyzeCall({ callId, source: 'pipeline' });
    expect(actual?.hasProjectInterest).toBe(true);
    expect(actual?.interestScore).toBe(25);
    expect(callModel.updateOne).toHaveBeenCalledWith(
      { _id: callId },
      expect.objectContaining({ $set: expect.objectContaining({ analysisModel: 'deepseek-chat' }) }),
    );
    expect(badConnection.executeReact).toHaveBeenCalledWith(
      expect.objectContaining({ callId, sessionId, connection: 'good' }),
    );
  });

  it('never reacts (no re-dial) for manual analyses', async () => {
    await service.executeAnalyzeCall({ callId, source: 'manual' });
    expect(badConnection.executeReact).not.toHaveBeenCalled();
  });

  it('skips the LLM and marks the connection as none when the lead never spoke', async () => {
    lines = [{ direction: 'outbound', body: 'Aló, ¿me escucha?' }];
    const actual = await service.executeAnalyzeCall({ callId, source: 'pipeline' });
    expect(llmService.executeExtractSignals).not.toHaveBeenCalled();
    expect(actual?.connection).toBe('none');
    expect(actual?.model).toBe('none');
    expect(badConnection.executeReact).toHaveBeenCalledWith(expect.objectContaining({ connection: 'none' }));
  });

  it('records no_transcript and treats the call as healthy', async () => {
    lines = [];
    const actual = await service.executeAnalyzeCall({ callId, source: 'pipeline' });
    expect(actual).toBeNull();
    expect(callModel.updateOne).toHaveBeenCalledWith({ _id: callId }, { $set: { analysisError: 'no_transcript' } });
    expect(badConnection.executeReact).toHaveBeenCalledWith(expect.objectContaining({ connection: 'good' }));
  });

  it('never throws when DeepSeek fails and stores the error', async () => {
    llmService.executeExtractSignals.mockRejectedValue(new Error('timeout'));
    await expect(service.executeAnalyzeCall({ callId, source: 'pipeline' })).resolves.toBeNull();
    expect(callModel.updateOne).toHaveBeenCalledWith({ _id: callId }, { $set: { analysisError: 'timeout' } });
    expect(badConnection.executeReact).toHaveBeenCalledWith(expect.objectContaining({ connection: 'good' }));
  });

  it('marks a booked call as booked in the flow', async () => {
    callDoc.status = 'booked';
    const actual = await service.executeAnalyzeCall({ callId, source: 'manual' });
    expect(actual?.steps.find((step) => step.key === 'booked')?.answered).toBe(true);
    expect(actual?.interestLevel).toBe('high');
  });
});
