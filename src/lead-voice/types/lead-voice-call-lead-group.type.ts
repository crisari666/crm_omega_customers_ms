import type { LeadVoiceCallAttempt } from './lead-voice-call-attempt.type';
import type { LeadVoiceCallStatus } from './lead-voice-call-status.type';
import type { LeadVoiceInterestLevel } from './lead-voice-interest-level.type';

/** One lead (session) with all its call attempts inside the filtered range. */
export type LeadVoiceCallLeadGroup = {
  readonly sessionId: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly phone: string;
  readonly projectTitle?: string;
  readonly attemptCount: number;
  readonly latestStatus: LeadVoiceCallStatus;
  readonly isBooked: boolean;
  readonly firstCallAt: string;
  readonly lastCallAt: string;
  readonly totalDurationSeconds: number;
  /** Best interest score among the analyzed attempts (absent when none was analyzed). */
  readonly interestScore?: number;
  readonly interestLevel?: LeadVoiceInterestLevel;
  /** Best flow score among the analyzed attempts. */
  readonly flowScore?: number;
  /** Project questions the lead asked across all attempts. */
  readonly projectQuestionCount: number;
  /** True when the session has any non-voice WhatsApp message (booking template, V2, etc.). */
  readonly hasWhatsappConversation: boolean;
  /** Oldest first, so it reads as a ladder. */
  readonly attempts: LeadVoiceCallAttempt[];
};
