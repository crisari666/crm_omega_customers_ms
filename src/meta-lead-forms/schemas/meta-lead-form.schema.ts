import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  LeadTemplateRefEmbedded,
  LeadTemplateRefEmbeddedSchema,
} from '../../lead-assistant/schemas/lead-template-ref-embedded.schema';
import {
  META_LEAD_FORM_FLOW_STRATEGIES,
  type MetaLeadFormFlowStrategy,
} from '../types/meta-lead-form-flow-strategy.type';
import {
  MetaLeadFormDistributionEntryEmbed,
  MetaLeadFormDistributionEntryEmbedSchema,
} from './meta-lead-form-distribution-entry.schema';

export type MetaLeadFormDocument = HydratedDocument<MetaLeadForm>;

@Schema({ timestamps: true, collection: 'meta_lead_forms' })
export class MetaLeadForm {
  @Prop({ type: String, required: true, unique: true, index: true })
  formId: string;

  @Prop({ type: String, required: true, index: true })
  formName: string;

  @Prop({
    type: String,
    enum: META_LEAD_FORM_FLOW_STRATEGIES,
    required: true,
    index: true,
  })
  flowStrategy: MetaLeadFormFlowStrategy;

  @Prop({ type: Boolean, required: true, default: true, index: true })
  enabled: boolean;

  @Prop({ type: String, required: false, default: '' })
  notes?: string;

  @Prop({ type: String, required: false })
  createdByOfficeUserId?: string;

  /** When true, ingest assigns from {@link leadsDistribution} instead of the global physical pool. */
  @Prop({ type: Boolean, required: true, default: false })
  leadsDistributionEnabled: boolean;

  @Prop({
    type: [MetaLeadFormDistributionEntryEmbedSchema],
    required: true,
    default: [],
  })
  leadsDistribution: MetaLeadFormDistributionEntryEmbed[];

  /**
   * Voice strategy only: approved WhatsApp template sent after a voice booking when the lead
   * has no open 24h conversation (inside the window the free-form confirmation is sent).
   */
  @Prop({ type: LeadTemplateRefEmbeddedSchema, required: false })
  voiceBookingTemplate?: LeadTemplateRefEmbedded;
}

export const MetaLeadFormSchema = SchemaFactory.createForClass(MetaLeadForm);
MetaLeadFormSchema.index(
  { formName: 1 },
  { collation: { locale: 'en', strength: 2 } },
);
