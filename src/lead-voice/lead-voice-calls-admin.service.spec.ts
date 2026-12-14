import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import type { LeadVoiceCallsQueryDto } from './dto/lead-voice-calls-query.dto';
import { LeadVoiceCallsAdminService } from './lead-voice-calls-admin.service';

const chain = <T>(value: T): Record<string, jest.Mock> => {
  const self: Record<string, jest.Mock> = {};
  ['sort', 'skip', 'limit', 'select', 'lean'].forEach((name) => {
    self[name] = jest.fn().mockReturnValue(self);
  });
  self.exec = jest.fn().mockResolvedValue(value);
  return self;
};

const query: LeadVoiceCallsQueryDto = {
  from: '2026-12-01T05:00:00.000Z',
  to: '2026-12-08T04:59:59.999Z',
};

describe('LeadVoiceCallsAdminService', () => {
  const customerId = new Types.ObjectId();
  const sessionId = new Types.ObjectId();
  const callId = new Types.ObjectId();
  const startedAt = new Date('2026-12-02T15:00:00.000Z');
  const callRow = {
    _id: callId,
    sessionId,
    customerId,
    attempt: 2,
    trigger: 'manual',
    phone: '573001112233',
    projectTitle: 'Lotes del Sol',
    status: 'booked',
    startedAt,
    endedAt: new Date('2026-12-02T15:02:00.000Z'),
    durationSeconds: 120,
    hasTranscript: true,
    events: [
      { status: 'dialing', at: startedAt },
      { status: 'booked', at: new Date('2026-12-02T15:02:00.000Z') },
    ],
  };
  let callModel: {
    find: jest.Mock;
    findById: jest.Mock;
    countDocuments: jest.Mock;
    aggregate: jest.Mock;
    exists: jest.Mock;
  };
  let messageModel: { find: jest.Mock };
  let customerModel: { find: jest.Mock };
  let service: LeadVoiceCallsAdminService;

  beforeEach(() => {
    callModel = {
      find: jest.fn().mockReturnValue(chain([callRow])),
      findById: jest.fn().mockReturnValue(chain(callRow)),
      countDocuments: jest.fn().mockReturnValue(chain(1)),
      aggregate: jest.fn(),
      exists: jest.fn().mockReturnValue(chain({ _id: callId })),
    };
    messageModel = { find: jest.fn() };
    customerModel = {
      find: jest.fn().mockReturnValue(chain([{ _id: customerId, name: 'Ana', lastName: 'Gómez', phone: '3001112233' }])),
    };
    service = new LeadVoiceCallsAdminService(callModel as never, messageModel as never, customerModel as never);
  });

  it('lists flat calls with customer name and ISO timeline', async () => {
    const actual = await service.listCalls(query);
    expect(actual.total).toBe(1);
    expect(actual.items[0]).toMatchObject({
      callId: String(callId),
      customerName: 'Ana Gómez',
      attempt: 2,
      status: 'booked',
      durationSeconds: 120,
    });
    expect(actual.items[0].events.map((event) => event.status)).toEqual(['dialing', 'booked']);
  });

  it('rejects an inverted date range', async () => {
    await expect(service.listCalls({ from: query.to, to: query.from })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('groups by lead and maps the attempt ladder', async () => {
    callModel.aggregate.mockReturnValue(
      chain([
        {
          items: [
            {
              _id: sessionId,
              customerId,
              phone: '573001112233',
              attemptCount: 2,
              latestStatus: 'booked',
              firstCallAt: startedAt,
              lastCallAt: startedAt,
              totalDuration: 150,
              statuses: ['voicemail', 'booked'],
              attempts: [
                { callId: new Types.ObjectId(), attempt: 1, status: 'voicemail', startedAt, hasTranscript: false },
                { callId, attempt: 2, status: 'booked', startedAt, durationSeconds: 120, hasTranscript: true },
              ],
            },
          ],
          total: [{ count: 1 }],
        },
      ]),
    );
    const actual = await service.listCallsGroupedByLead({ ...query, groupBy: 'lead', status: 'booked' });
    expect(actual.total).toBe(1);
    expect(actual.items[0]).toMatchObject({ isBooked: true, attemptCount: 2, customerName: 'Ana Gómez' });
    expect(actual.items[0].attempts.map((attempt) => attempt.status)).toEqual(['voicemail', 'booked']);
    const pipeline = callModel.aggregate.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(pipeline.some((stage) => JSON.stringify(stage) === '{"$match":{"statuses":"booked"}}')).toBe(true);
  });

  it('builds the summary', async () => {
    callModel.aggregate.mockReturnValue(
      chain([
        {
          byStatus: [{ _id: 'booked', count: 2 }],
          totals: [{ totalCalls: 5, avgDuration: 61.6 }],
          leads: [{ count: 3 }],
        },
      ]),
    );
    const actual = await service.getSummary(query);
    expect(actual).toEqual({
      totalCalls: 5,
      uniqueLeads: 3,
      avgDurationSeconds: 62,
      byStatus: [{ key: 'booked', count: 2 }],
    });
  });

  it('returns zeros for an empty range', async () => {
    callModel.aggregate.mockReturnValue(chain([{ byStatus: [], totals: [], leads: [] }]));
    const actual = await service.getSummary(query);
    expect(actual.totalCalls).toBe(0);
    expect(actual.avgDurationSeconds).toBe(0);
  });

  it('returns detail with sibling attempts', async () => {
    const actual = await service.getCallDetail(String(callId));
    expect(actual.call.callId).toBe(String(callId));
    expect(actual.attempts).toHaveLength(1);
  });

  it('throws NotFound for an unknown call', async () => {
    callModel.findById.mockReturnValue(chain(null));
    await expect(service.getCallDetail(String(callId))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns transcript lines ordered', async () => {
    messageModel.find.mockReturnValue(
      chain([
        { _id: new Types.ObjectId(), direction: 'outbound', body: 'Hola', timestamp: startedAt },
        { _id: new Types.ObjectId(), direction: 'inbound', body: 'Buenas', timestamp: startedAt },
      ]),
    );
    const actual = await service.getCallTranscript(String(callId));
    expect(actual.items.map((item) => item.direction)).toEqual(['outbound', 'inbound']);
  });
});
