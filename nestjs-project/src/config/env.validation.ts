import * as Joi from 'joi';
import { MAX_VIDEO_SIZE_BYTES } from './videos.config';

const s3Endpoint = Joi.string().uri({ scheme: ['http', 'https'] });
const bucketName = Joi.string()
  .min(3)
  .max(63)
  .pattern(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/);
const seconds = Joi.number().integer().positive();

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  DB_HOST: Joi.string().default('localhost'),
  DB_PORT: Joi.number().default(5432),
  DB_USERNAME: Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_NAME: Joi.string().required(),
  JWT_SECRET: Joi.string().required(),
  JWT_REFRESH_SECRET: Joi.string().required(),
  JWT_ACCESS_EXPIRATION: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRATION: Joi.string().default('7d'),
  CONFIRMATION_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  PASSWORD_RESET_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  APP_URL: Joi.string().uri().default('http://localhost:3000'),
  MAIL_HOST: Joi.string().default('mailpit'),
  MAIL_PORT: Joi.number().default(1025),
  MAIL_FROM: Joi.string().default('"StreamTube" <noreply@streamtube.com>'),
  SWAGGER_ENABLED: Joi.string().valid('true', 'false').default('false'),
  REDIS_HOST: Joi.string().hostname().default('redis'),
  REDIS_PORT: Joi.number().port().min(1).default(6379),
  REDIS_PASSWORD: Joi.string(),
  S3_INTERNAL_ENDPOINT: s3Endpoint.default('http://minio:9000'),
  S3_PUBLIC_ENDPOINT: s3Endpoint.default('http://localhost:9000'),
  S3_REGION: Joi.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: Joi.string()
    .min(3)
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.required(),
      otherwise: Joi.string().default('streamtube'),
    }),
  S3_SECRET_ACCESS_KEY: Joi.string()
    .min(8)
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.required(),
      otherwise: Joi.string().default('streamtube-local'),
    }),
  S3_VIDEO_BUCKET: bucketName.default('video-originals'),
  S3_THUMBNAIL_BUCKET: bucketName
    .invalid(Joi.ref('S3_VIDEO_BUCKET'))
    .default('video-thumbnails'),
  VIDEO_MAX_SIZE_BYTES: Joi.number()
    .integer()
    .min(1)
    .max(MAX_VIDEO_SIZE_BYTES)
    .default(MAX_VIDEO_SIZE_BYTES),
  VIDEO_DRAFT_TTL_SECONDS: seconds.default(7 * 24 * 60 * 60),
  VIDEO_UPLOAD_URL_TTL_SECONDS: seconds.max(604800).default(900),
  VIDEO_DELIVERY_URL_TTL_SECONDS: seconds.max(604800).default(3600),
});
