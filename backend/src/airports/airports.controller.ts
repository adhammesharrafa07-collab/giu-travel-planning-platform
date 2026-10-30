
import { Controller, Get } from '@nestjs/common';
import {
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AirportsService } from './airports.service.js';

@ApiTags('Airports')
@Controller('airports')
export class AirportsController {
  constructor(
    private readonly airportsService: AirportsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get all airports' })
  @ApiResponse({
    status: 200,
    description: 'Airports retrieved successfully',
  })
  async findAll() {
    return this.airportsService.findAll();
  }
}
