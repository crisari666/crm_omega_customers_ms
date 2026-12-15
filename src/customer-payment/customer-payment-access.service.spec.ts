import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Types } from 'mongoose';
import { OFFICE_USER_LEVEL_ADMIN } from '../core/constants/office-user-level.constant';
import type { OfficeJwtPayload } from '../core/types/office-jwt-payload.type';
import { CustomerPaymentAccessService } from './customer-payment-access.service';

const CUSTOMER_ID = new Types.ObjectId().toHexString();
const ACTOR_ID = 'ventor-actor-1';

type LeanExec = {
  select: jest.Mock;
  lean: jest.Mock;
  exec: jest.Mock;
};

describe('CustomerPaymentAccessService', () => {
  let customerFindById: jest.Mock;
  let scheduleExists: jest.Mock;
  let service: CustomerPaymentAccessService;

  const buildService = (): CustomerPaymentAccessService => {
    customerFindById = jest.fn();
    scheduleExists = jest.fn();
    const customerModel = {
      findById: customerFindById,
    };
    const scheduleModel = {
      exists: scheduleExists,
    };
    return new CustomerPaymentAccessService(
      customerModel as never,
      scheduleModel as never,
    );
  };

  const mockCustomerLean = (row: {
    createdBy?: string;
    assignedTo?: string;
  } | null): void => {
    const chain: LeanExec = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(row),
    };
    customerFindById.mockReturnValue(chain);
  };

  const mockOnLand = (exists: boolean): void => {
    scheduleExists.mockReturnValue({
      exec: jest.fn().mockResolvedValue(exists ? { _id: 'evt' } : null),
    });
  };

  const jwt = (overrides: Partial<OfficeJwtPayload> = {}): OfficeJwtPayload => ({
    userId: ACTOR_ID,
    level: 4,
    ...overrides,
  });

  beforeEach(() => {
    service = buildService();
  });

  it('allows admin without customer ownership checks', async () => {
    const actual = await service.assertCanRecordCustomerPayment({
      jwtUser: jwt({ level: OFFICE_USER_LEVEL_ADMIN }),
      customerId: CUSTOMER_ID,
    });
    expect(actual).toBe(ACTOR_ID);
    expect(customerFindById).not.toHaveBeenCalled();
  });

  it('allows customer creator', async () => {
    mockCustomerLean({ createdBy: ACTOR_ID, assignedTo: 'other' });
    const actual = await service.assertCanRecordCustomerPayment({
      jwtUser: jwt(),
      customerId: CUSTOMER_ID,
    });
    expect(actual).toBe(ACTOR_ID);
    expect(scheduleExists).not.toHaveBeenCalled();
  });

  it('allows assigned ventor', async () => {
    mockCustomerLean({ createdBy: 'creator-x', assignedTo: ACTOR_ID });
    const actual = await service.assertCanRecordCustomerPayment({
      jwtUser: jwt(),
      customerId: CUSTOMER_ID,
    });
    expect(actual).toBe(ACTOR_ID);
    expect(scheduleExists).not.toHaveBeenCalled();
  });

  it('allows on-land agent when not creator or assignee', async () => {
    mockCustomerLean({ createdBy: 'creator-x', assignedTo: 'assignee-y' });
    mockOnLand(true);
    const actual = await service.assertCanRecordCustomerPayment({
      jwtUser: jwt(),
      customerId: CUSTOMER_ID,
    });
    expect(actual).toBe(ACTOR_ID);
  });

  it('forbids unrelated ventor', async () => {
    mockCustomerLean({ createdBy: 'creator-x', assignedTo: 'assignee-y' });
    mockOnLand(false);
    await expect(
      service.assertCanRecordCustomerPayment({
        jwtUser: jwt(),
        customerId: CUSTOMER_ID,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('forbids invalid customer id', async () => {
    await expect(
      service.assertCanRecordCustomerPayment({
        jwtUser: jwt(),
        customerId: 'not-an-object-id',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('forbids missing customer', async () => {
    mockCustomerLean(null);
    await expect(
      service.assertCanRecordCustomerPayment({
        jwtUser: jwt(),
        customerId: CUSTOMER_ID,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects missing jwt', async () => {
    await expect(
      service.assertCanRecordCustomerPayment({
        jwtUser: undefined,
        customerId: CUSTOMER_ID,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
