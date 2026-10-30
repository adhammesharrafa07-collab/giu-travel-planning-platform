
import {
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

@Injectable()
export class AirlinesService {
  constructor(
    @InjectModel(Airline.name)
    private readonly airlineModel: Model<AirlineDocument>,
    private readonly usersService: UsersService,
  ) {}

  async create(dto: CreateAirlineDto): Promise<AirlineDocument> {
    const existing = await this.airlineModel
      .findOne({ code: dto.code.toUpperCase() })
      .exec();

    if (existing) {
      throw new ConflictException('Airline code already exists');
    }

    return this.airlineModel.create({
      ...dto,
      code: dto.code.toUpperCase(),
    });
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
  ): Promise<AirlineDocument> {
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
    return airline.save();
  }

  async updateBaggagePolicy(
  id: string,
  dto: UpdateBaggagePolicyDto,
): Promise<AirlineDocument> {
  const airline = await this.findById(id);

  airline.baggagePolicy = {
    carryOnAllowanceKg: dto.carryOnAllowanceKg,
    checkedBaggageAllowanceKg: dto.checkedBaggageAllowanceKg,
    extraBaggagePricePerKg: dto.extraBaggagePricePerKg,
    currency: dto.currency?.toUpperCase() ?? 'USD',
  };

  return airline.save();
}

async updateCancellationPolicy(
  id: string,
  dto: UpdateCancellationPolicyDto,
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

  return airline.save();
}
}
