import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { CustomerConversationsService } from '../customer-conversations/customer-conversations.service';
import { CustomerDocument } from './schemas/customer.schema';
import { CustomerPotentialCustomersOutboundService } from './customer-potential-customers-outbound.service';
import { CustomerVentorAssignmentService } from './customer-ventor-assignment.service';
import type { VentorAssignmentCandidate } from './types/ventor-assignment-candidate.type';
import { MetaWebhookMessagesValue } from './types/meta-webhook-messages-value.type';
import {
  buildVentorAssignmentContactSummary,
  buildVentorAssignmentWhatsAppBundle,
} from './utils/build-ventor-assignment-contact.util';

type MetaInboundMessage = NonNullable<MetaWebhookMessagesValue['messages']>[number];

export type CustomerMetaInboundReplyInput = {
  readonly customer: CustomerDocument;
  readonly normalizedWaId: string;
  readonly phoneNumberId: string;
  readonly contactName: string;
  readonly msg: MetaInboundMessage;
};

/**
 * Auto-replies on Meta gateway ingress when the potential_customer template is not sent
 * (customer is ready_for_llm): shares assigned ventor contact via whatsapp_cloud_ms.
 */
@Injectable()
export class CustomerMetaInboundReplyService {
  private readonly logger: Logger = new Logger(CustomerMetaInboundReplyService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly ventorAssignment: CustomerVentorAssignmentService,
    private readonly potentialCustomersOutbound: CustomerPotentialCustomersOutboundService,
    private readonly conversationsService: CustomerConversationsService,
  ) {}

  async executeTrySendAssignedVentorContactReply(
    input: CustomerMetaInboundReplyInput,
  ): Promise<boolean> {
    const funnelStatus = input.customer.whatsappPotentialCustomerStatus ?? 'none';
    if (funnelStatus !== 'ready_for_llm') {
      this.logger.debug(
        `inbound reply skip: funnelStatus=${funnelStatus} customerId=${String(input.customer._id)}`,
      );
      return false;
    }
    if (!this.isReplyableMessageType(input.msg.type)) {
      this.logger.debug(
        `inbound reply skip: messageType=${input.msg.type} customerId=${String(input.customer._id)}`,
      );
      return false;
    }
    const inboundBody: string = this.extractInboundBody(input.msg).trim();
    if (inboundBody.length === 0) {
      this.logger.debug(
        `inbound reply skip: empty body customerId=${String(input.customer._id)}`,
      );
      return false;
    }
    const ventor = await this.executeResolveVentorForInboundReply(input.customer);
    if (ventor == null) {
      this.logger.warn(
        `inbound reply skip: no ventor after resolve/assign customerId=${String(input.customer._id)}`,
      );
      return false;
    }
    const bundle = buildVentorAssignmentWhatsAppBundle(ventor);
    if (bundle == null) {
      this.logger.warn(
        `inbound reply skip: ventor has no phone assignedTo=${ventor.id} customerId=${String(input.customer._id)}`,
      );
      return false;
    }
    const summary: string = `${bundle.body}\n\n${buildVentorAssignmentContactSummary(bundle.contact)}`;
    const customerId: string = String(input.customer._id);
    await this.potentialCustomersOutbound.executeEmitPotentialCustomersEvent({
      type: 'potential_customers',
      payload: {
        action: 'send.potential_customer_contacts',
        waId: input.normalizedWaId,
        phoneNumberId: input.phoneNumberId,
        customerId,
        body: bundle.body,
        contact: bundle.contact,
      },
    });
    await this.executePersistOutboundConversation({
      customer: input.customer,
      normalizedWaId: input.normalizedWaId,
      phoneNumberId: input.phoneNumberId,
      contactName: input.contactName,
      body: summary,
      inboundMessageId: input.msg.id,
    });
    this.logger.log(
      `inbound reply sent ventor contact customerId=${customerId} waId=${input.normalizedWaId} ventorId=${ventor.id}`,
    );
    return true;
  }

  /**
   * Uses physical-pool assignee when valid; otherwise load-balances a new ventor
   * the same way as a new customer assignment.
   */
  private async executeResolveVentorForInboundReply(
    customer: CustomerDocument,
  ): Promise<VentorAssignmentCandidate | null> {
    const assignedTo: string = (customer.assignedTo ?? '').trim();
    if (assignedTo.length > 0) {
      const existing = await this.ventorAssignment.executeFindPhysicalVentorById(assignedTo);
      if (existing != null) {
        return existing;
      }
      this.logger.warn(
        `inbound reply: assignee not in physical pool assignedTo=${assignedTo} customerId=${String(customer._id)}; assign as new`,
      );
    } else {
      this.logger.warn(
        `inbound reply: no assignedTo customerId=${String(customer._id)}; assign as new`,
      );
    }
    const actorUserId =
      this.configService.get<string>('customersMetaIngest.actorUserId', 'meta-gateway-ingest') ??
      'meta-gateway-ingest';
    const windowHours = this.ventorAssignment.getGatewayIngressAssignmentWindowHours();
    if (assignedTo.length === 0) {
      await this.ventorAssignment.executeAssignCustomerIfUnassigned({
        customer,
        windowHours,
        actorUserId,
      });
    } else {
      await this.ventorAssignment.executeReassignCustomerByLoadBalance({
        customer,
        windowHours,
        actorUserId,
      });
    }
    const nextAssignee: string = (customer.assignedTo ?? '').trim();
    if (nextAssignee.length === 0) {
      return null;
    }
    return this.ventorAssignment.executeFindPhysicalVentorById(nextAssignee);
  }

  private isReplyableMessageType(messageType: string): boolean {
    return messageType === 'text' || messageType === 'button';
  }

  private extractInboundBody(msg: MetaInboundMessage): string {
    if (msg.type === 'text') {
      return msg.text?.body ?? '';
    }
    if (msg.type === 'button') {
      return msg.button?.text ?? '';
    }
    return '';
  }

  private async executePersistOutboundConversation(input: {
    readonly customer: CustomerDocument;
    readonly normalizedWaId: string;
    readonly phoneNumberId: string;
    readonly contactName: string;
    readonly body: string;
    readonly inboundMessageId: string;
  }): Promise<void> {
    const phoneNumberId: string = input.phoneNumberId.trim();
    if (phoneNumberId.length === 0) {
      this.logger.warn('inbound reply: phoneNumberId missing; skip conversation upsert');
      return;
    }
    const sessionId: string = `cloud:${phoneNumberId}:${input.normalizedWaId}`;
    const outboundMessageId: string = `crm-inbound-reply:${input.inboundMessageId}`;
    const timestamp: number = Math.floor(Date.now() / 1000);
    await this.conversationsService.executeUpsertFromMetaIngress({
      sessionId,
      chatId: input.normalizedWaId,
      customerId: input.customer._id as Types.ObjectId,
      contactName: input.contactName,
      crmMessage: true,
      message: {
        messageId: outboundMessageId,
        fromMe: true,
        body: input.body,
        type: 'text',
        timestamp,
        hasMedia: false,
        mediaType: null,
        mediaPath: null,
        mediaMimeType: null,
        mediaFilename: null,
      },
    });
  }
}
