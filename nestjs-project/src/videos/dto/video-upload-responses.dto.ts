import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../entities/video.entity';

export class VideoUploadResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ pattern: '^[A-Za-z0-9_-]{16}$' })
  publicId: string;

  @ApiProperty({ enum: [VideoStatus.DRAFT] })
  status: VideoStatus.DRAFT;

  @ApiProperty({ example: 67108864 })
  partSizeBytes: number;

  @ApiProperty({ minimum: 1, maximum: 160 })
  totalParts: number;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;
}

export class VideoStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  publicId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: VideoStatus })
  status: VideoStatus;

  @ApiProperty({ type: Number, nullable: true })
  durationSeconds: number | null;

  @ApiProperty({ type: String, format: 'uri', nullable: true })
  thumbnailUrl: string | null;

  @ApiProperty({ type: String, nullable: true })
  processingErrorCode: string | null;
}

class UploadedPartDto {
  @ApiProperty()
  partNumber: number;

  @ApiProperty()
  etag: string;

  @ApiProperty()
  sizeBytes: number;
}

export class UploadedPartsResponseDto {
  @ApiProperty({ type: [UploadedPartDto] })
  parts: UploadedPartDto[];

  @ApiProperty({ minimum: 1, maximum: 160 })
  totalParts: number;
}

class SignedPartDto {
  @ApiProperty()
  partNumber: number;

  @ApiProperty({ format: 'uri' })
  url: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;
}

export class SignedPartsResponseDto {
  @ApiProperty({ type: [SignedPartDto] })
  uploads: SignedPartDto[];

  @ApiProperty({ example: 900 })
  expiresInSeconds: number;
}

export class VideoCompletionResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: [VideoStatus.QUEUED] })
  status: VideoStatus.QUEUED;

  @ApiProperty({ example: true })
  processingAccepted: true;
}
