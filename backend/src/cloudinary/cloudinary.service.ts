
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';

interface UploadedImageFile {
  buffer: Buffer;
}

@Injectable()
export class CloudinaryService {
  constructor() {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
      secure: true,
    });
  }

  async uploadImage(
    file: UploadedImageFile,
    folder = 'travel-planning',
  ): Promise<{ imageUrl: string; publicId: string }> {
    try {
      const result = await new Promise<any>((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
          {
            folder,
            resource_type: 'image',
          },
          (error, result) => {
            if (error) {
              reject(error);
            } else if (!result) {
              reject(new Error('Cloudinary returned no upload result'));
            } else {
              resolve(result);
            }
          },
        );

        uploadStream.end(file.buffer);
      });

      return {
        imageUrl: result.secure_url,
        publicId: result.public_id,
      };
    } catch {
      throw new InternalServerErrorException('Image upload failed');
    }
  }

  async deleteImage(publicId: string): Promise<void> {
    try {
      const result = await cloudinary.uploader.destroy(publicId);

      if (result.result !== 'ok' && result.result !== 'not found') {
        throw new Error('Cloudinary could not delete the image');
      }
    } catch {
      throw new InternalServerErrorException('Image deletion failed');
    }
  }
}
