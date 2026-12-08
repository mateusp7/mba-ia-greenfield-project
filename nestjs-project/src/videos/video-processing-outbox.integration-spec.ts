import { createVideoUploadTestApp } from '../test/create-video-upload-test-app';
import {
  prepareVideoCompletion,
  rejectOutboxInsert,
} from '../test/prepare-video-completion';
import { VIDEO_PROCESSING_REQUESTED } from './entities/video-processing-outbox.entity';
import { VideosService } from './videos.service';

describe('Video processing outbox transaction (integration)', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let service: VideosService;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp({ startRelay: false });
    service = fixture.app.get(VideosService);
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => fixture?.close());

  it('commits queued and one pending event, including under concurrent completion', async () => {
    const { id, userId, parts } = await prepareVideoCompletion(fixture);
    const result = await Promise.all([
      service.completeUpload(userId, id, parts),
      service.completeUpload(userId, id, parts),
    ]);
    expect(result[0]).toEqual(result[1]);
    const video = await fixture.videos.findOneByOrFail({ id });
    expect(video.status).toBe('queued');
    expect(video.multipart_upload_id).toBeNull();
    const rows = await fixture.outbox.findBy({ video_id: id });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event_type: VIDEO_PROCESSING_REQUESTED,
      payload: { videoId: id, sourceObjectKey: video.source_object_key },
      published_at: null,
    });
  });

  it('rolls back the status when the outbox insert fails and can retry against the assembled object', async () => {
    const { id, userId, parts } = await prepareVideoCompletion(fixture);
    const restore = await rejectOutboxInsert(fixture, id);
    try {
      await expect(
        service.completeUpload(userId, id, parts),
      ).rejects.toMatchObject({
        driverError: { code: '23514', constraint: 'test_reject_video_event' },
      });
      await expect(
        fixture.videos.findOneByOrFail({ id }),
      ).resolves.toMatchObject({ status: 'draft' });
      await expect(fixture.outbox.countBy({ video_id: id })).resolves.toBe(0);
    } finally {
      await restore();
    }

    await expect(
      service.completeUpload(userId, id, parts),
    ).resolves.toMatchObject({ status: 'queued' });
    await expect(fixture.outbox.countBy({ video_id: id })).resolves.toBe(1);
  });
});
