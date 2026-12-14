import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { LEAD_VOICE_STALE_CALL_MS } from './constants/lead-voice.constants';
import { LeadVoiceSessionService } from './lead-voice-session.service';

const REAP_EVERY_FIVE_MINUTES = '0 */5 * * * *';
const REAP_BATCH_LIMIT = 100;

/**
 * Closes calls orphaned by a crash/restart: the voice agent never sent a terminal event, so the
 * session and its audit attempt would stay `dialing`/`in_progress` forever.
 */
@Injectable()
export class LeadVoiceStaleCallsReaperService {
  private readonly logger = new Logger(LeadVoiceStaleCallsReaperService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    private readonly voiceSessionService: LeadVoiceSessionService,
  ) {}

  @Cron(REAP_EVERY_FIVE_MINUTES)
  async executeScheduledReap(): Promise<void> {
    try {
      await this.executeReapStaleCalls();
    } catch (err: unknown) {
      this.logger.warn(`Stale lead voice reap failed: ${String(err)}`);
    }
  }

  /** Marks stale `dialing`/`in_progress` sessions `completed`; returns how many were closed. */
  async executeReapStaleCalls(now: Date = new Date()): Promise<number> {
    const threshold = new Date(now.getTime() - LEAD_VOICE_STALE_CALL_MS);
    const staleSessions = await this.sessionModel
      .find({
        flowVersion: 'voice',
        voiceCallStatus: { $in: ['dialing', 'in_progress'] },
        lastVoiceCallAt: { $lt: threshold },
      })
      .select({ _id: 1 })
      .limit(REAP_BATCH_LIMIT)
      .lean()
      .exec();
    for (const session of staleSessions) {
      await this.voiceSessionService.executePatchVoiceStatus({
        sessionId: String(session._id),
        voiceCallStatus: 'completed',
      });
    }
    if (staleSessions.length > 0) {
      this.logger.warn(`Closed ${staleSessions.length} stale lead voice call(s)`);
    }
    return staleSessions.length;
  }
}
