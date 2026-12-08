import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateVideosAndVideoProcessingOutbox1796679075647 implements MigrationInterface {
  name = 'CreateVideosAndVideoProcessingOutbox1796679075647';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "public"."videos_status_enum"
      AS ENUM ('draft', 'queued', 'processing', 'ready', 'failed')
    `);
    await queryRunner.query(`
      CREATE TABLE "videos" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "public_id" varchar(16) NOT NULL,
        "channel_id" uuid NOT NULL,
        "title" varchar(200) NOT NULL,
        "status" "public"."videos_status_enum" NOT NULL DEFAULT 'draft',
        "source_object_key" varchar(512) NOT NULL,
        "thumbnail_object_key" varchar(512),
        "multipart_upload_id" varchar(512),
        "original_filename" varchar(255) NOT NULL,
        "content_type" varchar(127) NOT NULL,
        "expected_size_bytes" bigint NOT NULL,
        "duration_seconds" numeric(12,3),
        "media_metadata" jsonb,
        "processing_error_code" varchar(64),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_e4c86c0cf95aff16e9fb8220f6b" PRIMARY KEY ("id"),
        CONSTRAINT "ck_videos_expected_size"
          CHECK ("expected_size_bytes" BETWEEN 1 AND 10737418240),
        CONSTRAINT "fk_videos_channel" FOREIGN KEY ("channel_id") REFERENCES "channels" ("id")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_videos_public_id" ON "videos" ("public_id")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_videos_source_object_key" ON "videos" ("source_object_key")
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_videos_channel_status" ON "videos" ("channel_id", "status")
    `);
    await queryRunner.query(`
      CREATE TABLE "video_processing_outbox" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "video_id" uuid NOT NULL,
        "event_type" varchar(64) NOT NULL,
        "payload" jsonb NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "published_at" timestamptz,
        "attempts" integer NOT NULL DEFAULT 0,
        "last_error" text,
        CONSTRAINT "PK_39dcfd3c9dbeb68310241a09b72" PRIMARY KEY ("id"),
        CONSTRAINT "REL_b5164922ea5553e56eeb637863" UNIQUE ("video_id"),
        CONSTRAINT "ck_video_outbox_event_type"
          CHECK ("event_type" = 'video.processing.requested'),
        CONSTRAINT "fk_video_outbox_video" FOREIGN KEY ("video_id") REFERENCES "videos" ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "idx_video_outbox_pending"
      ON "video_processing_outbox" ("created_at") WHERE "published_at" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "video_processing_outbox"');
    await queryRunner.query('DROP TABLE "videos"');
    await queryRunner.query('DROP TYPE "public"."videos_status_enum"');
  }
}
