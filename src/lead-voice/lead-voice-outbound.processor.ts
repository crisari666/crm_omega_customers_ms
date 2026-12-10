import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { LEAD_VOICE_OUTBOUND_QUEUE } from './constants/lead-voice.constants';
import { LeadVoiceOutboundService } from './lead-voice-outbound.service';
import type { LeadVoiceOutboundJobData } from './types/lead-voice-outbound-job.type';

@Processor(LEAD_VOICE_OUTBOUND_QUEUE)
export class LeadVoiceOutboundProcessor extends WorkerHost {
  private readonly logger = new Logger(LeadVoiceOutboundProcessor.name);

  constructor(private readonly outboundService: LeadVoiceOutboundService) {
    super();
  }

  async process(job: Job<LeadVoiceOutboundJobData>): Promise<void> {
    this.logger.log(`Processing lead-voice outbound jobId=${job.id} sessionId=${job.data.sessionId}`);
    await this.outboundService.executeDelayedDial(job.data);
  }
}
