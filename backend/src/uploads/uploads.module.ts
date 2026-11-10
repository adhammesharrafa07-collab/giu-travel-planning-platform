import { Module } from '@nestjs/common';
import { CloudinaryModule } from '../cloudinary/cloudinary.module.js';
import { UploadsService } from './uploads.service.js';

@Module({
  imports: [CloudinaryModule],
  providers: [UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}
