import { Controller, Get, Param, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiProduces } from '@nestjs/swagger';
import { UploadsService } from './uploads.service.js';

@Controller('images')
export class ImagesController {
  constructor(private readonly uploads: UploadsService) {}

  @Get(':id')
  @ApiOperation({ summary: 'GEN-08: retrieve a server-hosted image by opaque ID' })
  @ApiProduces('image/jpeg', 'image/png')
  async image(@Param('id') id: string) {
    const file = await this.uploads.readImage(id);
    return new StreamableFile(file.buffer, { type: file.mimetype });
  }
}
