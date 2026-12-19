import { Types } from 'mongoose';
import { LeadConversationInboundService } from './lead-conversation-inbound.service';
import type { LeadSessionSnapshot } from './lead-conversation-session.service';

const mockSessionId = new Types.ObjectId();
const mockCustomerId = new Types.ObjectId();
const mockInboundAtSeconds = 1794078600;
const mockPayload = {
  entry: [
    {
      changes: [
        {
          field: 'messages',
          value: {
            metadata: { phone_number_id: '111' },
            contacts: [{ profile: { name: 'Ana' }, wa_id: '573001112233' }],
            messages: [
              {
                id: 'wamid.voice-1',
                from: '573001112233',
                timestamp: String(mockInboundAtSeconds),
                type: 'text',
                text: { body: 'Hola' },
              },
            ],
          },
        },
      ],
    },
  ],
};

const buildSession = (): LeadSessionSnapshot =>
  ({
    _id: mockSessionId,
    customerId: mockCustomerId,
    waId: '573001112233',
    phoneNumberId: '111',
    flowVersion: 'voice',
  }) as unknown as LeadSessionSnapshot;

describe('LeadConversationInboundService', () => {
  it('stamps lastInboundAt when a voice session receives a WhatsApp message', async () => {
    const mockSessionService = {
      findOrCreate: jest.fn().mockResolvedValue(buildSession()),
      stampLastInboundAt: jest.fn().mockResolvedValue(undefined),
    };
    const mockFlowResolver = {
      executeResolve: jest.fn().mockResolvedValue({ flowVersion: 'voice', session: buildSession() }),
    };
    const service = new LeadConversationInboundService(
      { get: jest.fn().mockReturnValue('lead-conversation-bot') } as never,
      { findOrCreateByWaId: jest.fn().mockResolvedValue({ _id: mockCustomerId }) } as never,
      mockSessionService as never,
      { saveInboundIfNew: jest.fn().mockResolvedValue(true), applyDeliveryStatus: jest.fn() } as never,
      {} as never,
      { executeCancel: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      {} as never,
      { executeCancelByWaId: jest.fn().mockResolvedValue(undefined) } as never,
      mockFlowResolver as never,
      { executeHandle: jest.fn() } as never,
    );
    await service.executeProcessIngress(mockPayload);
    expect(mockSessionService.stampLastInboundAt).toHaveBeenCalledWith(
      mockSessionId,
      new Date(mockInboundAtSeconds * 1000),
    );
  });
});
