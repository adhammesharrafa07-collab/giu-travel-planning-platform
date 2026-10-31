
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { PostsService } from './posts.service.js';
import { CreateCommentDto } from './dto/create-comment.dto.js';
import { UpdateCommentDto } from './dto/update-comment.dto.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';

@ApiTags('Comments')
@Controller()
export class CommentsController {
  constructor(private readonly postsService: PostsService) {}

  @Get('posts/:id/comments')
  findComments(
    @Param('id') postId: string,
    @Query() pagination: PaginationDto,
  ) {
    return this.postsService.findComments(postId, pagination);
  }

  @Post('posts/:id/comments')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  createComment(
    @Param('id') postId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCommentDto,
  ) {
    return this.postsService.createComment(
      postId,
      user.sub,
      dto.content,
    );
  }

  @Patch('comments/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  updateComment(
    @Param('id') commentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCommentDto,
  ) {
    return this.postsService.updateComment(
      commentId,
      user.sub,
      dto.content,
    );
  }

  @Delete('comments/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  removeComment(
    @Param('id') commentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.postsService.removeComment(commentId, user.sub);
  }
}
