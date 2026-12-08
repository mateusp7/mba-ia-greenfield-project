import { setTimeout as delay } from 'node:timers/promises';
import { createVideoUploadTestApp } from '../src/test/create-video-upload-test-app';
import {
  prepareVideoCompletion,
  rejectOutboxInsert,
} from '../src/test/prepare-video-completion';
import { VIDEO_PROCESSING_REQUESTED } from '../src/videos/entities/video-processing-outbox.entity';
import { VideoProcessingOutboxRelay } from '../src/videos/video-processing-outbox-relay.service';

describe('videos-complete', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let relay: VideoProcessingOutboxRelay;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp();
    relay = fixture.app.get(VideoProcessingOutboxRelay);
    await fixture.queue.waitUntilReady();
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => fixture?.close());

  test('rejects-missing-parts-and-size-mismatch', async () => {
    const { id, authorization, parts } = await prepareVideoCompletion(fixture, {
      declaredSize: 24,
    });
    for (const submitted of [[], [{ ...parts[0], etag: 'wrong' }], parts]) {
      const response = await fixture.http
        .post(`/videos/${id}/complete`)
        .set('Authorization', authorization)
        .send({ parts: submitted })
        .expect(409);
      expect(response.body).toMatchObject({ error: 'VIDEO_UPLOAD_INCOMPLETE' });
      await expect(
        fixture.videos.findOneByOrFail({ id }),
      ).resolves.toMatchObject({ status: 'draft' });
      await expect(fixture.outbox.countBy({ video_id: id })).resolves.toBe(0);
      await expect(fixture.queue.getJob(id)).resolves.toBeUndefined();
    }
  });

  test('commits-queued-state-and-outbox-atomically', async () => {
    const { id, authorization, parts } = await prepareVideoCompletion(fixture);
    const restore = await rejectOutboxInsert(fixture, id);
    try {
      await fixture.http
        .post(`/videos/${id}/complete`)
        .set('Authorization', authorization)
        .send({ parts })
        .expect(500);
      await expect(
        fixture.videos.findOneByOrFail({ id }),
      ).resolves.toMatchObject({ status: 'draft' });
      await expect(fixture.outbox.countBy({ video_id: id })).resolves.toBe(0);
    } finally {
      await restore();
    }

    const response = await fixture.http
      .post(`/videos/${id}/complete`)
      .set('Authorization', authorization)
      .send({ parts })
      .expect(202);
    expect(response.body).toEqual({
      id,
      status: 'queued',
      processingAccepted: true,
    });
    await expect(fixture.videos.findOneByOrFail({ id })).resolves.toMatchObject(
      { status: 'queued' },
    );
    const rows = await fixture.outbox.findBy({ video_id: id });
    expect(rows).toHaveLength(1);
    expect(rows[0].event_type).toBe(VIDEO_PROCESSING_REQUESTED);
  });

  test('republishes-pending-outbox-after-redis-recovery', async () => {
    const { id, authorization, parts } = await prepareVideoCompletion(fixture);
    const client = await fixture.queue.getBackend().connection.client;
    const disconnected = new Promise<void>((resolve) =>
      client.once('end', resolve),
    );
    client.disconnect();
    await disconnected;
    try {
      await fixture.http
        .post(`/videos/${id}/complete`)
        .set('Authorization', authorization)
        .send({ parts })
        .expect(202);
      await relay.publishPending();
      await expect(
        fixture.videos.findOneByOrFail({ id }),
      ).resolves.toMatchObject({ status: 'queued' });
      const pending = await fixture.outbox.findOneByOrFail({ video_id: id });
      expect(pending.published_at).toBeNull();
      expect(pending.last_error).toBeTruthy();
    } finally {
      await client.connect();
    }

    const deadline = Date.now() + 6500;
    let event = await fixture.outbox.findOneByOrFail({ video_id: id });
    while (!event.published_at && Date.now() < deadline) {
      await delay(100);
      event = await fixture.outbox.findOneByOrFail({ video_id: id });
    }
    expect(event.published_at).toBeInstanceOf(Date);
    const job = await fixture.queue.getJob(id);
    expect(job?.id).toBe(id);
  }, 15000);

  test('deduplicates-repeated-completion-and-relay-delivery', async () => {
    const { id, authorization, parts } = await prepareVideoCompletion(fixture);
    for (let repeat = 0; repeat < 2; repeat++) {
      const response = await fixture.http
        .post(`/videos/${id}/complete`)
        .set('Authorization', authorization)
        .send({ parts })
        .expect(202);
      expect(response.body).toEqual({
        id,
        status: 'queued',
        processingAccepted: true,
      });
      await relay.publishPending();
    }
    await expect(fixture.outbox.countBy({ video_id: id })).resolves.toBe(1);
    expect(
      (await fixture.queue.getJobs(['waiting'])).filter((job) => job.id === id),
    ).toHaveLength(1);
  });

  test('configures-bounded-retries-and-exponential-backoff', async () => {
    const { id, authorization, parts } = await prepareVideoCompletion(fixture);
    await fixture.http
      .post(`/videos/${id}/complete`)
      .set('Authorization', authorization)
      .send({ parts })
      .expect(202);
    await relay.publishPending();
    const job = await fixture.queue.getJob(id);
    expect(job?.opts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 86400, count: 1000 },
      removeOnFail: { age: 604800, count: 5000 },
    });
  });
});
