import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsInt,
  Max,
  Min,
} from 'class-validator';
import {
  MAX_VIDEO_SIZE_BYTES,
  VIDEO_PART_SIZE_BYTES,
} from '../../config/videos.config';

const MAX_PARTS = MAX_VIDEO_SIZE_BYTES / VIDEO_PART_SIZE_BYTES;

export class SignVideoPartsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_PARTS)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(MAX_PARTS, { each: true })
  partNumbers: number[];
}
