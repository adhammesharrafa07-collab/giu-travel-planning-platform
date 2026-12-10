import { InternalServerErrorException } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryService } from './cloudinary.service.js';

vi.mock('cloudinary', () => ({
  v2: {
    config: vi.fn(),
    uploader: {
      upload_stream: vi.fn(),
      destroy: vi.fn(),
    },
  },
}));

const uploader = cloudinary.uploader as unknown as {
  upload_stream: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
};

describe('CloudinaryService', () => {
  let service: CloudinaryService;

  beforeEach(() => {
    vi.clearAllMocks();
    uploader.upload_stream.mockImplementation((_options, callback) => ({
      end: (buffer: Buffer) => callback(null, {
        secure_url: `https://images.example/${buffer.length}`,
        public_id: 'travel/photo-1',
      }),
    }));
    uploader.destroy.mockResolvedValue({ result: 'ok' });
    service = new CloudinaryService();
  });

  it('configures secure provider access from the environment', () => {
    expect(cloudinary.config).toHaveBeenCalledWith(expect.objectContaining({ secure: true }));
  });

  it('uploads the image buffer to the requested folder and returns its public reference', async () => {
    const buffer = Buffer.from('image bytes');

    await expect(service.uploadImage({ buffer }, 'travel/posts')).resolves.toEqual({
      imageUrl: 'https://images.example/11',
      publicId: 'travel/photo-1',
    });
    expect(uploader.upload_stream).toHaveBeenCalledWith(
      { folder: 'travel/posts', resource_type: 'image' },
      expect.any(Function),
    );
  });

  it('uses the default folder when none is supplied', async () => {
    await service.uploadImage({ buffer: Buffer.from('x') });

    expect(uploader.upload_stream).toHaveBeenCalledWith(
      { folder: 'travel-planning', resource_type: 'image' },
      expect.any(Function),
    );
  });

  it('converts a provider upload error to a stable application error', async () => {
    uploader.upload_stream.mockImplementation((_options, callback) => ({
      end: () => callback(new Error('provider unavailable')),
    }));

    await expect(service.uploadImage({ buffer: Buffer.from('x') })).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('rejects a successful callback that contains no uploaded image', async () => {
    uploader.upload_stream.mockImplementation((_options, callback) => ({ end: () => callback(null, undefined) }));

    await expect(service.uploadImage({ buffer: Buffer.from('x') })).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('accepts successful and already-absent image deletions', async () => {
    uploader.destroy.mockResolvedValueOnce({ result: 'ok' }).mockResolvedValueOnce({ result: 'not found' });

    await expect(service.deleteImage('travel/photo-1')).resolves.toBeUndefined();
    await expect(service.deleteImage('travel/already-removed')).resolves.toBeUndefined();
    expect(uploader.destroy).toHaveBeenCalledTimes(2);
  });

  it('converts failed image deletion to a stable application error', async () => {
    uploader.destroy.mockResolvedValue({ result: 'error' });

    await expect(service.deleteImage('travel/photo-1')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });
});
