import { Types } from 'mongoose';
import { LeadVoiceAgentHandoffService } from './lead-voice-agent-handoff.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['sort', 'select', 'lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadVoiceAgentHandoffService', () => {
  const sessionId = new Types.ObjectId();
  const customerId = new Types.ObjectId();
  const lastInboundId = new Types.ObjectId();
  let settings: Record<string, unknown>;
  let sessionDoc: Record<string, unknown>;
  let campaignDoc: Record<string, unknown> | null;
  let sessionModel: { findById: jest.Mock; updateOne: jest.Mock };
  let messageModel: { findOne: jest.Mock; create: jest.Mock };
  let scheduler: { executeSchedule: jest.Mock; executeSendNow: jest.Mock };
  let proactiveTurn: { executeSendLatestTurn: jest.Mock };
  let service: LeadVoiceAgentHandoffService;

  beforeEach(() => {
    settings = {
      enabled: true,
      welcomeTemplate: { name: 'welcome', language: 'es' },
      voiceRetryPolicy: { fallbackToAgent: true },
    };
    sessionDoc = {
      _id: sessionId,
      customerId,
      flowVersion: 'voice',
      waId: '573001112233',
      profileName: 'Ana',
      formId: 'form-1',
    };
    campaignDoc = { qualificationOutboundSentAt: undefined };
    sessionModel = {
      findById: jest.fn().mockImplementation(() => chain(sessionDoc)),
      updateOne: jest.fn().mockReturnValue(chain({})),
    };
    messageModel = {
      findOne: jest.fn().mockReturnValue(chain({ _id: lastInboundId })),
      create: jest.fn().mockResolvedValue({}),
    };
    scheduler = {
      executeSchedule: jest.fn().mockResolvedValue(undefined),
      executeSendNow: jest.fn().mockResolvedValue(true),
    };
    proactiveTurn = { executeSendLatestTurn: jest.fn().mockResolvedValue(true) };
    service = new LeadVoiceAgentHandoffService(
      sessionModel as never,
      messageModel as never,
      {
        findById: jest
          .fn()
          .mockReturnValue(chain({ phone: '573001112233', name: 'Ana', lastName: 'Ruiz', metaLeadgenId: 'lg-1' })),
      } as never,
      { findOne: jest.fn().mockImplementation(() => chain(campaignDoc)) } as never,
      { executeGetOrCreate: jest.fn().mockImplementation(async () => settings) } as never,
      scheduler as never,
      proactiveTurn as never,
    );
  });

  it('converts the session to V2 and schedules the welcome template', async () => {
    const actual = await service.executeHandoff(sessionId);
    expect(actual).toBe('handed_off');
    expect(scheduler.executeSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        leadgenId: 'lg-1',
        phone: '573001112233',
        contactName: 'Ana Ruiz',
        flowStrategy: 'lead_conversation_v2',
        forceSend: true,
        formId: 'form-1',
      }),
    );
    expect(scheduler.executeSendNow).not.toHaveBeenCalled();
    const [, update] = sessionModel.updateOne.mock.calls[0];
    expect(update.$set).toEqual(
      expect.objectContaining({ flowVersion: 'v2', status: 'active', lastTurnMessageId: String(lastInboundId) }),
    );
    expect(update.$unset).toEqual(expect.objectContaining({ voiceNextRetryAt: '' }));
    expect(messageModel.create).toHaveBeenCalledWith(expect.objectContaining({ direction: 'outbound', kind: 'text' }));
  });

  it('does nothing when the policy turns the fallback off', async () => {
    settings = { ...settings, voiceRetryPolicy: { fallbackToAgent: false } };
    expect(await service.executeHandoff(sessionId, 'ladder_exhausted')).toBe('not_applicable');
    expect(scheduler.executeSchedule).not.toHaveBeenCalled();
  });

  it('hands off a WhatsApp request even when fallbackToAgent is off', async () => {
    settings = { ...settings, voiceRetryPolicy: { fallbackToAgent: false } };
    expect(await service.executeHandoff(sessionId, 'whatsapp_request')).toBe('handed_off');
    expect(scheduler.executeSendNow).toHaveBeenCalledWith(
      expect.objectContaining({
        leadgenId: 'lg-1',
        phone: '573001112233',
        flowStrategy: 'lead_conversation_v2',
        forceSend: true,
      }),
    );
    expect(scheduler.executeSchedule).not.toHaveBeenCalled();
    expect(messageModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.stringContaining('WhatsApp') }),
    );
  });

  it('does not confirm a WhatsApp request when the welcome send fails', async () => {
    scheduler.executeSendNow.mockResolvedValue(false);
    expect(await service.executeHandoff(sessionId, 'whatsapp_request')).toBe('not_applicable');
    expect(scheduler.executeSchedule).toHaveBeenCalled();
  });

  it('still confirms a WhatsApp request when the welcome was already sent', async () => {
    campaignDoc = { qualificationOutboundSentAt: new Date() };
    expect(await service.executeHandoff(sessionId, 'whatsapp_request')).toBe('handed_off');
    expect(scheduler.executeSendNow).toHaveBeenCalled();
    expect(proactiveTurn.executeSendLatestTurn).not.toHaveBeenCalled();
  });

  it('sends the V2 flow when the last WhatsApp inbound is inside the 24h window', async () => {
    const recentInboundAt = new Date();
    sessionDoc = { ...sessionDoc, lastInboundAt: recentInboundAt };
    messageModel.findOne.mockReturnValue(chain({ _id: lastInboundId, timestamp: recentInboundAt }));
    expect(await service.executeHandoff(sessionId, 'whatsapp_request')).toBe('handed_off');
    expect(proactiveTurn.executeSendLatestTurn).toHaveBeenCalledWith(String(sessionId));
    expect(scheduler.executeSendNow).not.toHaveBeenCalled();
    expect(scheduler.executeSchedule).not.toHaveBeenCalled();
  });

  it('sends the welcome template when the last WhatsApp inbound is older than 24h', async () => {
    const staleInboundAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
    sessionDoc = { ...sessionDoc, lastInboundAt: staleInboundAt };
    messageModel.findOne.mockReturnValue(chain({ _id: lastInboundId, timestamp: staleInboundAt }));
    expect(await service.executeHandoff(sessionId, 'whatsapp_request')).toBe('handed_off');
    expect(scheduler.executeSendNow).toHaveBeenCalled();
    expect(proactiveTurn.executeSendLatestTurn).not.toHaveBeenCalled();
  });

  it('does not confirm a WhatsApp request when the V2 send fails', async () => {
    const recentInboundAt = new Date();
    sessionDoc = { ...sessionDoc, lastInboundAt: recentInboundAt };
    messageModel.findOne.mockReturnValue(chain({ _id: lastInboundId, timestamp: recentInboundAt }));
    proactiveTurn.executeSendLatestTurn.mockResolvedValue(false);
    expect(await service.executeHandoff(sessionId, 'whatsapp_request')).toBe('not_applicable');
    expect(scheduler.executeSendNow).not.toHaveBeenCalled();
    expect(scheduler.executeSchedule).not.toHaveBeenCalled();
  });

  it('does nothing when the assistant is disabled or has no welcome template', async () => {
    settings = { ...settings, enabled: false };
    expect(await service.executeHandoff(sessionId)).toBe('not_applicable');
    settings = { ...settings, enabled: true, welcomeTemplate: null };
    expect(await service.executeHandoff(sessionId)).toBe('not_applicable');
    expect(scheduler.executeSchedule).not.toHaveBeenCalled();
  });

  it('does not hand off twice when the welcome was already sent', async () => {
    campaignDoc = { qualificationOutboundSentAt: new Date() };
    expect(await service.executeHandoff(sessionId)).toBe('not_applicable');
    campaignDoc = null;
    expect(await service.executeHandoff(sessionId)).toBe('not_applicable');
    expect(scheduler.executeSchedule).not.toHaveBeenCalled();
  });

  it('ignores sessions that are not voice sessions', async () => {
    sessionDoc = { ...sessionDoc, flowVersion: 'v2' };
    expect(await service.executeHandoff(sessionId)).toBe('not_applicable');
  });

  it('falls back to not_applicable when scheduling fails', async () => {
    scheduler.executeSchedule.mockRejectedValue(new Error('redis down'));
    expect(await service.executeHandoff(sessionId)).toBe('not_applicable');
  });
});
