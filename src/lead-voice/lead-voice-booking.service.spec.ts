import { Types } from 'mongoose';
import { LeadVoiceBookingService } from './lead-voice-booking.service';

describe('LeadVoiceBookingService pending book slot', () => {
  const sessionId = new Types.ObjectId().toHexString();
  const customerId = new Types.ObjectId();
  const pendingStart = new Date('2026-12-12T21:30:00.000Z');
  let sessionDoc: {
    _id: Types.ObjectId;
    customerId: Types.ObjectId;
    waId: string;
    profileName: string;
    flowVersion: string;
    voicePendingBookAt?: Date;
  };
  let sessionModel: {
    findById: jest.Mock;
    updateOne: jest.Mock;
  };
  let messageModel: { create: jest.Mock };
  let callSlots: {
    findFreeSlots: jest.Mock;
    bookSlot: jest.Mock;
  };
  let voiceSessionService: { executePatchVoiceStatus: jest.Mock };
  let bookingNotifier: { executeNotifyBooked: jest.Mock };
  let outboundScheduler: { executeCancelBySessionId: jest.Mock };
  let handoffService: { executeHandoff: jest.Mock };
  let service: LeadVoiceBookingService;

  beforeEach(() => {
    sessionDoc = {
      _id: new Types.ObjectId(sessionId),
      customerId,
      waId: '573000000000',
      profileName: 'Test 01',
      flowVersion: 'voice',
      voicePendingBookAt: undefined,
    };
    sessionModel = {
      findById: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(sessionDoc),
      }),
      updateOne: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({ acknowledged: true }),
      }),
    };
    messageModel = { create: jest.fn().mockResolvedValue({}) };
    callSlots = {
      findFreeSlots: jest.fn(),
      bookSlot: jest.fn(),
    };
    voiceSessionService = {
      executePatchVoiceStatus: jest.fn().mockResolvedValue(undefined),
    };
    bookingNotifier = { executeNotifyBooked: jest.fn().mockResolvedValue(undefined) };
    outboundScheduler = { executeCancelBySessionId: jest.fn().mockResolvedValue(undefined) };
    handoffService = { executeHandoff: jest.fn().mockResolvedValue('handed_off') };
    service = new LeadVoiceBookingService(
      sessionModel as never,
      messageModel as never,
      callSlots as never,
      voiceSessionService as never,
      bookingNotifier as never,
      outboundScheduler as never,
      handoffService as never,
    );
  });

  it('sets voicePendingBookAt when returning a confirm slot', async () => {
    callSlots.findFreeSlots.mockResolvedValue([
      { start: pendingStart, period: 'afternoon' },
    ]);
    const actual = await service.executeListSlotsByPeriod({
      sessionId,
      flowId: `lead-voice:${sessionId}`,
      period: 'afternoon',
      dayPreference: 'tomorrow',
      preferredTime: '4:30',
    });
    expect(actual.success).toBe(true);
    expect(actual.slots).toHaveLength(1);
    expect(actual.slots[0].scheduledAt).toBe(pendingStart.toISOString());
    expect(actual.message).toContain(
      `slots[0].scheduledAt=${pendingStart.toISOString()}`,
    );
    expect(sessionModel.updateOne).toHaveBeenCalledWith(
      { _id: sessionDoc._id },
      { $set: { voicePendingBookAt: pendingStart } },
    );
  });

  it('books pending slot when LLM invents a past ISO and clears pending', async () => {
    sessionDoc.voicePendingBookAt = pendingStart;
    callSlots.bookSlot.mockResolvedValue({
      booked: true,
      scheduledAt: pendingStart,
      userId: 'ventor-1',
      ventor: { name: 'Jenny', lastName: 'Arias' },
    });
    const actual = await service.executeBook({
      sessionId,
      flowId: `lead-voice:${sessionId}`,
      scheduledAt: '2023-10-20T16:15:00-05:00',
    });
    expect(callSlots.bookSlot).toHaveBeenCalledWith(
      expect.objectContaining({ slotStart: pendingStart }),
    );
    expect(actual.success).toBe(true);
    expect(actual.scheduledAt).toBe(pendingStart.toISOString());
    expect(sessionModel.updateOne).toHaveBeenCalledWith(
      { _id: sessionDoc._id },
      { $unset: { voicePendingBookAt: '' } },
    );
  });

  it('notifies the customer on WhatsApp after a successful booking', async () => {
    sessionDoc.voicePendingBookAt = pendingStart;
    const mockVentor = { name: 'Jenny', lastName: 'Arias' };
    callSlots.bookSlot.mockResolvedValue({
      booked: true,
      scheduledAt: pendingStart,
      userId: 'ventor-1',
      ventor: mockVentor,
    });
    await service.executeBook({
      sessionId,
      flowId: `lead-voice:${sessionId}`,
      scheduledAt: pendingStart.toISOString(),
    });
    expect(bookingNotifier.executeNotifyBooked).toHaveBeenCalledWith({
      sessionId,
      scheduledAt: pendingStart,
      ventor: mockVentor,
    });
  });

  it('does not notify when the slot is no longer available', async () => {
    sessionDoc.voicePendingBookAt = pendingStart;
    callSlots.bookSlot.mockResolvedValue({ booked: false });
    const actual = await service.executeBook({
      sessionId,
      flowId: `lead-voice:${sessionId}`,
      scheduledAt: pendingStart.toISOString(),
    });
    expect(actual.success).toBe(false);
    expect(bookingNotifier.executeNotifyBooked).not.toHaveBeenCalled();
  });

  it('hands the lead to WhatsApp and cancels a pending re-dial', async () => {
    const actual = await service.executeContinueOnWhatsapp({
      sessionId,
      flowId: `lead-voice:${sessionId}`,
    });
    expect(handoffService.executeHandoff).toHaveBeenCalledWith(sessionDoc._id, 'whatsapp_request');
    expect(outboundScheduler.executeCancelBySessionId).toHaveBeenCalledWith(sessionId);
    expect(actual.success).toBe(true);
    expect(actual.message).toContain('ya te envié');
    expect(actual.message).toContain('WhatsApp');
  });

  it('does not cancel the re-dial when the WhatsApp hand-off is not applicable', async () => {
    handoffService.executeHandoff.mockResolvedValue('not_applicable');
    const actual = await service.executeContinueOnWhatsapp({
      sessionId,
      flowId: `lead-voice:${sessionId}`,
    });
    expect(actual.success).toBe(false);
    expect(outboundScheduler.executeCancelBySessionId).not.toHaveBeenCalled();
  });
});
