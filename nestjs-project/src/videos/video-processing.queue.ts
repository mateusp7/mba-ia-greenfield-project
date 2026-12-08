import type { ConfigType } from '@nestjs/config';
import type { QueueOptions } from 'bullmq';
import type queueConfig from '../config/queue.config';

export const VIDEO_PROCESSING_QUEUE = 'video-processing';

export function videoProcessingQueueOptions(
  config: ConfigType<typeof queueConfig>,
): QueueOptions {
  return {
    connection: {
      host: config.host,
      port: config.port,
      password: config.password,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      commandTimeout: 2000,
    },
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 86400, count: 1000 },
      removeOnFail: { age: 604800, count: 5000 },
    },
  };
}
