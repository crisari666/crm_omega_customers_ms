import { DelayedError } from 'bullmq';
import { LeadVoiceOutboundProcessor } from './lead-voice-outbound.processor';

describe('LeadVoiceOutboundProcessor', () => {
  const inputData = { sessionId: 's1', customerId: 'c1', leadgenId: 'l1', phone: '57300', contactName: 'Ana' };
  let mockOutbound: { executeDelayedDial: jest.Mock };
  let mockJob: { id: string; data: typeof inputData; updateData: jest.Mock; moveToDelayed: jest.Mock };
  let processor: LeadVoiceOutboundProcessor;

  beforeEach(() => {
    mockOutbound = { executeDelayedDial: jest.fn() };
    mockJob = {
      id: 'j1',
      data: inputData,
      updateData: jest.fn().mockResolvedValue(undefined),
      moveToDelayed: jest.fn().mockResolvedValue(undefined),
    };
    processor = new LeadVoiceOutboundProcessor(
      mockOutbound as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
    );
  });

  it('completes the job when the dial is done', async () => {
    mockOutbound.executeDelayedDial.mockResolvedValue({ outcome: 'done' });
    await expect(processor.process(mockJob as never, 'tok')).resolves.toBeUndefined();
    expect(mockJob.moveToDelayed).not.toHaveBeenCalled();
  });

  it('moves the job back to delayed and throws DelayedError on requeue', async () => {
    mockOutbound.executeDelayedDial.mockResolvedValue({ outcome: 'requeue', capacityWaitStartedAt: 1000 });
    const before = Date.now();
    await expect(processor.process(mockJob as never, 'tok')).rejects.toBeInstanceOf(DelayedError);
    expect(mockJob.updateData).toHaveBeenCalledWith({ ...inputData, capacityWaitStartedAt: 1000 });
    const [timestamp, token] = mockJob.moveToDelayed.mock.calls[0];
    expect(token).toBe('tok');
    expect(timestamp).toBeGreaterThanOrEqual(before + 20_000);
  });
});
