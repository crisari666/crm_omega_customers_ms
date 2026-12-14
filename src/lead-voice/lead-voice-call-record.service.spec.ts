import { Types } from 'mongoose';
import { LeadVoiceCallRecordService } from './lead-voice-call-record.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['sort', 'select', 'lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadVoiceCallRecordService', () => {
  const sessionId = new Types.ObjectId();
  const customerId = new Types.ObjectId();
  let callModel: {
    create: jest.Mock;
    countDocuments: jest.Mock;
    findOne: jest.Mock;
    updateOne: jest.Mock;
  };
  let sessionModel: { findById: jest.Mock };
  let service: LeadVoiceCallRecordService;

  beforeEach(() => {
    callModel = {
      create: jest.fn().mockResolvedValue({}),
      countDocuments: jest.fn().mockReturnValue(chain(1)),
      findOne: jest.fn(),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    sessionModel = {
      findById: jest.fn().mockReturnValue(
        chain({ _id: sessionId, customerId, waId: '573001112233', projectTitle: 'Lotes del Sol' }),
      ),
    };
    service = new LeadVoiceCallRecordService(callModel as never, sessionModel as never);
  });

  it('opens attempt n+1 on dialing', async () => {
    await service.executeRecordTransition({
      sessionId: sessionId.toHexString(),
      status: 'dialing',
      trigger: 'manual',
    });
    expect(callModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        attempt: 2,
        trigger: 'manual',
        status: 'dialing',
        phone: '573001112233',
        projectTitle: 'Lotes del Sol',
      }),
    );
  });

  it('ignores the scheduled status', async () => {
    await service.executeRecordTransition({ sessionId: sessionId.toHexString(), status: 'scheduled' });
    expect(callModel.create).not.toHaveBeenCalled();
    expect(callModel.findOne).not.toHaveBeenCalled();
  });

  it('appends an event and closes the call on a terminal status', async () => {
    const callId = new Types.ObjectId();
    callModel.findOne.mockReturnValue(
      chain({ _id: callId, status: 'in_progress', startedAt: new Date(Date.now() - 42_000) }),
    );
    await service.executeRecordTransition({
      sessionId: sessionId.toHexString(),
      status: 'booked',
      advisorName: 'Jenny Arias',
    });
    const [filter, update] = callModel.updateOne.mock.calls[0];
    expect(filter).toEqual({ _id: callId });
    expect(update.$set).toMatchObject({ status: 'booked', advisorName: 'Jenny Arias' });
    expect(update.$set.durationSeconds).toBeGreaterThanOrEqual(41);
    expect(update.$push.events).toMatchObject({ status: 'booked' });
  });

  it('never overrides booked with completed', async () => {
    callModel.findOne.mockReturnValue(
      chain({ _id: new Types.ObjectId(), status: 'booked', startedAt: new Date() }),
    );
    await service.executeRecordTransition({ sessionId: sessionId.toHexString(), status: 'completed' });
    const [, update] = callModel.updateOne.mock.calls[0];
    expect(update.$set.status).toBe('booked');
  });

  it('does not throw when persistence fails', async () => {
    callModel.findOne.mockImplementation(() => {
      throw new Error('db down');
    });
    await expect(
      service.executeRecordTransition({ sessionId: sessionId.toHexString(), status: 'failed' }),
    ).resolves.toBeUndefined();
  });
});
