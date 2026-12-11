
import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { PipelineStage } from 'mongoose';

import { Post, PostStatus } from './schemas/post.schema.js';
import { Comment } from './schemas/comment.schema.js';
import { Like } from './schemas/like.schema.js';
import { User, UserStatus } from '../users/schemas/user.schema.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { UploadsService } from '../uploads/uploads.service.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';

export interface CreatePostInput {
  title: string;
  content: string;
  tags?: string[];
  status?: PostStatus;
  itineraryId?: string;
}

export interface UpdatePostInput {
  title?: string;
  content?: string;
  tags?: string[];
  status?: PostStatus;
  itineraryId?: string | null;
}
interface UploadedImageFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

@Injectable()
export class PostsService {
  constructor(
    @InjectModel(Post.name)
    private readonly postModel: Model<Post>,

    @InjectModel(Comment.name)
    private readonly commentModel: Model<Comment>,

    @InjectModel(Like.name)
    private readonly likeModel: Model<Like>,

    @InjectModel(User.name)
    private readonly userModel: Model<User>,

    private readonly uploadsService: UploadsService,
  ) {}

  private async withEngagementCounts<T extends { _id: Types.ObjectId }>(items: T[]) {
    if (!items.length) return items.map((item) => Object.assign(item, { likeCount: 0, commentCount: 0 }));
    const ids = items.map((item) => item._id);
    const [likes, comments] = await Promise.all([
      this.likeModel.aggregate([
        { $match: { postId: { $in: ids } } },
        { $group: { _id: '$postId', count: { $sum: 1 } } },
      ]).exec(),
      this.commentModel.aggregate([
        { $match: { postId: { $in: ids }, isHidden: false } },
        { $group: { _id: '$postId', count: { $sum: 1 } } },
      ]).exec(),
    ]);
    const likeCounts = new Map(likes.map((row: { _id: Types.ObjectId; count: number }) => [String(row._id), row.count]));
    const commentCounts = new Map(comments.map((row: { _id: Types.ObjectId; count: number }) => [String(row._id), row.count]));
    return items.map((item) => {
      const plain = typeof (item as any).toObject === 'function' ? (item as any).toObject() : item;
      return Object.assign(plain, {
        likeCount: likeCounts.get(String(item._id)) ?? 0,
        commentCount: commentCounts.get(String(item._id)) ?? 0,
      });
    });
  }

  private async requirePublicItinerary(id: string, authorId: string) {
    this.validateObjectId(id, 'itinerary');
    const itinerary = await this.userModel.db.collection('itineraries').findOne({
      _id: new Types.ObjectId(id), visibility: 'public', isHidden: { $ne: true },
    }, { projection: { ownerId: 1 } });
    if (!itinerary) throw new BadRequestException('Only a public itinerary may be attached');
    if (String(itinerary.ownerId) !== authorId) throw new ForbiddenException('Only the itinerary owner may attach it');
    return new Types.ObjectId(id);
  }
  async create(authorId: string, input: CreatePostInput): Promise<Post> {
    this.validateObjectId(authorId, 'author');

    if (!input.title?.trim() || !input.content?.trim()) {
      throw new BadRequestException(
        'Post title and content are required.',
      );
    }

    const status = input.status ?? PostStatus.DRAFT;

    if (!Object.values(PostStatus).includes(status)) {
      throw new BadRequestException('Invalid post status.');
    }

    const post = new this.postModel({
      authorId: new Types.ObjectId(authorId),
      title: input.title.trim(),
      content: input.content.trim(),
      tags: input.tags ?? [],
      status,
      images: [],
      isHidden: false,
      itineraryId: input.itineraryId ? await this.requirePublicItinerary(input.itineraryId, authorId) : null,

    });

    return post.save();
  }

  async findAll(
    pagination: PaginationDto,
    tag?: string,
    keyword?: string,
    sort?: 'newest' | 'popular',
  ) {
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));

    const filter: Record<string, unknown> = {
      status: PostStatus.PUBLISHED,
      isHidden: false,

    };

    if (tag?.trim()) {
      filter.tags = tag.trim().toLowerCase();
    }

    const normalizedKeyword = keyword?.trim();
    const sortByPopularity = sort === 'popular' || (sort === undefined && Boolean(normalizedKeyword));
    if (normalizedKeyword) {
      const escapedKeyword = normalizedKeyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const keywordRegex = new RegExp(escapedKeyword, 'i');
      const matchingAuthors = await this.userModel
        .find({ status: { $in: [UserStatus.ACTIVE, UserStatus.SUSPENDED] }, name: keywordRegex })
        .select('_id')
        .lean()
        .exec();
      filter.$or = [
        { title: keywordRegex },
        { tags: keywordRegex },
        { authorId: { $in: matchingAuthors.map((author) => author._id) } },
      ];

    }

    if (normalizedKeyword || sortByPopularity) {
      const pipeline: PipelineStage[] = [
        { $match: filter },
        { $lookup: { from: this.likeModel.collection.name, localField: '_id', foreignField: 'postId', as: '_likes' } },
        { $lookup: {
          from: this.commentModel.collection.name,
          let: { postId: '$_id' },
          pipeline: [{ $match: { isHidden: false, $expr: { $eq: ['$postId', '$$postId'] } } }],
          as: '_comments',
        } },
        { $addFields: {
          likeCount: { $size: '$_likes' },
          commentCount: { $size: '$_comments' },
          interactionScore: { $add: [{ $size: '$_likes' }, { $size: '$_comments' }] },
          excerpt: { $substrCP: ['$content', 0, 200] },
        } },
        { $sort: sortByPopularity ? { interactionScore: -1, createdAt: -1 } : { createdAt: -1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        { $project: { _likes: 0, _comments: 0, content: 0 } },
      ];
      const itemsPromise = this.postModel.aggregate(pipeline).exec().then((rows) =>
        this.postModel.populate(rows, [
          { path: 'authorId', select: 'name role' },
          { path: 'itineraryId', select: 'title countryCode startDate visibility', match: { visibility: 'public', isHidden: { $ne: true } } },
        ]),
      );
      const [items, total] = await Promise.all([
        itemsPromise,
        this.postModel.countDocuments(filter).exec(),
      ]);
      return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
    }

    const [items, total] = await Promise.all([
      this.postModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),

      this.postModel.countDocuments(filter).exec(),
    ]);
    const itemsWithCounts = await this.withEngagementCounts(await this.postModel.populate(items, [
      { path: 'authorId', select: 'name role' },
      { path: 'itineraryId', select: 'title countryCode startDate visibility', match: { visibility: 'public', isHidden: { $ne: true } } },
    ]));

    return {
      items: itemsWithCounts,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findPostsByTag(tag: string, pagination: PaginationDto) {
    if (!tag?.trim()) {
      throw new BadRequestException('Tag is required.');
    }

    return this.findAll(pagination, tag.trim().toLowerCase());
  }

  async findAuthorProfile(
    authorId: string,
    pagination: PaginationDto,
  ) {
    this.validateObjectId(authorId, 'author');

    const author = await this.userModel
      .findOne({
        _id: new Types.ObjectId(authorId),
        status: { $in: [UserStatus.ACTIVE, UserStatus.SUSPENDED] },
      })
      .select('name role createdAt')
      .lean()
      .exec();

    if (!author) {
      throw new NotFoundException('Author not found.');
    }

    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));

    const filter = {
      authorId: new Types.ObjectId(authorId),
      status: PostStatus.PUBLISHED,
      isHidden: false,

    };

    const [items, total] = await Promise.all([
      this.postModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),

      this.postModel.countDocuments(filter).exec(),
    ]);
    const itemsWithCounts = await this.withEngagementCounts(await this.postModel.populate(items, [
      { path: 'authorId', select: 'name role' },
      { path: 'itineraryId', select: 'title countryCode startDate visibility', match: { visibility: 'public', isHidden: { $ne: true } } },
    ]));
    const publicItineraries = await this.postModel.db.collection('itineraries').find({
      ownerId: new Types.ObjectId(authorId), visibility: 'public', isHidden: { $ne: true },
    }, { projection: { title: 1, countryCode: 1, countryCodes: 1, startDate: 1, days: 1, updatedAt: 1 } }).sort({ updatedAt: -1 }).toArray();

    return {
      author,
      publicItineraries,
      posts: {
        items: itemsWithCounts,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  }

  async findMine(authorId: string, pagination: PaginationDto) {
    this.validateObjectId(authorId, 'author');

    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));

    const filter = {
      authorId: new Types.ObjectId(authorId),
    };

    const [items, total] = await Promise.all([
      this.postModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),

      this.postModel.countDocuments(filter).exec(),
    ]);
    const itemsWithCounts = await this.withEngagementCounts(items);

    return {
      items: itemsWithCounts,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: string, user?: AuthenticatedUser): Promise<Post & { likeCount: number; commentCount: number }> {
    this.validateObjectId(id, 'post');

    const post = await this.postModel
      .findById(id)
      .populate('authorId', 'name role')
      .populate({ path: 'itineraryId', select: 'title countryCode startDate visibility', match: { visibility: 'public', isHidden: { $ne: true } } })
      .exec();

    if (!post) {
      throw new NotFoundException('Post not found.');
    }

    const authorIdStr = String((post.authorId as any)?._id ?? post.authorId);
    const isAuthor = Boolean(user && authorIdStr === user.sub);
    const isAdmin = Boolean(user && user.role === 'admin');

    if (post.status !== PostStatus.PUBLISHED && !isAuthor && !isAdmin) {
      throw new NotFoundException('Post not found.');
    }

    if (post.isHidden && !isAuthor && !isAdmin) {
      throw new NotFoundException('Post not found.');
    }

    return (await this.withEngagementCounts([post]))[0]!;
  }

  async update(
    id: string,
    authorId: string,
    input: UpdatePostInput,
  ): Promise<Post> {
    this.validateObjectId(id, 'post');
    this.validateObjectId(authorId, 'author');

    const post = await this.postModel.findById(id).exec();

    if (!post) {
      throw new NotFoundException('Post not found.');
    }

    if (post.authorId.toString() !== authorId) {
      throw new ForbiddenException(
        'You can only edit your own posts.',
      );
    }

    if (input.title !== undefined && !input.title.trim()) {
      throw new BadRequestException('Post title cannot be empty.');
    }

    if (input.content !== undefined && !input.content.trim()) {
      throw new BadRequestException('Post content cannot be empty.');
    }

    if (
      input.status !== undefined &&
      !Object.values(PostStatus).includes(input.status)
    ) {
      throw new BadRequestException('Invalid post status.');
    }

    if (input.title !== undefined) {
      post.title = input.title.trim();
    }

    if (input.content !== undefined) {
      post.content = input.content.trim();
    }

    if (input.tags !== undefined) {
      post.tags = input.tags;
    }

    if (input.status !== undefined) {
      post.status = input.status;
    }

    if (input.itineraryId !== undefined) {
      post.itineraryId = input.itineraryId === null ? null : await this.requirePublicItinerary(input.itineraryId, authorId);
    }

    return post.save();
  }

  async remove(
    id: string,
    authorId: string,
  ): Promise<{ message: string }> {
    this.validateObjectId(id, 'post');
    this.validateObjectId(authorId, 'author');

    const post = await this.postModel.findById(id).exec();

    if (!post) {
      throw new NotFoundException('Post not found.');
    }

    if (post.authorId.toString() !== authorId) {
      throw new ForbiddenException(
        'You can only delete your own posts.',
      );
    }

    await Promise.all([
      this.commentModel.deleteMany({ postId: post._id }).exec(),
      this.likeModel.deleteMany({ postId: post._id }).exec(),
    ]);

    // Delete associated Cloudinary images when the post is deleted.
    for (const image of post.images) {
      if (image.publicId) {
        await this.uploadsService.deleteImage(image.publicId);
      }
    }

    await post.deleteOne();

    return { message: 'Post deleted successfully.' };
  }

  async addPostImage(
    postId: string,
    authorId: string,
    file?: UploadedImageFile,
  ) {
    this.validateObjectId(postId, 'post');
    this.validateObjectId(authorId, 'author');

    if (!file) {
      throw new BadRequestException('An image file is required.');
    }

    if (
      !['image/jpeg', 'image/png'].includes(
        file.mimetype,
      )
    ) {
      throw new BadRequestException(
        'Only JPEG and PNG images are allowed.',
      );
    }

    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException(
        'Image size must not exceed 5 MB.',
      );
    }
    const post = await this.postModel.findById(postId).exec();

    if (!post) {
      throw new NotFoundException('Post not found.');
    }

    if (post.authorId.toString() !== authorId) {
      throw new ForbiddenException(
        'You can only add images to your own posts.',
      );
    }

    if (post.images.length >= 5) {
      throw new BadRequestException('A post can have at most 5 images.');
    }

    const uploadedImage = await this.uploadsService.saveImage(file);

    try {
      post.images.push(uploadedImage);
      await post.save();
    } catch (error) {
      await this.uploadsService.deleteImage(
        uploadedImage.publicId,
      );
      throw error;
    }

    return {
      message: 'Image uploaded successfully.',
      image: post.images[post.images.length - 1],
      post,
    };
  }

  async removePostImage(
    postId: string,
    authorId: string,
    imageId: string,
  ) {
    this.validateObjectId(postId, 'post');
    this.validateObjectId(authorId, 'author');
    this.validateObjectId(imageId, 'image');

    const post = await this.postModel.findById(postId).exec();

    if (!post) {
      throw new NotFoundException('Post not found.');
    }

    if (post.authorId.toString() !== authorId) {
      throw new ForbiddenException(
        'You can only remove images from your own posts.',
      );
    }

    const imageIndex = post.images.findIndex(
      (image) => image._id?.toString() === imageId,
    );

    if (imageIndex === -1) {
      throw new NotFoundException(
        'Image not found on this post.',
      );
    }

    // Remove from the database only after Cloudinary deletion succeeds.
    const publicId = post.images[imageIndex]?.publicId;
    if (publicId) await this.uploadsService.deleteImage(publicId);

    post.images.splice(imageIndex, 1);
    await post.save();

    return {
      message: 'Image removed successfully.',
      post,
    };
  }

  async findComments(postId: string, pagination: PaginationDto) {
    this.validateObjectId(postId, 'post');

    await this.findOne(postId);

    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));

    const filter = {
      postId: new Types.ObjectId(postId),
      isHidden: false,

    };

    const [items, total] = await Promise.all([
      this.commentModel
        .find(filter)
        .populate('authorId', 'name role')
        .sort({ createdAt: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),

      this.commentModel.countDocuments(filter).exec(),
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async createComment(
    postId: string,
    authorId: string,
    content: string,
  ): Promise<Comment> {
    this.validateObjectId(postId, 'post');
    this.validateObjectId(authorId, 'author');

    await this.findOne(postId);

    if (!content?.trim()) {
      throw new BadRequestException('Comment content is required.');
    }

    const comment = new this.commentModel({
      postId: new Types.ObjectId(postId),
      authorId: new Types.ObjectId(authorId),
      content: content.trim(),
      isHidden: false,

    });

    return comment.save();
  }

  async updateComment(
    commentId: string,
    authorId: string,
    content: string,
  ): Promise<Comment> {
    this.validateObjectId(commentId, 'comment');
    this.validateObjectId(authorId, 'author');

    if (!content?.trim()) {
      throw new BadRequestException(
        'Comment content cannot be empty.',
      );
    }

    const comment = await this.commentModel
      .findById(new Types.ObjectId(commentId))
      .exec();

    if (!comment || comment.isHidden) {
      throw new NotFoundException('Comment not found.');
    }

    if (comment.authorId.toString() !== authorId) {
      throw new ForbiddenException(
        'You can only edit your own comments.',
      );
    }

    await this.findOne(comment.postId.toString());

    comment.content = content.trim();

    return comment.save();
  }

  async removeComment(
    commentId: string,
    authorId: string,
  ): Promise<{ message: string }> {
    this.validateObjectId(commentId, 'comment');
    this.validateObjectId(authorId, 'author');

    const comment = await this.commentModel
      .findById(commentId)
      .exec();

    if (!comment || comment.isHidden) {
      throw new NotFoundException('Comment not found.');
    }

    if (comment.authorId.toString() !== authorId) {
      throw new ForbiddenException(
        'You can only delete your own comments.',
      );
    }

    await comment.deleteOne();

    return { message: 'Comment deleted successfully.' };
  }

  async hasLiked(postId: string, userId: string): Promise<{ liked: boolean }> {
    this.validateObjectId(postId, 'post');
    this.validateObjectId(userId, 'user');
    await this.findOne(postId);
    const like = await this.likeModel
      .findOne({
        postId: new Types.ObjectId(postId),
        userId: new Types.ObjectId(userId),
      })
      .lean()
      .exec();
    return { liked: Boolean(like) };
  }

  async likePost(
    postId: string,
    userId: string,
  ): Promise<{ message: string }> {
    this.validateObjectId(userId, 'user');

    await this.findOne(postId);

    const existingLike = await this.likeModel
      .findOne({
        postId: new Types.ObjectId(postId),
        userId: new Types.ObjectId(userId),
      })
      .exec();

    if (existingLike) {
      return { message: 'You have already liked this post.' };
    }

    try {
      await this.likeModel.create({
        postId: new Types.ObjectId(postId),
        userId: new Types.ObjectId(userId),
      });
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      ) {
        return { message: 'You have already liked this post.' };
      }

      throw error;
    }

    return { message: 'Post liked successfully.' };
  }

  async unlikePost(
    postId: string,
    userId: string,
  ): Promise<{ message: string }> {
    this.validateObjectId(postId, 'post');
    this.validateObjectId(userId, 'user');

    await this.findOne(postId);

    await this.likeModel
      .deleteOne({
        postId: new Types.ObjectId(postId),
        userId: new Types.ObjectId(userId),
      })
      .exec();

    return { message: 'Like removed successfully.' };
  }

  async moderateContent(
    type: string,
    id: string,
    action: 'hide' | 'restore' | 'delete',
  ): Promise<{ authorId: string }> {
    this.validateObjectId(id, 'content');
    const normalizedType = type.toLowerCase();

    if (normalizedType === 'post') {
      const post = await this.postModel.findById(id).exec();
      if (!post) {
        throw new NotFoundException('Post not found.');
      }

      const authorId = post.authorId.toString();

      if (action === 'delete') {
        await Promise.all([
          this.commentModel.deleteMany({ postId: post._id }).exec(),
          this.likeModel.deleteMany({ postId: post._id }).exec(),
        ]);

        for (const image of post.images) {
          if (image.publicId) {
            await this.uploadsService.deleteImage(image.publicId);
          }
        }

        await post.deleteOne();
      } else {
        post.isHidden = action === 'hide';
        await post.save();
      }

      return { authorId };
    }

    if (normalizedType === 'comment') {
      const comment = await this.commentModel.findById(id).exec();
      if (!comment) {
        throw new NotFoundException('Comment not found.');
      }

      const authorId = comment.authorId.toString();

      if (action === 'delete') {
        await comment.deleteOne();
      } else {
        comment.isHidden = action === 'hide';
        await comment.save();
      }

      return { authorId };
    }

    if (normalizedType === 'review') {
      const review = await this.userModel.db.collection('reviews').findOne({ _id: new Types.ObjectId(id) });
      if (!review) {
        throw new NotFoundException('Review not found.');
      }

      const authorId = String(review.authorId);

      if (action === 'delete') {
        await this.userModel.db.collection('reviews').deleteOne({ _id: new Types.ObjectId(id) });
      } else {
        await this.userModel.db.collection('reviews').updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { isHidden: action === 'hide' } },
        );
      }

      return { authorId };
    }

    if (normalizedType === 'itinerary') {
      const itinerary = await this.userModel.db.collection('itineraries').findOne({ _id: new Types.ObjectId(id) });
      if (!itinerary) {
        throw new NotFoundException('Itinerary not found.');
      }

      const authorId = String(itinerary.ownerId ?? itinerary.owner ?? itinerary.userId);

      if (action === 'delete') {
        await this.userModel.db.collection('itineraries').deleteOne({ _id: new Types.ObjectId(id) });
      } else {
        await this.userModel.db.collection('itineraries').updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { isHidden: action === 'hide' } },
        );
      }

      return { authorId };
    }

    throw new BadRequestException(
      'Content type must be post, comment, review, or itinerary.',
    );
  }

  private validateObjectId(id: string, label: string): void {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${label} ID.`);
    }
  }
}
