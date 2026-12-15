import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { OFFICE_USER_LEVEL_ADMIN } from '../core/constants/office-user-level.constant';
import type { OfficeJwtPayload } from '../core/types/office-jwt-payload.type';
import { resolveOfficeUserId } from '../core/utils/resolve-office-user-id';
import { Customer, CustomerDocument } from '../customer/schemas/customer.schema';
import {
  VentorScheduleEvent,
  VentorScheduleEventDocument,
} from '../ventor-schedule/schemas/ventor-schedule-event.schema';

/**
 * Enforces who may create down payments / fees for a customer.
 */
@Injectable()
export class CustomerPaymentAccessService {
  constructor(
    @InjectModel(Customer.name)
    private readonly customerModel: Model<CustomerDocument>,
    @InjectModel(VentorScheduleEvent.name)
    private readonly scheduleModel: Model<VentorScheduleEventDocument>,
  ) {}

  /**
   * Admin always; otherwise creator, assignee, or on-land agent for the customer.
   */
  async assertCanRecordCustomerPayment(params: {
    readonly jwtUser: OfficeJwtPayload | undefined;
    readonly customerId: string;
  }): Promise<string> {
    const actorId = resolveOfficeUserId(params.jwtUser);
    if (params.jwtUser?.level === OFFICE_USER_LEVEL_ADMIN) {
      return actorId;
    }
    if (!Types.ObjectId.isValid(params.customerId)) {
      throw new ForbiddenException('Invalid customer');
    }
    const customer = await this.customerModel
      .findById(params.customerId)
      .select({ assignedTo: 1, createdBy: 1 })
      .lean()
      .exec();
    if (customer == null) {
      throw new ForbiddenException('Customer not found');
    }
    const createdBy = String(customer.createdBy ?? '').trim();
    if (createdBy !== '' && createdBy === actorId) {
      return actorId;
    }
    const assignedTo = String(customer.assignedTo ?? '').trim();
    if (assignedTo !== '' && assignedTo === actorId) {
      return actorId;
    }
    const onLandMatch = await this.scheduleModel
      .exists({
        customerId: new Types.ObjectId(params.customerId),
        onLandAgentUserId: actorId,
      })
      .exec();
    if (onLandMatch) {
      return actorId;
    }
    throw new ForbiddenException(
      'You must be the creator, assigned, or on-land for this customer to record payments',
    );
  }
}
