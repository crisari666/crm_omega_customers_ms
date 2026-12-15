import { Types } from 'mongoose';
import { LeadVoiceSessionService } from './lead-voice-session.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadVoiceSessionService.executePatchVoiceStatus retry hook', () => {
  const sessionId = new Types.ObjectId().toHexString();
  let previousStatus: string;
  let nextRetryAt: Date | undefined;
  let sessionModel: { findOneAndUpdate: jest.Mock; updateOne: jest.Mock };
  let mockRetry: { executeHandleUnanswered: jest.Mock };
  let service: LeadVoiceSessionService;

  beforeEach(() => {
    previousStatus = 'in_progress';
    nextRetryAt = undefined;
    sessionModel = {
      findOneAndUpdate: jest
        .fn()
        .mockImplementation(() => chain({ voiceCallStatus: previousStatus, voiceNextRetryAt: nextRetryAt })),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    mockRetry = { executeHandleUnanswered: jest.fn().mockResolvedValue({ outcome: 'scheduled' }) };
    service = new LeadVoiceSessionService(
      sessionModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { executeRecordTransition: jest.fn().mockResolvedValue(undefined) } as never,
      mockRetry as never,
    );
  });

  it.each(['failed', 'voicemail'] as const)('hands an active call that ends %s to the retry ladder', async (voiceCallStatus) => {
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus });
    expect(mockRetry.executeHandleUnanswered).toHaveBeenCalledWith(sessionId);
  });

  it('does not retry when the call was not active', async () => {
    previousStatus = 'completed';
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus: 'failed' });
    expect(mockRetry.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it('retries a voicemail event that arrives after the call was marked completed', async () => {
    previousStatus = 'completed';
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus: 'voicemail' });
    expect(mockRetry.executeHandleUnanswered).toHaveBeenCalledWith(sessionId);
  });

  it('does not schedule a second retry for a duplicate voicemail event', async () => {
    previousStatus = 'voicemail';
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus: 'voicemail' });
    expect(mockRetry.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it('does not schedule a retry while one is already pending', async () => {
    previousStatus = 'in_progress';
    nextRetryAt = new Date(Date.now() + 600_000);
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus: 'voicemail' });
    expect(mockRetry.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it.each(['booked', 'declined'] as const)('never retries a %s call', async (voiceCallStatus) => {
    previousStatus = 'in_progress';
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus });
    expect(mockRetry.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it('does not retry booked or declined calls and resets the series', async () => {
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus: 'declined' });
    expect(mockRetry.executeHandleUnanswered).not.toHaveBeenCalled();
    const [, update] = sessionModel.findOneAndUpdate.mock.calls[0];
    expect(update.$set.voiceRetryIndex).toBe(0);
  });

  it('keeps the retry index on completed so the AI analysis decides whether to reset it', async () => {
    previousStatus = 'in_progress';
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus: 'completed' });
    const [, update] = sessionModel.findOneAndUpdate.mock.calls[0];
    expect(update.$set).not.toHaveProperty('voiceRetryIndex');
    expect(mockRetry.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it('reopens an abandoned session when an admin dials manually', async () => {
    await service.executePatchVoiceStatus({ sessionId, voiceCallStatus: 'dialing', trigger: 'manual' });
    expect(sessionModel.updateOne).toHaveBeenCalledWith(
      { _id: new Types.ObjectId(sessionId), status: 'abandoned' },
      { $set: { status: 'active' } },
    );
  });
});
