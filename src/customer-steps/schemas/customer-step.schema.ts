import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  META_CAPI_STEP_EVENTS,
  type MetaCapiStepEvent,
} from '../types/meta-capi-step-event.type';

export type CustomerStepDocument = HydratedDocument<CustomerStep>;

@Schema({ timestamps: true, collection: 'customer_steps' })
export class CustomerStep {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: false, trim: true })
  description?: string;

  /**
   * Optional group/category label shared by related steps
   * (e.g. "Dont Answer" for dontAnswer1/2/3).
   */
  @Prop({ required: false, trim: true, index: true })
  group?: string;

  @Prop({ required: true, default: 0, index: true })
  order: number;

  @Prop({ required: false, trim: true })
  color?: string;

  @Prop({ type: Boolean, required: true, default: true, index: true })
  isActive: boolean;

  /** CRM flag for potential-buyer steps (not used for mine-list duration). */
  @Prop({ type: Boolean, required: true, default: false, index: true })
  isPotentialBuyer: boolean;

  /**
   * Optional days a customer on this step stays on the ventor mine list after
   * assignment (`assignedDate`, else `createdAt`). When unset, mine list uses 30.
   */
  @Prop({ type: Number, required: false, min: 1 })
  ventorMineVisibilityDays?: number;

  /**
   * Optional Meta Conversions API event associated with this pipeline step.
   * At most one catalog step may own each event name.
   */
  @Prop({
    type: String,
    required: false,
    enum: META_CAPI_STEP_EVENTS,
    index: true,
  })
  metaCapiEvent?: MetaCapiStepEvent;

  @Prop({ required: true, index: true })
  createdBy: string;

  @Prop({ required: true, index: true })
  updatedBy: string;
}

export const CustomerStepSchema = SchemaFactory.createForClass(CustomerStep);

CustomerStepSchema.index(
  { metaCapiEvent: 1 },
  {
    unique: true,
    partialFilterExpression: { metaCapiEvent: { $type: 'string' } },
  },
);
