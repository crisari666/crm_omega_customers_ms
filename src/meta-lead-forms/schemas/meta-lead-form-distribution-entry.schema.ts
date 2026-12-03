import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * Embedded agent slot for form-scoped lead distribution.
 */
@Schema({ _id: false })
export class MetaLeadFormDistributionEntryEmbed {
  @Prop({ type: String, required: true })
  userId: string;

  @Prop({ type: [String], required: true, default: [] })
  leads: string[];

  @Prop({ type: Number, required: true, default: 0 })
  total: number;
}

export const MetaLeadFormDistributionEntryEmbedSchema = SchemaFactory.createForClass(
  MetaLeadFormDistributionEntryEmbed,
);
