import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  META_CAPI_STEP_EVENTS,
  type MetaCapiStepEvent,
} from '../types/meta-capi-step-event.type';

export class CreateCustomerStepDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  /** Group/category label, or `null` on update to clear. */
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null && value !== undefined)
  @IsString()
  group?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  order?: number;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isPotentialBuyer?: boolean;

  /** Positive days, or `null` on update to clear (fall back to 30-day default). */
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ventorMineVisibilityDays?: number | null;

  /** Meta CAPI event for this step, or `null` on update to clear. */
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null && value !== undefined)
  @IsIn(META_CAPI_STEP_EVENTS)
  metaCapiEvent?: MetaCapiStepEvent | null;
}
