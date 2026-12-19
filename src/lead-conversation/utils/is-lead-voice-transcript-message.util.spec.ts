import { LEAD_VOICE_TRANSCRIPT_KIND } from '../constants/lead-conversation.constants';
import { isLeadVoiceTranscriptMessage } from './is-lead-voice-transcript-message.util';

describe('isLeadVoiceTranscriptMessage', () => {
  it('returns true for voice transcript rows', () => {
    expect(isLeadVoiceTranscriptMessage({ kind: LEAD_VOICE_TRANSCRIPT_KIND })).toBe(true);
  });

  it('returns false for WhatsApp message rows', () => {
    expect(isLeadVoiceTranscriptMessage({ kind: 'text' })).toBe(false);
    expect(isLeadVoiceTranscriptMessage({})).toBe(false);
  });
});
