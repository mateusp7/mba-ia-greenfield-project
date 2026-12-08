import { randomUUID } from 'node:crypto';
import type { QueryRunner } from 'typeorm';
import { createTestDataSource } from '../../test/create-test-data-source';
import { createVideoChannel, videoDraft } from '../../test/video-fixtures';
import {
  VIDEO_PROCESSING_REQUESTED,
  VideoProcessingOutbox,
} from './video-processing-outbox.entity';
import { Video } from './video.entity';

describe('VideoProcessingOutbox entity (integration)', () => {
  const source = createTestDataSource({ synchronize: false });
  let runner: QueryRunner;
  let video: Video;

  const outboxRow = (): Pick<
    VideoProcessingOutbox,
    'video_id' | 'event_type' | 'payload'
  > => ({
    video_id: video.id,
    event_type: VIDEO_PROCESSING_REQUESTED,
    payload: { videoId: video.id, sourceObjectKey: video.source_object_key },
  });

  beforeAll(async () => {
    await source.initialize();
  });

  beforeEach(async () => {
    runner = source.createQueryRunner();
    await runner.startTransaction();
    const channel = await createVideoChannel(runner.manager);
    video = await runner.manager.save(Video, videoDraft(channel.id));
  });

  afterEach(async () => {
    try {
      if (runner?.isTransactionActive) {
        await runner.rollbackTransaction();
      }
    } finally {
      await runner?.release();
    }
  });

  afterAll(async () => {
    if (source.isInitialized) {
      await source.destroy();
    }
  });

  it('stores an unpublished event for the video with zero attempts', async () => {
    const event = await runner.manager.save(VideoProcessingOutbox, outboxRow());
    const stored = await runner.manager.findOneOrFail(VideoProcessingOutbox, {
      where: { id: event.id },
      relations: { video: true },
    });

    expect(stored.video.id).toBe(video.id);
    expect(stored.event_type).toBe(VIDEO_PROCESSING_REQUESTED);
    expect(stored.payload).toEqual(outboxRow().payload);
    expect(stored.published_at).toBeNull();
    expect(stored.attempts).toBe(0);
  });

  it('rejects an outbox record for a nonexistent video', async () => {
    await expect(
      runner.manager.insert(VideoProcessingOutbox, {
        ...outboxRow(),
        video_id: randomUUID(),
      }),
    ).rejects.toMatchObject({
      driverError: { code: '23503', constraint: 'fk_video_outbox_video' },
    });
  });

  it('allows only one outbox record per video', async () => {
    await runner.manager.insert(VideoProcessingOutbox, outboxRow());

    await expect(
      runner.manager.insert(VideoProcessingOutbox, outboxRow()),
    ).rejects.toMatchObject({ driverError: { code: '23505' } });
  });

  it('indexes creation order only for unpublished events', async () => {
    const [index] = await runner.manager.query<{ indexdef: string }[]>(
      `SELECT indexdef FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'video_processing_outbox'
         AND indexname = 'idx_video_outbox_pending'`,
    );

    expect(index?.indexdef).toMatch(
      /\(created_at\) WHERE \(published_at IS NULL\)/,
    );
  });
});
