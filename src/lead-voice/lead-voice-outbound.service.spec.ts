import { Types } from 'mongoose';
import { LEAD_VOICE_MAX_QUEUE_WAIT_MS } from './constants/lead-voice.constants';
import { LeadVoiceOutboundService } from './lead-voice-outbound.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['select', 'lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadVoiceOutboundService.executeDelayedDial', () => {
  const sessionId = new Types.ObjectId().toHexString();
  const inputJob = {
    leadgenId: 'lg1',
    customerId: new Types.ObjectId().toHexString(),
    sessionId,
    phone: '573001112233',
    contactName: 'Ana',
    projectTitle: 'Lotes del Sol',
  };
  let mockOffice: { executeStartOutboundCall: jest.Mock };
  let mockVoiceSession: { executePatchVoiceStatus: jest.Mock };
  let service: LeadVoiceOutboundService;

  beforeEach(() => {
    mockOffice = { executeStartOutboundCall: jest.fn() };
    mockVoiceSession = { executePatchVoiceStatus: jest.fn().mockResolvedValue(undefined) };
    const sessionModel = {
      findById: jest.fn().mockReturnValue(
        chain({ _id: new Types.ObjectId(sessionId), flowVersion: 'voice', status: 'active', projectTitle: 'Lotes del Sol' }),
      ),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    service = new LeadVoiceOutboundService(
      sessionModel as never,
      {} as never,
      mockOffice as never,
      mockVoiceSession as never,
      { findProjectById: jest.fn() } as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
      { executeGetOrCreate: jest.fn().mockResolvedValue({ businessName: 'GTower' }) } as never,
    );
  });

  it('patches dialing then in_progress only after office accepted the call', async () => {
    mockOffice.executeStartOutboundCall.mockResolvedValue({ success: true, fromNumber: '+1555' });
    const actual = await service.executeDelayedDial(inputJob);
    expect(actual.outcome).toBe('done');
    const statuses = mockVoiceSession.executePatchVoiceStatus.mock.calls.map(([arg]) => arg.voiceCallStatus);
    expect(statuses).toEqual(['dialing', 'in_progress']);
  });

  it('requeues without touching the session when there is no free number', async () => {
    mockOffice.executeStartOutboundCall.mockResolvedValue({ success: false, reason: 'no_capacity' });
    const actual = await service.executeDelayedDial(inputJob);
    expect(actual.outcome).toBe('requeue');
    expect(actual.capacityWaitStartedAt).toEqual(expect.any(Number));
    expect(mockVoiceSession.executePatchVoiceStatus).not.toHaveBeenCalled();
  });

  it('keeps the original wait start when requeueing again', async () => {
    mockOffice.executeStartOutboundCall.mockResolvedValue({ success: false, reason: 'no_capacity' });
    const waitStart = Date.now() - 60_000;
    const actual = await service.executeDelayedDial({ ...inputJob, capacityWaitStartedAt: waitStart });
    expect(actual).toEqual({ outcome: 'requeue', capacityWaitStartedAt: waitStart });
  });

  it('fails with no_capacity once the max queue wait is exceeded', async () => {
    mockOffice.executeStartOutboundCall.mockResolvedValue({ success: false, reason: 'no_capacity' });
    const actual = await service.executeDelayedDial({
      ...inputJob,
      capacityWaitStartedAt: Date.now() - LEAD_VOICE_MAX_QUEUE_WAIT_MS - 1000,
    });
    expect(actual.outcome).toBe('done');
    expect(mockVoiceSession.executePatchVoiceStatus.mock.calls.map(([arg]) => arg)).toEqual([
      expect.objectContaining({ voiceCallStatus: 'dialing' }),
      expect.objectContaining({ voiceCallStatus: 'failed', failureReason: 'no_capacity' }),
    ]);
  });

  it('fails immediately with dial_error on other office errors', async () => {
    mockOffice.executeStartOutboundCall.mockResolvedValue({ success: false, error: 'office_back HTTP 500' });
    const actual = await service.executeDelayedDial(inputJob);
    expect(actual.outcome).toBe('done');
    expect(mockVoiceSession.executePatchVoiceStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({ voiceCallStatus: 'failed', failureReason: 'dial_error' }),
    );
  });

  it('skips a retry dial when the lead was abandoned meanwhile', async () => {
    const abandonedModel = {
      findById: jest.fn().mockReturnValue(chain({ _id: new Types.ObjectId(sessionId), flowVersion: 'voice', status: 'abandoned' })),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    const abandonedService = new LeadVoiceOutboundService(
      abandonedModel as never,
      {} as never,
      mockOffice as never,
      mockVoiceSession as never,
      { findProjectById: jest.fn() } as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
      { executeGetOrCreate: jest.fn().mockResolvedValue({ businessName: 'GTower' }) } as never,
    );
    await abandonedService.executeDelayedDial({ ...inputJob, trigger: 'retry' });
    expect(mockOffice.executeStartOutboundCall).not.toHaveBeenCalled();
  });
});
