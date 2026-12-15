import { Transform, Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  LEAD_VOICE_CONNECTION_QUALITIES,
  LEAD_VOICE_INTEREST_LEVELS,
} from '../constants/lead-voice-analysis.constants';
import type { LeadVoiceConnectionQuality } from '../types/lead-voice-connection-quality.type';
import type { LeadVoiceInterestLevel } from '../types/lead-voice-interest-level.type';
import { LEAD_VOICE_CALL_STATUSES, type LeadVoiceCallStatus } from '../types/lead-voice-call-status.type';
import { LEAD_VOICE_CALL_TRIGGERS, type LeadVoiceCallTrigger } from '../types/lead-voice-call-trigger.type';

const MAX_PAGE_SIZE = 100;
const MAX_SEARCH_LENGTH = 80;

/** Filters of the voice-calls audit list / summary (`page` is 0-based, range is inclusive ISO instants). */
export class LeadVoiceCallsQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsOptional()
  @IsIn(LEAD_VOICE_CALL_STATUSES)
  status?: LeadVoiceCallStatus;

  @IsOptional()
  @IsIn(LEAD_VOICE_CALL_TRIGGERS)
  trigger?: LeadVoiceCallTrigger;

  /** AI interest level of the call. */
  @IsOptional()
  @IsIn(LEAD_VOICE_INTEREST_LEVELS)
  interest?: LeadVoiceInterestLevel;

  /** AI connection quality of the call (`poor`/`none` = the lead could not hear / never spoke). */
  @IsOptional()
  @IsIn(LEAD_VOICE_CONNECTION_QUALITIES)
  connection?: LeadVoiceConnectionQuality;

  /** `lead` returns one row per lead with its attempts. */
  @IsOptional()
  @IsIn(['lead'])
  groupBy?: 'lead';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  projectId?: string;

  /** Matches phone, project title or customer name. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SEARCH_LENGTH)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit?: number;
}
