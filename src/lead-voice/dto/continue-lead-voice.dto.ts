import { IsString } from 'class-validator';

export class ContinueLeadVoiceDto {
  @IsString()
  flowId: string;
}
