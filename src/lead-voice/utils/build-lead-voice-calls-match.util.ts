import { Types } from 'mongoose';
import { escapeRegex } from '../../lead-conversation/utils/escape-regex.util';
import type { LeadVoiceCallsQueryDto } from '../dto/lead-voice-calls-query.dto';

export type LeadVoiceCallsMatchInput = {
  readonly query: LeadVoiceCallsQueryDto;
  /** Customers whose name/phone matched `query.search`. */
  readonly searchCustomerIds?: readonly Types.ObjectId[];
  /** Summary ignores the status filter so chips always show the full distribution. */
  readonly ignoreStatus?: boolean;
};

/** Mongo `$match` for `lead_voice_calls` built from the audit filters. */
export function buildLeadVoiceCallsMatch(input: LeadVoiceCallsMatchInput): Record<string, unknown> {
  const { query } = input;
  const match: Record<string, unknown> = {
    startedAt: { $gte: new Date(query.from), $lte: new Date(query.to) },
  };
  if (query.status != null && input.ignoreStatus !== true) match.status = query.status;
  if (query.trigger != null) match.trigger = query.trigger;
  if (query.projectId) match.projectId = query.projectId;
  if (query.interest != null) match['analysis.interestLevel'] = query.interest;
  if (query.connection != null) match['analysis.connection'] = query.connection;
  if (query.search) {
    const pattern = new RegExp(escapeRegex(query.search), 'i');
    match.$or = [
      { phone: pattern },
      { projectTitle: pattern },
      ...((input.searchCustomerIds?.length ?? 0) > 0
        ? [{ customerId: { $in: [...(input.searchCustomerIds ?? [])] } }]
        : []),
    ];
  }
  return match;
}
