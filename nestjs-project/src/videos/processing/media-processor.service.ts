import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { isNativeError } from 'node:util/types';
import { Injectable } from '@nestjs/common';

const MAX_DURATION_SECONDS = 999_999_999.999;
const LOCAL_MEDIA_INPUT = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,ogg,flv,asf,mxf',
];

export class InvalidVideoMediaError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'InvalidVideoMediaError';
  }
}

interface MediaStream {
  index?: number;
  codec_type?: string;
  duration?: string;
  disposition?: { attached_pic?: number };
}

interface ProbeMetadata {
  format?: { duration?: string };
  streams?: MediaStream[];
}

@Injectable()
export class MediaProcessorService {
  async process(sourcePath: string, thumbnailPath: string) {
    const output = await this.run('ffprobe', [
      '-v',
      'error',
      ...LOCAL_MEDIA_INPUT,
      '-show_format',
      '-show_streams',
      '-of',
      'json',
      sourcePath,
    ]);
    const metadata = JSON.parse(output.toString('utf8')) as ProbeMetadata;
    const video = metadata.streams?.find(
      (stream) =>
        stream.codec_type === 'video' &&
        stream.disposition?.attached_pic !== 1 &&
        typeof stream.index === 'number' &&
        Number.isInteger(stream.index) &&
        stream.index >= 0,
    );
    const duration = [metadata.format?.duration, video?.duration]
      .map(Number)
      .find(
        (seconds) =>
          Number.isFinite(seconds) &&
          seconds >= 0.001 &&
          seconds <= MAX_DURATION_SECONDS,
      );
    if (video?.index === undefined || duration === undefined) {
      throw new InvalidVideoMediaError(
        'A timed video stream could not be found',
      );
    }

    const timestamp = Math.min(1, duration / 2);
    let thumbnail = await this.extractFrame(sourcePath, video.index, timestamp);
    if (thumbnail.length === 0) {
      thumbnail = await this.extractFrame(sourcePath, video.index, 0);
    }
    if (thumbnail.length === 0) {
      throw new InvalidVideoMediaError('The video stream produced no frame');
    }
    await writeFile(thumbnailPath, thumbnail, { flag: 'wx' });
    return { durationSeconds: duration.toFixed(3), metadata: { ...metadata } };
  }

  private extractFrame(
    sourcePath: string,
    streamIndex: number,
    timestamp: number,
  ) {
    return this.run('ffmpeg', [
      '-v',
      'error',
      '-nostdin',
      ...LOCAL_MEDIA_INPUT,
      '-ss',
      timestamp.toFixed(6),
      '-i',
      sourcePath,
      '-map',
      `0:${streamIndex}`,
      '-threads',
      '1',
      '-frames:v',
      '1',
      '-vf',
      'scale=640:640:force_original_aspect_ratio=decrease',
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      'pipe:1',
    ]);
  }

  private async run(
    binary: 'ffprobe' | 'ffmpeg',
    args: string[],
  ): Promise<Buffer> {
    try {
      return await new Promise<Buffer>((resolve, reject) => {
        execFile(
          binary,
          args,
          {
            encoding: 'buffer',
            timeout: 30_000,
            maxBuffer: 2 * 1024 ** 2,
            killSignal: 'SIGKILL',
          },
          (error, stdout) => {
            if (error)
              reject(
                isNativeError(error)
                  ? error
                  : new Error('Media subprocess failed', { cause: error }),
              );
            else resolve(stdout);
          },
        );
      });
    } catch (error) {
      const failure = error as {
        code?: unknown;
        killed?: boolean;
        signal?: string;
      };
      if (
        typeof failure.code === 'number' &&
        !failure.killed &&
        !failure.signal
      ) {
        throw new InvalidVideoMediaError(
          `${binary} could not read the video`,
          error,
        );
      }
      throw error;
    }
  }
}
