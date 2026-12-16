import { Types } from 'mongoose';
import { LeadVoiceRetryService } from './lead-voice-retry.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['select', 'lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadVoiceRetryService', () => {
  const sessionObjectId = new Types.ObjectId();
  const sessionId = sessionObjectId.toHexString();
  const mockPolicy = { retryDelaysMinutes: [10, 180], windowStartHour: 8, windowEndHour: 20, fallbackToAgent: true };
  let sessionDoc: Record<string, unknown>;
  let sessionModel: { findById: jest.Mock; updateOne: jest.Mock };
  let scheduler: { executeScheduleAt: jest.Mock };
  let handoff: { executeHandoff: jest.Mock };
  let service: LeadVoiceRetryService;

  beforeEach(() => {
    sessionDoc = {
      _id: sessionObjectId,
      customerId: new Types.ObjectId(),
      flowVersion: 'voice',
      status: 'active',
      waId: '573001112233',
      profileName: 'Ana',
      formId: 'form-1',
      voiceRetryIndex: 0,
    };
    sessionModel = {
      findById: jest.fn().mockImplementation(() => chain(sessionDoc)),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    scheduler = { executeScheduleAt: jest.fn().mockImplementation(async (_job: unknown, runAt: Date) => runAt) };
    handoff = { executeHandoff: jest.fn().mockResolvedValue('not_applicable') };
    service = new LeadVoiceRetryService(
      sessionModel as never,
      { findById: jest.fn().mockReturnValue(chain({ phone: '573001112233', name: 'Ana', lastName: 'Ruiz' })) } as never,
      { executeGetOrCreate: jest.fn().mockResolvedValue({ voiceRetryPolicy: mockPolicy }) } as never,
      scheduler as never,
      handoff as never,
    );
  });

  it('schedules the next retry with the delay of the current index and advances the index', async () => {
    const before = Date.now();
    const actual = await service.executeHandleUnanswered(sessionId);
    expect(actual.outcome).toBe('scheduled');
    const [job, runAt] = scheduler.executeScheduleAt.mock.calls[0];
    expect(job).toEqual(expect.objectContaining({ sessionId, trigger: 'retry', phone: '573001112233', contactName: 'Ana Ruiz' }));
    expect(runAt.getTime()).toBeGreaterThanOrEqual(before + 10 * 60_000);
    expect(sessionModel.updateOne).toHaveBeenCalledWith(
      { _id: sessionObjectId },
      { $set: expect.objectContaining({ voiceRetryIndex: 1 }) },
    );
  });

  it('uses the second delay on the second retry', async () => {
    sessionDoc.voiceRetryIndex = 1;
    const before = Date.now();
    await service.executeHandleUnanswered(sessionId);
    const [, runAt] = scheduler.executeScheduleAt.mock.calls[0];
    expect(runAt.getTime()).toBeGreaterThanOrEqual(before + 180 * 60_000);
  });

  it('abandons the session without WhatsApp when the ladder is exhausted', async () => {
    sessionDoc.voiceRetryIndex = 2;
    const actual = await service.executeHandleUnanswered(sessionId);
    expect(actual.outcome).toBe('abandoned');
    expect(scheduler.executeScheduleAt).not.toHaveBeenCalled();
    expect(sessionModel.updateOne).toHaveBeenCalledWith(
      { _id: sessionObjectId },
      expect.objectContaining({ $set: { status: 'abandoned' } }),
    );
  });

  it('hands the lead to the V2 agent instead of abandoning when the hand-off applies', async () => {
    sessionDoc.voiceRetryIndex = 2;
    handoff.executeHandoff.mockResolvedValue('handed_off');
    const actual = await service.executeHandleUnanswered(sessionId);
    expect(actual.outcome).toBe('handed_off');
    expect(handoff.executeHandoff).toHaveBeenCalledWith(sessionObjectId, 'ladder_exhausted');
    expect(sessionModel.updateOne).not.toHaveBeenCalled();
  });

  it('skips booked, abandoned and non-voice sessions', async () => {
    sessionDoc.status = 'scheduled';
    expect((await service.executeHandleUnanswered(sessionId)).outcome).toBe('skipped');
    sessionDoc.status = 'active';
    sessionDoc.flowVersion = 'v2';
    expect((await service.executeHandleUnanswered(sessionId)).outcome).toBe('skipped');
    expect(scheduler.executeScheduleAt).not.toHaveBeenCalled();
  });

  it('never throws when scheduling fails', async () => {
    scheduler.executeScheduleAt.mockRejectedValue(new Error('redis down'));
    await expect(service.executeHandleUnanswered(sessionId)).resolves.toEqual({ outcome: 'skipped' });
  });
});
