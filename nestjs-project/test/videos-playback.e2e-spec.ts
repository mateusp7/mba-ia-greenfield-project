import { createVideoUploadTestApp } from '../src/test/create-video-upload-test-app';
import {
  requestDelivery,
  storeReadyVideo,
} from '../src/test/video-delivery-fixtures';
import { videoDraft } from '../src/test/video-fixtures';
import type {
  VideoDownloadResponseDto,
  VideoPlaybackResponseDto,
} from '../src/videos/dto/video-delivery-responses.dto';
import { VideoStatus } from '../src/videos/entities/video.entity';

describe('videos-playback', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let internalEndpoint: string;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp({ startRelay: false });
    internalEndpoint = fixture.config.storage.internalEndpoint;
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => fixture?.close());

  it('issues a one-hour playback URL for an otherwise private object', async () => {
    const { video } = await storeReadyVideo(fixture);
    const before = Math.floor(Date.now() / 1000) * 1000;
    const response = await fixture.http
      .get(`/videos/${video.public_id}/playback`)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    const { url, expiresAt } = response.body as VideoPlaybackResponseDto;
    const after = Math.floor(Date.now() / 1000) * 1000;
    expect(response.body).toEqual({ url, expiresAt, contentType: 'video/mp4' });
    expect(Date.parse(expiresAt)).toBeGreaterThanOrEqual(before + 3_600_000);
    expect(Date.parse(expiresAt)).toBeLessThanOrEqual(after + 3_600_000);

    const signed = new URL(url);
    expect(signed.searchParams.get('X-Amz-Expires')).toBe('3600');
    signed.search = '';
    const unsigned = await requestDelivery(signed.href, internalEndpoint);
    expect(unsigned.status).toBe(403);
  });

  it('streams two byte ranges directly from MinIO with one URL', async () => {
    const { video, body } = await storeReadyVideo(fixture);
    const response = await fixture.http
      .get(`/videos/${video.public_id}/playback`)
      .expect(200);
    const { url } = response.body as VideoPlaybackResponseDto;

    for (const [start, end] of [
      [0, 99],
      [150, 199],
    ]) {
      const partial = await requestDelivery(url, internalEndpoint, {
        headers: { range: `bytes=${start}-${end}` },
      });
      expect(partial.status).toBe(206);
      expect(partial.headers['content-range']).toBe(
        `bytes ${start}-${end}/${body.length}`,
      );
      expect(partial.body).toEqual(body.subarray(start, end + 1));
    }
  });

  it('serves downloads as a sanitized attachment and playback inline', async () => {
    const { video, body } = await storeReadyVideo(
      fixture,
      'folder\\bad/clip\r\n.mp4',
    );
    const path = `/videos/${video.public_id}`;
    const response = await fixture.http.get(`${path}/download`).expect(200);
    const { url, expiresAt, filename } =
      response.body as VideoDownloadResponseDto;
    expect(response.body).toEqual({
      url,
      expiresAt,
      filename: 'folder_bad_clip__.mp4',
    });
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('3600');

    const download = await requestDelivery(url, internalEndpoint);
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toBe(
      `attachment; filename="${filename}"`,
    );
    expect(download.body).toEqual(body);

    const playback = await fixture.http.get(`${path}/playback`).expect(200);
    const inline = await requestDelivery(
      (playback.body as VideoPlaybackResponseDto).url,
      internalEndpoint,
    );
    expect(inline.status).toBe(200);
    expect(inline.headers['content-disposition']).toBeUndefined();
  });

  it('rejects missing, draft and processing videos for anonymous callers and the owner', async () => {
    const { channel, authorization } = await fixture.createOwner();
    const draft = await fixture.videos.save(videoDraft(channel.id));
    const processing = await fixture.videos.save({
      ...videoDraft(channel.id),
      status: VideoStatus.PROCESSING,
    });
    for (const route of ['playback', 'download']) {
      const missing = await fixture.http
        .get(`/videos/missing/${route}`)
        .expect(404);
      expect(missing.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });

      for (const video of [draft, processing]) {
        const path = `/videos/${video.public_id}/${route}`;
        for (const headers of [{}, { Authorization: authorization }]) {
          const blocked = await fixture.http.get(path).set(headers).expect(409);
          expect(blocked.body).toMatchObject({ error: 'VIDEO_NOT_READY' });
        }
      }
    }
  });
});
