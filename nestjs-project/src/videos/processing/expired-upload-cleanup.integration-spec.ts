import {
  createVideoUploadTestApp,
  validUpload,
} from '../../test/create-video-upload-test-app';
import { prepareVideoCompletion } from '../../test/prepare-video-completion';
import { S3StorageService } from '../storage/s3-storage.service';
import { VideosService } from '../videos.service';
import { ExpiredUploadCleanup } from './expired-upload-cleanup.service';

const DAY_MS = 86400000;

describe('ExpiredUploadCleanup (PostgreSQL and MinIO integration)', () => {
  let fixture: Awaited<ReturnType<typeof createVideoUploadTestApp>>;
  let storage: S3StorageService;
  let service: VideosService;
  let cleanup: ExpiredUploadCleanup;

  beforeAll(async () => {
    fixture = await createVideoUploadTestApp({ startRelay: false });
    storage = fixture.app.get(S3StorageService);
    service = fixture.app.get(VideosService);
    cleanup = new ExpiredUploadCleanup(fixture.db, storage, fixture.config);
  });
  beforeEach(async () => fixture.reset());
  afterEach(async () => fixture.cleanup());
  afterAll(async () => fixture?.close());

  it('aborts drafts older than seven days and preserves the ones inside the active window', async () => {
    const { channel } = await fixture.createOwner();
    const expired = await service.createUpload(channel.user_id, validUpload);
    const current = await service.createUpload(channel.user_id, validUpload);
    const now = new Date();
    await fixture.videos.update(expired.id, {
      updated_at: new Date(now.getTime() - 8 * DAY_MS),
    });
    await fixture.videos.update(current.id, {
      updated_at: new Date(now.getTime() - 6 * DAY_MS),
    });
    const old = await fixture.videos.findOneByOrFail({ id: expired.id });

    await cleanup.sweep(now);

    await expect(
      fixture.videos.findOneByOrFail({ id: expired.id }),
    ).resolves.toMatchObject({
      status: 'draft',
      multipart_upload_id: null,
    });
    await expect(
      storage.listParts(old.source_object_key, old.multipart_upload_id!),
    ).rejects.toMatchObject({
      errorCode: 'VIDEO_STORAGE_UNAVAILABLE',
    });
    const surviving = await fixture.videos.findOneByOrFail({ id: current.id });
    expect(surviving.multipart_upload_id).toBeTruthy();
    await expect(
      storage.listParts(
        surviving.source_object_key,
        surviving.multipart_upload_id!,
      ),
    ).resolves.toEqual([]);
  });

  it('preserves a draft that received a direct part recently even if the DB timestamp is old', async () => {
    const { id, parts } = await prepareVideoCompletion(fixture);
    const now = new Date();
    await fixture.videos.update(id, {
      updated_at: new Date(now.getTime() - 8 * DAY_MS),
    });

    await cleanup.sweep(now);

    const surviving = await fixture.videos.findOneByOrFail({ id });
    expect(surviving.multipart_upload_id).toBeTruthy();
    expect(surviving.updated_at.getTime()).toBeGreaterThan(
      now.getTime() - DAY_MS,
    );
    await expect(
      storage.listParts(
        surviving.source_object_key,
        surviving.multipart_upload_id!,
      ),
    ).resolves.toMatchObject(parts);
  });
});
