import { BullModule } from '@nestjs/bullmq';
import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { CustomerModule } from '../customer/customer.module';
import {
  MetaLeadCampaign,
  MetaLeadCampaignSchema,
} from '../customer/schemas/meta-lead-campaign.schema';
import { Customer, CustomerSchema } from '../customer/schemas/customer.schema';
import { LeadConversationModule } from '../lead-conversation/lead-conversation.module';
import {
  LeadConversationMessage,
  LeadConversationMessageSchema,
} from '../lead-conversation/schemas/lead-conversation-message.schema';
import {
  LeadConversationSession,
  LeadConversationSessionSchema,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { parseRedisUrl } from '../lead-conversation/utils/parse-redis-url.util';
import { LeadAssistantModule } from '../lead-assistant/lead-assistant.module';
import { MetaLeadFormsModule } from '../meta-lead-forms/meta-lead-forms.module';
import { MetaLeadForm, MetaLeadFormSchema } from '../meta-lead-forms/schemas/meta-lead-form.schema';
import { LeadVoiceAnalysisLlmService } from './analysis/lead-voice-analysis-llm.service';
import { LeadVoiceBadConnectionService } from './analysis/lead-voice-bad-connection.service';
import { LeadVoiceCallAnalysisService } from './analysis/lead-voice-call-analysis.service';
import { LEAD_VOICE_OUTBOUND_QUEUE } from './constants/lead-voice.constants';
import { LeadVoiceAgentHandoffService } from './lead-voice-agent-handoff.service';
import { LeadVoiceCallWindowService } from './lead-voice-call-window.service';
import { LeadVoiceCallRecordService } from './lead-voice-call-record.service';
import { LeadVoiceCallsAdminController } from './lead-voice-calls-admin.controller';
import { LeadVoiceCallsAdminService } from './lead-voice-calls-admin.service';
import { LeadVoiceCall, LeadVoiceCallSchema } from './schemas/lead-voice-call.schema';
import { LeadVoiceBookingNotifierService } from './lead-voice-booking-notifier.service';
import { LeadVoiceBookingService } from './lead-voice-booking.service';
import { LeadVoiceEventsRmqController } from './lead-voice-events.rmq.controller';
import { LeadVoiceEventsService } from './lead-voice-events.service';
import { LeadVoiceInternalController } from './lead-voice-internal.controller';
import { LeadVoiceOfficeClientService } from './lead-voice-office-client.service';
import { LeadVoiceOutboundProcessor } from './lead-voice-outbound.processor';
import { LeadVoiceOutboundScheduler } from './lead-voice-outbound.scheduler';
import { LeadVoiceOutboundService } from './lead-voice-outbound.service';
import { LeadVoiceStaleCallsReaperService } from './lead-voice-stale-calls-reaper.service';
import { LeadVoiceRetryService } from './lead-voice-retry.service';
import { LeadVoiceSessionService } from './lead-voice-session.service';

@Module({
  imports: [
    forwardRef(() => CustomerModule),
    forwardRef(() => LeadConversationModule),
    forwardRef(() => MetaLeadFormsModule),
    LeadAssistantModule,
    MongooseModule.forFeature([
      { name: MetaLeadForm.name, schema: MetaLeadFormSchema },
      { name: LeadConversationSession.name, schema: LeadConversationSessionSchema },
      { name: LeadConversationMessage.name, schema: LeadConversationMessageSchema },
      { name: MetaLeadCampaign.name, schema: MetaLeadCampaignSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: LeadVoiceCall.name, schema: LeadVoiceCallSchema },
    ]),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: parseRedisUrl(
          configService.get<string>('leadConversation.redisUrl', 'redis://localhost:6379'),
        ),
      }),
    }),
    BullModule.registerQueue({ name: LEAD_VOICE_OUTBOUND_QUEUE }),
  ],
  controllers: [LeadVoiceInternalController, LeadVoiceEventsRmqController, LeadVoiceCallsAdminController],
  providers: [
    LeadVoiceCallRecordService,
    LeadVoiceCallWindowService,
    LeadVoiceCallsAdminService,
    LeadVoiceSessionService,
    LeadVoiceRetryService,
    LeadVoiceAgentHandoffService,
    LeadVoiceBookingService,
    LeadVoiceBookingNotifierService,
    LeadVoiceOfficeClientService,
    LeadVoiceOutboundService,
    LeadVoiceOutboundScheduler,
    LeadVoiceOutboundProcessor,
    LeadVoiceEventsService,
    LeadVoiceStaleCallsReaperService,
    LeadVoiceAnalysisLlmService,
    LeadVoiceBadConnectionService,
    LeadVoiceCallAnalysisService,
  ],
  exports: [LeadVoiceSessionService, LeadVoiceOutboundScheduler],
})
export class LeadVoiceModule {}
