import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type UpdateQuery } from 'mongoose';
import {
  LEAD_ASSISTANT_DEFAULT_GREETING,
  LEAD_ASSISTANT_LEGACY_GREETINGS,
  LEAD_ASSISTANT_SETTINGS_KEY,
} from './constants/lead-assistant.constants';
import type { UpdateLeadAssistantSettingsDto } from './dto/update-lead-assistant-settings.dto';
import {
  LeadAssistantSettings,
  LeadAssistantSettingsDocument,
} from './schemas/lead-assistant-settings.schema';
import type { LeadAssistantSettingsView } from './types/lead-assistant-settings-view.type';
import { findUnboundTemplateVariables } from './utils/find-unbound-template-variables.util';
import { resolveVoiceRetryPolicy } from './utils/resolve-voice-retry-policy.util';
import { mapTemplateRef } from './utils/map-template-ref.util';

type SettingsRow = LeadAssistantSettings & { readonly updatedAt?: Date };

const SCALAR_FIELDS = [
  'assistantName',
  'businessName',
  'greeting',
  'pricePolicy',
  'defaultInboundFlow',
  'enabled',
  'replyDebounceSeconds',
] as const;

/**
 * Singleton settings of the lead assistant (identity, greeting, price policy, welcome template).
 */
@Injectable()
export class LeadAssistantSettingsService {
  constructor(
    @InjectModel(LeadAssistantSettings.name)
    private readonly settingsModel: Model<LeadAssistantSettingsDocument>,
    private readonly configService: ConfigService,
  ) {}

  /** Returns the settings, creating them (seeding `businessName` from the brand config) when missing. */
  async executeGetOrCreate(): Promise<LeadAssistantSettingsView> {
    let row = await this.settingsModel
      .findOneAndUpdate(
        { key: LEAD_ASSISTANT_SETTINGS_KEY },
        { $setOnInsert: { businessName: this.resolveDefaultBusinessName() } },
        { upsert: true, new: true },
      )
      .lean()
      .exec();
    if (LEAD_ASSISTANT_LEGACY_GREETINGS.includes(row.greeting)) {
      const migrated = await this.settingsModel
        .findOneAndUpdate(
          { key: LEAD_ASSISTANT_SETTINGS_KEY, greeting: row.greeting },
          { $set: { greeting: LEAD_ASSISTANT_DEFAULT_GREETING } },
          { new: true },
        )
        .lean()
        .exec();
      if (migrated != null) {
        row = migrated;
      }
    }
    return this.mapView(row);
  }

  /** Applies a partial update; `welcomeTemplate` / `voiceBookingTemplate` set to `null` clear them. */
  async executeUpdate(dto: UpdateLeadAssistantSettingsDto): Promise<LeadAssistantSettingsView> {
    const update = this.buildUpdate(dto);
    if (update == null) {
      return this.executeGetOrCreate();
    }
    const row = await this.settingsModel
      .findOneAndUpdate({ key: LEAD_ASSISTANT_SETTINGS_KEY }, update, { upsert: true, new: true })
      .lean()
      .exec();
    return this.mapView(row);
  }

  /** True when a welcome template is stored; never creates the settings document. */
  async executeHasWelcomeTemplate(): Promise<boolean> {
    const row = await this.settingsModel
      .findOne({ key: LEAD_ASSISTANT_SETTINGS_KEY })
      .select({ welcomeTemplate: 1 })
      .lean()
      .exec();
    return row?.welcomeTemplate != null;
  }

  private buildUpdate(dto: UpdateLeadAssistantSettingsDto): UpdateQuery<LeadAssistantSettingsDocument> | null {
    const setFields: Record<string, unknown> = {};
    for (const field of SCALAR_FIELDS) {
      if (dto[field] != null) {
        setFields[field] = typeof dto[field] === 'string' ? (dto[field] as string).trim() : dto[field];
      }
    }
    if (dto.welcomeTemplate != null) {
      setFields.welcomeTemplate = mapTemplateRef(dto.welcomeTemplate);
    }
    if (dto.voiceBookingTemplate != null) {
      this.assertAllVariablesBound(dto.voiceBookingTemplate);
      setFields.voiceBookingTemplate = mapTemplateRef(dto.voiceBookingTemplate);
    }
    if (dto.voiceRetryPolicy != null) {
      this.assertValidRetryWindow(dto.voiceRetryPolicy);
      setFields.voiceRetryPolicy = {
        retryDelaysMinutes: [...dto.voiceRetryPolicy.retryDelaysMinutes],
        windowStartHour: dto.voiceRetryPolicy.windowStartHour,
        windowEndHour: dto.voiceRetryPolicy.windowEndHour,
        fallbackToAgent: dto.voiceRetryPolicy.fallbackToAgent ?? true,
      };
    }
    const unsetFields: Record<string, ''> = {
      ...(dto.welcomeTemplate === null ? { welcomeTemplate: '' as const } : {}),
      ...(dto.voiceBookingTemplate === null ? { voiceBookingTemplate: '' as const } : {}),
    };
    const hasUnset = Object.keys(unsetFields).length > 0;
    if (Object.keys(setFields).length === 0 && !hasUnset) {
      return null;
    }
    return {
      ...(Object.keys(setFields).length > 0 ? { $set: setFields } : {}),
      ...(hasUnset ? { $unset: unsetFields } : {}),
      ...(setFields.businessName == null
        ? { $setOnInsert: { businessName: this.resolveDefaultBusinessName() } }
        : {}),
    };
  }

  private assertAllVariablesBound(template: Parameters<typeof findUnboundTemplateVariables>[0]): void {
    const unbound = findUnboundTemplateVariables(template);
    if (unbound.length === 0) return;
    throw new BadRequestException(
      `La plantilla "${template.name}" tiene variables sin asignar: ${unbound.join(', ')}.`,
    );
  }

  private assertValidRetryWindow(policy: { readonly windowStartHour: number; readonly windowEndHour: number }): void {
    if (policy.windowStartHour < policy.windowEndHour) return;
    throw new BadRequestException('La hora de inicio de llamadas debe ser menor que la hora de fin.');
  }

  private resolveDefaultBusinessName(): string {
    return this.configService.get<string>('leadConversation.brand', '') ?? '';
  }

  private mapView(row: SettingsRow): LeadAssistantSettingsView {
    return {
      assistantName: row.assistantName,
      businessName: row.businessName,
      greeting: row.greeting,
      pricePolicy: row.pricePolicy,
      defaultInboundFlow: row.defaultInboundFlow,
      enabled: row.enabled,
      replyDebounceSeconds: row.replyDebounceSeconds,
      ...(row.welcomeTemplate != null ? { welcomeTemplate: mapTemplateRef(row.welcomeTemplate) } : {}),
      ...(row.voiceBookingTemplate != null
        ? { voiceBookingTemplate: mapTemplateRef(row.voiceBookingTemplate) }
        : {}),
      voiceRetryPolicy: resolveVoiceRetryPolicy(row.voiceRetryPolicy),
      updatedAt: row.updatedAt?.toISOString(),
    };
  }
}
