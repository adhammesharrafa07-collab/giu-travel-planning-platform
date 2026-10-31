
import {
  Controller,
  Get,
  Param,
  Query,
} from '@nestjs/common';

import {
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { PostsService } from './posts.service.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';

@ApiTags('Tags')
@Controller('tags')
export class TagsController {
  constructor(
    private readonly postsService: PostsService,
  ) {}

  @Get(':tag/posts')
  @ApiOperation({
    summary: 'List published posts by tag',
  })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findPostsByTag(
    @Param('tag') tag: string,
    @Query() pagination: PaginationDto,
  ) {
    return this.postsService.findPostsByTag(tag, pagination);
  }
}
