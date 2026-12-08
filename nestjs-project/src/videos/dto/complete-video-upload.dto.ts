import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  MAX_VIDEO_SIZE_BYTES,
  VIDEO_PART_SIZE_BYTES,
} from '../../config/videos.config';

const MAX_PARTS = MAX_VIDEO_SIZE_BYTES / VIDEO_PART_SIZE_BYTES;

class CompletedUploadPartDto {
  @IsInt()
  @Min(1)
  @Max(MAX_PARTS)
  partNumber: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  etag: string;
}

export class CompleteVideoUploadDto {
  @IsArray()
  @ArrayMaxSize(MAX_PARTS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CompletedUploadPartDto)
  parts: CompletedUploadPartDto[];
}
