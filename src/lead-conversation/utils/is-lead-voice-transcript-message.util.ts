import { LEAD_VOICE_TRANSCRIPT_KIND } from '../constants/lead-conversation.constants';

/** True when the transcript row is a voice-call line, not a WhatsApp message. */
export function isLeadVoiceTranscriptMessage(message: { readonly kind?: string }): boolean {
  return message.kind === LEAD_VOICE_TRANSCRIPT_KIND;
}
