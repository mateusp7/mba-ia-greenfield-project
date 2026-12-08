import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  S3ClientConfig,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import videosConfig from '../../config/videos.config';
import { VideoStorageUnavailableException } from '../videos.exceptions';

export interface UploadPartReference {
  partNumber: number;
  etag: string;
}

export function isStorageError(error: unknown, ...names: string[]): boolean {
  return (
    error instanceof VideoStorageUnavailableException &&
    error.cause instanceof S3ServiceException &&
    names.includes(error.cause.name)
  );
}

@Injectable()
export class S3StorageService implements OnModuleDestroy {
  private readonly storage: S3Client;
  private readonly signer: S3Client;

  constructor(
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {
    const settings = config.storage;
    const options: S3ClientConfig = {
      region: settings.region,
      credentials: {
        accessKeyId: settings.accessKeyId,
        secretAccessKey: settings.secretAccessKey,
      },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
    };
    this.storage = new S3Client({
      ...options,
      endpoint: settings.internalEndpoint,
    });
    this.signer = new S3Client({
      ...options,
      endpoint: settings.publicEndpoint,
    });
  }

  onModuleDestroy(): void {
    this.storage.destroy();
    this.signer.destroy();
  }

  beginUpload(key: string, contentType: string): Promise<string> {
    return this.withStorageError(async () => {
      const result = await this.storage.send(
        new CreateMultipartUploadCommand({
          Bucket: this.config.storage.videoBucket,
          Key: key,
          ContentType: contentType,
        }),
      );
      if (!result.UploadId) {
        throw new Error('Storage returned no multipart upload ID');
      }
      return result.UploadId;
    });
  }

  abortUpload(key: string, uploadId: string): Promise<void> {
    return this.withStorageError(async () => {
      await this.storage.send(
        new AbortMultipartUploadCommand({
          Bucket: this.config.storage.videoBucket,
          Key: key,
          UploadId: uploadId,
        }),
      );
    });
  }

  async listParts(key: string, uploadId: string) {
    const parts = await this.readParts(key, uploadId);
    return parts.map(({ partNumber, etag, sizeBytes }) => ({
      partNumber,
      etag,
      sizeBytes,
    }));
  }

  async lastUploadedPartAt(
    key: string,
    uploadId: string,
  ): Promise<Date | null> {
    const parts = await this.readParts(key, uploadId);
    return parts.reduce<Date | null>(
      (latest, { lastModified }) =>
        lastModified && (!latest || lastModified > latest)
          ? lastModified
          : latest,
      null,
    );
  }

  async downloadSource(
    key: string,
    destination: string,
    expectedSize: number,
  ): Promise<void> {
    await this.withStorageError(async () => {
      const signal = AbortSignal.timeout(30 * 60 * 1000);
      const result = await this.storage.send(
        new GetObjectCommand({
          Bucket: this.config.storage.videoBucket,
          Key: key,
        }),
        { abortSignal: signal },
      );
      if (!(result.Body instanceof Readable)) {
        throw new Error('Storage did not return a readable source');
      }
      if (result.ContentLength !== expectedSize) {
        result.Body.destroy();
        throw new Error('Stored source length differs from the video record');
      }
      await pipeline(
        result.Body,
        createWriteStream(destination, { flags: 'wx' }),
        { signal },
      );
      if ((await stat(destination)).size !== expectedSize) {
        throw new Error(
          'Downloaded source length differs from the video record',
        );
      }
    });
  }

  async storeThumbnail(key: string, file: string): Promise<void> {
    await this.withStorageError(async () => {
      const { size } = await stat(file);
      const body = createReadStream(file);
      try {
        await this.storage.send(
          new PutObjectCommand({
            Bucket: this.config.storage.thumbnailBucket,
            Key: key,
            Body: body,
            ContentLength: size,
            ContentType: 'image/jpeg',
            IfNoneMatch: '*',
          }),
          { abortSignal: AbortSignal.timeout(30_000) },
        );
      } catch (error) {
        // A prior attempt may have written the deterministic thumbnail before committing.
        if (
          !(error instanceof S3ServiceException) ||
          error.$metadata.httpStatusCode !== 412
        ) {
          throw error;
        }
      } finally {
        body.destroy();
      }
    });
  }

  private readParts(key: string, uploadId: string) {
    return this.withStorageError(async () => {
      const parts: {
        partNumber: number;
        etag: string;
        sizeBytes: number;
        lastModified?: Date;
      }[] = [];
      let marker: string | undefined;
      do {
        const page = await this.storage.send(
          new ListPartsCommand({
            Bucket: this.config.storage.videoBucket,
            Key: key,
            UploadId: uploadId,
            PartNumberMarker: marker,
          }),
        );
        for (const part of page.Parts ?? []) {
          if (
            part.PartNumber === undefined ||
            !part.ETag ||
            part.Size === undefined
          ) {
            throw new Error('Storage returned an incomplete part descriptor');
          }
          parts.push({
            partNumber: part.PartNumber,
            etag: part.ETag,
            sizeBytes: part.Size,
            lastModified: part.LastModified,
          });
        }
        if (
          page.IsTruncated &&
          (!page.NextPartNumberMarker || page.NextPartNumberMarker === marker)
        ) {
          throw new Error('Storage returned an invalid continuation marker');
        }
        marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
      } while (marker);
      return parts;
    });
  }

  signPart(
    key: string,
    uploadId: string,
    partNumber: number,
    signingDate: Date,
  ) {
    return this.withStorageError(() =>
      getSignedUrl(
        this.signer,
        new UploadPartCommand({
          Bucket: this.config.storage.videoBucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: partNumber,
        }),
        { expiresIn: this.config.uploadUrlTtlSeconds, signingDate },
      ),
    );
  }

  completeUpload(
    key: string,
    uploadId: string,
    parts: UploadPartReference[],
  ): Promise<void> {
    return this.withStorageError(async () => {
      await this.storage.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.config.storage.videoBucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: parts.map(({ partNumber, etag }) => ({
              PartNumber: partNumber,
              ETag: etag,
            })),
          },
        }),
      );
    });
  }

  async getSourceSize(key: string): Promise<number | null> {
    try {
      return await this.withStorageError(async () => {
        const result = await this.storage.send(
          new HeadObjectCommand({
            Bucket: this.config.storage.videoBucket,
            Key: key,
          }),
        );
        if (result.ContentLength === undefined) {
          throw new Error('Storage returned no source object length');
        }
        return result.ContentLength;
      });
    } catch (error) {
      if (isStorageError(error, 'NotFound', 'NoSuchKey')) return null;
      throw error;
    }
  }

  signThumbnail(key: string): Promise<string> {
    return this.withStorageError(() =>
      getSignedUrl(
        this.signer,
        new GetObjectCommand({
          Bucket: this.config.storage.thumbnailBucket,
          Key: key,
        }),
        { expiresIn: this.config.deliveryUrlTtlSeconds },
      ),
    );
  }

  signPlayback(key: string, contentType: string): Promise<string> {
    return this.signGetObject(key, { ResponseContentType: contentType });
  }

  signDownload(key: string, filename: string): Promise<string> {
    return this.signGetObject(key, {
      ResponseContentDisposition: `attachment; filename="${filename.replace(/["\\\\]/g, '_')}"`,
    });
  }

  private signGetObject(
    key: string,
    overrides: { ResponseContentType?: string; ResponseContentDisposition?: string },
  ): Promise<string> {
    return this.withStorageError(() =>
      getSignedUrl(
        this.signer,
        new GetObjectCommand({
          Bucket: this.config.storage.videoBucket,
          Key: key,
          ...overrides,
        }),
        { expiresIn: this.config.deliveryUrlTtlSeconds },
      ),
    );
  }

  private async withStorageError<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw new VideoStorageUnavailableException(error);
    }
  }
}
