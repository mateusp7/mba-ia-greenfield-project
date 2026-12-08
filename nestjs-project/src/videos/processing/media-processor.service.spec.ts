import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import {
  InvalidVideoMediaError,
  MediaProcessorService,
} from './media-processor.service';

jest.mock('node:child_process', () => ({ execFile: jest.fn() }));
jest.mock('node:fs/promises', () => ({ writeFile: jest.fn() }));

type ExecCallback = (
  error: Error | null,
  stdout: Buffer,
  stderr: Buffer,
) => void;
const exec = execFile as unknown as jest.Mock<
  void,
  [string, string[], { timeout: number; maxBuffer: number }, ExecCallback]
>;
const sourcePath = '/test/source';
const thumbnailPath = '/test/thumbnail.jpg';

function queueOutput(value: Buffer | string) {
  exec.mockImplementationOnce((_binary, _args, _options, callback) => {
    callback(null, Buffer.from(value), Buffer.alloc(0));
  });
}

describe('MediaProcessorService', () => {
  const service = new MediaProcessorService();

  beforeEach(() => jest.resetAllMocks());

  it.each([
    ['0.400', '0.200000'],
    ['40.0', '1.000000'],
  ])(
    'extracts metadata and a bounded thumbnail timestamp for %s seconds',
    async (duration, timestamp) => {
      const metadata = {
        format: { duration, format_name: 'mov,mp4' },
        streams: [
          { index: 0, codec_type: 'audio' },
          { index: 1, codec_type: 'video', disposition: { attached_pic: 1 } },
          { index: 2, codec_type: 'video' },
        ],
      };
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
      queueOutput(JSON.stringify(metadata));
      queueOutput(jpeg);

      await expect(service.process(sourcePath, thumbnailPath)).resolves.toEqual(
        {
          durationSeconds: Number(duration).toFixed(3),
          metadata,
        },
      );
      const [probe, frame] = exec.mock.calls;
      expect(probe[0]).toBe('ffprobe');
      expect(probe[1]).toContain('-show_streams');
      expect(probe[2].timeout).toBe(30000);
      expect(probe[2].maxBuffer).toBe(2097152);
      expect(frame[0]).toBe('ffmpeg');
      expect(
        frame[1].slice(frame[1].indexOf('-ss'), frame[1].indexOf('-ss') + 2),
      ).toEqual(['-ss', timestamp]);
      expect(frame[1]).toContain('0:2');
      expect(writeFile).toHaveBeenCalledWith(thumbnailPath, jpeg, {
        flag: 'wx',
      });
    },
  );

  it.each(['N/A', '0', '-1', '1e18', 'Infinity'])(
    'rejects unusable duration %s',
    async (duration) => {
      queueOutput(
        JSON.stringify({
          format: { duration },
          streams: [{ codec_type: 'video', index: 0 }],
        }),
      );
      await expect(
        service.process(sourcePath, thumbnailPath),
      ).rejects.toBeInstanceOf(InvalidVideoMediaError);
      expect(exec).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects audio-only inputs', async () => {
    queueOutput(
      JSON.stringify({
        format: { duration: '10' },
        streams: [{ codec_type: 'audio', index: 0 }],
      }),
    );
    await expect(
      service.process(sourcePath, thumbnailPath),
    ).rejects.toBeInstanceOf(InvalidVideoMediaError);
  });

  it('maps a probe rejection to invalid media and keeps timeouts retryable', async () => {
    const invalid = Object.assign(new Error('decode failed'), { code: 1 });
    const timeout = Object.assign(new Error('timed out'), {
      killed: true,
      signal: 'SIGKILL',
    });
    for (const error of [invalid, timeout]) {
      exec.mockImplementationOnce((_binary, _args, _options, callback) => {
        callback(error, Buffer.alloc(0), Buffer.alloc(0));
      });
    }
    await expect(
      service.process(sourcePath, thumbnailPath),
    ).rejects.toBeInstanceOf(InvalidVideoMediaError);
    await expect(service.process(sourcePath, thumbnailPath)).rejects.toBe(
      timeout,
    );
  });
});
