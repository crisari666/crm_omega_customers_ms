import { Types } from 'mongoose';
import { LeadVoiceEventsService } from './lead-voice-events.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['select', 'lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadVoiceEventsService call.voice_connection_closed', () => {
  const sessionId = new Types.ObjectId().toHexString();
  const flowId = `lead-voice:${sessionId}`;
  let voiceCallStatus: string;
  let mockPatch: jest.Mock;
  let service: LeadVoiceEventsService;

  beforeEach(() => {
    voiceCallStatus = 'in_progress';
    mockPatch = jest.fn().mockResolvedValue(undefined);
    service = new LeadVoiceEventsService(
      { findById: jest.fn().mockImplementation(() => chain({ voiceCallStatus })) } as never,
      {} as never,
      { executePatchVoiceStatus: mockPatch } as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it.each(['no-answer', 'busy', 'canceled', 'failed'])(
    'closes an active call as failed/no_answer when Twilio reports %s',
    async (callStatus) => {
      await service.executeHandle({ action: 'call.voice_connection_closed', flowId, callStatus, callSid: 'CA1' });
      expect(mockPatch).toHaveBeenCalledWith({
        sessionId,
        voiceCallStatus: 'failed',
        failureReason: 'no_answer',
        callSid: 'CA1',
      });
    },
  );

  it('closes a connected call as completed (no retry)', async () => {
    await service.executeHandle({ action: 'call.voice_connection_closed', flowId, callStatus: 'completed' });
    expect(mockPatch).toHaveBeenCalledWith(expect.objectContaining({ voiceCallStatus: 'completed' }));
  });

  it('analyzes the latest call after the transcript is stored', async () => {
    const callId = new Types.ObjectId();
    const mockAnalyze = jest.fn().mockResolvedValue(null);
    const localService = new LeadVoiceEventsService(
      {
        findById: jest
          .fn()
          .mockImplementation(() => chain({ _id: new Types.ObjectId(), customerId: new Types.ObjectId(), voiceCallStatus })),
      } as never,
      { create: jest.fn().mockResolvedValue({}) } as never,
      { executePatchVoiceStatus: mockPatch } as never,
      {
        findLatestCallId: jest.fn().mockResolvedValue(callId),
        executeMarkTranscript: jest.fn().mockResolvedValue(undefined),
      } as never,
      { executeAnalyzeCall: mockAnalyze } as never,
      { ingestVoiceCallEvent: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await localService.executeHandle({
      action: 'call.transcript_complete',
      flowId,
      segments: [{ role: 'user', content: 'Hola' }],
    });
    expect(mockAnalyze).toHaveBeenCalledWith({ callId, source: 'pipeline' });
  });

  it('does nothing when the call already has an outcome', async () => {
    voiceCallStatus = 'voicemail';
    await service.executeHandle({ action: 'call.voice_connection_closed', flowId, callStatus: 'no-answer' });
    expect(mockPatch).not.toHaveBeenCalled();
  });
});
