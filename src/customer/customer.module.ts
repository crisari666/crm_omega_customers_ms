import { Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { CustomerConversationsModule } from '../customer-conversations/customer-conversations.module';
import { CustomerAdminController } from './customer-admin.controller';
import { CustomerAuditService } from './customer-audit.service';
import { CustomerController } from './customer.controller';
import { CustomerService } from './customer.service';
import {
  CustomerChangeLog,
  CustomerChangeLogSchema,
} from './schemas/customer-change-log.schema';
import {
  CustomerAssignmentChangeLog,
  CustomerAssignmentChangeLogSchema,
} from './schemas/customer-assignment-change-log.schema';
import {
  CustomerStepUpdateLog,
  CustomerStepUpdateLogSchema,
} from './schemas/customer-step-update-log.schema';
import { Customer, CustomerSchema } from './schemas/customer.schema';
import {
  CustomerStep,
  CustomerStepSchema,
} from '../customer-steps/schemas/customer-step.schema';
import {
  CustomerDescription,
  CustomerDescriptionSchema,
} from './schemas/descriptions.schema';
import {
  CustomerCallLog,
  CustomerCallLogSchema,
} from './schemas/customer-call-log.schema';
import {
  CustomerEvent,
  CustomerEventSchema,
} from './schemas/customer-event.schema';
import { CustomerCallLogsService } from './customer-call-logs.service';
import { GoogleMeetArtifactsService } from './google-meet-artifacts.service';
import {
  VentorScheduleEvent,
  VentorScheduleEventSchema,
} from '../ventor-schedule/schemas/ventor-schedule-event.schema';
import { VoiceCallRmqController } from './voice-call-rmq.controller';
import { VoiceRmqTopologyService } from './voice-rmq-topology.service';
import { CustomerWhatsappRmqController } from './customer-whatsapp-rmq.controller';
import { CustomerWhatsappEventsPublisher } from './customer-whatsapp-events.publisher';
import { CustomerEventsService } from './customer-events.service';
import { CustomerAutocompleteService } from './customer-autocomplete.service';
import { CustomerStaffPerformanceService } from './customer-staff-performance.service';
import { ParseHexObjectIdPipe } from '../core/pipes/parse-hex-object-id.pipe';
import { CustomerMetaLeadgenRmqController } from './customer-meta-leadgen-rmq.controller';
import { CustomerMetaLeadgenService } from './customer-meta-leadgen.service';
import { CustomerMetaWebhookRmqController } from './customer-meta-webhook-rmq.controller';
import { CustomerMetaWebhookService } from './customer-meta-webhook.service';
import { CustomerMetaInboundReplyService } from './customer-meta-inbound-reply.service';
import {
  MetaLeadCampaign,
  MetaLeadCampaignSchema,
} from './schemas/meta-lead-campaign.schema';
import { CustomerPotentialCustomersOutboundService } from './customer-potential-customers-outbound.service';
import { CustomerMarketingTemplateOutboundService } from './customer-marketing-template-outbound.service';
import { CustomerWhatsappFlowCompletedRmqController } from './customer-whatsapp-flow-completed-rmq.controller';
import { CustomerVentorAssignmentService } from './customer-ventor-assignment.service';
import { CustomerWhatsappFlowCompletedService } from './customer-whatsapp-flow-completed.service';
import { CustomerAdminImportService } from './customer-admin-import.service';
import { CustomerAssignmentAuditService } from './customer-assignment-audit.service';
import { CustomerAssignmentTimelineService } from './customer-assignment-timeline.service';
import { CustomerAssignmentPushService } from './customer-assignment-push.service';
import {
  CustomerCallAudit,
  CustomerCallAuditSchema,
} from './call-audit/schemas/customer-call-audit.schema';
import { CallAuditLlmConfigService } from './call-audit/call-audit-llm-config.service';
import { CallAuditDeepSeekService } from './call-audit/call-audit-deepseek.service';
import { CustomerCallAuditService } from './call-audit/customer-call-audit.service';
import { WhatsappMarketingModule } from '../whatsapp-marketing/whatsapp-marketing.module';
import { MetaConversionsApiService } from './meta-conversions/meta-conversions-api.service';
import { MetaLeadFormsModule } from '../meta-lead-forms/meta-lead-forms.module';
import { MetaLeadFormsController } from '../meta-lead-forms/meta-lead-forms.controller';
import { LeadAssistantModule } from '../lead-assistant/lead-assistant.module';
import { LeadVoiceModule } from '../lead-voice/lead-voice.module';
import { LeadConversationModule } from '../lead-conversation/lead-conversation.module';
import { LeadAssistantSettingsController } from '../lead-assistant/lead-assistant-settings.controller';
import { LeadFaqsController } from '../lead-assistant/lead-faqs.controller';
import { LeadReadinessController } from '../lead-assistant/lead-readiness.controller';
import { LeadRecoverySequenceController } from '../lead-assistant/lead-recovery-sequence.controller';
import { LeadTemplatesController } from '../lead-assistant/lead-templates.controller';
import { LeadUnansweredQuestionsController } from '../lead-assistant/lead-unanswered-questions.controller';
import {
  LeadConversationSession,
  LeadConversationSessionSchema,
} from '../lead-conversation/schemas/lead-conversation-session.schema';
import { CustomerLeadsAdminController } from './customer-leads-admin.controller';
import { CustomerLeadsAdminService } from './customer-leads-admin.service';

@Module({
  imports: [
    forwardRef(() => WhatsappMarketingModule),
    forwardRef(() => MetaLeadFormsModule),
    forwardRef(() => LeadVoiceModule),
    forwardRef(() => LeadConversationModule),
    LeadAssistantModule,
    CustomerConversationsModule,
    ClientsModule.registerAsync([
      {
        name: 'WHATSAPP_MS_SERVICE',
        imports: [ConfigModule],
        useFactory: (configService: ConfigService) => ({
          transport: Transport.RMQ,
          options: {
            urls: [configService.get<string>('rabbitmq.url', '')],
            queue: 'crm.whatsapp.events',
            queueOptions: { durable: true },
          },
        }),
        inject: [ConfigService],
      },
      {
        name: 'WS_MS_QUEUE',
        imports: [ConfigModule],
        useFactory: (configService: ConfigService) => ({
          transport: Transport.RMQ,
          options: {
            urls: [configService.get<string>('rabbitmq.url', '')],
            queue: 'ws_ms_queue',
            queueOptions: { durable: true },
          },
        }),
        inject: [ConfigService],
      },
    ]),
    MongooseModule.forFeature([
      { name: Customer.name, schema: CustomerSchema },
      { name: CustomerDescription.name, schema: CustomerDescriptionSchema },
      { name: CustomerChangeLog.name, schema: CustomerChangeLogSchema },
      {
        name: CustomerAssignmentChangeLog.name,
        schema: CustomerAssignmentChangeLogSchema,
      },
      { name: CustomerStepUpdateLog.name, schema: CustomerStepUpdateLogSchema },
      { name: CustomerStep.name, schema: CustomerStepSchema },
      { name: CustomerCallLog.name, schema: CustomerCallLogSchema },
      { name: CustomerEvent.name, schema: CustomerEventSchema },
      { name: VentorScheduleEvent.name, schema: VentorScheduleEventSchema },
      { name: MetaLeadCampaign.name, schema: MetaLeadCampaignSchema },
      { name: CustomerCallAudit.name, schema: CustomerCallAuditSchema },
      { name: LeadConversationSession.name, schema: LeadConversationSessionSchema },
    ]),
  ],
  controllers: [
    CustomerController,
    // Before CustomerAdminController so static paths are not captured by `:customerId`.
    CustomerLeadsAdminController,
    MetaLeadFormsController,
    LeadAssistantSettingsController,
    LeadFaqsController,
    LeadUnansweredQuestionsController,
    LeadRecoverySequenceController,
    LeadTemplatesController,
    LeadReadinessController,
    CustomerAdminController,
    VoiceCallRmqController,
    CustomerWhatsappRmqController,
    CustomerMetaWebhookRmqController,
    CustomerMetaLeadgenRmqController,
    CustomerWhatsappFlowCompletedRmqController,
  ],
  providers: [
    ParseHexObjectIdPipe,
    CustomerService,
    CustomerLeadsAdminService,
    CustomerAuditService,
    CustomerCallLogsService,
    GoogleMeetArtifactsService,
    CustomerEventsService,
    CustomerAutocompleteService,
    VoiceRmqTopologyService,
    CustomerWhatsappEventsPublisher,
    CustomerStaffPerformanceService,
    CustomerMetaWebhookService,
    CustomerMetaInboundReplyService,
    CustomerMetaLeadgenService,
    CustomerVentorAssignmentService,
    CustomerPotentialCustomersOutboundService,
    CustomerMarketingTemplateOutboundService,
    CustomerWhatsappFlowCompletedService,
    CustomerAdminImportService,
    CustomerAssignmentAuditService,
    CustomerAssignmentTimelineService,
    CustomerAssignmentPushService,
    CallAuditLlmConfigService,
    CallAuditDeepSeekService,
    CustomerCallAuditService,
    MetaConversionsApiService,
  ],
  exports: [
    CustomerService,
    CustomerVentorAssignmentService,
    CustomerPotentialCustomersOutboundService,
    VoiceRmqTopologyService,
    CustomerEventsService,
    CustomerCallLogsService,
    MetaConversionsApiService,
    CustomerAssignmentPushService,
    GoogleMeetArtifactsService,
  ],
})
export class CustomerModule implements OnModuleInit {
  constructor(private readonly customerAuditService: CustomerAuditService) {}

  onModuleInit(): void {
    this.customerAuditService.attachCustomerSchemaHooks();
  }
}
