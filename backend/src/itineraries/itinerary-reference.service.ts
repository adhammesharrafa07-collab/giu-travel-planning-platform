import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { Connection } from 'mongoose';

@Injectable()
export class ItineraryReferenceService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async matchingLocations(pattern: RegExp) {
    const [countries, cities] = await Promise.all([
      this.connection.collection('countries').distinct('code', { name: pattern }),
      this.connection.collection('cities').distinct('cityId', { name: pattern }),
    ]);
    return { countries, cities };
  }

  async country(code: string) {
    const country = await this.connection
      .collection<{
        _id: string;
        code: string;
        name: string;
        currency: string;
      }>('countries')
      .findOne({ code });
    if (!country)
      throw new BadRequestException(
        'Unknown country code. Seed the official reference datasets first.',
      );
    return country;
  }
  async city(cityId: string, countryCode?: string) {
    const city = await this.connection
      .collection<{
        _id: string;
        cityId: string;
        countryCode: string;
        name: string;
      }>('cities')
      .findOne({ cityId });
    if (!city || (countryCode && city.countryCode !== countryCode))
      throw new BadRequestException(
        'City must be an official reference city in the itinerary country.',
      );
    return city;
  }
  async currency(currency: string) {
    if (!(await this.connection.collection('countries').findOne({ currency })))
      throw new BadRequestException(`Unsupported currency: ${currency}`);
    return currency;
  }
  async attraction(attractionId: string | null | undefined, cityId: string) {
    if (attractionId == null) return;
    if (
      !(await this.connection
        .collection('attractions')
        .findOne({ attractionId, cityId }))
    )
      throw new BadRequestException('Attraction must belong to the day city.');
  }
  async airport(cityId: string, airportId?: string) {
    if (airportId && !Types.ObjectId.isValid(airportId))
      throw new BadRequestException('Invalid airport ID');
    const airports = await this.connection
      .collection('airports')
      .find({
        cityId,
        ...(airportId ? { _id: new Types.ObjectId(airportId) } : {}),
      })
      .toArray();
    if (airports.length !== 1)
      throw new BadRequestException(
        `Select a valid airport for ${cityId}; ${airports.length} matching airports found.`,
      );
    return String(airports[0]._id);
  }
}
