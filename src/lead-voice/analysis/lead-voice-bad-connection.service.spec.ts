import { Types } from 'mongoose';
import { LeadVoiceBadConnectionService } from './lead-voice-bad-connection.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['select', 'lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadVoiceBadConnectionService', () => {
  const callId = new Types.ObjectId();
  const sessionId = new Types.ObjectId();
  let callStatus: string;
  let sessionDoc: Record<string, unknown>;
  let latestCallId: Types.ObjectId | null;
  let callModel: { findById: jest.Mock; updateOne: jest.Mock };
  let sessionModel: { findById: jest.Mock; updateOne: jest.Mock };
  let retryService: { executeHandleUnanswered: jest.Mock };
  let service: LeadVoiceBadConnectionService;

  beforeEach(() => {
    callStatus = 'completed';
    latestCallId = callId;
    sessionDoc = { status: 'active', flowVersion: 'voice' };
    callModel = {
      findById: jest.fn().mockImplementation(() => chain({ status: callStatus })),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    sessionModel = {
      findById: jest.fn().mockImplementation(() => chain(sessionDoc)),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    retryService = { executeHandleUnanswered: jest.fn().mockResolvedValue({ outcome: 'scheduled', runAt: new Date() }) };
    service = new LeadVoiceBadConnectionService(
      callModel as never,
      sessionModel as never,
      { findLatestCallId: jest.fn().mockImplementation(async () => latestCallId) } as never,
      retryService as never,
    );
  });

  const react = (connection: 'good' | 'poor' | 'none') =>
    service.executeReact({ callId, sessionId, callStatus: 'completed', connection });

  it.each(['poor', 'none'] as const)('re-dials through the ladder when the connection is %s', async (connection) => {
    const actual = await react(connection);
    expect(actual).toBe('redial');
    expect(retryService.executeHandleUnanswered).toHaveBeenCalledWith(String(sessionId));
    expect(callModel.updateOne).toHaveBeenCalledWith({ _id: callId }, { $set: { failureReason: 'poor_connection' } });
  });

  it('resets the ladder after a healthy conversation', async () => {
    const actual = await react('good');
    expect(actual).toBe('reset');
    expect(sessionModel.updateOne).toHaveBeenCalledWith({ _id: sessionId }, { $set: { voiceRetryIndex: 0 } });
    expect(retryService.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it.each(['voicemail', 'failed', 'booked', 'declined'])('ignores a call that ended as %s', async (status) => {
    callStatus = status;
    expect(await react('poor')).toBe('ignored');
    expect(retryService.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it('ignores a call that is no longer the latest attempt', async () => {
    latestCallId = new Types.ObjectId();
    expect(await react('poor')).toBe('ignored');
    expect(retryService.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it('ignores sessions that are not active voice sessions', async () => {
    sessionDoc = { status: 'scheduled', flowVersion: 'voice' };
    expect(await react('poor')).toBe('ignored');
    sessionDoc = { status: 'active', flowVersion: 'v2' };
    expect(await react('poor')).toBe('ignored');
  });

  it('does not schedule twice while a retry is already pending', async () => {
    sessionDoc = { status: 'active', flowVersion: 'voice', voiceNextRetryAt: new Date(Date.now() + 60_000) };
    expect(await react('poor')).toBe('ignored');
    expect(retryService.executeHandleUnanswered).not.toHaveBeenCalled();
  });

  it('never throws', async () => {
    callModel.findById.mockImplementation(() => {
      throw new Error('db down');
    });
    await expect(react('poor')).resolves.toBe('ignored');
  });
});
