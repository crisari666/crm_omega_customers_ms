import { Types } from 'mongoose';
import type { LeadVoiceCallsQueryDto } from '../dto/lead-voice-calls-query.dto';
import { buildLeadVoiceCallsMatch } from './build-lead-voice-calls-match.util';

const baseQuery: LeadVoiceCallsQueryDto = {
  from: '2026-12-01T05:00:00.000Z',
  to: '2026-12-08T04:59:59.999Z',
};

describe('buildLeadVoiceCallsMatch', () => {
  it('filters by inclusive startedAt range', () => {
    const actual = buildLeadVoiceCallsMatch({ query: baseQuery });
    expect(actual.startedAt).toEqual({
      $gte: new Date(baseQuery.from),
      $lte: new Date(baseQuery.to),
    });
    expect(actual.status).toBeUndefined();
  });

  it('adds status unless ignored', () => {
    const query = { ...baseQuery, status: 'booked' as const };
    expect(buildLeadVoiceCallsMatch({ query }).status).toBe('booked');
    expect(buildLeadVoiceCallsMatch({ query, ignoreStatus: true }).status).toBeUndefined();
  });

  it('searches phone, project and matched customers', () => {
    const customerId = new Types.ObjectId();
    const actual = buildLeadVoiceCallsMatch({
      query: { ...baseQuery, search: 'Ana' },
      searchCustomerIds: [customerId],
    });
    expect(actual.$or).toHaveLength(3);
  });

  it('adds trigger and project filters', () => {
    const actual = buildLeadVoiceCallsMatch({
      query: { ...baseQuery, trigger: 'manual', projectId: 'p1' },
    });
    expect(actual).toMatchObject({ trigger: 'manual', projectId: 'p1' });
  });
});
