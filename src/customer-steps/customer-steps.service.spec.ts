import { ConflictException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { CustomerStepsService } from './customer-steps.service';
import { CustomerStep } from './schemas/customer-step.schema';

describe('CustomerStepsService metaCapiEvent', () => {
  const mockSave = jest.fn();
  const mockFindOne = jest.fn();
  const mockFindById = jest.fn();
  const mockFind = jest.fn();

  const mockModel = jest.fn().mockImplementation((doc: Record<string, unknown>) => ({
    ...doc,
    save: mockSave,
    toObject: () => ({
      _id: 'new-step-id',
      ...doc,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    }),
  }));

  beforeEach(async () => {
    jest.clearAllMocks();
    mockSave.mockResolvedValue({
      toObject: () => ({
        _id: 'new-step-id',
        name: 'Call booked',
        order: 1,
        isActive: true,
        isPotentialBuyer: false,
        metaCapiEvent: 'Contact',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
    });
    (mockModel as unknown as { find: jest.Mock }).find = mockFind;
    (mockModel as unknown as { findOne: jest.Mock }).findOne = mockFindOne;
    (mockModel as unknown as { findById: jest.Mock }).findById = mockFindById;
    mockFind.mockReturnValue({
      sort: () => ({
        lean: () => ({
          exec: async () => [],
        }),
      }),
    });
    mockFindOne.mockReturnValue({
      select: () => ({
        lean: () => ({
          exec: async () => null,
        }),
      }),
    });
  });

  async function buildService(): Promise<CustomerStepsService> {
    const moduleRef = await Test.createTestingModule({
      providers: [
        CustomerStepsService,
        { provide: getModelToken(CustomerStep.name), useValue: mockModel },
      ],
    }).compile();
    return moduleRef.get(CustomerStepsService);
  }

  it('creates a step with metaCapiEvent when unique', async () => {
    const service = await buildService();
    const actual = await service.createCustomerStep(
      { name: 'Call booked', metaCapiEvent: 'Contact' },
      'actor-1',
    );
    expect(actual.metaCapiEvent).toBe('Contact');
    expect(mockFindOne).toHaveBeenCalled();
  });

  it('rejects create when another step owns the Meta event', async () => {
    mockFindOne.mockReturnValue({
      select: () => ({
        lean: () => ({
          exec: async () => ({ name: 'Existing Contact step' }),
        }),
      }),
    });
    const service = await buildService();
    await expect(
      service.createCustomerStep(
        { name: 'Another', metaCapiEvent: 'Contact' },
        'actor-1',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('clears metaCapiEvent on update with null', async () => {
    const stepDoc = {
      name: 'Visit',
      description: undefined,
      order: 2,
      color: undefined,
      isActive: true,
      isPotentialBuyer: false,
      metaCapiEvent: 'Schedule' as const,
      updatedBy: 'old',
      set: jest.fn(),
      save: jest.fn().mockResolvedValue({
        toObject: () => ({
          _id: 'step-1',
          name: 'Visit',
          order: 2,
          isActive: true,
          isPotentialBuyer: false,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-02T00:00:00.000Z'),
        }),
      }),
    };
    mockFindById.mockReturnValue({ exec: async () => stepDoc });
    const service = await buildService();
    const actual = await service.updateCustomerStep(
      'step-1',
      { metaCapiEvent: null },
      'actor-2',
    );
    expect(stepDoc.set).toHaveBeenCalledWith('metaCapiEvent', undefined);
    expect(actual.metaCapiEvent).toBeUndefined();
  });

  it('throws NotFoundException when updating missing step', async () => {
    mockFindById.mockReturnValue({ exec: async () => null });
    const service = await buildService();
    await expect(
      service.updateCustomerStep('missing', { name: 'X' }, 'actor-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
