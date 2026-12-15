import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import type { LeadVoiceCallAnalysis } from '../types/lead-voice-call-analysis.type';
import { LEAD_VOICE_CALL_STATUSES, type LeadVoiceCallStatus } from '../types/lead-voice-call-status.type';
import { LEAD_VOICE_FAILURE_REASONS, type LeadVoiceFailureReason } from '../types/lead-voice-failure-reason.type';
import { LEAD_VOICE_CALL_TRIGGERS, type LeadVoiceCallTrigger } from '../types/lead-voice-call-trigger.type';

export type LeadVoiceCallDocument = HydratedDocument<LeadVoiceCall>;

/** One status change of a call attempt. */
@Schema({ _id: false })
export class LeadVoiceCallEvent {
  @Prop({ type: String, enum: LEAD_VOICE_CALL_STATUSES, required: true })
  status: LeadVoiceCallStatus;

  @Prop({ type: Date, required: true })
  at: Date;
}

export const LeadVoiceCallEventSchema = SchemaFactory.createForClass(LeadVoiceCallEvent);

/** One AI voice dial attempt to a lead (a session can have many). */
@Schema({ collection: 'lead_voice_calls', timestamps: true })
export class LeadVoiceCall {
  @Prop({ type: Types.ObjectId, ref: 'LeadConversationSession', required: true, index: true })
  sessionId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Customer', required: true, index: true })
  customerId: Types.ObjectId;

  /** 1-based attempt number within the session. */
  @Prop({ type: Number, required: true })
  attempt: number;

  @Prop({ type: String, enum: LEAD_VOICE_CALL_TRIGGERS, default: 'auto' })
  trigger: LeadVoiceCallTrigger;

  @Prop({ type: String, default: '' })
  phone: string;

  @Prop({ required: false })
  projectId?: string;

  @Prop({ required: false })
  projectTitle?: string;

  @Prop({ type: String, enum: LEAD_VOICE_CALL_STATUSES, required: true })
  status: LeadVoiceCallStatus;

  @Prop({ required: false })
  fromNumber?: string;

  @Prop({ required: false })
  callSid?: string;

  @Prop({ type: Date, required: true })
  startedAt: Date;

  @Prop({ type: Date, required: false })
  endedAt?: Date;

  @Prop({ type: Number, required: false })
  durationSeconds?: number;

  @Prop({ type: Date, required: false })
  scheduledAt?: Date;

  @Prop({ required: false })
  advisorName?: string;

  @Prop({ required: false })
  assignedVentorId?: string;

  @Prop({ type: String, enum: LEAD_VOICE_FAILURE_REASONS, required: false })
  failureReason?: LeadVoiceFailureReason;

  @Prop({ type: Boolean, default: false })
  hasTranscript: boolean;

  /** AI analysis (signals + KPIs) of the call transcript; see `LeadVoiceCallAnalysis`. */
  @Prop({ type: MongooseSchema.Types.Mixed, required: false })
  analysis?: LeadVoiceCallAnalysis;

  @Prop({ type: Date, required: false })
  analyzedAt?: Date;

  @Prop({ type: String, required: false })
  analysisModel?: string;

  /** Last analysis failure (missing key, invalid JSON...); cleared on success. */
  @Prop({ type: String, required: false })
  analysisError?: string;

  @Prop({ type: [LeadVoiceCallEventSchema], default: [] })
  events: LeadVoiceCallEvent[];
}

export const LeadVoiceCallSchema = SchemaFactory.createForClass(LeadVoiceCall);

LeadVoiceCallSchema.index({ startedAt: -1 });
LeadVoiceCallSchema.index({ sessionId: 1, startedAt: -1 });
LeadVoiceCallSchema.index({ status: 1, startedAt: -1 });
