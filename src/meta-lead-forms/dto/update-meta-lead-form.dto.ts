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

export class UpdateMetaLeadFormDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  formId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  formName?: string;

  @IsOptional()
  @IsIn(META_LEAD_FORM_FLOW_STRATEGIES)
  flowStrategy?: MetaLeadFormFlowStrategy;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  leadsDistributionEnabled?: boolean;

  /** When set, merges the form pool (keeps counters for still-selected users). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  distributionUserIds?: string[];

  /** Voice booking template; `null` clears it. */
  @ValidateIf((_object, value: unknown) => value !== undefined && value !== null)
  @ValidateNested()
  @Type(() => LeadTemplateRefDto)
  voiceBookingTemplate?: LeadTemplateRefDto | null;
}
