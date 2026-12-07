import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CreateCustomerStepDto } from './dto/create-customer-step.dto';
import { UpdateCustomerStepDto } from './dto/update-customer-step.dto';
import {
  CustomerStep,
  CustomerStepDocument,
} from './schemas/customer-step.schema';
import { CustomerStepResponse } from './types/customer-step-response.type';
import type { MetaCapiStepEvent } from './types/meta-capi-step-event.type';

/**
 * Handles CRM customer step catalog management.
 */
@Injectable()
export class CustomerStepsService {
  constructor(
    @InjectModel(CustomerStep.name)
    private readonly customerStepModel: Model<CustomerStepDocument>,
  ) {}

  async listCustomerSteps(): Promise<CustomerStepResponse[]> {
    const rows = await this.customerStepModel
      .find()
      .sort({ order: 1, createdAt: 1 })
      .lean()
      .exec();
    return rows.map((row) => this.mapToResponse(row));
  }

  async createCustomerStep(
    dto: CreateCustomerStepDto,
    actorUserId: string,
  ): Promise<CustomerStepResponse> {
    if (dto.metaCapiEvent != null) {
      await this.assertMetaCapiEventAvailable(dto.metaCapiEvent);
    }
    const trimmedGroup =
      dto.group !== undefined && dto.group !== null ? dto.group.trim() : '';
    const created = await new this.customerStepModel({
      name: dto.name.trim(),
      ...(dto.description !== undefined && { description: dto.description.trim() }),
      ...(trimmedGroup !== '' && { group: trimmedGroup }),
      order: dto.order ?? 0,
      ...(dto.color !== undefined && { color: dto.color.trim() }),
      isActive: dto.isActive ?? true,
      isPotentialBuyer: dto.isPotentialBuyer ?? false,
      ...(typeof dto.ventorMineVisibilityDays === 'number' && {
        ventorMineVisibilityDays: dto.ventorMineVisibilityDays,
      }),
      ...(dto.metaCapiEvent != null && { metaCapiEvent: dto.metaCapiEvent }),
      createdBy: actorUserId,
      updatedBy: actorUserId,
    }).save();
    return this.mapToResponse(created.toObject());
  }

  async updateCustomerStep(
    stepId: string,
    dto: UpdateCustomerStepDto,
    actorUserId: string,
  ): Promise<CustomerStepResponse> {
    const step = await this.customerStepModel.findById(stepId).exec();
    if (step === null) {
      throw new NotFoundException(`Customer step ${stepId} was not found`);
    }
    if (dto.name !== undefined) {
      step.name = dto.name.trim();
    }
    if (dto.description !== undefined) {
      const trimmedDescription = dto.description.trim();
      step.description =
        trimmedDescription === '' ? undefined : trimmedDescription;
    }
    if (dto.group !== undefined) {
      if (dto.group === null || dto.group.trim() === '') {
        step.group = undefined;
        step.set('group', undefined);
      } else {
        step.group = dto.group.trim();
      }
    }
    if (dto.order !== undefined) {
      step.order = dto.order;
    }
    if (dto.color !== undefined) {
      const trimmedColor = dto.color.trim();
      step.color = trimmedColor === '' ? undefined : trimmedColor;
    }
    if (dto.isActive !== undefined) {
      step.isActive = dto.isActive;
    }
    if (dto.isPotentialBuyer !== undefined) {
      step.isPotentialBuyer = dto.isPotentialBuyer;
    }
    if (dto.ventorMineVisibilityDays !== undefined) {
      if (dto.ventorMineVisibilityDays === null) {
        step.ventorMineVisibilityDays = undefined;
        step.set('ventorMineVisibilityDays', undefined);
      } else {
        step.ventorMineVisibilityDays = dto.ventorMineVisibilityDays;
      }
    }
    if (dto.metaCapiEvent !== undefined) {
      if (dto.metaCapiEvent === null) {
        step.metaCapiEvent = undefined;
        step.set('metaCapiEvent', undefined);
      } else {
        await this.assertMetaCapiEventAvailable(dto.metaCapiEvent, stepId);
        step.metaCapiEvent = dto.metaCapiEvent;
      }
    }
    step.updatedBy = actorUserId;
    const saved = await step.save();
    return this.mapToResponse(saved.toObject());
  }

  private async assertMetaCapiEventAvailable(
    event: MetaCapiStepEvent,
    excludeStepId?: string,
  ): Promise<void> {
    const filter: {
      metaCapiEvent: MetaCapiStepEvent;
      _id?: { $ne: string };
    } = { metaCapiEvent: event };
    if (excludeStepId !== undefined && excludeStepId.trim() !== '') {
      filter._id = { $ne: excludeStepId };
    }
    const owner = await this.customerStepModel
      .findOne(filter)
      .select({ name: 1 })
      .lean()
      .exec();
    if (owner !== null) {
      throw new ConflictException(
        `Meta event ${event} is already mapped to step "${owner.name}"`,
      );
    }
  }

  private mapToResponse(doc: {
    _id: unknown;
    name: string;
    description?: string;
    group?: string;
    order: number;
    color?: string;
    isActive: boolean;
    isPotentialBuyer?: boolean;
    ventorMineVisibilityDays?: number;
    metaCapiEvent?: MetaCapiStepEvent;
    createdAt?: Date | string;
    updatedAt?: Date | string;
  }): CustomerStepResponse {
    const createdAt = doc.createdAt ?? new Date();
    const updatedAt = doc.updatedAt ?? createdAt;
    return {
      id: String(doc._id),
      name: doc.name,
      ...(doc.description !== undefined && { description: doc.description }),
      ...(doc.group !== undefined && doc.group !== '' && { group: doc.group }),
      order: doc.order,
      ...(doc.color !== undefined && { color: doc.color }),
      isActive: doc.isActive,
      isPotentialBuyer: doc.isPotentialBuyer ?? false,
      ...(doc.ventorMineVisibilityDays !== undefined && {
        ventorMineVisibilityDays: doc.ventorMineVisibilityDays,
      }),
      ...(doc.metaCapiEvent !== undefined && {
        metaCapiEvent: doc.metaCapiEvent,
      }),
      createdAt:
        createdAt instanceof Date
          ? createdAt.toISOString()
          : new Date(createdAt).toISOString(),
      updatedAt:
        updatedAt instanceof Date
          ? updatedAt.toISOString()
          : new Date(updatedAt).toISOString(),
    };
  }
}
