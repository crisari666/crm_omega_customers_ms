import { CustomerMetaInboundReplyService } from './customer-meta-inbound-reply.service';
import { VENTOR_ASSIGNMENT_CONTACT_GREETING_TEMPLATE } from './constants/ventor-assignment-contact-greeting.constant';
import type { CustomerDocument } from './schemas/customer.schema';
import type { VentorAssignmentCandidate } from './types/ventor-assignment-candidate.type';

describe('CustomerMetaInboundReplyService', () => {
  const ventor: VentorAssignmentCandidate = {
    id: 'ventor-1',
    name: 'Ana',
    lastName: 'López',
    phone: '3001234567',
    phoneJob: '',
      voipPhone: '',
  };

  const createService = () => {
    const configService = {
      get: jest.fn((_key: string, fallback?: string) => fallback ?? 'meta-gateway-ingest'),
    };
    const ventorAssignment = {
      executeFindPhysicalVentorById: jest.fn(),
      executeAssignCustomerIfUnassigned: jest.fn(),
      executeReassignCustomerByLoadBalance: jest.fn(),
      getGatewayIngressAssignmentWindowHours: jest.fn().mockReturnValue(24),
    };
    const potentialCustomersOutbound = {
      executeEmitPotentialCustomersEvent: jest.fn().mockResolvedValue(undefined),
    };
    const conversationsService = {
      executeUpsertFromMetaIngress: jest.fn().mockResolvedValue(undefined),
    };
    const service = new CustomerMetaInboundReplyService(
      configService as never,
      ventorAssignment as never,
      potentialCustomersOutbound as never,
      conversationsService as never,
    );
    return {
      service,
      ventorAssignment,
      potentialCustomersOutbound,
      conversationsService,
    };
  };

  const baseCustomer = {
    _id: '507f1f77bcf86cd799439011',
    assignedTo: 'ventor-1',
    whatsappPotentialCustomerStatus: 'ready_for_llm',
  } as unknown as CustomerDocument;

  const baseMsg = {
    from: '573001234567',
    id: 'wamid.inbound-1',
    timestamp: '1700000000',
    type: 'text',
    text: { body: 'Hola' },
  };

  it('skips when funnel status is not ready_for_llm', async () => {
    const { service, potentialCustomersOutbound } = createService();
    const customer = {
      ...baseCustomer,
      whatsappPotentialCustomerStatus: 'pending_flow',
    } as unknown as CustomerDocument;
    const sent = await service.executeTrySendAssignedVentorContactReply({
      customer,
      normalizedWaId: '573001234567',
      phoneNumberId: 'phone-1',
      contactName: 'Test',
      msg: baseMsg,
    });
    expect(sent).toBe(false);
    expect(potentialCustomersOutbound.executeEmitPotentialCustomersEvent).not.toHaveBeenCalled();
  });

  it('assigns as new when assignedTo is empty then emits ventor contact', async () => {
    const { service, ventorAssignment, potentialCustomersOutbound } = createService();
    const customer = { ...baseCustomer, assignedTo: '' } as unknown as CustomerDocument;
    ventorAssignment.executeAssignCustomerIfUnassigned.mockImplementation(async () => {
      customer.assignedTo = ventor.id;
      return customer;
    });
    ventorAssignment.executeFindPhysicalVentorById.mockResolvedValue(ventor);
    const sent = await service.executeTrySendAssignedVentorContactReply({
      customer,
      normalizedWaId: '573001234567',
      phoneNumberId: 'phone-1',
      contactName: 'Test',
      msg: baseMsg,
    });
    expect(sent).toBe(true);
    expect(ventorAssignment.executeAssignCustomerIfUnassigned).toHaveBeenCalled();
    expect(potentialCustomersOutbound.executeEmitPotentialCustomersEvent).toHaveBeenCalled();
  });

  it('skips when inbound body is empty', async () => {
    const { service, potentialCustomersOutbound } = createService();
    const sent = await service.executeTrySendAssignedVentorContactReply({
      customer: baseCustomer,
      normalizedWaId: '573001234567',
      phoneNumberId: 'phone-1',
      contactName: 'Test',
      msg: { ...baseMsg, type: 'text', text: { body: '   ' } },
    });
    expect(sent).toBe(false);
    expect(potentialCustomersOutbound.executeEmitPotentialCustomersEvent).not.toHaveBeenCalled();
  });

  it('emits greeting + ventor contacts card and persists outbound conversation when ventor is found', async () => {
    const { service, ventorAssignment, potentialCustomersOutbound, conversationsService } =
      createService();
    ventorAssignment.executeFindPhysicalVentorById.mockResolvedValue(ventor);
    const expectedBody = VENTOR_ASSIGNMENT_CONTACT_GREETING_TEMPLATE.replace(
      '[user_name]',
      'Ana López',
    );
    const expectedSummary = `${expectedBody}\n\nContacto: Ana López (Asesor La Ceiba) — 3001234567`;
    const sent = await service.executeTrySendAssignedVentorContactReply({
      customer: baseCustomer,
      normalizedWaId: '573001234567',
      phoneNumberId: 'phone-1',
      contactName: 'Test User',
      msg: baseMsg,
    });
    expect(sent).toBe(true);
    expect(ventorAssignment.executeFindPhysicalVentorById).toHaveBeenCalledWith('ventor-1');
    expect(ventorAssignment.executeReassignCustomerByLoadBalance).not.toHaveBeenCalled();
    expect(potentialCustomersOutbound.executeEmitPotentialCustomersEvent).toHaveBeenCalledWith({
      type: 'potential_customers',
      payload: {
        action: 'send.potential_customer_contacts',
        waId: '573001234567',
        phoneNumberId: 'phone-1',
        customerId: '507f1f77bcf86cd799439011',
        body: expectedBody,
        contact: {
          firstName: 'Ana',
          lastName: 'López',
          phone: '3001234567',
          waId: '3001234567',
        },
      },
    });
    expect(conversationsService.executeUpsertFromMetaIngress).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'cloud:phone-1:573001234567',
        message: expect.objectContaining({
          fromMe: true,
          body: expectedSummary,
          messageId: 'crm-inbound-reply:wamid.inbound-1',
        }),
      }),
    );
  });

  it('reassigns as new when assignee is not in physical pool then emits ventor contact', async () => {
    const { service, ventorAssignment, potentialCustomersOutbound } = createService();
    const customer = {
      ...baseCustomer,
      assignedTo: 'stale-ventor',
    } as unknown as CustomerDocument;
    ventorAssignment.executeFindPhysicalVentorById
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(ventor);
    ventorAssignment.executeReassignCustomerByLoadBalance.mockImplementation(async () => {
      customer.assignedTo = ventor.id;
      return customer;
    });
    const sent = await service.executeTrySendAssignedVentorContactReply({
      customer,
      normalizedWaId: '573001234567',
      phoneNumberId: 'phone-1',
      contactName: 'Test',
      msg: baseMsg,
    });
    expect(sent).toBe(true);
    expect(ventorAssignment.executeReassignCustomerByLoadBalance).toHaveBeenCalled();
    expect(potentialCustomersOutbound.executeEmitPotentialCustomersEvent).toHaveBeenCalled();
  });

  it('skips emit when reassign cannot pick a ventor', async () => {
    const { service, ventorAssignment, potentialCustomersOutbound } = createService();
    ventorAssignment.executeFindPhysicalVentorById.mockResolvedValue(null);
    ventorAssignment.executeReassignCustomerByLoadBalance.mockResolvedValue(null);
    const sent = await service.executeTrySendAssignedVentorContactReply({
      customer: baseCustomer,
      normalizedWaId: '573001234567',
      phoneNumberId: 'phone-1',
      contactName: 'Test',
      msg: baseMsg,
    });
    expect(sent).toBe(false);
    expect(potentialCustomersOutbound.executeEmitPotentialCustomersEvent).not.toHaveBeenCalled();
  });
});
