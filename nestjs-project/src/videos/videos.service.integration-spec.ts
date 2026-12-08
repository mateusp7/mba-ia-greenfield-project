import { createVideoUploadTestApp } from '../test/create-video-upload-test-app';
import {
  assembleInStorage,
  prepareVideoCompletion,
} from '../test/prepare-video-completion';
import { S3StorageService } from './storage/s3-storage.service';
import { VideosService } from './videos.service';

describe('VideosService upload completion (integration)', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let service: VideosService;
  let storage: S3StorageService;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp({ startRelay: false });
    service = fixture.app.get(VideosService);
    storage = fixture.app.get(S3StorageService);
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => fixture?.close());

  it('assembles matching MinIO parts and confirms the stored object length', async () => {
    const { id, userId, parts, body } = await prepareVideoCompletion(fixture);
    const video = await fixture.videos.findOneByOrFail({ id });
    await expect(
      storage.getSourceSize(video.source_object_key),
    ).resolves.toBeNull();
    await expect(service.completeUpload(userId, id, parts)).resolves.toEqual({
      id,
      status: 'queued',
      processingAccepted: true,
    });
    await expect(storage.getSourceSize(video.source_object_key)).resolves.toBe(
      body.length,
    );
  });

  it('rejects reordered part descriptors before assembling the object', async () => {
    const { id, userId, parts } = await prepareVideoCompletion(fixture, {
      declaredSize: fixture.config.partSizeBytes + 1,
    });
    await expect(
      service.completeUpload(userId, id, [
        { partNumber: 2, etag: parts[0].etag },
        parts[0],
      ]),
    ).rejects.toMatchObject({ errorCode: 'VIDEO_UPLOAD_INCOMPLETE' });
    await expect(fixture.outbox.countBy({ video_id: id })).resolves.toBe(0);
  });

  it('rejects an already assembled object whose HEAD size differs from the draft', async () => {
    const { id, userId, parts, body } = await prepareVideoCompletion(fixture, {
      declaredSize: 30,
    });
    const video = await fixture.videos.findOneByOrFail({ id });
    await assembleInStorage(fixture, video, parts);
    await expect(storage.getSourceSize(video.source_object_key)).resolves.toBe(
      body.length,
    );
    await expect(
      service.completeUpload(userId, id, parts),
    ).rejects.toMatchObject({
      errorCode: 'VIDEO_UPLOAD_INCOMPLETE',
    });
    await expect(fixture.videos.findOneByOrFail({ id })).resolves.toMatchObject(
      { status: 'draft' },
    );
    await expect(fixture.outbox.countBy({ video_id: id })).resolves.toBe(0);
  });
});
