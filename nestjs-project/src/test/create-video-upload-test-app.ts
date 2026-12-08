import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { DomainExceptionFilter } from '../common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../common/filters/validation-exception.filter';
import videosConfig from '../config/videos.config';
import { Video } from '../videos/entities/video.entity';
import { VideoProcessingOutbox } from '../videos/entities/video-processing-outbox.entity';
import type { VideoProcessingPayload } from '../videos/entities/video-processing-outbox.entity';
import {
  isStorageError,
  S3StorageService,
} from '../videos/storage/s3-storage.service';
import { VideoProcessingOutboxRelay } from '../videos/video-processing-outbox-relay.service';
import {
  VIDEO_PROCESSING_QUEUE,
  videoProcessingQueueOptions,
} from '../videos/video-processing.queue';
import { cleanAllTables } from './create-test-data-source';
import { createVideoChannel } from './video-fixtures';

export const validUpload = {
  title: 'First video',
  originalFilename: 'clip.mp4',
  contentType: 'video/mp4',
  sizeBytes: 12,
};

export async function createVideoUploadTestApp({ startRelay = true } = {}) {
  // Each fixture owns its Redis keys, even when the local development queue is running.
  const queue = new Queue<VideoProcessingPayload>(VIDEO_PROCESSING_QUEUE, {
    ...videoProcessingQueueOptions({
      host: process.env.REDIS_HOST ?? 'redis',
      port: Number(process.env.REDIS_PORT ?? 6379),
      password: process.env.REDIS_PASSWORD,
    }),
    prefix: `test-video-${randomUUID()}`,
  });
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(getQueueToken(VIDEO_PROCESSING_QUEUE))
    .useValue(queue);
  if (!startRelay) {
    builder.overrideProvider(VideoProcessingOutboxRelay).useValue({});
  }
  const module = await builder.compile();
  const app: INestApplication<App> = module.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();
  const db = module.get(DataSource);
  const storage = module.get(S3StorageService);
  const config = module.get<ReturnType<typeof videosConfig>>(videosConfig.KEY);
  const s3 = new S3Client({
    endpoint: config.storage.internalEndpoint,
    region: config.storage.region,
    credentials: {
      accessKeyId: config.storage.accessKeyId,
      secretAccessKey: config.storage.secretAccessKey,
    },
    forcePathStyle: true,
  });
  const outbox = db.getRepository(VideoProcessingOutbox);
  const throttler = module.get<ThrottlerStorageService>(ThrottlerStorage);
  const videos = db.getRepository(Video);
  const channels = new Set<string>();

  return {
    app,
    db,
    videos,
    outbox,
    queue,
    s3,
    config,
    async close() {
      s3.destroy();
      try {
        await app.close();
        await queue.obliterate();
      } finally {
        await queue.close();
      }
    },
    http: request(app.getHttpServer()),
    async reset() {
      await cleanAllTables(db);
      throttler.storage.clear();
    },
    async cleanup() {
      for (const channelId of channels) {
        const drafts = await videos.findBy({ channel_id: channelId });
        for (const draft of drafts) {
          if (draft.multipart_upload_id) {
            try {
              await storage.abortUpload(
                draft.source_object_key,
                draft.multipart_upload_id,
              );
            } catch (error) {
              if (!isStorageError(error, 'NoSuchUpload')) throw error;
            }
          }
          await s3.send(
            new DeleteObjectCommand({
              Bucket: config.storage.videoBucket,
              Key: draft.source_object_key,
            }),
          );
          if (draft.thumbnail_object_key) {
            await s3.send(
              new DeleteObjectCommand({
                Bucket: config.storage.thumbnailBucket,
                Key: draft.thumbnail_object_key,
              }),
            );
          }
          await outbox.delete({ video_id: draft.id });
        }
        await videos.delete({ channel_id: channelId });
      }
      channels.clear();
    },
    async createOwner() {
      const channel = await createVideoChannel(db.manager);
      channels.add(channel.id);
      const token = await module.get(JwtService).signAsync({
        sub: channel.user_id,
        email: 'video-owner@example.com',
      });
      return { channel, authorization: `Bearer ${token}` };
    },
  };
}
