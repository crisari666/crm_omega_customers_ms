import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  LeadConversationMessage,
  LeadConversationMessageDocument,
} from '../lead-conversation/schemas/lead-conversation-message.schema';
import {
  LeadConversationSession,
  LeadConversationSessionDocument,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { LeadConversationStep } from '../lead-conversation/types/lead-conversation-step.enum';
import { extractFirstName } from '../lead-conversation/utils/extract-first-name.util';
import { MetaLeadAdCampaignLookupService } from '../meta-lead-forms/meta-lead-ad-campaign-lookup.service';
import {
  MetaLeadCampaign,
  MetaLeadCampaignDocument,
} from '../customer/schemas/meta-lead-campaign.schema';
import { buildLeadVoiceFlowId } from './constants/lead-voice.constants';
import { LeadVoiceCallRecordService } from './lead-voice-call-record.service';
import { LeadVoiceRetryService } from './lead-voice-retry.service';
import type { LeadVoiceFailureReason } from './types/lead-voice-failure-reason.type';
import type { LeadVoiceCallStatus } from './types/lead-voice-call-status.type';
import type { LeadVoiceCallTrigger } from './types/lead-voice-call-trigger.type';

export type AdoptLeadVoiceSessionInput = {
  readonly customerId: string;
  readonly phone: string;
  readonly contactName: string;
  readonly formId: string;
  readonly leadgenId: string;
};

/**
 * Creates or upgrades a lead conversation session for the voice-only strategy.
 */
@Injectable()
export class LeadVoiceSessionService {
  private readonly logger = new Logger(LeadVoiceSessionService.name);

  constructor(
    @InjectModel(LeadConversationSession.name)
    private readonly sessionModel: Model<LeadConversationSessionDocument>,
    @InjectModel(LeadConversationMessage.name)
    private readonly messageModel: Model<LeadConversationMessageDocument>,
    @InjectModel(MetaLeadCampaign.name)
    private readonly metaLeadCampaignModel: Model<MetaLeadCampaignDocument>,
    private readonly adCampaignLookup: MetaLeadAdCampaignLookupService,
    private readonly configService: ConfigService,
    private readonly callRecordService: LeadVoiceCallRecordService,
    private readonly retryService: LeadVoiceRetryService,
  ) {}

  async executeAdopt(input: AdoptLeadVoiceSessionInput): Promise<{
    readonly sessionId: string;
    readonly projectId?: string;
    readonly projectTitle?: string;
  } | null> {
    const phoneNumberId = this.configService.get<string>('leadConversation.phoneNumberId')?.trim();
    if (!phoneNumberId || !Types.ObjectId.isValid(input.customerId)) {
      this.logger.warn(
        `Voice session not started: missing phoneNumberId or customerId leadgenId=${input.leadgenId}`,
      );
      return null;
    }
    const phone = input.phone.replace(/\D/g, '');
    if (phone.length === 0) {
      this.logger.warn(`Voice session skip: empty phone leadgenId=${input.leadgenId}`);
      return null;
    }
    const project = await this.resolveProjectFromLeadgen(input.leadgenId);
    const customerId = new Types.ObjectId(input.customerId);
    const now = new Date();
    const session = await this.sessionModel
      .findOneAndUpdate(
        { waId: phone, phoneNumberId },
        {
          $set: {
            flowVersion: 'voice',
            formId: input.formId,
            step: LeadConversationStep.VoiceConversation,
            status: 'active',
            voiceCallStatus: 'scheduled' satisfies LeadVoiceCallStatus,
            leadProfile: { stage: 'opening', stageTurns: 0 },
            ...(project.projectId !== undefined
              ? {
                  projectId: project.projectId,
                  ...(project.projectTitle !== undefined ? { projectTitle: project.projectTitle } : {}),
                }
              : {}),
          },
          $setOnInsert: {
            customerId,
            waId: phone,
            phoneNumberId,
            profileName: input.contactName,
            firstName: extractFirstName(input.contactName),
          },
          $inc: { version: 1 },
        },
        { upsert: true, new: true, lean: true },
      )
      .exec();
    if (session == null) {
      return null;
    }
    const sessionId = String(session._id);
    await this.sessionModel
      .updateOne(
        { _id: session._id },
        { $set: { voiceFlowId: buildLeadVoiceFlowId(sessionId) } },
      )
      .exec();
    await this.messageModel.create({
      sessionId: session._id,
      customerId,
      direction: 'outbound',
      kind: 'text',
      body: 'Llamada de calificación por voz programada.',
      delivered: true,
      timestamp: now,
    });
    this.logger.log(`Voice session ready sessionId=${sessionId} leadgenId=${input.leadgenId}`);
    return {
      sessionId,
      ...(project.projectId !== undefined
        ? {
            projectId: project.projectId,
            ...(project.projectTitle !== undefined ? { projectTitle: project.projectTitle } : {}),
          }
        : {}),
    };
  }

  async executePatchVoiceStatus(input: {
    readonly sessionId: string;
    readonly voiceCallStatus: LeadVoiceCallStatus;
    readonly fromNumber?: string;
    readonly callSid?: string;
    readonly scheduledAt?: Date;
    readonly assignedVentorId?: string;
    readonly status?: 'active' | 'scheduled' | 'disqualified' | 'abandoned';
    readonly trigger?: LeadVoiceCallTrigger;
    readonly advisorName?: string;
    readonly failureReason?: LeadVoiceFailureReason;
  }): Promise<void> {
    if (!Types.ObjectId.isValid(input.sessionId)) {
      return;
    }
    const previous = await this.sessionModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(input.sessionId) },
        {
          $set: {
            voiceCallStatus: input.voiceCallStatus,
            lastVoiceCallAt: new Date(),
            ...(input.fromNumber != null ? { voiceFromNumber: input.fromNumber } : {}),
            ...(input.callSid != null ? { voiceCallSid: input.callSid } : {}),
            ...(input.scheduledAt != null ? { scheduledAt: input.scheduledAt } : {}),
            ...(input.assignedVentorId != null ? { assignedVentorId: input.assignedVentorId } : {}),
            ...(input.status != null ? { status: input.status } : {}),
            ...(input.status === 'scheduled' ? { step: LeadConversationStep.Scheduled } : {}),
            ...(this.shouldResetRetrySeries(input) ? { voiceRetryIndex: 0 } : {}),
          },
          ...(input.voiceCallStatus === 'dialing' ? { $unset: { voiceNextRetryAt: '' } } : {}),
          $inc: { version: 1 },
        },
        { new: false, projection: { voiceCallStatus: 1, voiceNextRetryAt: 1 } },
      )
      .lean()
      .exec();
    await this.callRecordService.executeRecordTransition({
      sessionId: input.sessionId,
      status: input.voiceCallStatus,
      ...(input.trigger != null ? { trigger: input.trigger } : {}),
      ...(input.fromNumber != null ? { fromNumber: input.fromNumber } : {}),
      ...(input.callSid != null ? { callSid: input.callSid } : {}),
      ...(input.scheduledAt != null ? { scheduledAt: input.scheduledAt } : {}),
      ...(input.assignedVentorId != null ? { assignedVentorId: input.assignedVentorId } : {}),
      ...(input.advisorName != null ? { advisorName: input.advisorName } : {}),
      ...(input.failureReason != null ? { failureReason: input.failureReason } : {}),
    });
    await this.reactToUnansweredCall({
      input,
      previousStatus: previous?.voiceCallStatus,
      ...(previous?.voiceNextRetryAt != null ? { nextRetryAt: previous.voiceNextRetryAt } : {}),
    });
  }

  /**
   * A booked/declined lead ends the retry series; a manual dial starts a fresh one. A `completed`
   * call does not reset it: the AI analysis resets only when the conversation was healthy, so a
   * call the lead could not hear keeps climbing the ladder.
   */
  private shouldResetRetrySeries(input: {
    readonly voiceCallStatus: LeadVoiceCallStatus;
    readonly trigger?: LeadVoiceCallTrigger;
  }): boolean {
    if (input.voiceCallStatus === 'dialing') return input.trigger === 'manual';
    return ['booked', 'declined'].includes(input.voiceCallStatus);
  }

  /**
   * An active call that ends `failed` or `voicemail` did not reach the lead: hand it to the retry
   * ladder. A `voicemail` event that loses the race against a `completed` patch (hang-up events
   * arrive in parallel) still counts. A retry already pending is never scheduled twice. A manual
   * dial on an abandoned lead reopens the session.
   */
  private async reactToUnansweredCall(input: {
    readonly input: { readonly sessionId: string; readonly voiceCallStatus: LeadVoiceCallStatus; readonly trigger?: LeadVoiceCallTrigger };
    readonly previousStatus?: string;
    readonly nextRetryAt?: Date;
  }): Promise<void> {
    const { sessionId, voiceCallStatus, trigger } = input.input;
    if (voiceCallStatus === 'dialing' && trigger === 'manual') {
      await this.sessionModel
        .updateOne({ _id: new Types.ObjectId(sessionId), status: 'abandoned' }, { $set: { status: 'active' } })
        .exec();
      return;
    }
    if (this.isRetryAlreadyPending(input.nextRetryAt)) {
      return;
    }
    const wasActive = input.previousStatus === 'dialing' || input.previousStatus === 'in_progress';
    const isLateVoicemail = voiceCallStatus === 'voicemail' && input.previousStatus === 'completed';
    const isUnanswered = voiceCallStatus === 'failed' || voiceCallStatus === 'voicemail';
    if (isUnanswered && (wasActive || isLateVoicemail)) {
      await this.retryService.executeHandleUnanswered(sessionId);
    }
  }

  private isRetryAlreadyPending(nextRetryAt?: Date): boolean {
    return nextRetryAt != null && new Date(nextRetryAt).getTime() > Date.now();
  }

  private async resolveProjectFromLeadgen(
    leadgenId: string,
  ): Promise<{ readonly projectId?: string; readonly projectTitle?: string }> {
    const campaign = await this.metaLeadCampaignModel
      .findOne({ leadgenId })
      .select({ graphCampaignId: 1 })
      .lean()
      .exec();
    const graphCampaignId = campaign?.graphCampaignId?.trim();
    if (graphCampaignId == null || graphCampaignId.length === 0) {
      return {};
    }
    const adCampaign = await this.adCampaignLookup.executeFindEnabledByCampaignId(graphCampaignId);
    const projectId = adCampaign?.projectId?.trim() || undefined;
    const projectTitle = adCampaign?.projectTitle?.trim() || undefined;
    return {
      ...(projectId !== undefined ? { projectId } : {}),
      ...(projectTitle !== undefined ? { projectTitle } : {}),
    };
  }
}
