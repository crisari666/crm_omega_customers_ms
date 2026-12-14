import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DelayedError, Job } from 'bullmq';
import {
  LEAD_VOICE_CAPACITY_RETRY_MS,
  LEAD_VOICE_OUTBOUND_QUEUE,
} from './constants/lead-voice.constants';
import { LeadVoiceOutboundService } from './lead-voice-outbound.service';
import type { LeadVoiceOutboundJobData } from './types/lead-voice-outbound-job.type';

@Processor(LEAD_VOICE_OUTBOUND_QUEUE)
export class LeadVoiceOutboundProcessor extends WorkerHost {
  private readonly logger = new Logger(LeadVoiceOutboundProcessor.name);

  constructor(
    private readonly outboundService: LeadVoiceOutboundService,
    private readonly configService: ConfigService,
  ) {
    super();
  }

  /**
   * Dials the lead. When every Twilio number is busy the same job is moved back to `delayed`
   * (DelayedError keeps the jobId, so a later schedule/cancel still finds it).
   */
  async process(job: Job<LeadVoiceOutboundJobData>, token?: string): Promise<void> {
    this.logger.log(`Processing lead-voice outbound jobId=${job.id} sessionId=${job.data.sessionId}`);
    const result = await this.outboundService.executeDelayedDial(job.data);
    if (result.outcome !== 'requeue') {
      return;
    }
    const retryMs = Number(
      this.configService.get<number>('LEAD_VOICE_CAPACITY_RETRY_MS') ?? LEAD_VOICE_CAPACITY_RETRY_MS,
    );
    await job.updateData({ ...job.data, capacityWaitStartedAt: result.capacityWaitStartedAt });
    await job.moveToDelayed(Date.now() + retryMs, token);
    throw new DelayedError();
  }
}
