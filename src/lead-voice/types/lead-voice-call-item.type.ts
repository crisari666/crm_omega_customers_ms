import type { LeadVoiceCallAnalysis } from './lead-voice-call-analysis.type';
import type { LeadVoiceCallEventItem } from './lead-voice-call-event-item.type';
import type { LeadVoiceFailureReason } from './lead-voice-failure-reason.type';
import type { LeadVoiceCallStatus } from './lead-voice-call-status.type';
import type { LeadVoiceCallTrigger } from './lead-voice-call-trigger.type';

/** Row of the flat audit list and header of the call detail. */
export type LeadVoiceCallItem = {
  readonly callId: string;
  readonly sessionId: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly phone: string;
  readonly projectTitle?: string;
  readonly attempt: number;
  readonly trigger: LeadVoiceCallTrigger;
  readonly status: LeadVoiceCallStatus;
  readonly fromNumber?: string;
  readonly callSid?: string;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly durationSeconds?: number;
  readonly scheduledAt?: string;
  readonly advisorName?: string;
  readonly failureReason?: LeadVoiceFailureReason;
  readonly hasTranscript: boolean;
  /** True when the session has any non-voice WhatsApp message (booking template, V2, etc.). */
  readonly hasWhatsappConversation: boolean;
  /** AI analysis of the transcript (KPIs), when already analyzed. */
  readonly analysis?: LeadVoiceCallAnalysis;
  /** Why the last analysis attempt failed, when it did. */
  readonly analysisError?: string;
  readonly events: LeadVoiceCallEventItem[];
};
