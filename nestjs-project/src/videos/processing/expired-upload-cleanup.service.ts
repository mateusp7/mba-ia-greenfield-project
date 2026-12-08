import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { DataSource, LessThanOrEqual, MoreThan, IsNull, Not } from 'typeorm';
import videosConfig from '../../config/videos.config';
import { Video, VideoStatus } from '../entities/video.entity';
import {
  isStorageError,
  S3StorageService,
} from '../storage/s3-storage.service';

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const PAGE_SIZE = 50;

@Injectable()
export class ExpiredUploadCleanup
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(ExpiredUploadCleanup.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;

  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: S3StorageService,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  onApplicationBootstrap(): void {
    this.scheduleSweep();
    this.timer = setInterval(() => this.scheduleSweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  async sweep(now = new Date()): Promise<void> {
    const cutoff = new Date(now.getTime() - this.config.draftTtlSeconds * 1000);
    const criteria = {
      status: VideoStatus.DRAFT,
      updated_at: LessThanOrEqual(cutoff),
      multipart_upload_id: Not(IsNull()),
    };
    let afterId: string | undefined;

    while (true) {
      const drafts = await this.dataSource.getRepository(Video).find({
        select: { id: true },
        where: { ...criteria, ...(afterId && { id: MoreThan(afterId) }) },
        order: { id: 'ASC' },
        take: PAGE_SIZE,
      });
      for (const { id } of drafts) {
        try {
          await this.dataSource.transaction(async (manager) => {
            const video = await manager.findOne(Video, {
              where: { ...criteria, id },
              lock: { mode: 'pessimistic_write', onLocked: 'skip_locked' },
            });
            if (!video?.multipart_upload_id) return;
            const result = await this.expireDraft(
              video,
              video.multipart_upload_id,
              cutoff,
            );
            if (result) await manager.update(Video, id, result);
          });
        } catch (error) {
          this.logger.warn(`Could not expire upload for video ${id}`, error);
        }
      }
      if (drafts.length < PAGE_SIZE) return;
      afterId = drafts.at(-1)?.id;
    }
  }

  private async expireDraft(
    video: Video,
    uploadId: string,
    cutoff: Date,
  ): Promise<{ multipart_upload_id: null } | { updated_at: Date } | undefined> {
    const key = video.source_object_key;
    try {
      const lastPart = await this.storage.lastUploadedPartAt(key, uploadId);
      if (lastPart && lastPart > cutoff) return { updated_at: lastPart };
      await this.storage.abortUpload(key, uploadId);
    } catch (error) {
      if (!isStorageError(error, 'NoSuchUpload')) throw error;
    }
    // A completion may already have assembled the source but still need its DB commit.
    if (
      (await this.storage.getSourceSize(key)) ===
      Number(video.expected_size_bytes)
    )
      return;
    return { multipart_upload_id: null };
  }

  private scheduleSweep(): void {
    this.running ??= this.sweep()
      .catch((error: unknown) =>
        this.logger.error('Expired upload sweep failed', error),
      )
      .finally(() => {
        this.running = undefined;
      });
  }
}
