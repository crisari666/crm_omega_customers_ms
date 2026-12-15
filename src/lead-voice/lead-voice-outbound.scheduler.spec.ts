import { LeadVoiceOutboundScheduler } from './lead-voice-outbound.scheduler';

describe('LeadVoiceOutboundScheduler', () => {
  const inputJob = { sessionId: 's1', customerId: 'c1', leadgenId: 'l1', phone: '57300', contactName: 'Ana' };
  const outboundDelayMs = 120_000;
  let mockQueue: { add: jest.Mock; remove: jest.Mock };
  let mockWindow: { executeResolveNextAllowed: jest.Mock };
  let scheduler: LeadVoiceOutboundScheduler;

  beforeEach(() => {
    mockQueue = { add: jest.fn().mockResolvedValue(undefined), remove: jest.fn().mockResolvedValue(undefined) };
    mockWindow = { executeResolveNextAllowed: jest.fn() };
    scheduler = new LeadVoiceOutboundScheduler(
      mockQueue as never,
      { executeGetOutboundDelayMs: jest.fn().mockResolvedValue(outboundDelayMs) } as never,
      mockWindow as never,
    );
  });

  it('schedules the first dial after the form delay without consulting the calling window', async () => {
    await scheduler.executeSchedule(inputJob);
    expect(mockWindow.executeResolveNextAllowed).not.toHaveBeenCalled();
    const [, , options] = mockQueue.add.mock.calls[0];
    expect(options.delay).toBe(outboundDelayMs);
  });

  it('pushes a re-dial into the next calling window opening', async () => {
    const mockOpensAt = new Date(Date.now() + 3_600_000);
    mockWindow.executeResolveNextAllowed.mockResolvedValue(mockOpensAt);
    const actualRunAt = await scheduler.executeScheduleAt({ ...inputJob, trigger: 'retry' }, new Date());
    expect(actualRunAt).toBe(mockOpensAt);
    const [, , options] = mockQueue.add.mock.calls[0];
    expect(options.delay).toBeGreaterThan(3_000_000);
  });
});
