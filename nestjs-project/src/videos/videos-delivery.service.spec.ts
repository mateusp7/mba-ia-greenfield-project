import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Video, VideoStatus } from './entities/video.entity';
import { S3StorageService } from './storage/s3-storage.service';
import { VideosDeliveryService } from './videos-delivery.service';
import { VideoStorageUnavailableException } from './videos.exceptions';

describe('VideosDeliveryService', () => {
  const findOneBy = jest.fn<
    Promise<Partial<Video> | null>,
    [{ public_id: string }]
  >();
  const signSource = jest.fn<
    ReturnType<S3StorageService['signSource']>,
    Parameters<S3StorageService['signSource']>
  >();
  const readyVideo = {
    status: VideoStatus.READY,
    source_object_key: 'videos/internal-id/source',
    content_type: 'video/mp4',
    original_filename: 'clip.mp4',
  };
  const signed = {
    url: 'https://storage.example/video?signature=test',
    expiresAt: '2026-12-07T16:00:00.000Z',
  };
  let service: VideosDeliveryService;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideosDeliveryService,
        { provide: getRepositoryToken(Video), useValue: { findOneBy } },
        { provide: S3StorageService, useValue: { signSource } },
      ],
    }).compile();
    service = module.get(VideosDeliveryService);
    findOneBy.mockResolvedValue(readyVideo);
    signSource.mockResolvedValue(signed);
  });

  it('returns the signer expiry and signs only the source key from the matching public record', async () => {
    await expect(service.getPlayback('public-id')).resolves.toEqual({
      ...signed,
      contentType: 'video/mp4',
    });
    expect(findOneBy).toHaveBeenCalledWith({ public_id: 'public-id' });
    expect(signSource).toHaveBeenCalledWith(readyVideo.source_object_key, {
      ResponseContentType: 'video/mp4',
    });
  });

  it.each([
    [
      'folder\\bad/clip\r\n";.mp4',
      'folder_bad_clip____.mp4',
      'attachment; filename="folder_bad_clip____.mp4"',
    ],
    ['  ..  ', 'video', 'attachment; filename="video"'],
    [
      'café.mp4',
      'café.mp4',
      'attachment; filename="caf_.mp4"; filename*=UTF-8\'\'caf%C3%A9.mp4',
    ],
  ])(
    'sanitizes %j and signs the attachment disposition',
    async (original, filename, disposition) => {
      findOneBy.mockResolvedValue({
        ...readyVideo,
        original_filename: original,
      });

      await expect(service.getDownload('public-id')).resolves.toEqual({
        ...signed,
        filename,
      });
      expect(signSource).toHaveBeenCalledWith(readyVideo.source_object_key, {
        ResponseContentDisposition: disposition,
      });
    },
  );

  it.each([
    VideoStatus.DRAFT,
    VideoStatus.QUEUED,
    VideoStatus.PROCESSING,
    VideoStatus.FAILED,
  ])('never signs delivery URLs for a %s video', async (status) => {
    findOneBy.mockResolvedValue({ ...readyVideo, status });

    await expect(service.getPlayback('public-id')).rejects.toMatchObject({
      errorCode: 'VIDEO_NOT_READY',
    });
    await expect(service.getDownload('public-id')).rejects.toMatchObject({
      errorCode: 'VIDEO_NOT_READY',
    });
    expect(signSource).not.toHaveBeenCalled();
  });

  it('returns not found without calling storage when the public ID is unknown', async () => {
    findOneBy.mockResolvedValue(null);

    await expect(service.getPlayback('missing-id')).rejects.toMatchObject({
      errorCode: 'VIDEO_NOT_FOUND',
    });
    expect(signSource).not.toHaveBeenCalled();
  });

  it('preserves the storage error when signing fails', async () => {
    const error = new VideoStorageUnavailableException(
      new Error('signing failed'),
    );
    signSource.mockRejectedValue(error);

    await expect(service.getDownload('public-id')).rejects.toBe(error);
  });
});
