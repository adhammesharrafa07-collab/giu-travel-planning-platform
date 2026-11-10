import { BadRequestException, Injectable } from '@nestjs/common';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';

export interface UploadedImageFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

@Injectable()
export class UploadsService {
  constructor(private readonly cloudinaryService: CloudinaryService) {}

  async saveImage(file: UploadedImageFile): Promise<{ imageUrl: string; publicId: string }> {
    if (!file?.buffer?.length || !Number.isFinite(file.size) || file.size <= 0) {
      throw new BadRequestException('An image file is required.');
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Only JPEG, PNG, and WebP images are allowed.');
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new BadRequestException('Image size must not exceed 5 MB.');
    }
    return this.cloudinaryService.uploadImage(file, 'travel-planning');
  }

  async deleteImage(path: string): Promise<void> {
    if (!path?.trim()) throw new BadRequestException('Image path is required.');
    await this.cloudinaryService.deleteImage(path.trim());
  }
}
