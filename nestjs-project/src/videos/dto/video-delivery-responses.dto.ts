import { ApiProperty } from '@nestjs/swagger';

class VideoDeliveryResponseDto {
  @ApiProperty({ format: 'uri' })
  url: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;
}

export class VideoPlaybackResponseDto extends VideoDeliveryResponseDto {
  @ApiProperty({ example: 'video/mp4' })
  contentType: string;
}

export class VideoDownloadResponseDto extends VideoDeliveryResponseDto {
  @ApiProperty({ example: 'clip.mp4' })
  filename: string;
}
