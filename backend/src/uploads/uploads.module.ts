import { ImagesController } from './images.controller.js';
import { Module } from '@nestjs/common';
import { CloudinaryModule } from '../cloudinary/cloudinary.module.js';
import { UploadsService } from './uploads.service.js';

@Module({
  imports: [CloudinaryModule],
  controllers: [ImagesController],
  providers: [UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}
