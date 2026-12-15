import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { LeadVoiceCallWindowService } from './lead-voice-call-window.service';
import { MetaLeadFormsService } from '../meta-lead-forms/meta-lead-forms.service';
import {
  LEAD_VOICE_OUTBOUND_JOB,
  LEAD_VOICE_OUTBOUND_QUEUE,
  buildLeadVoiceOutboundJobId,
} from './constants/lead-voice.constants';
import type { LeadVoiceOutboundJobData } from './types/lead-voice-outbound-job.type';

/**
 * Schedules / cancels delayed AI voice dials after Lead Ads ingest.
 */
@Injectable()
export class LeadVoiceOutboundScheduler {
  private readonly logger = new Logger(LeadVoiceOutboundScheduler.name);

  constructor(
    @InjectQueue(LEAD_VOICE_OUTBOUND_QUEUE)
    private readonly outboundQueue: Queue<LeadVoiceOutboundJobData>,
    private readonly metaLeadFormsService: MetaLeadFormsService,
    private readonly callWindow: LeadVoiceCallWindowService,
  ) {}

  /** First dial of a new lead: runs after the form delay at any hour (hot lead), ignoring the calling window. */
  async executeSchedule(input: LeadVoiceOutboundJobData): Promise<void> {
    const delayMs = await this.metaLeadFormsService.executeGetOutboundDelayMs();
    await this.executeEnqueue(input, delayMs);
  }

  /** Re-dial at `runAt`, pushed to the next calling-window opening when it falls outside the admin window. */
  async executeScheduleAt(input: LeadVoiceOutboundJobData, runAt: Date): Promise<Date> {
    const allowedAt = await this.callWindow.executeResolveNextAllowed(runAt);
    await this.executeEnqueue(input, Math.max(0, allowedAt.getTime() - Date.now()));
    return allowedAt;
  }

  /** Admin / redial: enqueue dial with no delay (same job pipeline as Meta ingest). */
  async executeScheduleImmediate(input: LeadVoiceOutboundJobData): Promise<void> {
    await this.executeEnqueue(input, 0);
  }

  private async executeEnqueue(
    input: LeadVoiceOutboundJobData,
    delayMs: number,
  ): Promise<void> {
    const jobId = buildLeadVoiceOutboundJobId(input.sessionId);
    await this.executeCancelBySessionId(input.sessionId);
    await this.outboundQueue.add(LEAD_VOICE_OUTBOUND_JOB, input, {
      jobId,
      delay: delayMs,
      removeOnComplete: true,
      removeOnFail: true,
    });
    this.logger.log(
      `Scheduled lead-voice outbound jobId=${jobId} delayMs=${delayMs} sessionId=${input.sessionId}`,
    );
  }

  async executeCancelBySessionId(sessionId: string): Promise<void> {
    const jobId = buildLeadVoiceOutboundJobId(sessionId);
    try {
      await this.outboundQueue.remove(jobId);
      this.logger.debug(`Cancelled lead-voice outbound jobId=${jobId}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.debug(`Cancel lead-voice outbound jobId=${jobId}: ${message}`);
    }
  }
}
