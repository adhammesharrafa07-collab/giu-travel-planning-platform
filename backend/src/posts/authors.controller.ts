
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

@ApiTags('Authors')
@Controller('authors')
export class AuthorsController {
  constructor(
    private readonly postsService: PostsService,
  ) {}

  @Get(':id')
  @ApiOperation({
    summary: 'Get a public author profile and published posts',
  })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findAuthorProfile(
    @Param('id') id: string,
    @Query() pagination: PaginationDto,
  ) {
    return this.postsService.findAuthorProfile(id, pagination);
  }
}
