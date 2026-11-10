
import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Post, PostStatus } from './schemas/post.schema.js';
import { Comment } from './schemas/comment.schema.js';
import { Like } from './schemas/like.schema.js';
import { User, UserStatus } from '../users/schemas/user.schema.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';

export interface CreatePostInput {
  title: string;
  content: string;
  tags?: string[];
  status?: PostStatus;
}

export interface UpdatePostInput {
  title?: string;
  content?: string;
  tags?: string[];
  status?: PostStatus;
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

    private readonly cloudinaryService: CloudinaryService,
  ) {}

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
    });

    return post.save();
  }

  async findAll(pagination: PaginationDto, tag?: string) {
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));

    const filter: Record<string, unknown> = {
      status: PostStatus.PUBLISHED,
      isHidden: false,
    };

    if (tag?.trim()) {
      filter.tags = tag.trim().toLowerCase();
    }

    const [items, total] = await Promise.all([
      this.postModel
        .find(filter)
        .populate('authorId', 'name role')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),

      this.postModel.countDocuments(filter).exec(),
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
        status: UserStatus.ACTIVE,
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
        .populate('authorId', 'name role')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),

      this.postModel.countDocuments(filter).exec(),
    ]);

    return {
      author,
      posts: {
        items,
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

  async findOne(id: string): Promise<Post> {
    this.validateObjectId(id, 'post');

    const post = await this.postModel
      .findOne({
        _id: new Types.ObjectId(id),
        status: PostStatus.PUBLISHED,
        isHidden: false,
      })
      .populate('authorId', 'name role')
      .exec();

    if (!post) {
      throw new NotFoundException('Post not found.');
    }

    return post;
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
        await this.cloudinaryService.deleteImage(image.publicId);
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
      !['image/jpeg', 'image/png', 'image/webp'].includes(
        file.mimetype,
      )
    ) {
      throw new BadRequestException(
        'Only JPEG, PNG, and WebP images are allowed.',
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

    const uploadedImage =
      await this.cloudinaryService.uploadImage(file);

    try {
      post.images.push(uploadedImage);
      await post.save();
    } catch (error) {
      await this.cloudinaryService.deleteImage(
        uploadedImage.publicId,
      );
      throw error;
    }

    return {
      message: 'Image uploaded successfully.',
      image: uploadedImage,
      post,
    };
  }

  async removePostImage(
    postId: string,
    authorId: string,
    publicId: string,
  ) {
    this.validateObjectId(postId, 'post');
    this.validateObjectId(authorId, 'author');

    if (!publicId?.trim()) {
      throw new BadRequestException(
        'Image public ID is required.',
      );
    }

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
      (image) => image.publicId === publicId,
    );

    if (imageIndex === -1) {
      throw new NotFoundException(
        'Image not found on this post.',
      );
    }

    // Remove from the database only after Cloudinary deletion succeeds.
    await this.cloudinaryService.deleteImage(publicId);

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
        .sort({ createdAt: -1 })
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
            await this.cloudinaryService.deleteImage(image.publicId);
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

    throw new BadRequestException(
      'Content type must be either post or comment.',
    );
  }

  private validateObjectId(id: string, label: string): void {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${label} ID.`);
    }
  }
}
