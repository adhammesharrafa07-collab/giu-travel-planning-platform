
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post as HttpPost,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

import {
  ApiCookieAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { FileInterceptor } from '@nestjs/platform-express';

import { PostsService } from './posts.service.js';
import { CreatePostDto } from './dto/create-post.dto.js';
import { IsMongoId, ValidateIf } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { UpdatePostDto } from './dto/update-post.dto.js';

import { JwtAuthGuard } from '../common/guards/jwt-auth.guard.js';
import { OptionalJwtAuthGuard } from '../common/guards/optional-jwt-auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/guards/jwt-auth.guard.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';
import { PostsQueryDto } from './dto/posts-query.dto.js';

interface UploadedImageFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

class PostItineraryDto {
  @ApiProperty({ type: String, nullable: true })
  @ValidateIf((_obj, value) => value !== null)
  @IsMongoId()
  itineraryId!: string | null;
}

@ApiTags('Posts')
@Controller('posts')
export class PostsController {
  constructor(
    private readonly postsService: PostsService,
  ) {}

  @HttpPost()
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Create a post' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePostDto,
  ) {
    return this.postsService.create(user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List published posts' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'tag', required: false, type: String })
  @ApiQuery({ name: 'q', required: false, type: String, description: 'Search by title, tag, or author name' })
  @ApiQuery({ name: 'sort', required: false, enum: ['newest', 'popular'] })
  findAll(
    @Query() query: PostsQueryDto,
  ) {
    return this.postsService.findAll(query, query.tag, query.q, query.sort);
  }

  @Get('mine')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'List the authenticated user posts' })
  findMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() pagination: PaginationDto,
  ) {
    return this.postsService.findMine(user.sub, pagination);
  }

  @Get(':id/like')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Check whether the authenticated user liked a post' })
  getLikeState(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.postsService.hasLiked(id, user.sub);
  }

  @Get(':id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'BLG-02: get a published post; drafts and hidden posts are visible only to their author and admins (GEN-10)' })
  findOne(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    return this.postsService.findOne(id, user);
  }

  @Patch(':id/itinerary')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Attach an owned public itinerary or detach with null' })
  attach(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: PostItineraryDto) {
    return this.postsService.update(id, user.sub, dto);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Update your own post' })
  update(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdatePostDto,
  ) {
    return this.postsService.update(id, user.sub, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Delete your own post' })
  remove(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.postsService.remove(id, user.sub);
  }

  @HttpPost(':id/images')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        image: {
          type: 'string',
          format: 'binary',
        },
      },
      required: ['image'],
    },
  })
  @ApiOperation({ summary: 'Upload an image to your own post' })
  addPostImage(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedImageFile,
  ) {
    return this.postsService.addPostImage(id, user.sub, file);
  }

  @Delete(':id/images/:imageId')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Remove an image from your own post' })
  removePostImage(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('imageId') imageId: string,
  ) {
    return this.postsService.removePostImage(id, user.sub, imageId);
  }
  @HttpPost(':id/like')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Like a published post' })
  likePost(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.postsService.likePost(id, user.sub);
  }

  @Delete(':id/like')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('access_token')
  @ApiOperation({ summary: 'Remove your like from a post' })
  unlikePost(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.postsService.unlikePost(id, user.sub);
  }
}
