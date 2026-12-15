import { BadRequestException } from '@nestjs/common';
import { LeadAssistantSettingsService } from './lead-assistant-settings.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

describe('LeadAssistantSettingsService voiceRetryPolicy', () => {
  const mockRow = { assistantName: 'Verónica', businessName: 'GTower', greeting: 'Hola', pricePolicy: 'entry_ticket_first', defaultInboundFlow: 'v1', enabled: true, replyDebounceSeconds: 4 };
  let model: { findOneAndUpdate: jest.Mock };
  let service: LeadAssistantSettingsService;

  beforeEach(() => {
    model = { findOneAndUpdate: jest.fn().mockImplementation(() => chain(mockRow)) };
    service = new LeadAssistantSettingsService(model as never, { get: jest.fn().mockReturnValue('') } as never);
  });

  it('exposes the default ladder and 8-20 window when nothing is stored', async () => {
    const actual = await service.executeGetOrCreate();
    expect(actual.voiceRetryPolicy).toEqual({
      retryDelaysMinutes: [10, 180, 10, 180, 10],
      windowStartHour: 8,
      windowEndHour: 20,
      fallbackToAgent: true,
    });
  });

  it('stores a valid policy', async () => {
    const inputPolicy = { retryDelaysMinutes: [5, 60], windowStartHour: 9, windowEndHour: 18, fallbackToAgent: false };
    await service.executeUpdate({ voiceRetryPolicy: inputPolicy });
    const [, update] = model.findOneAndUpdate.mock.calls[0];
    expect(update.$set.voiceRetryPolicy).toEqual(inputPolicy);
  });

  it('keeps the V2 fallback on when the client omits it', async () => {
    await service.executeUpdate({ voiceRetryPolicy: { retryDelaysMinutes: [5], windowStartHour: 9, windowEndHour: 18 } });
    const [, update] = model.findOneAndUpdate.mock.calls[0];
    expect(update.$set.voiceRetryPolicy.fallbackToAgent).toBe(true);
  });

  it('rejects a window whose start is not before its end', async () => {
    await expect(
      service.executeUpdate({ voiceRetryPolicy: { retryDelaysMinutes: [5], windowStartHour: 20, windowEndHour: 8 } }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
