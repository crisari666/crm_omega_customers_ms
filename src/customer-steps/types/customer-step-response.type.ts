import type { MetaCapiStepEvent } from './meta-capi-step-event.type';

export type CustomerStepResponse = {
  id: string;
  name: string;
  description?: string;
  group?: string;
  order: number;
  color?: string;
  isActive: boolean;
  isPotentialBuyer: boolean;
  ventorMineVisibilityDays?: number;
  metaCapiEvent?: MetaCapiStepEvent;
  createdAt: string;
  updatedAt: string;
};
