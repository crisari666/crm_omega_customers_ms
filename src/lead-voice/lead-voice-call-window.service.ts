import { Injectable } from '@nestjs/common';
import { LeadAssistantSettingsService } from '../lead-assistant/lead-assistant-settings.service';
import { resolveNextCallWindowStart } from './utils/resolve-next-call-window-start.util';

/** Applies the admin-defined Bogota calling window (default 8am-8pm) to AI voice dials. */
@Injectable()
export class LeadVoiceCallWindowService {
  constructor(private readonly assistantSettings: LeadAssistantSettingsService) {}

  /** The instant itself when inside the window, else the next opening. */
  async executeResolveNextAllowed(instant: Date): Promise<Date> {
    const { voiceRetryPolicy } = await this.assistantSettings.executeGetOrCreate();
    return resolveNextCallWindowStart({
      instant,
      windowStartHour: voiceRetryPolicy.windowStartHour,
      windowEndHour: voiceRetryPolicy.windowEndHour,
    });
  }
}
