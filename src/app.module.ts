import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import configuration from './config/configuration';
import { CoreModule } from './core/core.module';
import { TokenJwtMiddleware } from './core/middleware/token-jwt.middleware';
import { CustomerModule } from './customer/customer.module';
import { CustomerConversationsModule } from './customer-conversations/customer-conversations.module';
import { CustomerMetadataModule } from './customer-metadata/customer-metadata.module';
import { CustomerStepsModule } from './customer-steps/customer-steps.module';
import { CustomerPaymentModule } from './customer-payment/customer-payment.module';
import { VentorScheduleModule } from './ventor-schedule/ventor-schedule.module';
import { WhatsappMarketingModule } from './whatsapp-marketing/whatsapp-marketing.module';
import { WebinarModule } from './webinar/webinar.module';
import { LeadConversationModule } from './lead-conversation/lead-conversation.module';
import { LeadVoiceModule } from './lead-voice/lead-voice.module';
import { MetaLeadFormsModule } from './meta-lead-forms/meta-lead-forms.module';
import { LeadAssistantModule } from './lead-assistant/lead-assistant.module';

@Module({
  imports: [
    CoreModule,
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [configuration],
    }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        uri: configService.getOrThrow<string>('database.uri'),
      }),
    }),
    // Before CustomerModule so `admin/customer/meta-lead-forms` registers ahead of `:customerId`
    // if the controller is ever mounted from this module again.
    MetaLeadFormsModule,
    LeadAssistantModule,
    CustomerModule,
    CustomerConversationsModule,
    CustomerMetadataModule,
    CustomerStepsModule,
    CustomerPaymentModule,
    VentorScheduleModule,
    WhatsappMarketingModule,
    WebinarModule,
    LeadConversationModule,
    LeadVoiceModule,
  ],
  controllers: [AppController],
  providers: [AppService, TokenJwtMiddleware],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TokenJwtMiddleware).forRoutes('*');
  }
}
