import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';

export interface UploadedImageFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);

@Injectable()
export class UploadsService {
  constructor(
    private readonly cloudinaryService: CloudinaryService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  private get images() {
    return this.connection.collection('uploaded_images');
  }

  async readImage(id: string): Promise<UploadedImageFile> {
    if (!/^server-[a-f0-9-]{36}$/.test(id)) throw new NotFoundException();
    const image = await this.images.findOne({ publicId: id });
    if (!image) throw new NotFoundException();
    const buffer = Buffer.from(image.bytes.buffer);
    return { buffer, size: buffer.length, mimetype: image.mimetype };
  }

  async saveImage(file: UploadedImageFile): Promise<{ imageUrl: string; publicId: string }> {
    if (!file?.buffer?.length || !Number.isFinite(file.size) || file.size <= 0) {
      throw new BadRequestException('An image file is required.');
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Only JPEG and PNG images are allowed.');
    }
    if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
      throw new BadRequestException('Image size must not exceed 5 MB.');
    }
    try {
      const image = sharp(file.buffer, { failOn: 'warning' });
      const { format } = await image.metadata();
      if ('image/' + format !== file.mimetype) throw new Error('MIME mismatch');
      await image.resize(1, 1).toBuffer();
    } catch {
      throw new BadRequestException('The file must contain a valid JPEG or PNG image matching its type.');
    }

    if (process.env.IMAGE_STORAGE === 'server') {
      const publicId = 'server-' + randomUUID();
      const origin = new URL(process.env.PUBLIC_API_URL ?? 'http://localhost:' + (process.env.PORT ?? 3001)).origin;
      await this.images.insertOne({ publicId, bytes: file.buffer, mimetype: file.mimetype });
      return { publicId, imageUrl: origin + '/api/images/' + publicId };
    }
    return this.cloudinaryService.uploadImage(file, 'travel-planning');
  }

  async deleteImage(path: string): Promise<void> {
    if (!path?.trim()) throw new BadRequestException('Image path is required.');
    if (path.startsWith('server-')) {
      await this.images.deleteOne({ publicId: path });
      return;
    }
    await this.cloudinaryService.deleteImage(path.trim());
  }
}
