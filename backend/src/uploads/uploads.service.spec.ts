import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';
import { UploadsService } from './uploads.service.js';

describe('UploadsService', () => {
  let service: UploadsService;
  const cloudinary = {
    uploadImage: vi.fn(),
    deleteImage: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [UploadsService, { provide: CloudinaryService, useValue: cloudinary }],
    }).compile();
    service = module.get(UploadsService);
  });

  it('accepts a supported image and uses the platform upload folder', async () => {
    cloudinary.uploadImage.mockResolvedValue({ imageUrl: 'https://cdn.example/image.webp', publicId: 'image-1' });
    const image = { buffer: Buffer.from('image'), mimetype: 'image/webp', size: 5 };

    await expect(service.saveImage(image)).resolves.toEqual({
      imageUrl: 'https://cdn.example/image.webp', publicId: 'image-1',
    });
    expect(cloudinary.uploadImage).toHaveBeenCalledWith(image, 'travel-planning');
  });

  it.each([
    [undefined, 'An image file is required.'],
    [{ buffer: Buffer.from('image'), mimetype: 'image/gif', size: 5 }, 'Only JPEG, PNG, and WebP images are allowed.'],
    [{ buffer: Buffer.alloc(5 * 1024 * 1024 + 1), mimetype: 'image/png', size: 5 * 1024 * 1024 + 1 }, 'Image size must not exceed 5 MB.'],
  ])('rejects invalid image input', async (image, message) => {
    await expect(service.saveImage(image as never)).rejects.toThrow(message);
    expect(cloudinary.uploadImage).not.toHaveBeenCalled();
  });

  it('requires a Cloudinary public ID when deleting an uploaded image', async () => {
    await expect(service.deleteImage('  ')).rejects.toBeInstanceOf(BadRequestException);
    expect(cloudinary.deleteImage).not.toHaveBeenCalled();
  });
});
