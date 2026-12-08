import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type {
  VideoDownloadResponseDto,
  VideoPlaybackResponseDto,
} from './dto/video-delivery-responses.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { S3StorageService } from './storage/s3-storage.service';
import {
  VideoNotFoundException,
  VideoNotReadyException,
} from './videos.exceptions';

@Injectable()
export class VideosDeliveryService {
  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly storage: S3StorageService,
  ) {}

  async getPlayback(publicId: string): Promise<VideoPlaybackResponseDto> {
    const video = await this.findReadyVideo(publicId);
    const delivery = await this.storage.signSource(video.source_object_key, {
      ResponseContentType: video.content_type,
    });

    return { ...delivery, contentType: video.content_type };
  }

  async getDownload(publicId: string): Promise<VideoDownloadResponseDto> {
    const video = await this.findReadyVideo(publicId);
    const sanitized = video.original_filename
      .replace(/[\\/";\p{Cc}\p{Cf}]/gu, '_')
      .trim();
    const filename =
      sanitized && !/^\.+$/.test(sanitized) ? sanitized : 'video';
    const fallback = filename.replace(/[^ -~]|%/gu, '_');
    let disposition = `attachment; filename="${fallback}"`;
    if (filename !== fallback) {
      const encoded = encodeURIComponent(filename).replace(
        /['()*]/g,
        (character) => `%${character.charCodeAt(0).toString(16)}`,
      );
      disposition += `; filename*=UTF-8''${encoded}`;
    }

    const delivery = await this.storage.signSource(video.source_object_key, {
      ResponseContentDisposition: disposition,
    });

    return { ...delivery, filename };
  }

  private async findReadyVideo(publicId: string): Promise<Video> {
    const video = await this.videos.findOneBy({ public_id: publicId });
    if (!video) throw new VideoNotFoundException();
    if (video.status !== VideoStatus.READY) throw new VideoNotReadyException();
    return video;
  }
}
