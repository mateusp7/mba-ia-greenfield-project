import { randomUUID } from 'node:crypto';
import {
  createVideoUploadTestApp,
  validUpload,
} from '../src/test/create-video-upload-test-app';
import type { VideoUploadResponseDto } from '../src/videos/dto/video-upload-responses.dto';
import { prepareVideoCompletion } from '../src/test/prepare-video-completion';
import { VideoStatus } from '../src/videos/entities/video.entity';

describe('videos', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp();
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => fixture?.close());

  it('requires a valid bearer token on every upload route', async () => {
    const path = `/videos/${randomUUID()}`;
    await fixture.http.post('/videos/uploads').send(validUpload).expect(401);
    await fixture.http.get(path).expect(401);
    await fixture.http
      .get(`${path}/upload-parts`)
      .set('Authorization', 'Bearer invalid')
      .expect(401);
    await fixture.http
      .post(`${path}/upload-parts`)
      .send({ partNumbers: [1] })
      .expect(401);
  });

  it('returns only status fields to the owner and rejects repeat or out-of-range parts', async () => {
    const { authorization } = await fixture.createOwner();
    const created = await fixture.http
      .post('/videos/uploads')
      .set('Authorization', authorization)
      .send(validUpload)
      .expect(201);
    const { id, publicId } = created.body as VideoUploadResponseDto;
    const path = `/videos/${id}`;
    const status = await fixture.http
      .get(path)
      .set('Authorization', authorization)
      .expect(200);
    expect(status.body).toEqual({
      id,
      publicId,
      title: validUpload.title,
      status: 'draft',
      durationSeconds: null,
      thumbnailUrl: null,
      processingErrorCode: null,
    });
    for (const partNumbers of [[1, 1], [2]]) {
      const rejected = await fixture.http
        .post(`${path}/upload-parts`)
        .set('Authorization', authorization)
        .send({ partNumbers })
        .expect(400);
      expect(rejected.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    }
  });

  it('returns the contract errors for missing videos and closed uploads', async () => {
    const { authorization } = await fixture.createOwner();
    const missing = await fixture.http
      .get(`/videos/${randomUUID()}`)
      .set('Authorization', authorization)
      .expect(404);
    expect(missing.body).toMatchObject({ error: 'VIDEO_NOT_FOUND' });
    const created = await fixture.http
      .post('/videos/uploads')
      .set('Authorization', authorization)
      .send(validUpload)
      .expect(201);
    const { id } = created.body as VideoUploadResponseDto;
    await fixture.videos.update(id, { status: VideoStatus.QUEUED });
    const path = `/videos/${id}/upload-parts`;
    const listed = await fixture.http
      .get(path)
      .set('Authorization', authorization)
      .expect(409);
    const signed = await fixture.http
      .post(path)
      .set('Authorization', authorization)
      .send({ partNumbers: [1] })
      .expect(409);
    expect(listed.body).toMatchObject({ error: 'VIDEO_UPLOAD_NOT_OPEN' });
    expect(signed.body).toMatchObject({ error: 'VIDEO_UPLOAD_NOT_OPEN' });
  });

  it('returns public delivery envelopes while keeping draft status owner-only', async () => {
    const { authorization } = await fixture.createOwner();
    const created = await fixture.http
      .post('/videos/uploads')
      .set('Authorization', authorization)
      .send(validUpload)
      .expect(201);
    const { id, publicId } = created.body as VideoUploadResponseDto;

    await fixture.http.get(`/videos/${id}`).expect(401);
    await fixture.http
      .get(`/videos/${id}`)
      .set('Authorization', authorization)
      .expect(200);
    await fixture.http.get(`/videos/${publicId}/playback`).expect(409, {
      statusCode: 409,
      error: 'VIDEO_NOT_READY',
      message: 'Video is not ready for delivery',
    });
    await fixture.http.get(`/videos/${id}/download`).expect(404, {
      statusCode: 404,
      error: 'VIDEO_NOT_FOUND',
      message: 'Video not found',
    });
  });

  it('requires the owner and well-formed parts to complete an upload', async () => {
    const { id, parts, authorization } = await prepareVideoCompletion(fixture);
    const other = await fixture.createOwner();
    const path = `/videos/${id}/complete`;
    await fixture.http.post(path).send({ parts }).expect(401);
    const forbidden = await fixture.http
      .post(path)
      .set('Authorization', other.authorization)
      .send({ parts })
      .expect(403);
    expect(forbidden.body).toMatchObject({ error: 'VIDEO_FORBIDDEN' });
    const invalid = await fixture.http
      .post(path)
      .set('Authorization', authorization)
      .send({ parts: [{ partNumber: 'one', etag: {} }] })
      .expect(400);
    expect(invalid.body).toMatchObject({ error: 'VALIDATION_ERROR' });
    await expect(fixture.outbox.countBy({ video_id: id })).resolves.toBe(0);
  });
});
