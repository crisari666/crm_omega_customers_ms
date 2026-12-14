import { Types } from 'mongoose';
import { LeadVoiceBookingNotifierService } from './lead-voice-booking-notifier.service';

const leanResult = <T>(value: T) => ({
  select: () => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(value) }) }),
  lean: () => ({ exec: jest.fn().mockResolvedValue(value) }),
});

describe('LeadVoiceBookingNotifierService', () => {
  const sessionId = new Types.ObjectId().toHexString();
  const customerId = new Types.ObjectId();
  const scheduledAt = new Date('2026-12-11T14:00:00.000Z');
  const inputVentor = {
    id: 'v1',
    name: 'Jenny',
    lastName: 'Arias',
    phone: '573108834323',
    phoneJob: '',
    voipPhone: '',
  };
  const mockVoiceTemplate = {
    name: 'voice_booked',
    language: 'es',
    bodyText: '{{date_schedule}} {{time_schedule}} {{user_name}} {{agent_whatsapp_number}}',
    bindings: [],
  };
  const mockConfirmation = [{ kind: 'text', body: 'confirmacion' }];
  let sessionDoc: Record<string, unknown>;
  let sessionModel: { findById: jest.Mock };
  let formModel: { findOne: jest.Mock };
  let composer: { composeConfirmation: jest.Mock };
  let dispatcher: { executeDispatch: jest.Mock };
  let settingsService: { executeGetOrCreate: jest.Mock };
  let templateRenderer: { executeRender: jest.Mock };
  let service: LeadVoiceBookingNotifierService;

  beforeEach(() => {
    sessionDoc = {
      _id: new Types.ObjectId(sessionId),
      customerId,
      waId: '573001112233',
      firstName: 'Devvoid',
      formId: 'form-1',
      lastInboundAt: undefined,
    };
    sessionModel = { findById: jest.fn().mockImplementation(() => leanResult(sessionDoc)) };
    formModel = { findOne: jest.fn().mockReturnValue(leanResult({ voiceBookingTemplate: mockVoiceTemplate })) };
    composer = { composeConfirmation: jest.fn().mockReturnValue(mockConfirmation) };
    dispatcher = { executeDispatch: jest.fn().mockResolvedValue(undefined) };
    settingsService = {
      executeGetOrCreate: jest.fn().mockResolvedValue({ assistantName: 'Verónica', businessName: 'La Ceiba' }),
    };
    templateRenderer = {
      executeRender: jest.fn().mockReturnValue({ templateComponents: [{ type: 'body' }], renderedBody: 'cuerpo' }),
    };
    service = new LeadVoiceBookingNotifierService(
      sessionModel as never,
      formModel as never,
      composer as never,
      dispatcher as never,
      settingsService as never,
      templateRenderer as never,
    );
  });

  it('sends the free-form confirmation when the customer window is open', async () => {
    sessionDoc.lastInboundAt = new Date();
    await service.executeNotifyBooked({ sessionId, scheduledAt, ventor: inputVentor });
    expect(composer.composeConfirmation).toHaveBeenCalledWith('Devvoid', scheduledAt, inputVentor);
    expect(dispatcher.executeDispatch).toHaveBeenCalledWith({
      sessionId,
      customerId: String(customerId),
      to: '573001112233',
      messages: mockConfirmation,
    });
    expect(formModel.findOne).not.toHaveBeenCalled();
  });

  it('sends the form template when the window is closed', async () => {
    await service.executeNotifyBooked({ sessionId, scheduledAt, ventor: inputVentor });
    expect(templateRenderer.executeRender).toHaveBeenCalledWith(
      mockVoiceTemplate,
      expect.objectContaining({
        firstName: 'Devvoid',
        businessName: 'La Ceiba',
        scheduleDate: 'viernes 11 de diciembre',
        advisorName: 'Jenny Arias',
        advisorWhatsapp: '573108834323',
      }),
    );
    expect(dispatcher.executeDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          {
            kind: 'template',
            body: 'cuerpo',
            templateName: 'voice_booked',
            languageCode: 'es',
            templateComponents: [{ type: 'body' }],
          },
        ],
      }),
    );
  });

  it('skips when the window is closed and neither the form nor the settings have a template', async () => {
    formModel.findOne.mockReturnValue(leanResult({}));
    await service.executeNotifyBooked({ sessionId, scheduledAt, ventor: inputVentor });
    expect(dispatcher.executeDispatch).not.toHaveBeenCalled();
  });

  it('falls back to the assistant-wide template when the form has none', async () => {
    const mockDefaultTemplate = { ...mockVoiceTemplate, name: 'voice_default' };
    formModel.findOne.mockReturnValue(leanResult({}));
    settingsService.executeGetOrCreate.mockResolvedValue({
      assistantName: 'Verónica',
      businessName: 'La Ceiba',
      voiceBookingTemplate: mockDefaultTemplate,
    });
    await service.executeNotifyBooked({ sessionId, scheduledAt, ventor: inputVentor });
    expect(templateRenderer.executeRender).toHaveBeenCalledWith(mockDefaultTemplate, expect.anything());
    expect(dispatcher.executeDispatch).toHaveBeenCalled();
  });

  it('works for a lead without a form using the assistant-wide template', async () => {
    const mockDefaultTemplate = { ...mockVoiceTemplate, name: 'voice_default' };
    sessionDoc.formId = undefined;
    settingsService.executeGetOrCreate.mockResolvedValue({
      assistantName: 'Verónica',
      businessName: 'La Ceiba',
      voiceBookingTemplate: mockDefaultTemplate,
    });
    await service.executeNotifyBooked({ sessionId, scheduledAt, ventor: inputVentor });
    expect(formModel.findOne).not.toHaveBeenCalled();
    expect(templateRenderer.executeRender).toHaveBeenCalledWith(mockDefaultTemplate, expect.anything());
  });

  it('skips when the session phone is not sendable', async () => {
    sessionDoc.waId = 'meta:CO.123';
    await service.executeNotifyBooked({ sessionId, scheduledAt, ventor: inputVentor });
    expect(dispatcher.executeDispatch).not.toHaveBeenCalled();
  });

  it('never throws when dispatching fails', async () => {
    sessionDoc.lastInboundAt = new Date();
    dispatcher.executeDispatch.mockRejectedValue(new Error('redis down'));
    await expect(service.executeNotifyBooked({ sessionId, scheduledAt, ventor: inputVentor })).resolves.toBeUndefined();
  });
});
