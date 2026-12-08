import { createVideoUploadTestApp } from '../test/create-video-upload-test-app';
import { prepareVideoCompletion } from '../test/prepare-video-completion';
import { VIDEO_PROCESSING_REQUESTED } from './entities/video-processing-outbox.entity';
import { VideoProcessingOutboxRelay } from './video-processing-outbox-relay.service';
import { VideosService } from './videos.service';

describe('VideoProcessingOutboxRelay (Redis integration)', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let service: VideosService;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp({ startRelay: false });
    service = fixture.app.get(VideosService);
    await fixture.queue.waitUntilReady();
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => fixture?.close());

  it('keeps the event pending on failure and recovers it on a new relay startup', async () => {
    const { id, userId, parts } = await prepareVideoCompletion(fixture);
    const client = await fixture.queue.getBackend().connection.client;
    const disconnected = new Promise<void>((resolve) =>
      client.once('end', resolve),
    );
    client.disconnect();
    await disconnected;
    const relay = new VideoProcessingOutboxRelay(fixture.outbox, fixture.queue);
    try {
      await service.completeUpload(userId, id, parts);
      await relay.publishPending();
      const pending = await fixture.outbox.findOneByOrFail({ video_id: id });
      expect(pending.published_at).toBeNull();
      expect(pending.attempts).toBe(1);
      expect(pending.last_error).toBeTruthy();
    } finally {
      await client.connect();
    }

    const restarted = new VideoProcessingOutboxRelay(
      fixture.outbox,
      fixture.queue,
    );
    restarted.onApplicationBootstrap();
    try {
      // Wait for the startup scan already in progress.
      await restarted.publishPending();
      const published = await fixture.outbox.findOneByOrFail({ video_id: id });
      expect(published.published_at).toBeInstanceOf(Date);
      expect(published.attempts).toBe(2);
      expect(published.last_error).toBeNull();
      const job = await fixture.queue.getJob(id);
      expect(job?.name).toBe(VIDEO_PROCESSING_REQUESTED);
      expect(job?.data).toEqual(published.payload);
    } finally {
      await restarted.onModuleDestroy();
    }
  });

  it('replays a missed acknowledgment without duplicating the Redis job', async () => {
    const { id, userId, parts } = await prepareVideoCompletion(fixture);
    await service.completeUpload(userId, id, parts);
    const relay = new VideoProcessingOutboxRelay(fixture.outbox, fixture.queue);
    await relay.publishPending();
    const original = await fixture.queue.getJob(id);
    expect(original).toBeDefined();
    await fixture.outbox.update({ video_id: id }, { published_at: null });
    await relay.publishPending();

    const jobs = await fixture.queue.getJobs(['waiting']);
    expect(jobs.filter((job) => job.id === id)).toHaveLength(1);
    expect((await fixture.queue.getJob(id))?.timestamp).toBe(
      original?.timestamp,
    );
  });
});
