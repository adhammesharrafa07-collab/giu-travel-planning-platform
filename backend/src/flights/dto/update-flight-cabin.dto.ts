
import { PartialType } from '@nestjs/swagger';
import { CreateFlightCabinDto } from './create-flight-cabin.dto.js';

export class UpdateFlightCabinDto extends PartialType(
  CreateFlightCabinDto,
) {}
