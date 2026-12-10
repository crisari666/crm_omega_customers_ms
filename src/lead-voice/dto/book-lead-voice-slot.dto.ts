import { IsISO8601, IsString } from 'class-validator';

export class BookLeadVoiceSlotDto {
  @IsISO8601()
  scheduledAt: string;

  @IsString()
  flowId: string;
}
