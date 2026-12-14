import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { LeadAssistantSettingsService } from '../lead-assistant/lead-assistant-settings.service';
import { Customer, CustomerDocument } from '../customer/schemas/customer.schema';
import { ProjectCatalogService } from '../lead-conversation/project-catalog.service';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { LEAD_VOICE_MAX_QUEUE_WAIT_MS, buildLeadVoiceFlowId } from './constants/lead-voice.constants';
import { LeadVoiceOfficeClientService } from './lead-voice-office-client.service';
import { LeadVoiceSessionService } from './lead-voice-session.service';
import type { LeadVoiceDialOutcome } from './types/lead-voice-dial-outcome.type';
import type { LeadVoiceOutboundJobData } from './types/lead-voice-outbound-job.type';
import { buildLeadVoicePrompt } from './utils/build-lead-voice-prompt.util';

const DONE: LeadVoiceDialOutcome = { outcome: 'done' };

/**
 * Fires the delayed AI voice dial via office_back Twilio pool.
 */
@Injectable()
export class LeadVoiceOutboundService {
  private readonly logger = new Logger(LeadVoiceOutboundService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(Customer.name)
    private readonly customerModel: Model<CustomerDocument>,
    private readonly officeClient: LeadVoiceOfficeClientService,
    private readonly voiceSessionService: LeadVoiceSessionService,
    private readonly projectCatalog: ProjectCatalogService,
    private readonly configService: ConfigService,
    private readonly assistantSettings: LeadAssistantSettingsService,
  ) {}

  async executeDelayedDial(job: LeadVoiceOutboundJobData): Promise<LeadVoiceDialOutcome> {
    const phone = job.phone.replace(/\D/g, '');
    if (phone.length === 0) {
      this.logger.warn(`Lead voice dial skip: empty phone sessionId=${job.sessionId}`);
      return DONE;
    }
    if (!Types.ObjectId.isValid(job.sessionId)) {
      this.logger.warn(`Lead voice dial skip: invalid sessionId=${job.sessionId}`);
      return DONE;
    }
    const session = await this.sessionModel.findById(job.sessionId).lean().exec();
    if (session == null || session.flowVersion !== 'voice') {
      this.logger.warn(`Lead voice dial skip: session missing/not voice sessionId=${job.sessionId}`);
      return DONE;
    }
    if (session.status === 'scheduled' || session.voiceCallStatus === 'booked') {
      this.logger.log(`Lead voice dial skip: already booked sessionId=${job.sessionId}`);
      return DONE;
    }
    if (job.trigger === 'retry' && (session.status === 'abandoned' || session.status === 'disqualified')) {
      this.logger.log(`Lead voice retry skip: session ${session.status} sessionId=${job.sessionId}`);
      return DONE;
    }
    const brand = await this.resolveBrand();
    const location =
      this.configService.get<string>('leadConversation.location')?.trim() ||
      'Carmen de Apicalá';
    const resolved = await this.executeResolveProjectForDial({
      jobProjectId: job.projectId,
      jobProjectTitle: job.projectTitle,
      sessionProjectId: session.projectId,
      sessionProjectTitle: session.projectTitle,
      customerId: job.customerId,
    });
    if (
      resolved.projectId != null &&
      (session.projectId !== resolved.projectId ||
        (session.projectTitle ?? '').trim() !== resolved.projectTitle)
    ) {
      await this.sessionModel
        .updateOne(
          { _id: session._id },
          {
            $set: {
              projectId: resolved.projectId,
              projectTitle: resolved.projectTitle,
            },
          },
        )
        .exec();
    }
    const prompt = buildLeadVoicePrompt({
      brand,
      location,
      contactName: job.contactName,
      ...(resolved.projectTitle.length > 0 ? { projectTitle: resolved.projectTitle } : {}),
    });
    const flowId = buildLeadVoiceFlowId(job.sessionId);
    const result = await this.officeClient.executeStartOutboundCall({
      flowId,
      customerId: job.customerId,
      phoneNumber: phone.startsWith('+') ? phone : `+${phone}`,
      customerName: job.contactName,
      voiceAgentPrompt: prompt,
    });
    if (!result.success) {
      return this.handleDialRejected({ job, reason: result.reason, error: result.error });
    }
    await this.voiceSessionService.executePatchVoiceStatus({
      sessionId: job.sessionId,
      voiceCallStatus: 'dialing',
      trigger: job.trigger ?? 'auto',
    });
    await this.voiceSessionService.executePatchVoiceStatus({
      sessionId: job.sessionId,
      voiceCallStatus: 'in_progress',
      fromNumber: result.fromNumber,
    });
    this.logger.log(
      `Lead voice dial dispatched sessionId=${job.sessionId} from=${result.fromNumber ?? 'n/a'} project=${resolved.projectTitle || '(none)'}`,
    );
    return DONE;
  }

  /**
   * Office back refused the dial. With no free number the lead keeps waiting (`requeue`) until the
   * max queue wait; anything else, or an expired wait, opens the attempt and closes it as failed.
   */
  private async handleDialRejected(input: {
    readonly job: LeadVoiceOutboundJobData;
    readonly reason?: 'no_capacity';
    readonly error?: string;
  }): Promise<LeadVoiceDialOutcome> {
    const { job, reason, error } = input;
    const now = Date.now();
    const waitStartedAt = job.capacityWaitStartedAt ?? now;
    const maxWaitMs = this.configService.get<number>('LEAD_VOICE_MAX_QUEUE_WAIT_MS') ?? LEAD_VOICE_MAX_QUEUE_WAIT_MS;
    if (reason === 'no_capacity' && now - waitStartedAt < Number(maxWaitMs)) {
      this.logger.warn(`Lead voice dial queued (no free number) sessionId=${job.sessionId}`);
      return { outcome: 'requeue', capacityWaitStartedAt: waitStartedAt };
    }
    await this.voiceSessionService.executePatchVoiceStatus({
      sessionId: job.sessionId,
      voiceCallStatus: 'dialing',
      trigger: job.trigger ?? 'auto',
    });
    await this.voiceSessionService.executePatchVoiceStatus({
      sessionId: job.sessionId,
      voiceCallStatus: 'failed',
      failureReason: reason === 'no_capacity' ? 'no_capacity' : 'dial_error',
    });
    this.logger.error(`Lead voice dial failed sessionId=${job.sessionId} error=${error ?? 'unknown'}`);
    return DONE;
  }

  /** Brand spoken by the agent: the CRM "Título de la marca" (assistant `businessName`), else config. */
  private async resolveBrand(): Promise<string> {
    const settings = await this.assistantSettings.executeGetOrCreate().catch(() => null);
    return (
      settings?.businessName?.trim() ||
      this.configService.get<string>('leadConversation.brand')?.trim() ||
      'La Ceiba'
    );
  }

  private async executeResolveProjectForDial(input: {
    readonly jobProjectId?: string;
    readonly jobProjectTitle?: string;
    readonly sessionProjectId?: string;
    readonly sessionProjectTitle?: string;
    readonly customerId: string;
  }): Promise<{ readonly projectId?: string; readonly projectTitle: string }> {
    const jobTitle = input.jobProjectTitle?.trim() ?? '';
    if (jobTitle.length > 0) {
      return {
        projectTitle: jobTitle,
        ...(input.jobProjectId?.trim()
          ? { projectId: input.jobProjectId.trim() }
          : input.sessionProjectId?.trim()
            ? { projectId: input.sessionProjectId.trim() }
            : {}),
      };
    }
    const sessionTitle = input.sessionProjectTitle?.trim() ?? '';
    if (sessionTitle.length > 0) {
      return {
        projectTitle: sessionTitle,
        ...(input.sessionProjectId?.trim()
          ? { projectId: input.sessionProjectId.trim() }
          : {}),
      };
    }
    const sessionProjectId = input.sessionProjectId?.trim() ?? '';
    if (sessionProjectId.length > 0) {
      const fromSession = await this.projectCatalog.findProjectById(sessionProjectId);
      if (fromSession?.title?.trim()) {
        return { projectId: sessionProjectId, projectTitle: fromSession.title.trim() };
      }
    }
    if (!Types.ObjectId.isValid(input.customerId)) {
      return { projectTitle: '' };
    }
    const customer = await this.customerModel
      .findById(input.customerId)
      .select({ interestedProjects: 1 })
      .lean()
      .exec();
    const interestedId = (customer?.interestedProjects ?? [])
      .map((row) => (row.projectId ?? '').trim())
      .find((id) => id.length > 0);
    if (interestedId == null) {
      return { projectTitle: '' };
    }
    const fromCustomer = await this.projectCatalog.findProjectById(interestedId);
    if (fromCustomer?.title?.trim()) {
      return { projectId: interestedId, projectTitle: fromCustomer.title.trim() };
    }
    return { projectId: interestedId, projectTitle: '' };
  }
}
