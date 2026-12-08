import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videosConfig, {
  MAX_VIDEO_SIZE_BYTES,
  VIDEO_PART_SIZE_BYTES,
} from '../config/videos.config';
import { Video, VideoStatus } from './entities/video.entity';
import { S3StorageService } from './storage/s3-storage.service';
import { VideosService } from './videos.service';

const upload = {
  title: 'Clip',
  originalFilename: 'C:\\fakepath\\clip.mp4',
  contentType: 'video/mp4',
  sizeBytes: VIDEO_PART_SIZE_BYTES + 1,
};
const userId = randomUUID();
const videoId = randomUUID();
const channelId = randomUUID();

function publicIdCollision() {
  return new QueryFailedError(
    'INSERT',
    [],
    Object.assign(new Error('duplicate'), {
      code: '23505',
      constraint: 'uq_videos_public_id',
    }),
  );
}

describe('VideosService', () => {
  const videos = { insert: jest.fn(), findOne: jest.fn(), findOneBy: jest.fn() };
  const channels = { findByOwnerId: jest.fn() };
  const storage = {
    beginUpload: jest.fn<Promise<string>, [string, string]>(),
    abortUpload: jest.fn(),
    listParts: jest.fn(),
    signPart: jest.fn(),
    signPlayback: jest.fn(),
    signDownload: jest.fn(),
  };
  let service: VideosService;

  beforeEach(async () => {
    jest.resetAllMocks();
    channels.findByOwnerId.mockResolvedValue({ id: channelId });
    storage.beginUpload.mockResolvedValue('storage-upload-id');
    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: DataSource, useValue: {} },
        { provide: getRepositoryToken(Video), useValue: videos },
        { provide: ChannelsService, useValue: channels },
        { provide: S3StorageService, useValue: storage },
        {
          provide: videosConfig.KEY,
          useValue: {
            maxSizeBytes: MAX_VIDEO_SIZE_BYTES,
            partSizeBytes: VIDEO_PART_SIZE_BYTES,
            draftTtlSeconds: 604800,
            uploadUrlTtlSeconds: 900,
            deliveryUrlTtlSeconds: 3600,
          },
        },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  it('signs playback and attachment downloads only for ready videos', async () => {
    const video = { public_id: 'public', status: VideoStatus.READY, source_object_key: 'videos/a/source', content_type: 'video/mp4', original_filename: 'folder\\bad\u0000 name.mp4' };
    videos.findOneBy.mockResolvedValue(video);
    storage.signPlayback.mockResolvedValue('play-url');
    storage.signDownload.mockResolvedValue('download-url');
    const before = Date.now();
    await expect(service.getPlayback('public')).resolves.toMatchObject({ url: 'play-url', contentType: 'video/mp4' });
    const download = await service.getDownload('public');
    expect(download).toMatchObject({ url: 'download-url', filename: 'folder_bad_ name.mp4' });
    expect(Date.parse(download.expiresAt)).toBeGreaterThanOrEqual(before + 3600000);
    expect(storage.signPlayback).toHaveBeenCalledWith(video.source_object_key, 'video/mp4');
    expect(storage.signDownload).toHaveBeenCalledWith(video.source_object_key, 'folder_bad_ name.mp4');
    videos.findOneBy.mockResolvedValue({ ...video, status: VideoStatus.DRAFT });
    await expect(service.getPlayback('public')).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_READY' });
  });

  it.each([
    [1, 1],
    [VIDEO_PART_SIZE_BYTES, 1],
    [VIDEO_PART_SIZE_BYTES + 1, 2],
    [MAX_VIDEO_SIZE_BYTES, 160],
  ])('allocates parts for %i declared bytes', async (sizeBytes, totalParts) => {
    const result = await service.createUpload(userId, { ...upload, sizeBytes });
    expect(result.totalParts).toBe(totalParts);
    expect(storage.beginUpload).toHaveBeenCalledWith(
      `videos/${result.id}/source`,
      'video/mp4',
    );
    expect(videos.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        channel_id: channelId,
        public_id: result.publicId,
        multipart_upload_id: 'storage-upload-id',
        expected_size_bytes: String(sizeBytes),
        original_filename: 'clip.mp4',
      }),
    );
  });

  it('rejects an oversized upload before contacting storage', async () => {
    await expect(
      service.createUpload(userId, {
        ...upload,
        sizeBytes: MAX_VIDEO_SIZE_BYTES + 1,
      }),
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
    expect(storage.beginUpload).not.toHaveBeenCalled();
  });

  it('retries a public ID collision using the same multipart upload', async () => {
    videos.insert.mockRejectedValueOnce(publicIdCollision());
    const draft = await service.createUpload(userId, upload);
    expect(storage.beginUpload).toHaveBeenCalledTimes(1);
    expect(videos.insert).toHaveBeenCalledTimes(2);
    expect(videos.insert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: draft.id,
        public_id: draft.publicId,
        multipart_upload_id: 'storage-upload-id',
      }),
    );
    expect(storage.abortUpload).not.toHaveBeenCalled();
  });

  it('aborts the multipart upload after exhausting ID attempts', async () => {
    videos.insert.mockRejectedValue(publicIdCollision());
    await expect(service.createUpload(userId, upload)).rejects.toMatchObject({
      errorCode: 'VIDEO_PUBLIC_ID_CONFLICT',
    });
    expect(videos.insert).toHaveBeenCalledTimes(3);
    expect(storage.abortUpload).toHaveBeenCalledTimes(1);
  });

  it('aborts the created upload and propagates an unrelated persistence failure', async () => {
    const failure = new Error('database unavailable');
    videos.insert.mockRejectedValueOnce(failure);
    await expect(service.createUpload(userId, upload)).rejects.toBe(failure);
    expect(videos.insert).toHaveBeenCalledTimes(1);
    const [key] = storage.beginUpload.mock.calls[0];
    expect(storage.abortUpload).toHaveBeenCalledWith(key, 'storage-upload-id');
  });

  it('persists no draft if multipart initiation fails', async () => {
    const failure = new Error('storage unavailable');
    storage.beginUpload.mockRejectedValueOnce(failure);
    await expect(service.createUpload(userId, upload)).rejects.toBe(failure);
    expect(videos.insert).not.toHaveBeenCalled();
  });

  it('checks ownership before querying storage', async () => {
    videos.findOne.mockResolvedValue({
      channel: { user_id: randomUUID() },
      status: VideoStatus.DRAFT,
    });
    await expect(
      service.listUploadParts(userId, videoId),
    ).rejects.toMatchObject({ errorCode: 'VIDEO_FORBIDDEN' });
    expect(storage.listParts).not.toHaveBeenCalled();
  });

  it('checks upload state before signing parts', async () => {
    videos.findOne.mockResolvedValue({
      channel: { user_id: userId },
      status: VideoStatus.QUEUED,
    });
    await expect(
      service.signUploadParts(userId, videoId, [1]),
    ).rejects.toMatchObject({
      errorCode: 'VIDEO_UPLOAD_NOT_OPEN',
    });
    expect(storage.signPart).not.toHaveBeenCalled();
  });
});
