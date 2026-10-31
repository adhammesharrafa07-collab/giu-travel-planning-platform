import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { PostsController } from './posts.controller.js';
import { CommentsController } from './comments.controller.js';
import { AuthorsController } from './authors.controller.js';
import { TagsController } from './tags.controller.js';

import { PostsService } from './posts.service.js';

import { Post, PostSchema } from './schemas/post.schema.js';
import { Comment, CommentSchema } from './schemas/comment.schema.js';
import { Like, LikeSchema } from './schemas/like.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';

import { CloudinaryModule } from '../cloudinary/cloudinary.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [
    CloudinaryModule,
    UsersModule,
    AuthModule,
    MongooseModule.forFeature([
      { name: Post.name, schema: PostSchema },
      { name: Comment.name, schema: CommentSchema },
      { name: Like.name, schema: LikeSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [
    PostsController,
    CommentsController,
    AuthorsController,
    TagsController,
  ],
  providers: [PostsService],
  exports: [PostsService],
})
export class PostsModule {}
