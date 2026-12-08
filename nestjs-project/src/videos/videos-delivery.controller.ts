import { Controller, Get, Header, Param } from '@nestjs/common';
import {
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import {
  VideoDownloadResponseDto,
  VideoPlaybackResponseDto,
} from './dto/video-delivery-responses.dto';
import { VideosDeliveryService } from './videos-delivery.service';

@ApiTags('videos')
@ApiResponse({
  status: 404,
  description: 'Video not found',
  schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
})
@ApiResponse({
  status: 409,
  description: 'Video is not ready for delivery',
  schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
})
@ApiResponse({
  status: 502,
  description: 'Could not sign the delivery URL',
  schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
})
@Controller('videos')
export class VideosDeliveryController {
  constructor(private readonly delivery: VideosDeliveryService) {}

  @Public()
  @Get(':publicId/playback')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Get a signed playback URL',
    description:
      'Issues a temporary URL to stream a ready video directly from storage.',
  })
  @ApiResponse({ status: 200, type: VideoPlaybackResponseDto })
  getPlayback(
    @Param('publicId') publicId: string,
  ): Promise<VideoPlaybackResponseDto> {
    return this.delivery.getPlayback(publicId);
  }

  @Public()
  @Get(':publicId/download')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Get a signed download URL',
    description:
      'Issues a temporary URL to download a ready video as an attachment.',
  })
  @ApiResponse({ status: 200, type: VideoDownloadResponseDto })
  getDownload(
    @Param('publicId') publicId: string,
  ): Promise<VideoDownloadResponseDto> {
    return this.delivery.getDownload(publicId);
  }
}
