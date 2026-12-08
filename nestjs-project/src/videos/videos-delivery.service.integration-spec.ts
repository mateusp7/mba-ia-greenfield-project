import { createVideoUploadTestApp } from '../test/create-video-upload-test-app';
import {
  requestDelivery,
  storeReadyVideo,
} from '../test/video-delivery-fixtures';
import { VideosDeliveryService } from './videos-delivery.service';

describe('VideosDeliveryService (PostgreSQL and MinIO)', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let service: VideosDeliveryService;
  let internalEndpoint: string;
  const origin = process.env.S3_CORS_ORIGIN ?? 'http://localhost:3001';

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp({ startRelay: false });
    service = fixture.app.get(VideosDeliveryService);
    internalEndpoint = fixture.config.storage.internalEndpoint;
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => fixture?.close());

  it('signs the private object for one hour and serves full and partial inline responses', async () => {
    const { video, body } = await storeReadyVideo(fixture);
    const playback = await service.getPlayback(video.public_id);
    const signed = new URL(playback.url);
    expect(signed.host).toBe(
      new URL(fixture.config.storage.publicEndpoint).host,
    );
    expect(signed.searchParams.get('X-Amz-Expires')).toBe('3600');
    const issuedAt = signed.searchParams.get('X-Amz-Date')!;
    const signingDate = Date.parse(
      issuedAt.replace(
        /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,
        '$1-$2-$3T$4:$5:$6Z',
      ),
    );
    expect(Date.parse(playback.expiresAt) - signingDate).toBe(3_600_000);

    const full = await requestDelivery(playback.url, internalEndpoint);
    expect(full.status).toBe(200);
    expect(full.body).toEqual(body);
    expect(full.headers['content-type']).toBe(video.content_type);
    expect(full.headers['content-disposition']).toBeUndefined();

    const partial = await requestDelivery(playback.url, internalEndpoint, {
      headers: { origin, range: 'bytes=0-99' },
    });
    expect(partial.status).toBe(206);
    expect(partial.body).toEqual(body.subarray(0, 100));
    expect(partial.headers).toMatchObject({
      'access-control-allow-origin': origin,
      'accept-ranges': 'bytes',
      'content-length': '100',
      'content-range': `bytes 0-99/${body.length}`,
    });
    expect(partial.headers.etag).toBeDefined();
    const exposed = partial.headers['access-control-expose-headers']
      ?.toLowerCase()
      .split(/,\s*/);
    expect(exposed).toEqual(
      expect.arrayContaining([
        'etag',
        'accept-ranges',
        'content-range',
        'content-length',
      ]),
    );
  });

  it.each([
    ['GET', 'range'],
    ['HEAD', 'range'],
    ['PUT', 'content-type'],
  ])(
    'allows %s from the browser origin with the requested headers',
    async (method, header) => {
      const response = await requestDelivery(
        new URL('/minio/health/ready', fixture.config.storage.publicEndpoint)
          .href,
        internalEndpoint,
        {
          method: 'OPTIONS',
          headers: {
            origin,
            'access-control-request-method': method,
            'access-control-request-headers': header,
          },
        },
      );

      expect(response.status).toBeGreaterThanOrEqual(200);
      expect(response.status).toBeLessThan(300);
      expect(response.headers['access-control-allow-origin']).toBe(origin);
      expect(
        response.headers['access-control-allow-methods']?.split(/,\s*/),
      ).toContain(method);
      expect(
        response.headers['access-control-allow-headers']
          ?.toLowerCase()
          .split(/,\s*/),
      ).toContain(header);
    },
  );

  it('serves the same private object as an attachment with the sanitized filename', async () => {
    const { video, body } = await storeReadyVideo(fixture, 'folder/clip.mp4');
    const download = await service.getDownload(video.public_id);
    const response = await requestDelivery(download.url, internalEndpoint);

    expect(download.filename).toBe('folder_clip.mp4');
    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="folder_clip.mp4"',
    );
    expect(response.body).toEqual(body);
  });
});
