import { getQueueToken } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ChannelsService } from '../channels/channels.service';
import { Channel } from '../channels/entities/channel.entity';
import { DataSource } from 'typeorm';
import queueConfig from '../config/queue.config';
import videosConfig from '../config/videos.config';
import { S3StorageService } from './storage/s3-storage.service';
import { VideosService } from './videos.service';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { VideoProcessingOutbox } from './entities/video-processing-outbox.entity';
import { Video } from './entities/video.entity';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.queue';
import { VideosModule } from './videos.module';

@Global()
@Module({
  providers: [{ provide: DataSource, useValue: {} }],
  exports: [DataSource],
})
class TestDatabaseModule {}

describe('VideosModule', () => {
  it('registers the video and outbox repositories', async () => {
    const videoRepository = {};
    const outboxRepository = {};
    const videoToken = getRepositoryToken(Video);
    const outboxToken = getRepositoryToken(VideoProcessingOutbox);

    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [videosConfig, queueConfig],
          ignoreEnvFile: true,
        }),
        TestDatabaseModule,
        VideosModule,
      ],
    })
      .overrideProvider(getQueueToken(VIDEO_PROCESSING_QUEUE))
      .useValue({ off: jest.fn() })
      .overrideProvider(videoToken)
      .useValue(videoRepository)
      .overrideProvider(outboxToken)
      .useValue(outboxRepository)
      .overrideProvider(getRepositoryToken(Channel))
      .useValue({})
      .overrideProvider(ChannelsService)
      .useValue({})
      .overrideProvider(S3StorageService)
      .useValue({})
      .overrideProvider(videosConfig.KEY)
      .useValue({})
      .compile();

    try {
      expect(module.get(VideosService)).toBeInstanceOf(VideosService);
      expect(module.get(videoToken)).toBe(videoRepository);
      expect(module.get(outboxToken)).toBe(outboxRepository);
    } finally {
      await module.close();
    }
  });
});
