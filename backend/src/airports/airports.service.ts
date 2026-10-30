
import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Airport,
  AirportDocument,
} from './schemas/airport.schema.js';

@Injectable()
export class AirportsService {
  constructor(
    @InjectModel(Airport.name)
    private readonly airportModel: Model<AirportDocument>,
  ) {}

  async findAll(): Promise<AirportDocument[]> {
    return this.airportModel
      .find()
      .sort({ name: 1 })
      .exec();
  }

  async findById(id: string): Promise<AirportDocument> {
    if (!/^[a-fA-F0-9]{24}$/.test(id)) {
      throw new NotFoundException('Airport not found');
    }

    const airport = await this.airportModel
      .findById(id)
      .exec();

    if (!airport) {
      throw new NotFoundException('Airport not found');
    }

    return airport;
  }
}
