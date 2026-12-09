import { REPLY_ID } from '../constants/lead-conversation.constants';
import { LEAD_TEMPLATES } from '../templates/lead-conversation.templates';
import { LeadConversationStep } from '../types/lead-conversation-step.enum';
import { LeadAgentGuidedPathService } from './lead-agent-guided-path.service';
import type { LeadAgentGuidedPathInput } from './types/lead-agent-guided-path-input.type';
import type { ProjectKnowledge } from './types/project-knowledge.type';

const mockProject: ProjectKnowledge = {
  id: 'p1',
  title: 'Valle del Sol',
  shortDescription: 'Lotes',
  description: 'Desc',
  location: 'Tolima',
  city: 'Carmen',
  state: 'Tolima',
  lotOptions: [{ area: 300, price: 51_000_000 }],
  amenitiesGroups: [],
  financing: {
    separation: 500_000,
    installments: 36,
    minMonthlyPayment: 1_403_000,
    plans: [{ area: 300, price: 51_000_000, monthlyPayment: 1_403_000 }],
  },
};

const buildInput = (overrides: Partial<LeadAgentGuidedPathInput> = {}): LeadAgentGuidedPathInput => ({
  project: mockProject,
  pricePolicy: 'entry_ticket_first',
  profile: { motivation: 'build', paymentMethod: 'financed', lotPreference: '300 m2' },
  action: 'continue',
  intents: [],
  usedFaqIds: [],
  canOfferCall: true,
  isOnSlotStep: false,
  isBooked: false,
  hasConfirmedProject: true,
  hasPrecedingText: true,
  ...overrides,
});

describe('LeadAgentGuidedPathService', () => {
  const mockAskNextStep = {
    nextStep: LeadConversationStep.V2Conversation,
    outbound: [
      {
        kind: 'buttons' as const,
        body: 'siguiente',
        options: [
          { id: REPLY_ID.nextQuestion, title: LEAD_TEMPLATES.nextStepQuestionOption },
          { id: REPLY_ID.nextCall, title: LEAD_TEMPLATES.nextStepCallOption },
        ],
      },
    ],
    expectsReply: true,
  };
  const mockAskScheduleCall = {
    nextStep: LeadConversationStep.V2Conversation,
    outbound: [
      {
        kind: 'buttons' as const,
        body: LEAD_TEMPLATES.askScheduleCallCta,
        options: [{ id: REPLY_ID.nextCall, title: LEAD_TEMPLATES.nextStepCallOption }],
      },
    ],
    expectsReply: true,
  };
  const mockFinancingPicker = {
    nextStep: LeadConversationStep.V2Conversation,
    outbound: [{ kind: 'buttons' as const, body: 'cuotas', options: [{ id: 'lot:300', title: '300 m²' }] }],
    expectsReply: true,
  };

  const buildService = () => {
    const mockTransitions = {
      buildAskNextStep: jest.fn().mockReturnValue(mockAskNextStep),
      buildAskScheduleCall: jest.fn().mockReturnValue(mockAskScheduleCall),
      buildFinancingLotPicker: jest.fn().mockReturnValue(mockFinancingPicker),
    };
    const service = new LeadAgentGuidedPathService(mockTransitions as never);
    return { service, mockTransitions };
  };

  it('offers call-only CTA on qualified continue without FAQ', () => {
    const { service, mockTransitions } = buildService();
    const actual = service.buildOutbound(buildInput());
    expect(mockTransitions.buildAskScheduleCall).toHaveBeenCalledWith(LEAD_TEMPLATES.askScheduleCallCta);
    expect(mockTransitions.buildAskNextStep).not.toHaveBeenCalled();
    expect(actual.nextStep).toHaveLength(1);
    expect(actual.nextStep[0]).toMatchObject({
      kind: 'buttons',
      body: LEAD_TEMPLATES.askScheduleCallCta,
      options: [{ id: REPLY_ID.nextCall, title: LEAD_TEMPLATES.nextStepCallOption }],
      delayMs: expect.any(Number),
    });
  });

  it('offers question + call on FAQ turns', () => {
    const { service, mockTransitions } = buildService();
    const actual = service.buildOutbound(buildInput({ usedFaqIds: ['f1'], hasPrecedingText: true }));
    expect(mockTransitions.buildAskNextStep).toHaveBeenCalledWith(LEAD_TEMPLATES.askNextStepShort);
    expect(mockTransitions.buildAskScheduleCall).not.toHaveBeenCalled();
    expect(actual.nextStep[0]).toMatchObject({ kind: 'buttons', body: 'siguiente' });
  });

  it('offers question + call on unanswered turns with offerCallNoAnswer body', () => {
    const { service, mockTransitions } = buildService();
    service.buildOutbound(buildInput({ unansweredQuestion: '¿Hay piscina?' }));
    expect(mockTransitions.buildAskNextStep).toHaveBeenCalledWith(LEAD_TEMPLATES.offerCallNoAnswer);
  });

  it('skips CTA when canOfferCall is false', () => {
    const { service, mockTransitions } = buildService();
    const actual = service.buildOutbound(buildInput({ canOfferCall: false }));
    expect(actual.nextStep).toEqual([]);
    expect(mockTransitions.buildAskScheduleCall).not.toHaveBeenCalled();
    expect(mockTransitions.buildAskNextStep).not.toHaveBeenCalled();
  });

  it('skips CTA when on slot step or booked', () => {
    const { service, mockTransitions } = buildService();
    expect(service.buildOutbound(buildInput({ isOnSlotStep: true })).nextStep).toEqual([]);
    expect(service.buildOutbound(buildInput({ isBooked: true })).nextStep).toEqual([]);
    expect(mockTransitions.buildAskScheduleCall).not.toHaveBeenCalled();
  });

  it('skips CTA when financing lot picker is sent', () => {
    const { service, mockTransitions } = buildService();
    const actual = service.buildOutbound(
      buildInput({
        profile: { motivation: 'build', paymentMethod: 'financed' },
      }),
    );
    expect(actual.sentFinancing).toBe(true);
    expect(actual.nextStep).toEqual([]);
    expect(mockTransitions.buildAskScheduleCall).not.toHaveBeenCalled();
  });

  it('skips CTA when cash ack is sent (agenda opens separately)', () => {
    const { service, mockTransitions } = buildService();
    const actual = service.buildOutbound(
      buildInput({
        profile: { motivation: 'build', paymentMethod: 'cash' },
        previousPaymentMethod: undefined,
        adoptedCaptureField: 'paymentMethod',
      }),
    );
    expect(actual.cashAck.length).toBeGreaterThan(0);
    expect(actual.nextStep).toEqual([]);
    expect(mockTransitions.buildAskScheduleCall).not.toHaveBeenCalled();
  });
});
