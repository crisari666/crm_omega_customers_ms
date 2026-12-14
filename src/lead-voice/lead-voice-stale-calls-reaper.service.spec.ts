import { Types } from 'mongoose';
import { LEAD_VOICE_STALE_CALL_MS } from './constants/lead-voice.constants';
import { LeadVoiceStaleCallsReaperService } from './lead-voice-stale-calls-reaper.service';

describe('LeadVoiceStaleCallsReaperService', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  let mockFind: jest.Mock;
  let mockPatch: jest.Mock;
  let service: LeadVoiceStaleCallsReaperService;

  const buildFindChain = (rows: Array<{ _id: Types.ObjectId }>): Record<string, jest.Mock> => {
    const chain: Record<string, jest.Mock> = {};
    ['select', 'limit', 'lean'].forEach((name) => {
      chain[name] = jest.fn().mockReturnValue(chain);
    });
    chain.exec = jest.fn().mockResolvedValue(rows);
    return chain;
  };

  beforeEach(() => {
    mockFind = jest.fn();
    mockPatch = jest.fn().mockResolvedValue(undefined);
    service = new LeadVoiceStaleCallsReaperService(
      { find: mockFind } as never,
      { executePatchVoiceStatus: mockPatch } as never,
    );
  });

  it('closes stale dialing/in_progress sessions as completed', async () => {
    const staleId = new Types.ObjectId();
    mockFind.mockReturnValue(buildFindChain([{ _id: staleId }]));
    const actualClosed = await service.executeReapStaleCalls(now);
    expect(actualClosed).toBe(1);
    expect(mockFind).toHaveBeenCalledWith({
      flowVersion: 'voice',
      voiceCallStatus: { $in: ['dialing', 'in_progress'] },
      lastVoiceCallAt: { $lt: new Date(now.getTime() - LEAD_VOICE_STALE_CALL_MS) },
    });
    expect(mockPatch).toHaveBeenCalledWith({
      sessionId: staleId.toHexString(),
      voiceCallStatus: 'completed',
    });
  });

  it('does nothing when no session is stale', async () => {
    mockFind.mockReturnValue(buildFindChain([]));
    expect(await service.executeReapStaleCalls(now)).toBe(0);
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('never throws from the cron entrypoint', async () => {
    mockFind.mockImplementation(() => {
      throw new Error('mongo down');
    });
    await expect(service.executeScheduledReap()).resolves.toBeUndefined();
  });
});
