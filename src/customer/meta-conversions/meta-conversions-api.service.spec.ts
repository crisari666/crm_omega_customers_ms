import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Customer } from '../schemas/customer.schema';
import { MetaLeadCampaign } from '../schemas/meta-lead-campaign.schema';
import { MetaConversionsApiService } from './meta-conversions-api.service';

describe('MetaConversionsApiService', () => {
  const mockConfigGet = jest.fn((key: string, fallback?: unknown) => {
    const map: Record<string, unknown> = {
      'metaCapi.enabled': true,
      'metaCapi.accessToken': 'test-token',
      'metaCapi.pixelId': 'pixel-1',
      'metaCapi.apiVersion': 'v26.0',
      'metaCapi.leadEventSource': 'Omega CRM',
      'metaCapi.defaultCurrency': 'COP',
      'metaCapi.eventSourceUrl': 'https://crm.example/steps',
      'leadConversation.ragUrl': 'http://rag.test',
      'leadConversation.ragProjectsDistribution': '',
    };
    return map[key] ?? fallback;
  });

  const mockCustomerFindById = jest.fn();
  const mockCampaignFindOne = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn() as unknown as typeof fetch;
  });

  async function buildService(): Promise<MetaConversionsApiService> {
    const moduleRef = await Test.createTestingModule({
      providers: [
        MetaConversionsApiService,
        { provide: ConfigService, useValue: { get: mockConfigGet } },
        {
          provide: getModelToken(Customer.name),
          useValue: { findById: mockCustomerFindById },
        },
        {
          provide: getModelToken(MetaLeadCampaign.name),
          useValue: { findOne: mockCampaignFindOne },
        },
      ],
    }).compile();
    return moduleRef.get(MetaConversionsApiService);
  }

  describe('resolveStepChangeEventName', () => {
    it('returns mapped Lead/Contact/Schedule', async () => {
      const service = await buildService();
      expect(
        service.resolveStepChangeEventName({ metaCapiEvent: 'Contact' }),
      ).toBe('Contact');
      expect(
        service.resolveStepChangeEventName({ metaCapiEvent: 'Schedule' }),
      ).toBe('Schedule');
      expect(
        service.resolveStepChangeEventName({ metaCapiEvent: 'Lead' }),
      ).toBe('Lead');
    });

    it('ignores Purchase mapping on step change', async () => {
      const service = await buildService();
      expect(
        service.resolveStepChangeEventName({ metaCapiEvent: 'Purchase' }),
      ).toBeUndefined();
    });

    it('returns undefined when step has no metaCapiEvent mapping', async () => {
      const service = await buildService();
      expect(service.resolveStepChangeEventName({})).toBeUndefined();
      expect(
        service.resolveStepChangeEventName({ metaCapiEvent: '' }),
      ).toBeUndefined();
    });
  });

  describe('resolveProjectPurchaseValue', () => {
    it('returns priceSell from RAG', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => [
          { _id: 'proj-1', priceSell: 120000000, lotOptions: [] },
        ],
      });
      const service = await buildService();
      const actual = await service.resolveProjectPurchaseValue({
        projectId: 'proj-1',
      });
      expect(actual).toBe(120000000);
    });

    it('prefers matching lot option price', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => [
          {
            _id: 'proj-1',
            priceSell: 120000000,
            lotOptions: [
              { area: 120, price: 95000000 },
              { area: 200, price: 150000000 },
            ],
          },
        ],
      });
      const service = await buildService();
      const actual = await service.resolveProjectPurchaseValue({
        projectId: 'proj-1',
        lotNumber: '120',
      });
      expect(actual).toBe(95000000);
    });
  });

  describe('executeSendEventForCustomer', () => {
    it('posts Purchase payload with project value', async () => {
      mockCustomerFindById.mockReturnValue({
        exec: async () => ({
          _id: 'cust-1',
          email: 'a@b.com',
          phone: '573001112233',
          name: 'Ana',
          lastName: 'Perez',
          metaLeadgenId: '',
          metaCtwaClid: '',
          metaFbclid: '',
        }),
      });
      mockCampaignFindOne.mockReturnValue({
        sort: () => ({
          select: () => ({
            lean: () => ({
              exec: async () => null,
            }),
          }),
        }),
      });
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        text: async () => '{"events_received":1}',
      });
      const service = await buildService();
      await (
        service as unknown as {
          executeSendEventForCustomerAsync: (input: {
            customerId: string;
            eventName: 'Purchase';
            eventId: string;
            purchaseValue: number;
            projectId: string;
          }) => Promise<void>;
        }
      ).executeSendEventForCustomerAsync({
        customerId: 'cust-1',
        eventName: 'Purchase',
        eventId: 'crm:Purchase:cust-1:dp-1',
        purchaseValue: 120000000,
        projectId: 'proj-1',
      });
      expect(global.fetch).toHaveBeenCalled();
      const [, init] = (global.fetch as jest.Mock).mock.calls[0] as [
        string,
        { body: string },
      ];
      const body = JSON.parse(init.body) as {
        data: Array<{
          event_name: string;
          custom_data: { currency: string; value: number };
        }>;
      };
      expect(body.data[0].event_name).toBe('Purchase');
      expect(body.data[0].custom_data.currency).toBe('COP');
      expect(body.data[0].custom_data.value).toBe(120000000);
    });

    it('skips Purchase when value is missing', async () => {
      mockCustomerFindById.mockReturnValue({
        exec: async () => ({
          _id: 'cust-1',
          email: 'a@b.com',
          phone: '573001112233',
          name: 'Ana',
          lastName: '',
          metaLeadgenId: '',
          metaCtwaClid: '',
          metaFbclid: '',
        }),
      });
      mockCampaignFindOne.mockReturnValue({
        sort: () => ({
          select: () => ({
            lean: () => ({
              exec: async () => null,
            }),
          }),
        }),
      });
      const service = await buildService();
      await (
        service as unknown as {
          executeSendEventForCustomerAsync: (input: {
            customerId: string;
            eventName: 'Purchase';
            eventId: string;
          }) => Promise<void>;
        }
      ).executeSendEventForCustomerAsync({
        customerId: 'cust-1',
        eventName: 'Purchase',
        eventId: 'crm:Purchase:cust-1:dp-1',
      });
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});
