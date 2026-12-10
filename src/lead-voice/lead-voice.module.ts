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
import { MetaLeadFormsModule } from '../meta-lead-forms/meta-lead-forms.module';
import { LEAD_VOICE_OUTBOUND_QUEUE } from './constants/lead-voice.constants';
import { LeadVoiceBookingService } from './lead-voice-booking.service';
import { LeadVoiceEventsRmqController } from './lead-voice-events.rmq.controller';
import { LeadVoiceEventsService } from './lead-voice-events.service';
import { LeadVoiceInternalController } from './lead-voice-internal.controller';
import { LeadVoiceOfficeClientService } from './lead-voice-office-client.service';
import { LeadVoiceOutboundProcessor } from './lead-voice-outbound.processor';
import { LeadVoiceOutboundScheduler } from './lead-voice-outbound.scheduler';
import { LeadVoiceOutboundService } from './lead-voice-outbound.service';
import { LeadVoiceSessionService } from './lead-voice-session.service';

@Module({
  imports: [
    forwardRef(() => CustomerModule),
    forwardRef(() => LeadConversationModule),
    forwardRef(() => MetaLeadFormsModule),
    MongooseModule.forFeature([
      { name: LeadConversationSession.name, schema: LeadConversationSessionSchema },
      { name: LeadConversationMessage.name, schema: LeadConversationMessageSchema },
      { name: MetaLeadCampaign.name, schema: MetaLeadCampaignSchema },
      { name: Customer.name, schema: CustomerSchema },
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
  controllers: [LeadVoiceInternalController, LeadVoiceEventsRmqController],
  providers: [
    LeadVoiceSessionService,
    LeadVoiceBookingService,
    LeadVoiceOfficeClientService,
    LeadVoiceOutboundService,
    LeadVoiceOutboundScheduler,
    LeadVoiceOutboundProcessor,
    LeadVoiceEventsService,
  ],
  exports: [LeadVoiceSessionService, LeadVoiceOutboundScheduler],
})
export class LeadVoiceModule {}
