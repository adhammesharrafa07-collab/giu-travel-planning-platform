
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Airline,
  AirlineDocument,
} from './schemas/airline.schema.js';
import { CreateAirlineDto } from './dto/create-airline.dto.js';
import { UpdateAirlineDto } from './dto/update-airline.dto.js';
import { UsersService } from '../users/users.service.js';
import { UpdateBaggagePolicyDto } from './dto/update-baggage-policy.dto.js';
import { UpdateCancellationPolicyDto } from './dto/update-cancellation-policy.dto.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { UploadsService } from '../uploads/uploads.service.js';
import type { UploadedImageFile } from '../uploads/uploads.service.js';
import { PLATFORM_CURRENCY } from '../common/currency.js';

@Injectable()
export class AirlinesService {
  constructor(
    @InjectModel(Airline.name)
    private readonly airlineModel: Model<AirlineDocument>,
    private readonly usersService: UsersService,
    private readonly auditLogsService: AuditLogsService,
    private readonly uploads: UploadsService,
  ) {}

  async create(dto: CreateAirlineDto, actorId: string): Promise<AirlineDocument> {
    const existing = await this.airlineModel
      .findOne({ code: dto.code.toUpperCase() })
      .exec();

    if (existing) {
      throw new ConflictException('Airline code already exists');
    }

    const airline = await this.airlineModel.create(
      Object.assign({}, dto, { code: dto.code.toUpperCase() }),
    );
    await this.auditLogsService.log({
      actorId,
      action: 'airline.created',
      targetType: 'airline',
      targetId: String(airline._id),
    });
    return airline;
  }

  async findById(id: string): Promise<AirlineDocument> {
    if (!/^[a-fA-F0-9]{24}$/.test(id)) {
      throw new NotFoundException('Airline not found');
    }

    const airline = await this.airlineModel.findById(id).exec();

    if (!airline) {
      throw new NotFoundException('Airline not found');
    }

    return airline;
  }

  async assertProviderActive(id: string): Promise<void> {
    const airline = await this.findById(id);
    if (airline.isActive === false) {
      throw new NotFoundException('Airline is not available for booking');
    }
  }

  async assertCanManageAirline(
    airlineId: string,
    userId: string,
    role: string,
  ): Promise<void> {
    const airline = await this.findById(airlineId);

    if (role === 'admin') {
      return;
    }

    if (role !== 'airline_moderator') {
      throw new ForbiddenException('Insufficient permissions');
    }

    const user = await this.usersService.findById(userId);

    if (
      !user ||
      !user.assignedAirline ||
      user.assignedAirline.toString() !== airline._id.toString()
    ) {
      throw new ForbiddenException(
        'You can only manage your assigned airline',
      );
    }
  }

  async update(
    id: string,
    dto: UpdateAirlineDto,
    actorId: string,
  ): Promise<AirlineDocument> {
    if (!Object.keys(dto).length) {
      throw new BadRequestException('At least one airline field must be provided');
    }
    const airline = await this.findById(id);

    if (dto.code) {
      const code = dto.code.toUpperCase();
      const existing = await this.airlineModel
        .findOne({ code, _id: { $ne: airline._id } })
        .exec();

      if (existing) {
        throw new ConflictException('Airline code already exists');
      }

      dto.code = code;
    }

    Object.assign(airline, dto);
    const updated = await airline.save();
    await this.auditLogsService.log({
      actorId,
      action: 'airline.updated',
      targetType: 'airline',
      targetId: id,
      details: { fields: Object.keys(dto) },
    });
    return updated;
  }

  async updateBaggagePolicy(
  id: string,
  dto: UpdateBaggagePolicyDto,
  actorId: string,
): Promise<AirlineDocument> {
  const airline = await this.findById(id);

  airline.baggagePolicy = {
    carryOnAllowanceKg: dto.carryOnAllowanceKg,
    checkedBaggageAllowanceKg: dto.checkedBaggageAllowanceKg,
    extraBaggagePricePerKg: dto.extraBaggagePricePerKg ?? 0,
    extraBagPrice: dto.extraBagPrice,
    maxExtraBagsPerPassenger: dto.maxExtraBagsPerPassenger,
    currency: dto.currency?.toUpperCase() ?? PLATFORM_CURRENCY,
  };

  const updated = await airline.save();
  await this.auditLogsService.log({
    actorId,
    action: 'airline.baggage_policy_updated',
    targetType: 'airline',
    targetId: id,
  });
  return updated;
}

async updateCancellationPolicy(
  id: string,
  dto: UpdateCancellationPolicyDto,
  actorId: string,
): Promise<AirlineDocument> {
  const airline = await this.findById(id);

  airline.cancellationPolicy = {
    rules: dto.rules.map((rule) => ({
      hoursBeforeDeparture: rule.hoursBeforeDeparture,
      refundPercentage: rule.refundPercentage,
    })),
    refundPercentageAfterDeparture:
      dto.refundPercentageAfterDeparture,
  };

  const updated = await airline.save();
  await this.auditLogsService.log({
    actorId,
    action: 'airline.cancellation_policy_updated',
    targetType: 'airline',
    targetId: id,
  });
  return updated;
}

  async removeLogo(id: string, actorId: string, role: string) {
    await this.assertCanManageAirline(id, actorId, role);
    const airline = await this.findById(id);
    const oldPublicId = airline.logoPublicId;
    if (!airline.logo && !oldPublicId) return airline;
    airline.logo = null;
    airline.logoPublicId = null;
    await airline.save();
    if (oldPublicId) await this.uploads.deleteImage(oldPublicId);
    await this.auditLogsService.log({ actorId, action: 'airline.logo_removed', targetType: 'airline', targetId: id });
    return airline;
  }

  async updateLogo(id: string, actorId: string, role: string, file: UploadedImageFile) {
    await this.assertCanManageAirline(id, actorId, role);
    const airline = await this.findById(id);
    const uploaded = await this.uploads.saveImage(file);
    const oldPublicId = airline.logoPublicId;
    airline.logo = uploaded.imageUrl;
    airline.logoPublicId = uploaded.publicId;
    try {
      await airline.save();
    } catch (error) {
      await this.uploads.deleteImage(uploaded.publicId);
      throw error;
    }
    if (oldPublicId) await this.uploads.deleteImage(oldPublicId);
    await this.auditLogsService.log({
      actorId,
      action: 'airline.logo_updated',
      targetType: 'airline',
      targetId: id,
    });
    return airline;
  }}
