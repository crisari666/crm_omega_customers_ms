import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import type { LeadProfile } from '../types/lead-profile.type';
import type { LeadRecoveryState } from '../types/lead-recovery-state.type';
import type { LeadConversationAnswers } from '../types/lead-conversation-answers.type';
import { LEAD_CONVERSATION_STATUSES, LeadConversationStatus } from '../types/lead-conversation-status.type';
import { LeadConversationStep } from '../types/lead-conversation-step.enum';
import type { OutboundMessagePlan, OutboundOption } from '../types/outbound-message-plan.type';

export type LeadConversationSessionDocument = HydratedDocument<LeadConversationSession>;

/**
 * One AI lead qualification conversation per WhatsApp user and business line.
 * `version` is used as an optimistic lock so concurrent webhooks cannot double-advance a step.
 */
@Schema({ collection: 'lead_conversation_sessions', timestamps: true })
export class LeadConversationSession {
  @Prop({ type: Types.ObjectId, ref: 'Customer', required: true, index: true })
  customerId: Types.ObjectId;

  @Prop({ required: true })
  waId: string;

  @Prop({ required: true })
  phoneNumberId: string;

  @Prop({ default: '' })
  profileName: string;

  /** WhatsApp profile username when Meta sends `contacts.profile.username`. */
  @Prop({ required: false })
  whatsappUsername?: string;

  /** Opaque Meta WhatsApp user id (`CO.…`) correlated to this session. */
  @Prop({ required: false })
  metaWhatsappUserId?: string;

  /** True after the Instant Form dump was used for identity and skipped as a project answer. */
  @Prop({ type: Boolean, default: false })
  identityBootstrappedFromForm?: boolean;

  @Prop({ default: '' })
  firstName: string;

  @Prop({ type: String, enum: Object.values(LeadConversationStep), default: LeadConversationStep.Initial })
  step: LeadConversationStep;

  @Prop({ type: String, enum: Object.values(LeadConversationStep), required: false })
  stepBeforeReminder?: LeadConversationStep;

  @Prop({ type: String, enum: LEAD_CONVERSATION_STATUSES, default: 'active', index: true })
  status: LeadConversationStatus;

  @Prop({ required: false })
  projectId?: string;

  @Prop({ required: false })
  projectTitle?: string;

  @Prop({ type: Boolean, default: false })
  isAllProjects: boolean;

  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  answers: LeadConversationAnswers;

  @Prop({ type: Number, default: 0 })
  score: number;

  @Prop({ type: Number, default: 1 })
  priority: number;

  @Prop({
    type: [{ step: String, points: Number, at: Date }],
    default: [],
    _id: false,
  })
  scoreHistory: { step: string; points: number; at: Date }[];

  /** Options offered by the last question; used to resolve reply ids and free-text answers. */
  @Prop({ type: [{ id: String, title: String }], default: [], _id: false })
  pendingOptions: OutboundOption[];

  /** Last question sent, re-sent when the answer cannot be understood. */
  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  lastQuestion: OutboundMessagePlan[];

  @Prop({ type: Number, default: 0 })
  retryCount: number;

  @Prop({ type: Date, required: false })
  lastInboundAt?: Date;

  @Prop({ type: Date, required: false })
  lastQuestionAt?: Date;

  @Prop({ type: Date, required: false })
  reminderSentAt?: Date;

  @Prop({ required: false })
  assignedVentorId?: string;

  @Prop({ type: Date, required: false })
  scheduledAt?: Date;

  @Prop({ type: Number, default: 0 })
  version: number;

  /** `v1` = scripted flow, `v2` = AI agent flow, `voice` = outbound AI voice. */
  @Prop({ type: String, default: 'v1' })
  flowVersion: string;

  @Prop({ required: false })
  formId?: string;

  /** Outbound AI voice dial lifecycle for `flowVersion: voice`. */
  @Prop({ required: false })
  voiceCallStatus?: string;

  @Prop({ type: Date, required: false })
  lastVoiceCallAt?: Date;

  /** Unanswered-call retries already scheduled in the current series (index into the retry delays). */
  @Prop({ type: Number, default: 0 })
  voiceRetryIndex?: number;

  /** When the next automatic re-dial is due; cleared once that dial starts. */
  @Prop({ type: Date, required: false })
  voiceNextRetryAt?: Date;

  @Prop({ required: false })
  voiceFromNumber?: string;

  @Prop({ required: false })
  voiceCallSid?: string;

  @Prop({ required: false })
  voiceFlowId?: string;

  /** Last confirm slot offered on voice (`listAdvisorSlots`); book prefers this over LLM ISO. */
  @Prop({ type: Date, required: false })
  voicePendingBookAt?: Date;

  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  leadProfile: LeadProfile;

  @Prop({ type: [String], default: [] })
  scoreSignals: string[];

  @Prop({ required: false })
  temperature?: string;

  @Prop({ required: false })
  advisorBrief?: string;

  /** Last inbound message id handled by the agent (debounce / dedupe of agent turns). */
  @Prop({ required: false })
  lastTurnMessageId?: string;

  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({ sentStepIds: [] }) })
  recovery: LeadRecoveryState;

  @Prop({ type: Date, required: false })
  optedOutAt?: Date;
}

export const LeadConversationSessionSchema = SchemaFactory.createForClass(LeadConversationSession);

LeadConversationSessionSchema.index({ waId: 1, phoneNumberId: 1 }, { unique: true });
