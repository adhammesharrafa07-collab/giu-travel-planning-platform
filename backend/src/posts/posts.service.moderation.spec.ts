import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PostsService } from './posts.service.js';
import { PostStatus } from './schemas/post.schema.js';
import { UserRole } from '../users/schemas/user.schema.js';

describe('PostsService Moderation & Visibility', () => {
  let service: PostsService;
  let postModel: any;
  let commentModel: any;
  let likeModel: any;
  let userModel: any;
  let auditLogsService: any;

  const adminId = new Types.ObjectId().toString();
  const authorId = new Types.ObjectId().toString();
  const reviewId = new Types.ObjectId().toString();
  const itineraryId = new Types.ObjectId().toString();

  let fakeReviewsCollection: any;
  let fakeItinerariesCollection: any;

  beforeEach(() => {
    fakeReviewsCollection = {
      findOne: vi.fn(),
      updateOne: vi.fn(),
      deleteOne: vi.fn(),
    };
    fakeItinerariesCollection = {
      findOne: vi.fn(),
      updateOne: vi.fn(),
      deleteOne: vi.fn(),
    };

    postModel = {
      findById: vi.fn(),
    };
    commentModel = {
      findById: vi.fn(),
      aggregate: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue([]),
      }),
    };
    likeModel = {
      aggregate: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue([]),
      }),
    };
    userModel = {
      db: {
        collection: vi.fn((name: string) => {
          if (name === 'reviews') return fakeReviewsCollection;
          if (name === 'itineraries') return fakeItinerariesCollection;
          return {};
        }),
      },
    };
    auditLogsService = {
      log: vi.fn().mockResolvedValue(undefined),
    };

    service = new PostsService(
      postModel as any,
      commentModel as any,
      likeModel as any,
      userModel as any,
      auditLogsService as any,
    );
  });

  it('moderates a review by hiding it and returns authorId', async () => {
    fakeReviewsCollection.findOne.mockResolvedValue({
      _id: new Types.ObjectId(reviewId),
      authorId: new Types.ObjectId(authorId),
      comment: 'Nice place',
    });
    fakeReviewsCollection.updateOne.mockResolvedValue({ modifiedCount: 1 });

    const result = await service.moderateContent('review', reviewId, 'hide');

    expect(result).toEqual({ authorId });
    expect(fakeReviewsCollection.updateOne).toHaveBeenCalledWith(
      { _id: new Types.ObjectId(reviewId) },
      { $set: { isHidden: true } },
    );
  });

  it('moderates an itinerary by deleting it and returns authorId', async () => {
    fakeItinerariesCollection.findOne.mockResolvedValue({
      _id: new Types.ObjectId(itineraryId),
      ownerId: new Types.ObjectId(authorId),
      title: 'European Tour',
    });
    fakeItinerariesCollection.deleteOne.mockResolvedValue({ deletedCount: 1 });

    const result = await service.moderateContent(
      'itinerary',
      itineraryId,
      'delete',
    );

    expect(result).toEqual({ authorId });
    expect(fakeItinerariesCollection.deleteOne).toHaveBeenCalledWith({
      _id: new Types.ObjectId(itineraryId),
    });
  });

  it('rejects an unsupported content type', async () => {
    await expect(
      service.moderateContent('unknown' as any, new Types.ObjectId().toString(), 'hide'),
    ).rejects.toThrow(BadRequestException);
  });

  it('allows author and admin to view hidden or draft posts in findOne', async () => {
    const fakePost = {
      _id: new Types.ObjectId(),
      authorId: new Types.ObjectId(authorId),
      status: PostStatus.DRAFT,
      isHidden: false,
    };
    const queryChain: any = {
      populate: vi.fn(),
      exec: vi.fn().mockResolvedValue(fakePost),
    };
    queryChain.populate.mockReturnValue(queryChain);
    postModel.findById.mockReturnValue(queryChain);

    // Author viewing their own draft
    const asAuthor = await service.findOne(fakePost._id.toString(), {
      sub: authorId,
      email: 'author@test.com',
      role: UserRole.TOURIST,
      sid: 'test-session',
    });
    expect(asAuthor).toBe(fakePost);

    // Admin viewing hidden or draft post
    const asAdmin = await service.findOne(fakePost._id.toString(), {
      sub: adminId,
      email: 'admin@test.com',
      role: UserRole.ADMIN,
      sid: 'test-session',
    });
    expect(asAdmin).toBe(fakePost);

    // Other user viewing draft throws NotFoundException
    const otherUserId = new Types.ObjectId().toString();
    await expect(
      service.findOne(fakePost._id.toString(), {
        sub: otherUserId,
        email: 'other@test.com',
        role: UserRole.TOURIST,
        sid: 'test-session',
      }),
    ).rejects.toThrow(NotFoundException);

    // Guest (unauthenticated) viewing draft throws NotFoundException
    await expect(service.findOne(fakePost._id.toString())).rejects.toThrow(
      NotFoundException,
    );
  });
});
