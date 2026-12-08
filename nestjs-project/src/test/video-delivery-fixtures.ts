import { PutObjectCommand } from '@aws-sdk/client-s3';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { VideoStatus } from '../videos/entities/video.entity';
import type { createVideoUploadTestApp } from './create-video-upload-test-app';
import { videoDraft } from './video-fixtures';

type Fixture = Awaited<ReturnType<typeof createVideoUploadTestApp>>;

export async function storeReadyVideo(
  fixture: Fixture,
  originalFilename = 'video.mp4',
) {
  const { channel } = await fixture.createOwner();
  const draft = videoDraft(channel.id);
  const body = Buffer.from(Array.from({ length: 256 }, (_, index) => index));
  const video = await fixture.videos.save({
    ...draft,
    status: VideoStatus.READY,
    original_filename: originalFilename,
    expected_size_bytes: String(body.length),
  });
  await fixture.s3.send(
    new PutObjectCommand({
      Bucket: fixture.config.storage.videoBucket,
      Key: video.source_object_key,
      ContentType: video.content_type,
      Body: body,
    }),
  );
  return { video, body };
}

export function requestDelivery(
  url: string,
  internalEndpoint: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  const signed = new URL(url);
  const internal = new URL(internalEndpoint);
  const request = internal.protocol === 'https:' ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    // Route over the Compose network while preserving the browser-facing signed Host.
    const req = request(
      internal,
      {
        method: options.method ?? 'GET',
        path: signed.pathname + signed.search,
        headers: { ...options.headers, host: signed.host },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.setTimeout(5000, () =>
      req.destroy(new Error('MinIO request timed out')),
    );
    req.on('error', reject);
    req.end();
  });
}
