import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { CustomerVentorAssignmentService } from '../customer/customer-ventor-assignment.service';
import { VentorScheduleEventSource, VentorScheduleEventType } from '../ventor-schedule/schemas/ventor-schedule-event.schema';
import { MONGO_DUPLICATE_KEY_CODE } from './constants/lead-call-slots.constants';
import { LeadCallSlotService } from './lead-call-slot.service';
import { LeadCustomerService } from './lead-customer.service';

type BusyRow = { userId: string; scheduledAt: Date };

const buildChain = <T>(value: T) => ({
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockReturnThis(),
  exec: jest.fn().mockResolvedValue(value),
});

/** 2026-10-14 16:00 Bogota (21:00 UTC). */
const NOW = new Date('2026-10-14T21:00:00.000Z');
/** 2026-10-15 09:00 Bogota. */
const TOMORROW_9AM = new Date('2026-10-15T14:00:00.000Z');

describe('LeadCallSlotService', () => {
  let service: LeadCallSlotService;
  let busyRows: BusyRow[];
  const mockEventModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    aggregate: jest.fn(),
    create: jest.fn(),
    updateOne: jest.fn(),
  };
  const mockAssignment = {
    executeFetchAdvanceLeadVentors: jest.fn(),
    executeFindVentorById: jest.fn(),
  };
  const mockLeadCustomer = {
    assignToVentor: jest.fn(),
    resolveCanonicalCustomerForSchedule: jest.fn(),
    findById: jest.fn(),
  };
  const mockSessionModel = { updateOne: jest.fn() };
  const mockConfig = { get: jest.fn().mockReturnValue(7) };

  beforeEach(() => {
    jest.clearAllMocks();
    busyRows = [];
    mockEventModel.find.mockImplementation(() => buildChain(busyRows));
    mockEventModel.findOne.mockImplementation(() => buildChain(null));
    mockEventModel.aggregate.mockImplementation(() => ({ exec: jest.fn().mockResolvedValue([]) }));
    mockEventModel.create.mockImplementation(async (doc: Record<string, unknown>) => ({ _id: new Types.ObjectId(), ...doc }));
    mockEventModel.updateOne = jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    });
    mockSessionModel.updateOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    });
    mockAssignment.executeFetchAdvanceLeadVentors.mockResolvedValue([
      { id: 'u1', name: 'Ana', lastName: 'López', phone: '3001112233', phoneJob: '6015551212', voipPhone: '' },
      { id: 'u2', name: 'Bruno', lastName: 'Díaz', phone: '3002223344', phoneJob: '', voipPhone: '' },
    ]);
    mockAssignment.executeFindVentorById.mockResolvedValue(null);
    mockLeadCustomer.resolveCanonicalCustomerForSchedule.mockImplementation(
      async ({ customerId }: { customerId: Types.ObjectId }) => ({
        customerId,
        rematched: false,
      }),
    );
    mockLeadCustomer.findById.mockResolvedValue(null);
    service = new LeadCallSlotService(
      mockEventModel as never,
      mockSessionModel as never,
      mockAssignment as unknown as CustomerVentorAssignmentService,
      mockLeadCustomer as unknown as LeadCustomerService,
      mockConfig as unknown as ConfigService,
    );
  });

  describe('findFreeSlots', () => {
    it('offers next-day morning slots in Bogota time (today 16:00 already past the window)', async () => {
      const actualSlots = await service.findFreeSlots('morning', NOW);
      expect(actualSlots).toHaveLength(10);
      expect(actualSlots[0].start.toISOString()).toBe(TOMORROW_9AM.toISOString());
      expect(actualSlots[5].start.toISOString()).toBe('2026-10-15T16:30:00.000Z');
      expect(actualSlots[6].start.toISOString()).toBe('2026-10-16T14:00:00.000Z');
    });

    it('skips slots starting less than 30 minutes from now', async () => {
      const inputNow = new Date('2026-10-14T23:15:00.000Z');
      const actualSlots = await service.findFreeSlots('night', inputNow);
      expect(actualSlots[0].start.toISOString()).toBe('2026-10-15T00:00:00.000Z');
    });

    it('keeps a slot when only one user is busy and drops it when every user is busy', async () => {
      busyRows = [
        { userId: 'u1', scheduledAt: TOMORROW_9AM },
        { userId: 'u1', scheduledAt: new Date('2026-10-15T14:30:00.000Z') },
        { userId: 'u2', scheduledAt: new Date('2026-10-15T14:30:00.000Z') },
      ];
      const actualSlots = await service.findFreeSlots('morning', NOW);
      const actualStarts = actualSlots.map((slot) => slot.start.toISOString());
      expect(actualStarts).toContain(TOMORROW_9AM.toISOString());
      expect(actualStarts).not.toContain('2026-10-15T14:30:00.000Z');
    });

    it('skips Sunday and starts Monday when Saturday afternoon picks morning', async () => {
      const saturdayAfternoon = new Date('2026-10-17T21:00:00.000Z');
      const actualSlots = await service.findFreeSlots('morning', saturdayAfternoon);
      expect(actualSlots[0].start.toISOString()).toBe('2026-10-19T14:00:00.000Z');
      expect(actualSlots.map((slot) => slot.start.toISOString())).not.toContain('2026-10-18T14:00:00.000Z');
    });

    it('starts Monday when the customer asks on Sunday morning', async () => {
      const sundayMorning = new Date('2026-10-18T15:00:00.000Z');
      const actualSlots = await service.findFreeSlots('morning', sundayMorning);
      expect(actualSlots[0].start.toISOString()).toBe('2026-10-19T14:00:00.000Z');
    });

    it('never returns a Bogota Sunday among free slots', async () => {
      const wednesday = new Date('2026-10-14T21:00:00.000Z');
      const actualSlots = await service.findFreeSlots('morning', wednesday);
      expect(actualSlots.map((slot) => slot.start.toISOString()).some((iso) => iso.startsWith('2026-10-18'))).toBe(
        false,
      );
    });

    it('offers Saturday morning when the lookahead reaches that day first', async () => {
      const fridayEvening = new Date('2026-10-17T01:00:00.000Z');
      const actualSlots = await service.findFreeSlots('morning', fridayEvening);
      const starts = actualSlots.map((slot) => slot.start.toISOString());
      expect(starts).toContain('2026-10-17T14:00:00.000Z');
      expect(starts.some((iso) => iso.startsWith('2026-10-18'))).toBe(false);
    });

    it('rolls night slots to the next day at 21:00 Bogota', async () => {
      const ninePm = new Date('2026-10-15T02:00:00.000Z');
      const actualSlots = await service.findFreeSlots('night', ninePm);
      expect(actualSlots[0].start.toISOString()).toBe('2026-10-15T23:00:00.000Z');
    });

    it('returns nothing when there are no advance-leads users', async () => {
      mockAssignment.executeFetchAdvanceLeadVentors.mockResolvedValue([]);
      expect(await service.findFreeSlots('morning', NOW)).toEqual([]);
    });

    it('when customer is assigned, only offers slots free for that ventor', async () => {
      const customerId = new Types.ObjectId();
      mockLeadCustomer.findById.mockResolvedValue({ assignedTo: 'u1' });
      busyRows = [{ userId: 'u1', scheduledAt: TOMORROW_9AM }];
      const actualSlots = await service.findFreeSlots('morning', NOW, customerId);
      const actualStarts = actualSlots.map((slot) => slot.start.toISOString());
      expect(actualStarts).not.toContain(TOMORROW_9AM.toISOString());
      expect(actualStarts).toContain('2026-10-15T14:30:00.000Z');
    });

    it('with pool_preferred still offers a slot when assignee is busy but another pool user is free', async () => {
      const customerId = new Types.ObjectId();
      mockLeadCustomer.findById.mockResolvedValue({ assignedTo: 'u1' });
      busyRows = [{ userId: 'u1', scheduledAt: TOMORROW_9AM }];
      const actualSlots = await service.findFreeSlots('morning', NOW, customerId, {
        calendarMode: 'pool_preferred',
      });
      const actualStarts = actualSlots.map((slot) => slot.start.toISOString());
      expect(actualStarts).toContain(TOMORROW_9AM.toISOString());
    });
  });

  describe('bookSlot', () => {
    const inputBase = {
      sessionId: new Types.ObjectId(),
      customerId: new Types.ObjectId(),
      waId: '573001112233',
      now: NOW,
    };

    it('books a free user, tags the event as lead_conversation and assigns the customer', async () => {
      busyRows = [{ userId: 'u1', scheduledAt: TOMORROW_9AM }];
      const actual = await service.bookSlot({ ...inputBase, slotStart: TOMORROW_9AM });
      expect(actual).toMatchObject({
        booked: true,
        userId: 'u2',
        ventor: { id: 'u2', name: 'Bruno', lastName: 'Díaz', phone: '3002223344', phoneJob: '', voipPhone: '' },
      });
      expect(mockEventModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: VentorScheduleEventType.Call, source: VentorScheduleEventSource.LeadConversation }),
      );
      expect(mockLeadCustomer.assignToVentor).toHaveBeenCalledWith(inputBase.customerId, 'u2');
    });

    it('books only the Meta-assigned ventor when they are free', async () => {
      mockLeadCustomer.findById.mockResolvedValue({ assignedTo: 'u2' });
      const actual = await service.bookSlot({ ...inputBase, slotStart: TOMORROW_9AM });
      expect(actual).toMatchObject({
        booked: true,
        userId: 'u2',
        ventor: { id: 'u2', name: 'Bruno', lastName: 'Díaz' },
      });
      expect(mockLeadCustomer.assignToVentor).toHaveBeenCalledWith(inputBase.customerId, 'u2');
    });

    it('does not fall back to another pool user when the assignee is busy', async () => {
      mockLeadCustomer.findById.mockResolvedValue({ assignedTo: 'u1' });
      busyRows = [{ userId: 'u1', scheduledAt: TOMORROW_9AM }];
      const actual = await service.bookSlot({ ...inputBase, slotStart: TOMORROW_9AM });
      expect(actual).toEqual({ booked: false });
      expect(mockEventModel.create).not.toHaveBeenCalled();
    });

    it('with pool_preferred books another pool user when the assignee is busy', async () => {
      mockLeadCustomer.findById.mockResolvedValue({ assignedTo: 'u1' });
      busyRows = [{ userId: 'u1', scheduledAt: TOMORROW_9AM }];
      const actual = await service.bookSlot({
        ...inputBase,
        slotStart: TOMORROW_9AM,
        options: { calendarMode: 'pool_preferred' },
      });
      expect(actual).toMatchObject({ booked: true, userId: 'u2' });
      expect(mockEventModel.create).toHaveBeenCalled();
    });

    it('resolves confirmation contact from assignedTo via physical lookup when outside advance pool', async () => {
      mockLeadCustomer.findById.mockResolvedValue({ assignedTo: 'meta-v1' });
      mockAssignment.executeFindVentorById.mockResolvedValue({
        id: 'meta-v1',
        name: 'Carlos',
        lastName: 'Ruiz',
        phone: '3009998877',
        phoneJob: '',
        voipPhone: '',
      });
      const actual = await service.bookSlot({ ...inputBase, slotStart: TOMORROW_9AM });
      expect(actual).toMatchObject({
        booked: true,
        userId: 'meta-v1',
        ventor: { id: 'meta-v1', name: 'Carlos', phone: '3009998877' },
      });
      expect(mockAssignment.executeFindVentorById).toHaveBeenCalledWith('meta-v1');
    });

    it('falls back to the next user on a duplicate key race and fails when none is left', async () => {
      mockEventModel.create
        .mockRejectedValueOnce({ code: MONGO_DUPLICATE_KEY_CODE })
        .mockRejectedValueOnce({ code: MONGO_DUPLICATE_KEY_CODE });
      const actual = await service.bookSlot({ ...inputBase, slotStart: TOMORROW_9AM });
      expect(mockEventModel.create).toHaveBeenCalledTimes(2);
      expect(actual).toEqual({ booked: false });
    });

    it('rejects a Sunday start and a same-day morning start once the afternoon has started', async () => {
      const sundayMorning = new Date('2026-10-18T14:00:00.000Z');
      const todayMorning = new Date('2026-10-14T14:00:00.000Z');
      expect(await service.bookSlot({ ...inputBase, slotStart: sundayMorning })).toEqual({ booked: false });
      expect(await service.bookSlot({ ...inputBase, slotStart: todayMorning })).toEqual({ booked: false });
      expect(mockEventModel.create).not.toHaveBeenCalled();
    });

    it('rejects starts outside the call windows', async () => {
      const actual = await service.bookSlot({ ...inputBase, slotStart: new Date('2026-10-15T18:00:00.000Z') });
      expect(actual).toEqual({ booked: false });
      expect(mockEventModel.create).not.toHaveBeenCalled();
    });

    it('returns the existing booking of the session for the same slot', async () => {
      const existingId = new Types.ObjectId();
      mockEventModel.findOne.mockImplementation(() =>
        buildChain({ _id: existingId, userId: 'u1', scheduledAt: TOMORROW_9AM }),
      );
      const actual = await service.bookSlot({ ...inputBase, slotStart: TOMORROW_9AM });
      expect(actual).toMatchObject({
        booked: true,
        eventId: String(existingId),
        userId: 'u1',
        ventor: { id: 'u1', name: 'Ana', phone: '3001112233', phoneJob: '6015551212', voipPhone: '' },
      });
      expect(mockEventModel.create).not.toHaveBeenCalled();
    });

    it('rematches session and event to the canonical customer when phone reunifies', async () => {
      const canonicalId = new Types.ObjectId();
      mockLeadCustomer.resolveCanonicalCustomerForSchedule.mockResolvedValueOnce({
        customerId: canonicalId,
        rematched: true,
        previousCustomerId: inputBase.customerId,
      });
      const actual = await service.bookSlot({ ...inputBase, slotStart: TOMORROW_9AM });
      expect(actual).toMatchObject({ booked: true, userId: 'u1' });
      expect(mockEventModel.updateOne).toHaveBeenCalledWith(
        { _id: expect.any(Types.ObjectId) },
        { $set: { customerId: canonicalId } },
      );
      expect(mockSessionModel.updateOne).toHaveBeenCalledWith(
        { _id: inputBase.sessionId },
        { $set: { customerId: canonicalId } },
      );
      expect(mockLeadCustomer.assignToVentor).toHaveBeenCalledWith(canonicalId, 'u1');
    });
  });
});
