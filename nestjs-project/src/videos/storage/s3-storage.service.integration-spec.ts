import { randomUUID } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { envValidationSchema } from '../../config/env.validation';
import videosConfig from '../../config/videos.config';
import { putSignedPart } from '../../test/put-signed-part';
import { S3StorageService } from './s3-storage.service';

describe('S3StorageService (MinIO integration)', () => {
  let config: ReturnType<typeof videosConfig>;
  let storage: S3StorageService;
  let module: TestingModule;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          load: [videosConfig],
          validationSchema: envValidationSchema,
        }),
      ],
      providers: [S3StorageService],
    }).compile();
    config = module.get<ReturnType<typeof videosConfig>>(videosConfig.KEY);
    storage = module.get(S3StorageService);
  });

  afterAll(async () => module?.close());

  it('creates an upload, signs a working public URL, lists the uploaded part and aborts it', async () => {
    const key = `test/multipart/${randomUUID()}`;
    const uploadId = await storage.beginUpload(key, 'video/mp4');
    const body = Buffer.from('test video part');

    try {
      await expect(storage.listParts(key, uploadId)).resolves.toEqual([]);
      const url = await storage.signPart(key, uploadId, 1, new Date());
      const signed = new URL(url);
      expect(signed.host).toBe(new URL(config.storage.publicEndpoint).host);
      expect(signed.searchParams.get('X-Amz-Expires')).toBe('900');

      const etag = await putSignedPart(
        url,
        config.storage.internalEndpoint,
        body,
      );
      await expect(storage.listParts(key, uploadId)).resolves.toEqual([
        { partNumber: 1, etag, sizeBytes: body.length },
      ]);
    } finally {
      await storage.abortUpload(key, uploadId);
    }

    await expect(storage.listParts(key, uploadId)).rejects.toMatchObject({
      errorCode: 'VIDEO_STORAGE_UNAVAILABLE',
    });
  });
});
