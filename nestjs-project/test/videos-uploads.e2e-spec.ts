import { ListMultipartUploadsCommand, S3Client } from '@aws-sdk/client-s3';
import videosConfig, {
  MAX_VIDEO_SIZE_BYTES,
  VIDEO_PART_SIZE_BYTES,
} from '../src/config/videos.config';
import {
  createVideoUploadTestApp,
  validUpload,
} from '../src/test/create-video-upload-test-app';
import { putSignedPart } from '../src/test/put-signed-part';
import type {
  SignedPartsResponseDto,
  VideoUploadResponseDto,
} from '../src/videos/dto/video-upload-responses.dto';

describe('videos-uploads', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let client: S3Client;
  let config: ReturnType<typeof videosConfig>;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp();
    config = fixture.app.get<ReturnType<typeof videosConfig>>(videosConfig.KEY);
    client = new S3Client({
      endpoint: config.storage.internalEndpoint,
      region: config.storage.region,
      credentials: {
        accessKeyId: config.storage.accessKeyId,
        secretAccessKey: config.storage.secretAccessKey,
      },
      forcePathStyle: true,
    });
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => {
    client?.destroy();
    await fixture?.close();
  });

  test('creates-owner-draft-and-multipart-upload', async () => {
    const { channel, authorization } = await fixture.createOwner();
    const response = await fixture.http
      .post('/videos/uploads')
      .set('Authorization', authorization)
      .send(validUpload)
      .expect(201);
    const draft = response.body as VideoUploadResponseDto;
    expect(draft.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(draft.publicId).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(draft).toEqual({
      id: draft.id,
      publicId: draft.publicId,
      status: 'draft',
      partSizeBytes: 67108864,
      totalParts: 1,
      expiresAt: draft.expiresAt,
    });
    const video = await fixture.videos.findOneByOrFail({ id: draft.id });
    expect(video.channel_id).toBe(channel.id);
    expect(video.status).toBe('draft');
    expect(draft.expiresAt).toBe(
      new Date(video.created_at.getTime() + 604800000).toISOString(),
    );

    const { Uploads } = await client.send(
      new ListMultipartUploadsCommand({
        Bucket: config.storage.videoBucket,
        Prefix: `videos/${draft.id}/source`,
      }),
    );
    expect(Uploads).toEqual([
      expect.objectContaining({
        Key: `videos/${draft.id}/source`,
        UploadId: video.multipart_upload_id,
      }),
    ]);
  });

  test('rejects-invalid-upload-metadata-and-size', async () => {
    const { channel, authorization } = await fixture.createOwner();
    const list = new ListMultipartUploadsCommand({
      Bucket: config.storage.videoBucket,
      Prefix: 'videos/',
    });
    const before = (await client.send(list)).Uploads;
    for (const invalid of [
      { sizeBytes: MAX_VIDEO_SIZE_BYTES + 1 },
      { sizeBytes: 0 },
      { sizeBytes: -1 },
      { title: {} },
      { contentType: 'text/plain' },
    ]) {
      const response = await fixture.http
        .post('/videos/uploads')
        .set('Authorization', authorization)
        .send({ ...validUpload, ...invalid })
        .expect(400);
      expect(response.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    }
    await expect(
      fixture.videos.countBy({ channel_id: channel.id }),
    ).resolves.toBe(0);
    expect((await client.send(list)).Uploads).toEqual(before);
  });

  test('derives-part-count-from-fixed-part-size', async () => {
    const { authorization } = await fixture.createOwner();
    for (const [sizeBytes, totalParts] of [
      [1, 1],
      [VIDEO_PART_SIZE_BYTES, 1],
      [MAX_VIDEO_SIZE_BYTES, 160],
    ]) {
      const response = await fixture.http
        .post('/videos/uploads')
        .set('Authorization', authorization)
        .send({ ...validUpload, sizeBytes })
        .expect(201);
      expect(response.body).toMatchObject({
        partSizeBytes: 67108864,
        totalParts,
      });
    }
  });

  test('lists-uploaded-parts-and-reissues-expired-part-urls', async () => {
    const { authorization } = await fixture.createOwner();
    const response = await fixture.http
      .post('/videos/uploads')
      .set('Authorization', authorization)
      .send({ ...validUpload, sizeBytes: VIDEO_PART_SIZE_BYTES + 1 })
      .expect(201);
    const { id } = response.body as VideoUploadResponseDto;
    const path = `/videos/${id}/upload-parts`;
    const initial = await fixture.http
      .post(path)
      .set('Authorization', authorization)
      .send({ partNumbers: [1] })
      .expect(200);
    const body = Buffer.alloc(VIDEO_PART_SIZE_BYTES);
    const initialUrls = initial.body as SignedPartsResponseDto;
    const etag = await putSignedPart(
      initialUrls.uploads[0].url,
      config.storage.internalEndpoint,
      body,
    );

    const listed = await fixture.http
      .get(path)
      .set('Authorization', authorization)
      .expect(200);
    expect(listed.body).toEqual({
      parts: [{ partNumber: 1, etag, sizeBytes: body.length }],
      totalParts: 2,
    });

    const renewed = await fixture.http
      .post(path)
      .set('Authorization', authorization)
      .send({ partNumbers: [2] })
      .expect(200);
    const {
      uploads: [part],
      expiresInSeconds,
    } = renewed.body as SignedPartsResponseDto;
    const signedUrl = new URL(part.url);
    expect(part.partNumber).toBe(2);
    expect(expiresInSeconds).toBe(900);
    expect(signedUrl.searchParams.get('X-Amz-Expires')).toBe('900');
    const signedAt = signedUrl.searchParams.get('X-Amz-Date')!;
    const expectedExpiry = Date.UTC(
      Number(signedAt.slice(0, 4)),
      Number(signedAt.slice(4, 6)) - 1,
      Number(signedAt.slice(6, 8)),
      Number(signedAt.slice(9, 11)),
      Number(signedAt.slice(11, 13)),
      Number(signedAt.slice(13, 15)) + 900,
    );
    expect(Date.parse(part.expiresAt)).toBe(expectedExpiry);

    const invalid = await fixture.http
      .post(path)
      .set('Authorization', authorization)
      .send({
        partNumbers: [2],
        uploadId: 'caller-selected',
        key: 'caller-selected',
      })
      .expect(400);
    expect(invalid.body).toMatchObject({ error: 'VALIDATION_ERROR' });
  });

  test('blocks-another-channel-from-reading-or-signing-upload-parts', async () => {
    const { authorization } = await fixture.createOwner();
    const other = await fixture.createOwner();
    const response = await fixture.http
      .post('/videos/uploads')
      .set('Authorization', authorization)
      .send(validUpload)
      .expect(201);
    const { id } = response.body as VideoUploadResponseDto;
    const path = `/videos/${id}`;
    const responses = [
      await fixture.http
        .get(path)
        .set('Authorization', other.authorization)
        .expect(403),
      await fixture.http
        .get(`${path}/upload-parts`)
        .set('Authorization', other.authorization)
        .expect(403),
      await fixture.http
        .post(`${path}/upload-parts`)
        .set('Authorization', other.authorization)
        .send({ partNumbers: [1] })
        .expect(403),
    ];
    for (const denied of responses) {
      expect(denied.body).toEqual({
        statusCode: 403,
        error: 'VIDEO_FORBIDDEN',
        message: 'This video is not accessible to the caller',
      });
    }
  });
});
