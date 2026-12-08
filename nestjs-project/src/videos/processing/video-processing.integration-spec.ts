import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getQueueOptionsToken } from '@nestjs/bullmq';
import { TestingModule, Test } from '@nestjs/testing';
import { Job } from 'bullmq';
import { createVideoUploadTestApp } from '../../test/create-video-upload-test-app';
import { prepareVideoCompletion } from '../../test/prepare-video-completion';
import { VideoWorkerModule } from '../../video-worker/video-worker.module';
import { VIDEO_PROCESSING_REQUESTED } from '../entities/video-processing-outbox.entity';
import type { VideoProcessingPayload } from '../entities/video-processing-outbox.entity';
import { S3StorageService } from '../storage/s3-storage.service';
import { VideoProcessingOutboxRelay } from '../video-processing-outbox-relay.service';
import { VIDEO_PROCESSING_QUEUE } from '../video-processing.queue';
import { VideosService } from '../videos.service';
import { MediaProcessorService } from './media-processor.service';
import { VideoProcessingProcessor } from './video-processing.processor';

const execute = promisify(execFile);

async function readFixture(): Promise<Buffer> {
  const directory = await mkdtemp(join(tmpdir(), 'streamtube-fixture-'));
  const path = join(directory, 'fixture.mp4');
  try {
    await execute(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:size=64x48:rate=4',
        '-t',
        '1',
        '-c:v',
        'mpeg4',
        path,
      ],
      { timeout: 10000 },
    );
    return await readFile(path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function scratchDirectories() {
  const entries = await readdir(tmpdir());
  return entries
    .filter((entry) => entry.startsWith('streamtube-video-'))
    .sort();
}

async function waitForJob(
  job: Job<VideoProcessingPayload>,
  target: 'completed' | 'failed',
) {
  const until = Date.now() + 20_000;
  let state = await job.getState();
  while (
    state !== target &&
    state !== 'completed' &&
    state !== 'failed' &&
    Date.now() < until
  ) {
    await delay(100);
    state = await job.getState();
  }
  expect(state).toBe(target);
}

describe('Video processing worker (Redis, MinIO, FFmpeg and PostgreSQL integration)', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let worker: TestingModule;
  let mediaFixture: Buffer;
  let relay: VideoProcessingOutboxRelay;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp({ startRelay: false });
    relay = new VideoProcessingOutboxRelay(fixture.outbox, fixture.queue);
    worker = await Test.createTestingModule({ imports: [VideoWorkerModule] })
      .overrideProvider(getQueueOptionsToken(VIDEO_PROCESSING_QUEUE))
      .useValue({
        name: VIDEO_PROCESSING_QUEUE,
        prefix: fixture.queue.opts.prefix,
        connection: {
          host: process.env.REDIS_HOST ?? 'redis',
          port: Number(process.env.REDIS_PORT ?? 6379),
          maxRetriesPerRequest: null,
        },
      })
      .compile();
    await worker.init();
    await worker.get(VideoProcessingProcessor).worker.waitUntilReady();
    mediaFixture = await readFixture();
  }, 15000);

  beforeEach(async () => fixture.reset());
  afterEach(async () => {
    jest.restoreAllMocks();
    await fixture.cleanup();
  });
  afterAll(async () => {
    await worker?.close();
    await fixture?.close();
  });

  async function enqueue(body: Buffer) {
    const { id, userId, parts } = await prepareVideoCompletion(fixture, {
      body,
    });
    await fixture.app.get(VideosService).completeUpload(userId, id, parts);
    await relay.publishPending();
    const job = await fixture.queue.getJob(id);
    if (!job) throw new Error('Outbox did not publish the video job');
    return job;
  }

  it('processes a clip into metadata and one JPEG and skips completed video on redelivery', async () => {
    const before = await scratchDirectories();
    const media = jest.spyOn(worker.get(MediaProcessorService), 'process');
    const job = await enqueue(mediaFixture);
    await waitForJob(job, 'completed');
    const video = await fixture.videos.findOneByOrFail({
      id: job.data.videoId,
    });
    expect(video.status).toBe('ready');
    expect(Number(video.duration_seconds)).toBeGreaterThan(0);
    expect(video.media_metadata).toHaveProperty('format.duration');
    expect(video.media_metadata).toHaveProperty(
      'streams.0.codec_type',
      'video',
    );
    const key = `videos/${video.id}/thumbnail.jpg`;
    expect(video.thumbnail_object_key).toBe(key);
    const thumbnail = await fixture.s3.send(
      new GetObjectCommand({
        Bucket: fixture.config.storage.thumbnailBucket,
        Key: key,
      }),
    );
    expect(thumbnail.ContentType).toBe('image/jpeg');
    const image = await thumbnail.Body!.transformToByteArray();
    expect(Array.from(image.slice(0, 2))).toEqual([0xff, 0xd8]);
    expect(await scratchDirectories()).toEqual(before);

    await job.remove();
    const retry = await fixture.queue.add(
      VIDEO_PROCESSING_REQUESTED,
      job.data,
      { jobId: video.id },
    );
    await waitForJob(retry, 'completed');
    expect(media).toHaveBeenCalledTimes(1);
    await expect(
      fixture.videos.findOneByOrFail({ id: video.id }),
    ).resolves.toMatchObject({
      status: 'ready',
      thumbnail_object_key: key,
      updated_at: video.updated_at,
    });
  }, 25000);

  it('fails invalid media after one attempt and removes the source workspace', async () => {
    const before = await scratchDirectories();
    const job = await enqueue(Buffer.from('not a video'));
    await waitForJob(job, 'failed');
    const stored = await fixture.queue.getJob(job.id!);
    expect(stored).toMatchObject({
      attemptsMade: 1,
      failedReason: 'VIDEO_PROCESSING_FAILED',
    });
    await expect(
      fixture.videos.findOneByOrFail({ id: job.data.videoId }),
    ).resolves.toMatchObject({
      status: 'failed',
      processing_error_code: 'VIDEO_PROCESSING_FAILED',
      thumbnail_object_key: null,
    });
    expect(await scratchDirectories()).toEqual(before);
  }, 25000);

  it('retries a transient failure three times with the configured backoff before marking failed', async () => {
    const before = await scratchDirectories();
    const attempts = jest
      .spyOn(worker.get(S3StorageService), 'downloadSource')
      .mockRejectedValue(new Error('temporary object read failure'));
    const job = await enqueue(mediaFixture);
    expect(job.opts.backoff).toMatchObject({
      type: 'exponential',
      delay: 5000,
    });
    await waitForJob(job, 'failed');
    expect(attempts).toHaveBeenCalledTimes(3);
    const stored = await fixture.queue.getJob(job.id!);
    expect(stored?.attemptsMade).toBe(3);
    await expect(
      fixture.videos.findOneByOrFail({ id: job.data.videoId }),
    ).resolves.toMatchObject({
      status: 'failed',
      processing_error_code: 'VIDEO_PROCESSING_FAILED',
    });
    expect(await scratchDirectories()).toEqual(before);
  }, 25000);
});
