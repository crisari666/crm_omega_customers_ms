import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { LeadTemplateRefDto } from '../../lead-assistant/dto/lead-template-ref.dto';
import {
  META_LEAD_FORM_FLOW_STRATEGIES,
  type MetaLeadFormFlowStrategy,
} from '../types/meta-lead-form-flow-strategy.type';

export class CreateMetaLeadFormDto {
  @IsString()
  @MinLength(1)
  formId: string;

  @IsString()
  @MinLength(1)
  formName: string;

  @IsIn(META_LEAD_FORM_FLOW_STRATEGIES)
  flowStrategy: MetaLeadFormFlowStrategy;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  leadsDistributionEnabled?: boolean;

  /** Office user ids in the form distribution pool (counters start at 0). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  distributionUserIds?: string[];

  /** Voice strategy: template sent after a booking when the 24h window is closed. */
  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @ValidateNested()
  @Type(() => LeadTemplateRefDto)
  voiceBookingTemplate?: LeadTemplateRefDto | null;
}
