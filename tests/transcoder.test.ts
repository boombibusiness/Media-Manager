import { describe, expect, it } from 'vitest';
import {
  buildFfmpegArgs,
  getTranscodeExtension,
  parseFfprobeJson,
  parseFfmpegProgressPercent,
  shouldTranscodeForAE,
} from '../src/main/services/transcoder';

describe('After Effects transcoder service (transcoder.ts)', () => {
  it('parses ffprobe JSON video stream codec, dimensions, and duration', () => {
    const sample = JSON.stringify({
      streams: [
        { codec_type: 'audio', codec_name: 'opus' },
        { codec_type: 'video', codec_name: 'av01', width: 3840, height: 2160, duration: '120.5' },
      ],
      format: { duration: '120.5' },
    });

    const probe = parseFfprobeJson(sample);
    expect(probe).toEqual({
      codec: 'av01',
      width: 3840,
      height: 2160,
      durationSec: 120.5,
    });
    expect(parseFfprobeJson('not json')).toBeNull();
  });

  it('evaluates codec and resolution thresholds accurately for landscape & vertical video', () => {
    const av1_4k = { codec: 'av01', width: 3840, height: 2160, durationSec: 60 };
    const av1_4k_vertical = { codec: 'av01', width: 2160, height: 3840, durationSec: 60 };
    const vp9_2k = { codec: 'vp9', width: 2560, height: 1440, durationSec: 60 };
    const av1_1080p = { codec: 'av01', width: 1920, height: 1080, durationSec: 60 };
    const av1_1080p_vertical = { codec: 'av01', width: 1080, height: 1920, durationSec: 60 };
    const h264_4k = { codec: 'h264', width: 3840, height: 2160, durationSec: 60 };

    // Disabled or audioOnly never transcode
    expect(
      shouldTranscodeForAE(av1_4k, {
        aeTranscodeEnabled: false,
        aeTranscodeScope: '4k',
        audioOnly: false,
      })
    ).toBe(false);
    expect(
      shouldTranscodeForAE(av1_4k, {
        aeTranscodeEnabled: true,
        aeTranscodeScope: 'all',
        audioOnly: true,
      })
    ).toBe(false);

    // H.264 is already AE-friendly
    expect(
      shouldTranscodeForAE(h264_4k, {
        aeTranscodeEnabled: true,
        aeTranscodeScope: 'all',
        audioOnly: false,
      })
    ).toBe(false);

    // 4K threshold: matches landscape & vertical 4K, skips 2K and 1080p
    const cfg4k = { aeTranscodeEnabled: true, aeTranscodeScope: '4k' as const, audioOnly: false };
    expect(shouldTranscodeForAE(av1_4k, cfg4k)).toBe(true);
    expect(shouldTranscodeForAE(av1_4k_vertical, cfg4k)).toBe(true);
    expect(shouldTranscodeForAE(vp9_2k, cfg4k)).toBe(false);
    expect(shouldTranscodeForAE(av1_1080p, cfg4k)).toBe(false);
    expect(shouldTranscodeForAE(av1_1080p_vertical, cfg4k)).toBe(false);

    // 2K & 4K threshold: matches 4K and 2K, skips landscape & vertical 1080p
    const cfg2k = { aeTranscodeEnabled: true, aeTranscodeScope: '2k_4k' as const, audioOnly: false };
    expect(shouldTranscodeForAE(av1_4k, cfg2k)).toBe(true);
    expect(shouldTranscodeForAE(vp9_2k, cfg2k)).toBe(true);
    expect(shouldTranscodeForAE(av1_1080p, cfg2k)).toBe(false);
    expect(shouldTranscodeForAE(av1_1080p_vertical, cfg2k)).toBe(false);

    // All resolutions threshold: matches 1080p AV1 too
    const cfgAll = { aeTranscodeEnabled: true, aeTranscodeScope: 'all' as const, audioOnly: false };
    expect(shouldTranscodeForAE(av1_1080p, cfgAll)).toBe(true);
  });

  it('builds ProRes 422 LT, libx264 High, and NVENC ffmpeg argument lists', () => {
    expect(getTranscodeExtension('prores_422_lt')).toBe('.mov');
    expect(getTranscodeExtension('h264_high')).toBe('.mp4');

    const prores = buildFfmpegArgs('in.webm', 'out.mov', 'prores_422_lt', false);
    expect(prores).toContain('prores_ks');
    expect(prores).toContain('yuv422p10le');
    expect(prores).toContain('pcm_s16le');
    expect(prores).toContain('-progress');

    const h264 = buildFfmpegArgs('in.webm', 'out.mp4', 'h264_high', false);
    expect(h264).toContain('libx264');
    expect(h264).toContain('16');
    expect(h264).toContain('+faststart');

    const nvenc = buildFfmpegArgs('in.webm', 'out.mp4', 'h264_high', true);
    expect(nvenc).toContain('h264_nvenc');
    expect(nvenc).toContain('-cq');

    // Preserves Korean/Unicode Windows paths cleanly in argv array
    const unicodePath = 'C:\\Projects\\뉴진스\\4K 직캠_av01.mp4';
    const unicodeOut = 'C:\\Projects\\뉴진스\\4K 직캠_av01.mm_tmp.mov';
    const unicodeArgs = buildFfmpegArgs(unicodePath, unicodeOut, 'prores_422_lt', false);
    expect(unicodeArgs).toContain(unicodePath);
    expect(unicodeArgs).toContain(unicodeOut);
  });

  it('parses ffmpeg -progress pipe:1 microsecond timestamps and CR/LF multi-tick chunks', () => {
    expect(parseFfmpegProgressPercent('frame=100\nout_time_us=50000000\n', 100)).toBe(50);
    expect(parseFfmpegProgressPercent('out_time_us=120000000\n', 100)).toBe(99);
    // Picks the latest tick when multiple CR/LF progress updates arrive in one buffer
    expect(
      parseFfmpegProgressPercent(
        'out_time_us=5000000\r\nout_time_us=10000000\rout_time_us=15000000\r\n',
        20
      )
    ).toBe(75);
    // Ignores negative initial out_time_us values from ffmpeg
    expect(parseFfmpegProgressPercent('out_time_us=-577014\n', 20)).toBeNull();
    // Handles out_time=HH:MM:SS.xx and time=HH:MM:SS.xx formats
    expect(parseFfmpegProgressPercent('out_time=00:00:08.000000\n', 20)).toBe(40);
    expect(parseFfmpegProgressPercent('frame=45 fps=30 time=00:00:12.00\r', 20)).toBe(60);
    expect(parseFfmpegProgressPercent('speed=2.1x\n', 100)).toBeNull();
    expect(parseFfmpegProgressPercent('out_time_us=1000000\n', 0)).toBeNull();
  });
});
