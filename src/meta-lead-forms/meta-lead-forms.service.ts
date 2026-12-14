import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  MetaLeadCampaign,
  MetaLeadCampaignDocument,
} from '../customer/schemas/meta-lead-campaign.schema';
import {
  DEFAULT_OUTBOUND_DELAY_MINUTES,
  META_LEAD_FORM_SETTINGS_KEY,
} from './constants/meta-lead-form.constants';
import { LeadTemplateRefDto } from '../lead-assistant/dto/lead-template-ref.dto';
import { LeadAssistantSettingsService } from '../lead-assistant/lead-assistant-settings.service';
import { findUnboundTemplateVariables } from '../lead-assistant/utils/find-unbound-template-variables.util';
import { mapTemplateRef } from '../lead-assistant/utils/map-template-ref.util';
import type { LeadTemplateRef } from '../lead-conversation/types/lead-template-ref.type';
import { CreateMetaLeadFormDto } from './dto/create-meta-lead-form.dto';
import { UpdateMetaLeadFormDto } from './dto/update-meta-lead-form.dto';
import { UpdateMetaLeadFormSettingsDto } from './dto/update-meta-lead-form-settings.dto';
import {
  MetaLeadForm,
  MetaLeadFormDocument,
} from './schemas/meta-lead-form.schema';
import {
  MetaLeadFormSettings,
  MetaLeadFormSettingsDocument,
} from './schemas/meta-lead-form-settings.schema';
import type { MetaLeadFormDistributionEntry } from './types/meta-lead-form-distribution-entry.type';
import type { MetaLeadFormFlowStrategy } from './types/meta-lead-form-flow-strategy.type';
import type {
  MetaLeadFormListItem,
  MetaLeadFormSettingsView,
} from './types/meta-lead-form-list-item.type';
import { MetaLeadAdCampaignsService } from './meta-lead-ad-campaigns.service';
import type {
  MetaLeadFormCampaignGroup,
  MetaLeadFormStatsResponse,
} from './types/meta-lead-form-stats.type';
import { mergeLeadsDistribution } from './utils/merge-leads-distribution.util';

const V2_WELCOME_TEMPLATE_REQUIRED_MESSAGE =
  'Configura la plantilla de bienvenida del asistente antes de activar el flujo V2';

type CampaignFormAggRow = {
  readonly _id: string;
  readonly formName?: string;
  readonly leadCount: number;
};

/**
 * Admin CRUD for Meta Lead Ads form registry and outbound delay settings.
 */
@Injectable()
export class MetaLeadFormsService {
  constructor(
    @InjectModel(MetaLeadForm.name)
    private readonly metaLeadFormModel: Model<MetaLeadFormDocument>,
    @InjectModel(MetaLeadFormSettings.name)
    private readonly settingsModel: Model<MetaLeadFormSettingsDocument>,
    @InjectModel(MetaLeadCampaign.name)
    private readonly metaLeadCampaignModel: Model<MetaLeadCampaignDocument>,
    private readonly metaLeadAdCampaignsService: MetaLeadAdCampaignsService,
    private readonly leadAssistantSettingsService: LeadAssistantSettingsService,
  ) {}

  async executeList(): Promise<MetaLeadFormListItem[]> {
    const rows = await this.metaLeadFormModel
      .find()
      .sort({ updatedAt: -1, createdAt: -1 })
      .lean()
      .exec();
    return rows.map((row) => this.mapListItem(row));
  }

  async executeGetById(id: string): Promise<MetaLeadFormListItem> {
    const row = await this.metaLeadFormModel.findById(id).lean().exec();
    if (row == null) {
      throw new NotFoundException(`Meta lead form ${id} was not found`);
    }
    return this.mapListItem(row);
  }

  async executeCreate(
    dto: CreateMetaLeadFormDto,
    createdByOfficeUserId?: string,
  ): Promise<MetaLeadFormListItem> {
    const formId = dto.formId.trim();
    const formName = dto.formName.trim();
    await this.assertV2WelcomeTemplate(dto.flowStrategy);
    const voiceBookingTemplate = this.resolveVoiceBookingTemplate(dto.flowStrategy, dto.voiceBookingTemplate);
    const existing = await this.metaLeadFormModel.findOne({ formId }).lean().exec();
    if (existing != null) {
      throw new ConflictException(`Form id ${formId} is already registered`);
    }
    const leadsDistributionEnabled = dto.leadsDistributionEnabled === true;
    const leadsDistribution = mergeLeadsDistribution({
      existing: [],
      userIds: dto.distributionUserIds ?? [],
    });
    this.assertDistributionPool({ leadsDistributionEnabled, leadsDistribution });
    const created = await this.metaLeadFormModel.create({
      formId,
      formName,
      flowStrategy: dto.flowStrategy,
      enabled: dto.enabled ?? true,
      notes: (dto.notes ?? '').trim(),
      leadsDistributionEnabled,
      leadsDistribution,
      ...(voiceBookingTemplate != null
        ? { voiceBookingTemplate: { ...voiceBookingTemplate, bindings: [...voiceBookingTemplate.bindings] } }
        : {}),
      ...(createdByOfficeUserId != null && createdByOfficeUserId.length > 0
        ? { createdByOfficeUserId }
        : {}),
    });
    const createdDoc = Array.isArray(created) ? created[0] : created;
    return this.mapListItem(createdDoc.toObject());
  }

  async executeUpdate(id: string, dto: UpdateMetaLeadFormDto): Promise<MetaLeadFormListItem> {
    const resultingStrategy = await this.resolveResultingFlowStrategy(id, dto);
    await this.assertV2WelcomeTemplate(resultingStrategy);
    const existing = await this.metaLeadFormModel.findById(id).lean().exec();
    if (existing == null) {
      throw new NotFoundException(`Meta lead form ${id} was not found`);
    }
    const setFields: Record<string, unknown> = {};
    if (dto.formId != null) {
      const formId = dto.formId.trim();
      const clash = await this.metaLeadFormModel
        .findOne({ formId, _id: { $ne: id } })
        .lean()
        .exec();
      if (clash != null) {
        throw new ConflictException(`Form id ${formId} is already registered`);
      }
      setFields.formId = formId;
    }
    if (dto.formName != null) {
      setFields.formName = dto.formName.trim();
    }
    if (dto.flowStrategy != null) {
      setFields.flowStrategy = dto.flowStrategy;
    }
    if (dto.enabled != null) {
      setFields.enabled = dto.enabled;
    }
    if (dto.notes != null) {
      setFields.notes = dto.notes.trim();
    }
    const leadsDistributionEnabled =
      dto.leadsDistributionEnabled ?? existing.leadsDistributionEnabled === true;
    const existingDistribution = mapStoredDistribution(existing.leadsDistribution);
    const leadsDistribution =
      dto.distributionUserIds != null
        ? mergeLeadsDistribution({
            existing: existingDistribution,
            userIds: dto.distributionUserIds,
          })
        : existingDistribution;
    if (dto.leadsDistributionEnabled != null || dto.distributionUserIds != null) {
      this.assertDistributionPool({ leadsDistributionEnabled, leadsDistribution });
      setFields.leadsDistributionEnabled = leadsDistributionEnabled;
      setFields.leadsDistribution = leadsDistribution;
    }
    const voiceBookingTemplate = this.resolveVoiceBookingTemplate(resultingStrategy, dto.voiceBookingTemplate);
    if (voiceBookingTemplate != null) {
      setFields.voiceBookingTemplate = voiceBookingTemplate;
    }
    const shouldClearTemplate = dto.voiceBookingTemplate === null;
    const updated = await this.metaLeadFormModel
      .findByIdAndUpdate(
        id,
        {
          $set: setFields,
          ...(shouldClearTemplate ? { $unset: { voiceBookingTemplate: '' } } : {}),
        },
        { new: true },
      )
      .lean()
      .exec();
    if (updated == null) {
      throw new NotFoundException(`Meta lead form ${id} was not found`);
    }
    return this.mapListItem(updated);
  }

  async executeDelete(id: string): Promise<{ readonly deleted: true }> {
    const result = await this.metaLeadFormModel.findByIdAndDelete(id).exec();
    if (result == null) {
      throw new NotFoundException(`Meta lead form ${id} was not found`);
    }
    return { deleted: true };
  }

  async executeGetSettings(): Promise<MetaLeadFormSettingsView> {
    const settings = await this.executeEnsureSettings();
    return { outboundDelayMinutes: settings.outboundDelayMinutes };
  }

  async executeUpdateSettings(
    dto: UpdateMetaLeadFormSettingsDto,
  ): Promise<MetaLeadFormSettingsView> {
    const updated = await this.settingsModel
      .findOneAndUpdate(
        { key: META_LEAD_FORM_SETTINGS_KEY },
        {
          $set: { outboundDelayMinutes: dto.outboundDelayMinutes },
          $setOnInsert: { key: META_LEAD_FORM_SETTINGS_KEY },
        },
        { upsert: true, new: true },
      )
      .lean()
      .exec();
    return {
      outboundDelayMinutes:
        updated?.outboundDelayMinutes ?? DEFAULT_OUTBOUND_DELAY_MINUTES,
    };
  }

  async executeGetOutboundDelayMs(): Promise<number> {
    const settings = await this.executeEnsureSettings();
    return settings.outboundDelayMinutes * 60_000;
  }

  /**
   * Aggregates leadgen campaigns by Meta form id and joins against the registry.
   */
  async executeGetStats(): Promise<MetaLeadFormStatsResponse> {
    const [forms, groups, adStats] = await Promise.all([
      this.metaLeadFormModel.find().sort({ formName: 1 }).lean().exec(),
      this.metaLeadCampaignModel
        .aggregate<CampaignFormAggRow>([
          {
            $addFields: {
              resolvedFormId: {
                $trim: {
                  input: {
                    $ifNull: ['$formId', { $ifNull: ['$graphFormId', ''] }],
                  },
                },
              },
              resolvedFormName: {
                $trim: {
                  input: { $ifNull: ['$graphFormName', ''] },
                },
              },
            },
          },
          {
            $match: {
              resolvedFormId: { $ne: '' },
            },
          },
          {
            $group: {
              _id: '$resolvedFormId',
              formName: { $first: '$resolvedFormName' },
              leadCount: { $sum: 1 },
            },
          },
          { $sort: { leadCount: -1 } },
        ])
        .exec(),
      this.metaLeadAdCampaignsService.executeGetAdStats(),
    ]);
    const countByFormId = new Map<string, MetaLeadFormCampaignGroup>();
    for (const group of groups) {
      const formId = (group._id ?? '').trim();
      if (formId.length === 0) {
        continue;
      }
      countByFormId.set(formId, {
        formId,
        formName: (group.formName ?? '').trim(),
        leadCount: group.leadCount,
      });
    }
    const registeredIds = new Set(forms.map((form) => form.formId.trim()));
    const registered = forms.map((form) => {
      const match = countByFormId.get(form.formId.trim());
      return {
        id: String(form._id),
        formId: form.formId,
        formName: form.formName,
        leadCount: match?.leadCount ?? 0,
      };
    });
    const unregisteredForms = [...countByFormId.values()].filter(
      (group) => !registeredIds.has(group.formId),
    );
    return {
      registered,
      unregisteredForms,
      registeredCampaigns: adStats.registeredCampaigns,
      unregisteredCampaigns: adStats.unregisteredCampaigns,
    };
  }

  private async resolveResultingFlowStrategy(
    id: string,
    dto: UpdateMetaLeadFormDto,
  ): Promise<MetaLeadFormFlowStrategy> {
    if (dto.flowStrategy != null) {
      return dto.flowStrategy;
    }
    const existing = await this.metaLeadFormModel.findById(id).select({ flowStrategy: 1 }).lean().exec();
    if (existing == null) {
      throw new NotFoundException(`Meta lead form ${id} was not found`);
    }
    return existing.flowStrategy;
  }

  /**
   * Maps the voice booking template DTO; only voice forms keep it, and every variable must be bound.
   * Returns undefined when nothing should be stored.
   */
  private resolveVoiceBookingTemplate(
    flowStrategy: MetaLeadFormFlowStrategy,
    template: LeadTemplateRefDto | null | undefined,
  ): LeadTemplateRef | undefined {
    if (template == null || flowStrategy !== 'lead_conversation_voice') {
      return undefined;
    }
    const unbound = findUnboundTemplateVariables(template);
    if (unbound.length > 0) {
      throw new BadRequestException(
        `La plantilla "${template.name}" tiene variables sin asignar: ${unbound.join(', ')}.`,
      );
    }
    return mapTemplateRef(template);
  }

  /** V2 forms send the assistant welcome template, so it must be configured first. */
  private async assertV2WelcomeTemplate(flowStrategy: MetaLeadFormFlowStrategy): Promise<void> {
    if (flowStrategy !== 'lead_conversation_v2') {
      return;
    }
    if (!(await this.leadAssistantSettingsService.executeHasWelcomeTemplate())) {
      throw new ConflictException(V2_WELCOME_TEMPLATE_REQUIRED_MESSAGE);
    }
  }

  private async executeEnsureSettings(): Promise<{
    readonly outboundDelayMinutes: number;
  }> {
    const existing = await this.settingsModel
      .findOne({ key: META_LEAD_FORM_SETTINGS_KEY })
      .lean()
      .exec();
    if (existing != null) {
      return { outboundDelayMinutes: existing.outboundDelayMinutes };
    }
    const created = await this.settingsModel.create({
      key: META_LEAD_FORM_SETTINGS_KEY,
      outboundDelayMinutes: DEFAULT_OUTBOUND_DELAY_MINUTES,
    });
    return { outboundDelayMinutes: created.outboundDelayMinutes };
  }

  private assertDistributionPool(input: {
    readonly leadsDistributionEnabled: boolean;
    readonly leadsDistribution: readonly MetaLeadFormDistributionEntry[];
  }): void {
    if (!input.leadsDistributionEnabled) {
      return;
    }
    if (input.leadsDistribution.length === 0) {
      throw new BadRequestException(
        'Select at least one user when form lead distribution is enabled',
      );
    }
  }

  private mapListItem(row: {
    readonly _id: { toString(): string };
    readonly formId: string;
    readonly formName: string;
    readonly flowStrategy: MetaLeadFormListItem['flowStrategy'];
    readonly enabled: boolean;
    readonly notes?: string;
    readonly leadsDistributionEnabled?: boolean;
    readonly leadsDistribution?: readonly {
      readonly userId: string;
      readonly leads?: readonly string[];
      readonly total?: number;
    }[];
    readonly voiceBookingTemplate?: LeadTemplateRef;
    readonly createdByOfficeUserId?: string;
    readonly createdAt?: Date;
    readonly updatedAt?: Date;
  }): MetaLeadFormListItem {
    return {
      id: String(row._id),
      formId: row.formId,
      formName: row.formName,
      flowStrategy: row.flowStrategy,
      enabled: row.enabled,
      notes: row.notes ?? '',
      leadsDistributionEnabled: row.leadsDistributionEnabled === true,
      leadsDistribution: mapStoredDistribution(row.leadsDistribution),
      ...(row.voiceBookingTemplate != null
        ? { voiceBookingTemplate: mapTemplateRef(row.voiceBookingTemplate) }
        : {}),
      createdByOfficeUserId: row.createdByOfficeUserId,
      createdAt: row.createdAt?.toISOString(),
      updatedAt: row.updatedAt?.toISOString(),
    };
  }
}

function mapStoredDistribution(
  entries:
    | readonly {
        readonly userId: string;
        readonly leads?: readonly string[];
        readonly total?: number;
      }[]
    | undefined,
): MetaLeadFormDistributionEntry[] {
  if (entries == null) {
    return [];
  }
  return entries.map((entry) => ({
    userId: entry.userId,
    leads: [...(entry.leads ?? [])],
    total: entry.total ?? entry.leads?.length ?? 0,
  }));
}
