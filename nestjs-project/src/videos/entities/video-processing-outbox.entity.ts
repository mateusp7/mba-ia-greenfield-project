import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Video } from './video.entity';

export const VIDEO_PROCESSING_REQUESTED = 'video.processing.requested';

export interface VideoProcessingPayload {
  videoId: string;
  sourceObjectKey: string;
}

@Entity('video_processing_outbox')
@Index('idx_video_outbox_pending', ['created_at'], {
  where: '"published_at" IS NULL',
})
@Check(
  'ck_video_outbox_event_type',
  `"event_type" = '${VIDEO_PROCESSING_REQUESTED}'`,
)
export class VideoProcessingOutbox {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  video_id: string;

  @OneToOne(() => Video, (video) => video.processing_outbox, {
    nullable: false,
  })
  @JoinColumn({
    name: 'video_id',
    foreignKeyConstraintName: 'fk_video_outbox_video',
  })
  video: Relation<Video>;

  @Column({ type: 'varchar', length: 64 })
  event_type: typeof VIDEO_PROCESSING_REQUESTED;

  @Column({ type: 'jsonb' })
  payload: VideoProcessingPayload;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @Column({ type: 'timestamptz', nullable: true })
  published_at: Date | null;

  @Column({ type: 'integer', default: 0 })
  attempts: number;

  @Column({ type: 'text', nullable: true })
  last_error: string | null;
}
