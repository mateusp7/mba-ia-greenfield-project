import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import databaseConfig from '../config/database.config';
import { envValidationSchema } from '../config/env.validation';
import queueConfig from '../config/queue.config';
import videosConfig from '../config/videos.config';
import { User } from '../users/entities/user.entity';
import { VideoProcessingOutbox } from '../videos/entities/video-processing-outbox.entity';
import { Video } from '../videos/entities/video.entity';
import { ExpiredUploadCleanup } from '../videos/processing/expired-upload-cleanup.service';
import { MediaProcessorService } from '../videos/processing/media-processor.service';
import { VideoProcessingProcessor } from '../videos/processing/video-processing.processor';
import { S3StorageService } from '../videos/storage/s3-storage.service';
import { VIDEO_PROCESSING_QUEUE } from '../videos/video-processing.queue';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, queueConfig, videosConfig],
      validationSchema: envValidationSchema.fork(
        ['JWT_SECRET', 'JWT_REFRESH_SECRET'],
        (schema) => schema.optional(),
      ),
    }),
    TypeOrmModule.forRootAsync({
      inject: [databaseConfig.KEY],
      useFactory: (database: ConfigType<typeof databaseConfig>) => ({
        type: 'postgres',
        host: database.host,
        port: database.port,
        username: database.username,
        password: database.password,
        database: database.name,
        entities: [Video, VideoProcessingOutbox, Channel, User],
        synchronize: false,
      }),
    }),
    BullModule.registerQueueAsync({
      name: VIDEO_PROCESSING_QUEUE,
      inject: [queueConfig.KEY],
      useFactory: (connection: ConfigType<typeof queueConfig>) => ({
        connection: { ...connection, maxRetriesPerRequest: null },
      }),
    }),
  ],
  providers: [
    S3StorageService,
    MediaProcessorService,
    VideoProcessingProcessor,
    ExpiredUploadCleanup,
  ],
})
export class VideoWorkerModule {}
