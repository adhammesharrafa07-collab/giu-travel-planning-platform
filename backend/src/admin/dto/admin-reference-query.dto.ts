import { IsOptional, IsString, MaxLength } from 'class-validator';

export class AdminReferenceQueryDto {
  @IsOptional() @IsString() @MaxLength(80) search?: string;
}
