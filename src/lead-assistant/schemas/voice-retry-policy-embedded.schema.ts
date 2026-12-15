import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/** Stored shape of the AI voice retry policy inside the assistant settings. */
@Schema({ _id: false })
export class VoiceRetryPolicyEmbedded {
  @Prop({ type: [Number], default: [] })
  retryDelaysMinutes: number[];

  @Prop({ type: Number, required: true })
  windowStartHour: number;

  @Prop({ type: Number, required: true })
  windowEndHour: number;

  /** Hand the lead to the V2 WhatsApp conversation when every re-dial failed (default on). */
  @Prop({ type: Boolean, default: true })
  fallbackToAgent: boolean;
}

export const VoiceRetryPolicyEmbeddedSchema = SchemaFactory.createForClass(VoiceRetryPolicyEmbedded);
