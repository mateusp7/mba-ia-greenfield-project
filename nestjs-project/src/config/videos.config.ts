import { registerAs } from '@nestjs/config';

export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 ** 3;
export const VIDEO_PART_SIZE_BYTES = 64 * 1024 ** 2;

export default registerAs('videos', () => ({
  storage: {
    internalEndpoint: process.env.S3_INTERNAL_ENDPOINT!,
    publicEndpoint: process.env.S3_PUBLIC_ENDPOINT!,
    region: process.env.S3_REGION!,
    accessKeyId: process.env.S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
    videoBucket: process.env.S3_VIDEO_BUCKET!,
    thumbnailBucket: process.env.S3_THUMBNAIL_BUCKET!,
  },
  partSizeBytes: VIDEO_PART_SIZE_BYTES,
  maxSizeBytes: Number(process.env.VIDEO_MAX_SIZE_BYTES),
  draftTtlSeconds: Number(process.env.VIDEO_DRAFT_TTL_SECONDS),
  uploadUrlTtlSeconds: Number(process.env.VIDEO_UPLOAD_URL_TTL_SECONDS),
  deliveryUrlTtlSeconds: Number(process.env.VIDEO_DELIVERY_URL_TTL_SECONDS),
}));
