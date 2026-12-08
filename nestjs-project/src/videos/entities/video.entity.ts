import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import { MAX_VIDEO_SIZE_BYTES } from '../../config/videos.config';
import { VideoProcessingOutbox } from './video-processing-outbox.entity';

export enum VideoStatus {
  DRAFT = 'draft',
  QUEUED = 'queued',
  PROCESSING = 'processing',
  READY = 'ready',
  FAILED = 'failed',
}

@Entity('videos')
@Index('uq_videos_public_id', ['public_id'], { unique: true })
@Index('uq_videos_source_object_key', ['source_object_key'], { unique: true })
@Index('idx_videos_channel_status', ['channel_id', 'status'])
@Check(
  'ck_videos_expected_size',
  `"expected_size_bytes" BETWEEN 1 AND ${MAX_VIDEO_SIZE_BYTES}`,
)
export class Video {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16 })
  public_id: string;

  @Column({ type: 'uuid' })
  channel_id: string;

  @ManyToOne(() => Channel, (channel) => channel.videos, { nullable: false })
  @JoinColumn({
    name: 'channel_id',
    foreignKeyConstraintName: 'fk_videos_channel',
  })
  channel: Relation<Channel>;

  @OneToOne(() => VideoProcessingOutbox, (outbox) => outbox.video)
  processing_outbox?: Relation<VideoProcessingOutbox> | null;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({
    type: 'enum',
    enum: VideoStatus,
    default: VideoStatus.DRAFT,
  })
  status: VideoStatus;

  @Column({ type: 'varchar', length: 512 })
  source_object_key: string;

  @Column({ type: 'varchar', length: 512, nullable: true })
  thumbnail_object_key: string | null;

  @Column({ type: 'varchar', length: 512, nullable: true })
  multipart_upload_id: string | null;

  @Column({ type: 'varchar', length: 255 })
  original_filename: string;

  @Column({ type: 'varchar', length: 127 })
  content_type: string;

  @Column({ type: 'bigint' })
  expected_size_bytes: string;

  @Column({ type: 'numeric', precision: 12, scale: 3, nullable: true })
  duration_seconds: string | null;

  @Column({ type: 'jsonb', nullable: true })
  media_metadata: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  processing_error_code: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
