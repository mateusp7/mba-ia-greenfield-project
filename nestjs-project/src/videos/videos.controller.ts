import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteVideoUploadDto } from './dto/complete-video-upload.dto';
import { CreateVideoUploadDto } from './dto/create-video-upload.dto';
import { SignVideoPartsDto } from './dto/sign-video-parts.dto';
import {
  SignedPartsResponseDto,
  UploadedPartsResponseDto,
  VideoCompletionResponseDto,
  VideoStatusResponseDto,
  VideoUploadResponseDto,
} from './dto/video-upload-responses.dto';
import { VideosService } from './videos.service';

@ApiTags('videos')
@ApiBearerAuth('access-token')
@ApiResponse({
  status: 401,
  description: 'Missing or invalid access token',
  type: ApiErrorEnvelope,
})
@Controller('videos')
export class VideosController {
  constructor(private readonly videos: VideosService) {}

  @Post('uploads')
  @ApiOperation({
    summary: 'Create an upload draft',
    description:
      'Starts a direct multipart upload for the authenticated channel.',
  })
  @ApiResponse({ status: 201, type: VideoUploadResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid upload metadata',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 403,
    description: 'The caller has no channel',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description: 'Could not assign a unique public ID',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 502,
    description: 'Storage unavailable',
    type: ApiErrorEnvelope,
  })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() input: CreateVideoUploadDto,
  ): Promise<VideoUploadResponseDto> {
    return this.videos.createUpload(user.sub, input);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Complete an upload',
    description:
      'Verifies the uploaded parts and durably accepts the video for processing.',
  })
  @ApiResponse({ status: 202, type: VideoCompletionResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Malformed upload parts',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 403,
    description: 'Video belongs to another channel',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description: 'Upload is incomplete or closed',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 502,
    description: 'Storage unavailable',
    type: ApiErrorEnvelope,
  })
  complete(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() input: CompleteVideoUploadDto,
  ): Promise<VideoCompletionResponseDto> {
    return this.videos.completeUpload(user.sub, id, input.parts);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get video status',
    description: 'Returns upload and processing status to the channel owner.',
  })
  @ApiResponse({ status: 200, type: VideoStatusResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Video belongs to another channel',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 502,
    description: 'Could not sign the thumbnail URL',
    type: ApiErrorEnvelope,
  })
  getStatus(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<VideoStatusResponseDto> {
    return this.videos.getStatus(user.sub, id);
  }

  @Get(':publicId/playback')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a signed playback URL for a ready video' })
  @ApiResponse({ status: 200 })
  getPlayback(@Param('publicId') publicId: string) {
    return this.videos.getPlayback(publicId);
  }

  @Get(':publicId/download')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a signed download URL for a ready video' })
  @ApiResponse({ status: 200 })
  getDownload(@Param('publicId') publicId: string) {
    return this.videos.getDownload(publicId);
  }

  @Get(':id/upload-parts')
  @ApiOperation({
    summary: 'List uploaded parts',
    description: 'Returns parts already stored for the open upload.',
  })
  @ApiResponse({ status: 200, type: UploadedPartsResponseDto })
  @ApiResponse({
    status: 403,
    description: 'Video belongs to another channel',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description: 'Multipart upload is closed',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 502,
    description: 'Storage unavailable',
    type: ApiErrorEnvelope,
  })
  listParts(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ): Promise<UploadedPartsResponseDto> {
    return this.videos.listUploadParts(user.sub, id);
  }

  @Post(':id/upload-parts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign part upload URLs',
    description:
      'Issues short-lived URLs for uploading or retrying specific parts directly in storage.',
  })
  @ApiResponse({ status: 200, type: SignedPartsResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid or repeated part numbers',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 403,
    description: 'Video belongs to another channel',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description: 'Multipart upload is closed',
    type: ApiErrorEnvelope,
  })
  @ApiResponse({
    status: 502,
    description: 'Storage unavailable',
    type: ApiErrorEnvelope,
  })
  signParts(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() input: SignVideoPartsDto,
  ): Promise<SignedPartsResponseDto> {
    return this.videos.signUploadParts(user.sub, id, input.partNumbers);
  }
}
