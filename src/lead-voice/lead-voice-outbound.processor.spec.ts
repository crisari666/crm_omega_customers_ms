import { DelayedError } from 'bullmq';
import { LeadVoiceOutboundProcessor } from './lead-voice-outbound.processor';

describe('LeadVoiceOutboundProcessor', () => {
  const inputData = { sessionId: 's1', customerId: 'c1', leadgenId: 'l1', phone: '57300', contactName: 'Ana' };
  let mockOutbound: { executeDelayedDial: jest.Mock };
  let mockJob: { id: string; data: typeof inputData; updateData: jest.Mock; moveToDelayed: jest.Mock };
  let mockWindow: { executeResolveNextAllowed: jest.Mock };
  let processor: LeadVoiceOutboundProcessor;

  beforeEach(() => {
    mockOutbound = { executeDelayedDial: jest.fn() };
    mockWindow = { executeResolveNextAllowed: jest.fn().mockImplementation(async (instant: Date) => instant) };
    mockJob = {
      id: 'j1',
      data: inputData,
      updateData: jest.fn().mockResolvedValue(undefined),
      moveToDelayed: jest.fn().mockResolvedValue(undefined),
    };
    processor = new LeadVoiceOutboundProcessor(
      mockOutbound as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
      mockWindow as never,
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

  it('dials the first automatic job even outside the calling window', async () => {
    mockWindow.executeResolveNextAllowed.mockResolvedValue(new Date(Date.now() + 3_600_000));
    mockJob.data = { ...inputData, trigger: 'auto' } as never;
    mockOutbound.executeDelayedDial.mockResolvedValue({ outcome: 'done' });
    await expect(processor.process(mockJob as never, 'tok')).resolves.toBeUndefined();
    expect(mockWindow.executeResolveNextAllowed).not.toHaveBeenCalled();
    expect(mockOutbound.executeDelayedDial).toHaveBeenCalled();
  });

  it('defers a retry dial outside the calling window without dialing', async () => {
    const mockOpensAt = new Date(Date.now() + 3_600_000);
    mockWindow.executeResolveNextAllowed.mockResolvedValue(mockOpensAt);
    mockJob.data = { ...inputData, trigger: 'retry' } as never;
    await expect(processor.process(mockJob as never, 'tok')).rejects.toBeInstanceOf(DelayedError);
    expect(mockJob.moveToDelayed).toHaveBeenCalledWith(mockOpensAt.getTime(), 'tok');
    expect(mockOutbound.executeDelayedDial).not.toHaveBeenCalled();
  });

  it('dials a manual job even outside the calling window', async () => {
    mockJob.data = { ...inputData, trigger: 'manual' } as never;
    mockOutbound.executeDelayedDial.mockResolvedValue({ outcome: 'done' });
    await expect(processor.process(mockJob as never, 'tok')).resolves.toBeUndefined();
    expect(mockWindow.executeResolveNextAllowed).not.toHaveBeenCalled();
  });
});
