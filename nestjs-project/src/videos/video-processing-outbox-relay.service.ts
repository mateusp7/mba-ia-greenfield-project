import { setTimeout as delay } from 'node:timers/promises';
import { InjectQueue } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { IsNull, Repository } from 'typeorm';
import {
  VideoProcessingOutbox,
  VideoProcessingPayload,
} from './entities/video-processing-outbox.entity';
import { VIDEO_PROCESSING_QUEUE } from './video-processing.queue';

const RELAY_INTERVAL_MS = 5000;
const REDIS_READY_TIMEOUT_MS = 2000;
const OUTBOX_BATCH_SIZE = 50;

@Injectable()
export class VideoProcessingOutboxRelay
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(VideoProcessingOutboxRelay.name);
  private timer?: ReturnType<typeof setInterval>;
  private publication?: Promise<void>;

  constructor(
    @InjectRepository(VideoProcessingOutbox)
    private readonly outbox: Repository<VideoProcessingOutbox>,
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<VideoProcessingPayload>,
  ) {}

  onApplicationBootstrap(): void {
    this.queue.on('error', this.onQueueError);
    void this.scan();
    this.timer = setInterval(() => void this.scan(), RELAY_INTERVAL_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    try {
      await this.publication;
    } finally {
      this.queue.off('error', this.onQueueError);
    }
  }

  publishPending(): Promise<void> {
    this.publication ??= this.publishBatch().finally(() => {
      this.publication = undefined;
    });
    return this.publication;
  }

  private async scan(): Promise<void> {
    try {
      await this.publishPending();
    } catch (error) {
      this.logger.error('Could not scan the video processing outbox', error);
    }
  }

  private async publishBatch(): Promise<void> {
    const pending = await this.outbox.find({
      where: { published_at: IsNull() },
      order: { created_at: 'ASC', id: 'ASC' },
      take: OUTBOX_BATCH_SIZE,
    });
    for (const event of pending) {
      const stillPending = { id: event.id, published_at: IsNull() };
      try {
        await this.waitForRedis();
        await this.queue.add(event.event_type, event.payload, {
          jobId: event.video_id,
        });
      } catch (error) {
        await this.outbox.update(stillPending, {
          attempts: () => 'attempts + 1',
          last_error: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      await this.outbox.update(stillPending, {
        attempts: () => 'attempts + 1',
        published_at: new Date(),
        last_error: null,
      });
    }
  }

  private async waitForRedis(): Promise<void> {
    const timeout = new AbortController();
    try {
      await Promise.race([
        this.queue.waitUntilReady(),
        delay(REDIS_READY_TIMEOUT_MS, undefined, {
          signal: timeout.signal,
        }).then(() => {
          throw new Error(
            'Redis did not become ready before the publish timeout',
          );
        }),
      ]);
    } finally {
      timeout.abort();
    }
  }

  private readonly onQueueError = (error: Error): void => {
    this.logger.debug(error.message);
  };
}
