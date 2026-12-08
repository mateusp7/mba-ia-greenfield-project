import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videosConfig from '../config/videos.config';
import type { CreateVideoUploadDto } from './dto/create-video-upload.dto';
import type {
  VideoCompletionResponseDto,
  VideoUploadResponseDto,
} from './dto/video-upload-responses.dto';
import { Video, VideoStatus } from './entities/video.entity';
import {
  VIDEO_PROCESSING_REQUESTED,
  VideoProcessingOutbox,
} from './entities/video-processing-outbox.entity';
import {
  isStorageError,
  S3StorageService,
  UploadPartReference,
} from './storage/s3-storage.service';
import {
  VideoForbiddenException,
  VideoNotFoundException,
  VideoNotReadyException,
  VideoPublicIdConflictException,
  VideoUploadIncompleteException,
  VideoUploadNotOpenException,
  VideoUploadValidationException,
} from './videos.exceptions';

const MAX_PUBLIC_ID_ATTEMPTS = 3;

function isPublicIdCollision(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError = error.driverError as Error & {
    code?: string;
    constraint?: string;
  };
  return (
    driverError.code === '23505' &&
    driverError.constraint === 'uq_videos_public_id'
  );
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly channels: ChannelsService,
    private readonly storage: S3StorageService,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
    private readonly dataSource: DataSource,
  ) {}

  async createUpload(
    userId: string,
    input: CreateVideoUploadDto,
  ): Promise<VideoUploadResponseDto> {
    if (
      !Number.isSafeInteger(input.sizeBytes) ||
      input.sizeBytes < 1 ||
      input.sizeBytes > this.config.maxSizeBytes
    ) {
      throw new VideoUploadValidationException(
        'Declared size is outside the permitted range',
      );
    }

    const originalFilename = (
      input.originalFilename.split(/[/\\]/).at(-1) ?? ''
    )
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .trim();
    if (
      !originalFilename ||
      originalFilename === '.' ||
      originalFilename === '..'
    ) {
      throw new VideoUploadValidationException(
        'Original filename must contain a display name',
      );
    }

    const channel = await this.channels.findByOwnerId(userId);
    if (!channel) throw new VideoForbiddenException();

    const id = randomUUID();
    const key = `videos/${id}/source`;
    const uploadId = await this.storage.beginUpload(key, input.contentType);
    const createdAt = new Date();

    try {
      for (let attempt = 0; attempt < MAX_PUBLIC_ID_ATTEMPTS; attempt++) {
        const publicId = randomBytes(12).toString('base64url');
        try {
          await this.videos.insert({
            id,
            public_id: publicId,
            channel_id: channel.id,
            title: input.title.trim(),
            status: VideoStatus.DRAFT,
            source_object_key: key,
            multipart_upload_id: uploadId,
            original_filename: originalFilename,
            content_type: input.contentType,
            expected_size_bytes: String(input.sizeBytes),
            created_at: createdAt,
          });
        } catch (error) {
          if (isPublicIdCollision(error)) continue;
          throw error;
        }

        return {
          id,
          publicId,
          status: VideoStatus.DRAFT,
          partSizeBytes: this.config.partSizeBytes,
          totalParts: this.totalParts(input.sizeBytes),
          expiresAt: new Date(
            createdAt.getTime() + this.config.draftTtlSeconds * 1000,
          ).toISOString(),
        };
      }
      throw new VideoPublicIdConflictException();
    } catch (error) {
      try {
        await this.storage.abortUpload(key, uploadId);
      } catch (abortError) {
        throw new AggregateError(
          [error, abortError],
          'Draft persistence and multipart cleanup failed',
        );
      }
      throw error;
    }
  }

  async getStatus(userId: string, id: string) {
    const video = await this.findOwnedVideo(userId, id);
    return {
      id: video.id,
      publicId: video.public_id,
      title: video.title,
      status: video.status,
      durationSeconds:
        video.duration_seconds === null ? null : Number(video.duration_seconds),
      thumbnailUrl:
        video.status === VideoStatus.READY && video.thumbnail_object_key
          ? await this.storage.signThumbnail(video.thumbnail_object_key)
          : null,
      processingErrorCode: video.processing_error_code,
    };
  }

  async getPlayback(publicId: string) {
    const video = await this.findByPublicId(publicId);
    if (video.status !== VideoStatus.READY) throw new VideoNotReadyException();
    const expiresAt = new Date(Date.now() + this.config.deliveryUrlTtlSeconds * 1000);
    return {
      url: await this.storage.signPlayback(video.source_object_key, video.content_type),
      expiresAt: expiresAt.toISOString(),
      contentType: video.content_type,
    };
  }

  async getDownload(publicId: string) {
    const video = await this.findByPublicId(publicId);
    if (video.status !== VideoStatus.READY) throw new VideoNotReadyException();
    const filename = video.original_filename
      .replace(/[\\/\p{Cc}\p{Cf}]/gu, '_')
      .replace(/[";]/g, '_')
      .trim() || 'video';
    const expiresAt = new Date(Date.now() + this.config.deliveryUrlTtlSeconds * 1000);
    return {
      url: await this.storage.signDownload(video.source_object_key, filename),
      expiresAt: expiresAt.toISOString(),
      filename,
    };
  }

  private async findByPublicId(publicId: string): Promise<Video> {
    const video = await this.videos.findOneBy({ public_id: publicId });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  async completeUpload(
    userId: string,
    id: string,
    parts: UploadPartReference[],
  ): Promise<VideoCompletionResponseDto> {
    const video = await this.findOwnedVideo(userId, id);
    const uploadId = video.multipart_upload_id;
    if (video.status === VideoStatus.DRAFT && uploadId) {
      await this.verifySource(video, uploadId, parts);
      await this.dataSource.transaction(async (manager) => {
        const transition = await manager.update(
          Video,
          { id, status: VideoStatus.DRAFT, multipart_upload_id: uploadId },
          { status: VideoStatus.QUEUED, multipart_upload_id: null },
        );
        if (!transition.affected) {
          // A concurrent completion may have committed while storage was being verified.
          if (await manager.existsBy(VideoProcessingOutbox, { video_id: id }))
            return;
          throw new VideoUploadNotOpenException();
        }
        await manager.insert(VideoProcessingOutbox, {
          video_id: id,
          event_type: VIDEO_PROCESSING_REQUESTED,
          payload: { videoId: id, sourceObjectKey: video.source_object_key },
        });
      });
    } else if (
      video.status === VideoStatus.DRAFT ||
      !(await this.dataSource
        .getRepository(VideoProcessingOutbox)
        .existsBy({ video_id: id }))
    ) {
      throw new VideoUploadNotOpenException();
    }

    return { id, status: VideoStatus.QUEUED, processingAccepted: true };
  }

  private async verifySource(
    video: Video,
    uploadId: string,
    parts: UploadPartReference[],
  ): Promise<void> {
    const key = video.source_object_key;
    const expectedSize = Number(video.expected_size_bytes);
    const partSize = this.config.partSizeBytes;
    if (
      parts.length !== this.totalParts(expectedSize) ||
      parts.some((part, index) => part.partNumber !== index + 1)
    ) {
      throw new VideoUploadIncompleteException();
    }

    try {
      const uploaded = await this.storage.listParts(key, uploadId);
      if (
        parts.length !== uploaded.length ||
        uploaded.some(
          (part, index) =>
            part.partNumber !== parts[index].partNumber ||
            part.etag !== parts[index].etag ||
            part.sizeBytes !==
              Math.min(partSize, expectedSize - index * partSize),
        )
      ) {
        throw new VideoUploadIncompleteException();
      }
      await this.storage.completeUpload(key, uploadId, parts);
    } catch (error) {
      if (
        isStorageError(
          error,
          'InvalidPart',
          'InvalidPartOrder',
          'EntityTooSmall',
        )
      ) {
        throw new VideoUploadIncompleteException();
      }
      // A previous request may have assembled the object before its DB commit.
      if (!isStorageError(error, 'NoSuchUpload')) throw error;
    }

    const size = await this.storage.getSourceSize(key);
    if (size === null) throw new VideoUploadNotOpenException();
    if (size !== expectedSize) throw new VideoUploadIncompleteException();
  }

  async listUploadParts(userId: string, id: string) {
    const { key, uploadId, totalParts } = await this.findOpenUpload(userId, id);
    return { parts: await this.storage.listParts(key, uploadId), totalParts };
  }

  async signUploadParts(userId: string, id: string, partNumbers: number[]) {
    const { key, uploadId, totalParts } = await this.findOpenUpload(userId, id);
    if (
      new Set(partNumbers).size !== partNumbers.length ||
      partNumbers.some(
        (part) => !Number.isInteger(part) || part < 1 || part > totalParts,
      )
    ) {
      throw new VideoUploadValidationException(
        'Part numbers must be unique and within the upload range',
      );
    }

    const expiresInSeconds = this.config.uploadUrlTtlSeconds;
    const signingDate = new Date(Math.floor(Date.now() / 1000) * 1000);
    const updated = await this.videos.update(
      { id, status: VideoStatus.DRAFT, multipart_upload_id: uploadId },
      { updated_at: new Date() },
    );
    if (!updated.affected) throw new VideoUploadNotOpenException();

    const expiresAt = new Date(
      signingDate.getTime() + expiresInSeconds * 1000,
    ).toISOString();
    const uploads = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storage.signPart(
          key,
          uploadId,
          partNumber,
          signingDate,
        ),
        expiresAt,
      })),
    );

    return { uploads, expiresInSeconds };
  }

  private async findOwnedVideo(userId: string, id: string): Promise<Video> {
    if (!isUUID(id)) throw new VideoNotFoundException();
    const video = await this.videos.findOne({
      where: { id },
      relations: { channel: true },
    });
    if (!video) throw new VideoNotFoundException();
    if (video.channel.user_id !== userId) throw new VideoForbiddenException();
    return video;
  }

  private async findOpenUpload(userId: string, id: string) {
    const video = await this.findOwnedVideo(userId, id);
    if (video.status !== VideoStatus.DRAFT || !video.multipart_upload_id) {
      throw new VideoUploadNotOpenException();
    }
    return {
      key: video.source_object_key,
      uploadId: video.multipart_upload_id,
      totalParts: this.totalParts(Number(video.expected_size_bytes)),
    };
  }

  private totalParts(sizeBytes: number): number {
    return Math.ceil(sizeBytes / this.config.partSizeBytes);
  }
}
