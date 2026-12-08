import { mkdtemp, rm } from 'node:fs/promises';
import { Test } from '@nestjs/testing';
import { UnrecoverableError } from 'bullmq';
import { DataSource } from 'typeorm';
import { VIDEO_PROCESSING_REQUESTED } from '../entities/video-processing-outbox.entity';
import { Video, VideoStatus } from '../entities/video.entity';
import { S3StorageService } from '../storage/s3-storage.service';
import {
  InvalidVideoMediaError,
  MediaProcessorService,
} from './media-processor.service';
import { VideoProcessingProcessor } from './video-processing.processor';

jest.mock('node:fs/promises', () => ({ mkdtemp: jest.fn(), rm: jest.fn() }));

const id = 'aab3855b-7467-4f98-9ed3-7789ee4f32fe';
const thumbnailKey = `videos/${id}/thumbnail.jpg`;
const workspace = '/scratch/video';
const data = { videoId: id, sourceObjectKey: `videos/${id}/source` };
const job = {
  name: VIDEO_PROCESSING_REQUESTED,
  data,
  attemptsMade: 0,
  opts: { attempts: 3 },
};

describe('VideoProcessingProcessor', () => {
  const manager = {
    findOneBy: jest.fn(),
    update: jest.fn<Promise<unknown>, [typeof Video, object, Partial<Video>]>(),
  };
  const runner = { manager, query: jest.fn(), release: jest.fn() };
  const storage = { downloadSource: jest.fn(), storeThumbnail: jest.fn() };
  const media = { process: jest.fn() };
  let processor: VideoProcessingProcessor;

  beforeEach(async () => {
    jest.resetAllMocks();
    jest.mocked(mkdtemp).mockResolvedValue(workspace);
    manager.findOneBy.mockResolvedValue({
      id,
      status: VideoStatus.QUEUED,
      source_object_key: data.sourceObjectKey,
      expected_size_bytes: '100',
    });
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingProcessor,
        { provide: DataSource, useValue: { createQueryRunner: () => runner } },
        { provide: S3StorageService, useValue: storage },
        { provide: MediaProcessorService, useValue: media },
      ],
    }).compile();
    processor = module.get(VideoProcessingProcessor);
  });

  it('moves queued to processing and ready and removes the temporary files', async () => {
    const metadata = { streams: [{ codec_type: 'video' }] };
    media.process.mockResolvedValueOnce({ durationSeconds: '2.000', metadata });
    await processor.process(job);

    expect(manager.update).toHaveBeenNthCalledWith(
      1,
      Video,
      { id, status: 'queued' },
      { status: 'processing' },
    );
    expect(manager.update).toHaveBeenNthCalledWith(
      2,
      Video,
      { id, status: 'processing' },
      {
        status: 'ready',
        duration_seconds: '2.000',
        media_metadata: metadata,
        thumbnail_object_key: thumbnailKey,
        processing_error_code: null,
      },
    );
    expect(storage.storeThumbnail).toHaveBeenCalledWith(
      thumbnailKey,
      `${workspace}/thumbnail.jpg`,
    );
    expect(rm).toHaveBeenCalledWith(workspace, {
      force: true,
      recursive: true,
    });
    expect(runner.release).toHaveBeenCalledTimes(1);
  });

  it('skips a video already ready', async () => {
    manager.findOneBy.mockResolvedValueOnce({ id, status: VideoStatus.READY });
    await processor.process(job);
    expect(manager.update).not.toHaveBeenCalled();
    expect(storage.downloadSource).not.toHaveBeenCalled();
    expect(storage.storeThumbnail).not.toHaveBeenCalled();
  });

  it('persists invalid media as a non-retryable failure and removes temporary files', async () => {
    media.process.mockRejectedValueOnce(
      new InvalidVideoMediaError('invalid video'),
    );
    await expect(processor.process(job)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    const failure = manager.update.mock.calls.at(-1)?.[2];
    expect(failure).toEqual({
      status: 'failed',
      processing_error_code: 'VIDEO_PROCESSING_FAILED',
    });
    expect(rm).toHaveBeenCalledWith(workspace, {
      force: true,
      recursive: true,
    });
    expect(storage.storeThumbnail).not.toHaveBeenCalled();
  });

  it('rethrows transient failures and marks the video failed only on the final attempt', async () => {
    const error = new Error('storage unavailable');
    storage.downloadSource.mockRejectedValue(error);
    await expect(processor.process(job)).rejects.toBe(error);
    expect(manager.update).toHaveBeenCalledTimes(1);
    manager.findOneBy.mockResolvedValueOnce({
      id,
      status: VideoStatus.PROCESSING,
    });
    await expect(processor.process({ ...job, attemptsMade: 2 })).rejects.toBe(
      error,
    );
    const failure = manager.update.mock.calls.at(-1)?.[2];
    expect(failure).toEqual({
      status: 'failed',
      processing_error_code: 'VIDEO_PROCESSING_FAILED',
    });
    expect(rm).toHaveBeenCalledTimes(2);
  });
});
