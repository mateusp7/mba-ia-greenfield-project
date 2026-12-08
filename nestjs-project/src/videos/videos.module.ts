import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelsModule } from '../channels/channels.module';
import queueConfig from '../config/queue.config';
import { VideoProcessingOutbox } from './entities/video-processing-outbox.entity';
import { Video } from './entities/video.entity';

import { S3StorageService } from './storage/s3-storage.service';
import { VideoProcessingOutboxRelay } from './video-processing-outbox-relay.service';
import {
  VIDEO_PROCESSING_QUEUE,
  videoProcessingQueueOptions,
} from './video-processing.queue';
import { VideosDeliveryController } from './videos-delivery.controller';
import { VideosDeliveryService } from './videos-delivery.service';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [
    ChannelsModule,
    BullModule.registerQueueAsync({
      name: VIDEO_PROCESSING_QUEUE,
      inject: [queueConfig.KEY],
      useFactory: videoProcessingQueueOptions,
    }),
    TypeOrmModule.forFeature([Video, VideoProcessingOutbox]),
  ],
  controllers: [VideosController, VideosDeliveryController],
  providers: [
    VideosService,
    VideosDeliveryService,
    S3StorageService,
    VideoProcessingOutboxRelay,
  ],
})
export class VideosModule {}
