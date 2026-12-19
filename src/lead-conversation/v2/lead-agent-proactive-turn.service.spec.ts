import { Types } from 'mongoose';
import { LEAD_VOICE_TRANSCRIPT_KIND } from '../constants/lead-conversation.constants';
import type { LeadSessionSnapshot } from '../lead-conversation-session.service';
import { LeadConversationStep } from '../types/lead-conversation-step.enum';
import type { StepTransition } from '../types/step-transition.type';
import { LeadAgentProactiveTurnService } from './lead-agent-proactive-turn.service';

const mockSessionId = new Types.ObjectId();
const mockCustomerId = new Types.ObjectId();
const mockLatestId = new Types.ObjectId();
const mockInboundAt = new Date('2026-11-20T15:00:00.000Z');
const mockLatest = {
  _id: mockLatestId,
  wamid: 'wamid.2',
  direction: 'inbound',
  body: 'Hola',
  timestamp: mockInboundAt,
};
const mockTransition: StepTransition = {
  nextStep: LeadConversationStep.V2Conversation,
  sessionPatch: { score: 10 },
  outbound: [
    { kind: 'text', body: 'Hola Ana' },
    { kind: 'text', body: '¿Te interesa el proyecto?' },
  ],
  expectsReply: true,
};

const buildSession = (): LeadSessionSnapshot =>
  ({
    _id: mockSessionId,
    customerId: mockCustomerId,
    waId: '573001112233',
    firstName: 'Ana',
    step: LeadConversationStep.V2Conversation,
    status: 'active',
    flowVersion: 'v2',
    leadProfile: {},
    scoreSignals: [],
    answers: {},
    pendingOptions: [],
    version: 4,
  }) as unknown as LeadSessionSnapshot;

const buildService = () => {
  const mockSessionService = {
    findById: jest.fn().mockResolvedValue(buildSession()),
    applyTransition: jest.fn().mockImplementation(async (current: LeadSessionSnapshot) => ({
      ...current,
      version: current.version + 1,
    })),
  };
  const mockMessageLog = {
    findLatestInbound: jest.fn().mockResolvedValue(mockLatest),
    findRecent: jest.fn().mockResolvedValue([mockLatest]),
    saveOutbound: jest.fn().mockResolvedValue(undefined),
  };
  const mockEngine = {
    executeTurn: jest.fn().mockResolvedValue({ transition: mockTransition, usedFaqIds: [] }),
  };
  const mockSideEffects = { executeRun: jest.fn().mockResolvedValue(undefined) };
  const mockSender = { executeSend: jest.fn().mockResolvedValue({ success: true, wamid: 'wamid.out-1' }) };
  const mockDispatcher = { executeEnqueueStep: jest.fn().mockResolvedValue(undefined) };
  const service = new LeadAgentProactiveTurnService(
    mockSessionService as never,
    mockMessageLog as never,
    mockEngine as never,
    mockSideEffects as never,
    mockSender as never,
    mockDispatcher as never,
  );
  return { service, mockSessionService, mockMessageLog, mockEngine, mockSideEffects, mockSender, mockDispatcher };
};

describe('LeadAgentProactiveTurnService', () => {
  it('answers the last WhatsApp inbound, verifies the first send and queues the rest', async () => {
    const { service, mockEngine, mockSender, mockDispatcher, mockSideEffects } = buildService();
    expect(await service.executeSendLatestTurn(String(mockSessionId))).toBe(true);
    expect(mockEngine.executeTurn).toHaveBeenCalledWith(
      expect.objectContaining({ pendingMessages: [{ text: 'Hola' }] }),
    );
    expect(mockSender.executeSend).toHaveBeenCalledWith('573001112233', mockTransition.outbound[0]);
    expect(mockDispatcher.executeEnqueueStep).toHaveBeenCalledWith(
      expect.objectContaining({ index: 1, messages: mockTransition.outbound }),
    );
    expect(mockSideEffects.executeRun).toHaveBeenCalledWith(expect.objectContaining({ skipDispatch: true }));
  });

  it('returns false when the first WhatsApp send has no wamid', async () => {
    const { service, mockSender, mockDispatcher } = buildService();
    mockSender.executeSend.mockResolvedValue({ success: false, error: 'window closed' });
    expect(await service.executeSendLatestTurn(String(mockSessionId))).toBe(false);
    expect(mockDispatcher.executeEnqueueStep).not.toHaveBeenCalled();
  });

  it('omits voice transcript rows from engine history', async () => {
    const { service, mockMessageLog, mockEngine } = buildService();
    mockMessageLog.findRecent.mockResolvedValue([
      { _id: new Types.ObjectId(), direction: 'inbound', kind: LEAD_VOICE_TRANSCRIPT_KIND, body: 'Hola Verónica' },
      mockLatest,
    ]);
    expect(await service.executeSendLatestTurn(String(mockSessionId))).toBe(true);
    expect(mockEngine.executeTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        history: [],
        pendingMessages: [{ text: 'Hola' }],
      }),
    );
  });

  it('returns false when there is no WhatsApp inbound to answer', async () => {
    const { service, mockMessageLog, mockEngine } = buildService();
    mockMessageLog.findLatestInbound.mockResolvedValue(null);
    expect(await service.executeSendLatestTurn(String(mockSessionId))).toBe(false);
    expect(mockEngine.executeTurn).not.toHaveBeenCalled();
  });
});
