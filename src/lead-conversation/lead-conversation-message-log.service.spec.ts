import { Types } from 'mongoose';
import { resolveNextDeliveryStatus } from './utils/resolve-next-delivery-status.util';
import { LeadConversationMessageLogService } from './lead-conversation-message-log.service';

describe('resolveNextDeliveryStatus', () => {
  it.each([
    [undefined, 'sent', 'sent'],
    ['sent', 'delivered', 'delivered'],
    ['delivered', 'read', 'read'],
    ['sent', 'read', 'read'],
    ['read', 'delivered', null],
    ['delivered', 'sent', null],
    ['read', 'read', null],
    ['sent', 'failed', 'failed'],
    ['failed', 'delivered', null],
    ['failed', 'failed', null],
    ['sent', 'deleted', null],
  ])('current=%s incoming=%s -> %s', (inputCurrent, inputIncoming, expected) => {
    expect(resolveNextDeliveryStatus(inputCurrent, inputIncoming)).toBe(expected);
  });
});

describe('LeadConversationMessageLogService WhatsApp inbound lookup', () => {
  const sessionId = new Types.ObjectId();
  const buildLookupService = () => {
    const exec = jest.fn().mockResolvedValue(null);
    const chain = { sort: jest.fn(), lean: jest.fn(), exec };
    chain.sort.mockReturnValue(chain);
    chain.lean.mockReturnValue(chain);
    const mockModel = {
      findOne: jest.fn().mockReturnValue(chain),
      find: jest.fn().mockReturnValue(chain),
    };
    const service = new LeadConversationMessageLogService(mockModel as never);
    return { service, mockModel };
  };

  it('ignores voice transcripts when loading the latest WhatsApp inbound', async () => {
    const { service, mockModel } = buildLookupService();
    await service.findLatestInbound(sessionId);
    expect(mockModel.findOne).toHaveBeenCalledWith({
      sessionId,
      direction: 'inbound',
      kind: { $ne: 'voice_transcript' },
    });
  });

  it('ignores voice transcripts when loading pending WhatsApp inbound messages', async () => {
    const { service, mockModel } = buildLookupService();
    const afterId = new Types.ObjectId();
    await service.findInboundAfter(sessionId, afterId);
    expect(mockModel.find).toHaveBeenCalledWith({
      sessionId,
      direction: 'inbound',
      kind: { $ne: 'voice_transcript' },
      _id: { $gt: afterId },
    });
  });
});

describe('LeadConversationMessageLogService.applyDeliveryStatus', () => {
  const messageId = new Types.ObjectId();
  const buildService = (current: { deliveryStatus?: string } | null) => {
    const exec = jest.fn().mockResolvedValue(current === null ? null : { _id: messageId, ...current });
    const mockModel = {
      findOne: jest.fn().mockReturnValue({ select: () => ({ lean: () => ({ exec }) }) }),
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
    };
    const service = new LeadConversationMessageLogService(mockModel as never);
    return { service, mockModel };
  };

  it('advances sent to delivered', async () => {
    const { service, mockModel } = buildService({ deliveryStatus: 'sent' });
    await service.applyDeliveryStatus({ wamid: 'w1', status: 'delivered' });
    expect(mockModel.updateOne).toHaveBeenCalledWith({ _id: messageId }, { $set: { deliveryStatus: 'delivered' } });
  });

  it('does not downgrade read to delivered', async () => {
    const { service, mockModel } = buildService({ deliveryStatus: 'read' });
    await service.applyDeliveryStatus({ wamid: 'w1', status: 'delivered' });
    expect(mockModel.updateOne).not.toHaveBeenCalled();
  });

  it('marks failed with delivered=false and error code', async () => {
    const { service, mockModel } = buildService({ deliveryStatus: 'sent' });
    await service.applyDeliveryStatus({ wamid: 'w1', status: 'failed', errorCode: 131047 });
    expect(mockModel.updateOne).toHaveBeenCalledWith(
      { _id: messageId },
      { $set: { deliveryStatus: 'failed', delivered: false, errorCode: 131047 } },
    );
  });

  it('keeps failed final', async () => {
    const { service, mockModel } = buildService({ deliveryStatus: 'failed' });
    await service.applyDeliveryStatus({ wamid: 'w1', status: 'read' });
    expect(mockModel.updateOne).not.toHaveBeenCalled();
  });

  it('ignores unknown wamid', async () => {
    const { service, mockModel } = buildService(null);
    await service.applyDeliveryStatus({ wamid: 'missing', status: 'sent' });
    expect(mockModel.updateOne).not.toHaveBeenCalled();
  });
});
