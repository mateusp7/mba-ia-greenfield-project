import { CompleteMultipartUploadCommand } from '@aws-sdk/client-s3';
import type {
  VideoUploadResponseDto,
  SignedPartsResponseDto,
} from '../videos/dto/video-upload-responses.dto';
import type { Video } from '../videos/entities/video.entity';
import type { UploadPartReference } from '../videos/storage/s3-storage.service';
import {
  createVideoUploadTestApp,
  validUpload,
} from './create-video-upload-test-app';
import { putSignedPart } from './put-signed-part';

type Fixture = Awaited<ReturnType<typeof createVideoUploadTestApp>>;

export async function prepareVideoCompletion(
  fixture: Fixture,
  options: { declaredSize?: number; body?: Buffer } = {},
) {
  const body = options.body ?? Buffer.from('source bytes');
  const { authorization, channel } = await fixture.createOwner();
  const created = await fixture.http
    .post('/videos/uploads')
    .set('Authorization', authorization)
    .send({ ...validUpload, sizeBytes: options.declaredSize ?? body.length })
    .expect(201);
  const { id } = created.body as VideoUploadResponseDto;
  const signed = await fixture.http
    .post(`/videos/${id}/upload-parts`)
    .set('Authorization', authorization)
    .send({ partNumbers: [1] })
    .expect(200);
  const { uploads } = signed.body as SignedPartsResponseDto;
  const etag = await putSignedPart(
    uploads[0].url,
    fixture.config.storage.internalEndpoint,
    body,
  );
  const parts = [{ partNumber: 1, etag }];

  return { id, authorization, userId: channel.user_id, parts, body };
}

export async function assembleInStorage(
  fixture: Fixture,
  video: Video,
  parts: UploadPartReference[],
): Promise<void> {
  await fixture.s3.send(
    new CompleteMultipartUploadCommand({
      Bucket: fixture.config.storage.videoBucket,
      Key: video.source_object_key,
      UploadId: video.multipart_upload_id!,
      MultipartUpload: {
        Parts: parts.map(({ etag, partNumber }) => ({
          ETag: etag,
          PartNumber: partNumber,
        })),
      },
    }),
  );
}

export async function rejectOutboxInsert(fixture: Fixture, videoId: string) {
  await fixture.db.query(
    `ALTER TABLE video_processing_outbox ADD CONSTRAINT test_reject_video_event
     CHECK (video_id <> '${videoId}'::uuid) NOT VALID`,
  );
  return async () => {
    await fixture.db.query(
      'ALTER TABLE video_processing_outbox DROP CONSTRAINT test_reject_video_event',
    );
  };
}
