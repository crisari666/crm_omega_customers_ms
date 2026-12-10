import { IsOptional, IsString } from 'class-validator';

export class DeclineLeadVoiceDto {
  @IsString()
  flowId: string;

  @IsOptional()
  @IsString()
  reason?: string;
}
