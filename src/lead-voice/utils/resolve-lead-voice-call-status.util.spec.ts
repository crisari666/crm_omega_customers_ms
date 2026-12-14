import {
  isTerminalLeadVoiceCallStatus,
  resolveNextLeadVoiceCallStatus,
} from './resolve-lead-voice-call-status.util';

describe('resolveNextLeadVoiceCallStatus', () => {
  it('keeps a concrete outcome when the generic completed marker arrives', () => {
    expect(resolveNextLeadVoiceCallStatus('booked', 'completed')).toBe('booked');
    expect(resolveNextLeadVoiceCallStatus('voicemail', 'completed')).toBe('voicemail');
  });

  it('applies completed over an in-flight status', () => {
    expect(resolveNextLeadVoiceCallStatus('in_progress', 'completed')).toBe('completed');
  });

  it('applies any non-completed incoming status', () => {
    expect(resolveNextLeadVoiceCallStatus('in_progress', 'booked')).toBe('booked');
    expect(resolveNextLeadVoiceCallStatus('dialing', 'failed')).toBe('failed');
  });
});

describe('isTerminalLeadVoiceCallStatus', () => {
  it('treats dialing and in_progress as open', () => {
    expect(isTerminalLeadVoiceCallStatus('dialing')).toBe(false);
    expect(isTerminalLeadVoiceCallStatus('in_progress')).toBe(false);
    expect(isTerminalLeadVoiceCallStatus('declined')).toBe(true);
  });
});
