import { IsInt, IsString, Length, Matches, Max, Min } from 'class-validator';
import { MAX_VIDEO_SIZE_BYTES } from '../../config/videos.config';

export class CreateVideoUploadDto {
  @IsString()
  @Length(1, 200)
  @Matches(/\S/)
  title: string;

  @IsString()
  @Length(1, 255)
  @Matches(/\S/)
  originalFilename: string;

  @IsString()
  @Length(1, 127)
  @Matches(/^video\/[a-z0-9!#$%&'*+.^_`|~-]+$/i)
  contentType: string;

  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  sizeBytes: number;
}
