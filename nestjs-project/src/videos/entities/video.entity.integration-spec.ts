import { randomUUID } from 'node:crypto';
import type { QueryRunner } from 'typeorm';
import { MAX_VIDEO_SIZE_BYTES } from '../../config/videos.config';
import { createTestDataSource } from '../../test/create-test-data-source';
import { createVideoChannel, videoDraft } from '../../test/video-fixtures';
import { Video, VideoStatus } from './video.entity';

describe('Video entity (integration)', () => {
  const source = createTestDataSource({ synchronize: false });
  let runner: QueryRunner;
  let channelId: string;

  beforeAll(async () => {
    await source.initialize();
  });

  beforeEach(async () => {
    runner = source.createQueryRunner();
    await runner.startTransaction();
    channelId = (await createVideoChannel(runner.manager)).id;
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

  it('persists a draft linked to its channel and accepts exactly 10 GiB', async () => {
    const saved = await runner.manager.save(Video, {
      ...videoDraft(channelId),
      expected_size_bytes: String(MAX_VIDEO_SIZE_BYTES),
    });
    const video = await runner.manager.findOneOrFail(Video, {
      where: { id: saved.id },
      relations: { channel: true },
    });

    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(video.channel.id).toBe(channelId);
    expect(video.expected_size_bytes).toBe(String(MAX_VIDEO_SIZE_BYTES));
    expect(video.duration_seconds).toBeNull();
  });

  it('preserves millisecond precision and JSON metadata when processing succeeds', async () => {
    const saved = await runner.manager.save(Video, {
      ...videoDraft(channelId),
      status: VideoStatus.READY,
      duration_seconds: '123.456',
      media_metadata: { format: 'mp4', streams: [{ codec: 'h264' }] },
    });

    const video = await runner.manager.findOneByOrFail(Video, { id: saved.id });

    expect(video.duration_seconds).toBe('123.456');
    expect(video.media_metadata).toEqual({
      format: 'mp4',
      streams: [{ codec: 'h264' }],
    });
  });

  it('rejects a nonexistent channel', async () => {
    await expect(
      runner.manager.insert(Video, videoDraft(randomUUID())),
    ).rejects.toMatchObject({
      driverError: { code: '23503', constraint: 'fk_videos_channel' },
    });
  });

  it.each([
    ['public_id', 'uq_videos_public_id'],
    ['source_object_key', 'uq_videos_source_object_key'],
  ] as const)('rejects a duplicate %s', async (field, constraint) => {
    const first = videoDraft(channelId);
    await runner.manager.insert(Video, first);

    await expect(
      runner.manager.insert(Video, {
        ...videoDraft(channelId),
        [field]: first[field],
      }),
    ).rejects.toMatchObject({ driverError: { code: '23505', constraint } });
  });

  it.each([0, MAX_VIDEO_SIZE_BYTES + 1])(
    'rejects an expected size of %i bytes',
    async (size) => {
      await expect(
        runner.manager.insert(Video, {
          ...videoDraft(channelId),
          expected_size_bytes: String(size),
        }),
      ).rejects.toMatchObject({
        driverError: { code: '23514', constraint: 'ck_videos_expected_size' },
      });
    },
  );

  it('limits video status to the five lifecycle states', async () => {
    const [result] = await runner.manager.query<{ states: string[] }[]>(
      'SELECT enum_range(NULL::videos_status_enum)::text[] AS states',
    );
    expect(result.states).toEqual(Object.values(VideoStatus));

    const draft = videoDraft(channelId);
    await runner.manager.insert(Video, draft);
    await expect(
      runner.query('UPDATE videos SET status = $1 WHERE id = $2', [
        'unknown',
        draft.id,
      ]),
    ).rejects.toMatchObject({ driverError: { code: '22P02' } });
  });
});
