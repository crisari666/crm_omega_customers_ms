import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  LEAD_VOICE_RETRY_MAX_DELAYS,
  LEAD_VOICE_RETRY_MAX_DELAY_MINUTES,
} from '../../lead-voice/constants/lead-voice.constants';

/** AI voice retry policy as sent by the admin UI. */
export class VoiceRetryPolicyDto {
  @IsArray()
  @ArrayMaxSize(LEAD_VOICE_RETRY_MAX_DELAYS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(LEAD_VOICE_RETRY_MAX_DELAY_MINUTES, { each: true })
  retryDelaysMinutes: number[];

  @IsInt()
  @Min(0)
  @Max(23)
  windowStartHour: number;

  @IsInt()
  @Min(1)
  @Max(24)
  windowEndHour: number;

  @IsOptional()
  @IsBoolean()
  fallbackToAgent?: boolean;
}
