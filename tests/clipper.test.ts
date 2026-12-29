import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHttpByteRange } from '../src/main/protocols';
import {
  buildClipperFfmpegArgs,
  ClipperService,
  getClipperOutputExtension,
  parseFfprobeClipperInfo,
  resolveClipperOutputPath,
  safeRemoveTempPath,
} from '../src/main/services/clipper';
import { ClipperMediaServer } from '../src/main/services/clipper-server';
import { ProcessRegistry } from '../src/main/services/process-registry';
import {
  computeClipperUnsavedState,
  hasClipperUnsavedWork,
  resolveSaveSourceDirectory,
  snapTimelinePosition,
} from '../src/shared/clipper-utils';

describe('HTTP Range header parsing for video streaming (protocols.ts)', () => {
  it('parses closed, open-end, suffix, and clamped byte ranges accurately', () => {
    expect(parseHttpByteRange('bytes=0-1023', 10000)).toEqual({ start: 0, end: 1023 });
    expect(parseHttpByteRange('bytes=5000-', 10000)).toEqual({ start: 5000, end: 9999 });
    expect(parseHttpByteRange('bytes=-500', 10000)).toEqual({ start: 9500, end: 9999 });
    expect(parseHttpByteRange('bytes=9000-20000', 10000)).toEqual({ start: 9000, end: 9999 });
  });

  it('rejects malformed or unsatisfiable ranges', () => {
    expect(parseHttpByteRange(null, 10000)).toBeNull();
    expect(parseHttpByteRange('bytes=-', 10000)).toBeNull();
    expect(parseHttpByteRange('bytes=10000-10001', 10000)).toBeNull();
    expect(parseHttpByteRange('bytes=500-200', 10000)).toBeNull();
    expect(parseHttpByteRange('items=0-10', 10000)).toBeNull();
    expect(parseHttpByteRange('bytes=0-10', 0)).toBeNull();
  });
});

describe('Clipper FFprobe parsing & FFmpeg argument generation (clipper.ts)', () => {
  it('parses video metadata including fractional FPS and codecs', () => {
    const sample = JSON.stringify({
      streams: [
        {
          codec_type: 'video',
          codec_name: 'av01',
          width: 3840,
          height: 2160,
          avg_frame_rate: '60000/1001',
          duration: '157.42',
        },
        {
          codec_type: 'audio',
          codec_name: 'opus',
        },
      ],
      format: { duration: '157.42' },
    });

    const info = parseFfprobeClipperInfo(sample, 'C:\\Videos\\stage_4k.mp4', 123456789);
    expect(info).not.toBeNull();
    expect(info?.width).toBe(3840);
    expect(info?.height).toBe(2160);
    expect(info?.fps).toBeCloseTo(59.94, 2);
    expect(info?.videoCodec).toBe('av01');
    expect(info?.audioCodec).toBe('opus');
    expect(info?.durationSec).toBeCloseTo(157.42, 2);

    // Audio-only file returns null
    const audioOnly = JSON.stringify({
      streams: [{ codec_type: 'audio', codec_name: 'mp3' }],
    });
    expect(parseFfprobeClipperInfo(audioOnly, 'C:\\Audio\\track.mp3', 1000)).toBeNull();
  });

  it('builds accurate FFmpeg args for all 4 export presets (including NVENC & fast input seeking)', () => {
    expect(getClipperOutputExtension('clean_h264', 'raw.webm')).toBe('.mp4');
    expect(getClipperOutputExtension('prores_422_lt', 'raw.webm')).toBe('.mov');
    expect(getClipperOutputExtension('stream_copy', 'raw.mkv')).toBe('.mkv');
    expect(getClipperOutputExtension('audio_mp3', 'raw.mp4')).toBe('.mp3');

    const h264 = buildClipperFfmpegArgs({
      inputPath: 'in.webm',
      outputPath: 'out.mp4',
      startSec: 12.5,
      endSec: 22.5,
      exportMode: 'clean_h264',
    });
    // -ss must appear BEFORE -i for fast input seeking
    expect(h264.indexOf('-ss')).toBeLessThan(h264.indexOf('-i'));
    expect(h264).toContain('-progress');
    expect(h264).toContain('libx264');
    expect(h264).toContain('+faststart');

    const nvenc = buildClipperFfmpegArgs({
      inputPath: 'in.webm',
      outputPath: 'out.mp4',
      startSec: 0,
      endSec: 10,
      exportMode: 'clean_h264',
      useNvenc: true,
    });
    expect(nvenc).not.toContain('-ss');
    expect(nvenc).toContain('h264_nvenc');

    const prores = buildClipperFfmpegArgs({
      inputPath: 'in.mp4',
      outputPath: 'out.mov',
      startSec: 5,
      endSec: 15,
      exportMode: 'prores_422_lt',
    });
    expect(prores).toContain('prores_ks');
    expect(prores).toContain('yuv422p10le');
    expect(prores).toContain('pcm_s16le');

    const copy = buildClipperFfmpegArgs({
      inputPath: 'in.mp4',
      outputPath: 'out.mp4',
      startSec: 10,
      endSec: 20,
      exportMode: 'stream_copy',
    });
    expect(copy).toContain('copy');
    expect(copy).toContain('make_zero');

    const mp3 = buildClipperFfmpegArgs({
      inputPath: 'in.mp4',
      outputPath: 'out.mp3',
      startSec: 10,
      endSec: 20,
      exportMode: 'audio_mp3',
    });
    expect(mp3).toContain('-vn');
    expect(mp3).toContain('libmp3lame');
  });
});

describe('Clipper output resolution & temp cache sweep', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm-clipper-test-'));
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('resolves custom-labeled and timestamp-tagged output paths with collision safety', async () => {
    const srcDir = path.join(tmpDir, 'src');
    const outDir = path.join(tmpDir, 'out');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(outDir, { recursive: true });

    const src = path.join(srcDir, 'fancam.mp4');
    await fsp.writeFile(src, 'video');

    const autoNamed = await resolveClipperOutputPath({
      sourcePath: src,
      label: '',
      startSec: 10,
      endSec: 25,
      outputMode: 'alongside',
      outputDir: '',
      exportMode: 'clean_h264',
    });
    expect(autoNamed).toBe(path.join(srcDir, 'fancam_[00-10_00-25].mp4'));

    const labeled = await resolveClipperOutputPath({
      sourcePath: src,
      label: 'dance break',
      startSec: 10,
      endSec: 25,
      outputMode: 'folder',
      outputDir: outDir,
      exportMode: 'prores_422_lt',
    });
    expect(labeled).toBe(path.join(outDir, 'dance break.mov'));

    await fsp.writeFile(labeled, 'existing');
    const collisionSafe = await resolveClipperOutputPath({
      sourcePath: src,
      label: 'dance break',
      startSec: 10,
      endSec: 25,
      outputMode: 'folder',
      outputDir: outDir,
      exportMode: 'prores_422_lt',
    });
    expect(collisionSafe).toBe(path.join(outDir, 'dance break (1).mov'));
  });

  it('sweeps leftover temp files on startup and refuses cleanup outside tempDir', async () => {
    const clipperTemp = path.join(tmpDir, 'userData', 'temp', 'clipper');
    const outsideFile = path.join(tmpDir, 'important.mp4');
    await fsp.mkdir(path.join(clipperTemp, 'url_old_session'), { recursive: true });
    await fsp.writeFile(path.join(clipperTemp, 'url_old_session', 'raw.mp4'), 'temp-bytes');
    await fsp.writeFile(path.join(clipperTemp, 'proxy_old.mp4'), 'proxy-bytes');
    await fsp.writeFile(outsideFile, 'keep-safe');

    const svc = new ClipperService({
      tempDir: clipperTemp,
      binaryOptions: { isPackaged: false, appPath: tmpDir, resourcesPath: tmpDir },
      registry: new ProcessRegistry(),
      waitForBinaryUpdates: async () => {},
      onLoadProgress: () => {},
      onExportUpdate: () => {},
      onBatchDone: () => {},
      onLog: () => {},
    });

    // Attempting to clean an outside path must be ignored
    await svc.cleanupTempPaths([outsideFile]);
    expect(fs.existsSync(outsideFile)).toBe(true);

    // Startup sweep removes all leftover temp dirs/proxies cleanly
    await svc.sweepTempDir();
    expect(await fsp.readdir(clipperTemp)).toEqual([]);
    expect(fs.existsSync(outsideFile)).toBe(true);

    // safeRemoveTempPath succeeds cleanly on non-existent paths
    expect(await safeRemoveTempPath(path.join(clipperTemp, 'missing.mp4'))).toBe(true);
  });

  it('uses custom clipperTempDir and sweeps only Media Manager temp artifacts there', async () => {
    const defaultTemp = path.join(tmpDir, 'default-temp');
    const customTemp = path.join(tmpDir, 'custom-cache');
    await fsp.mkdir(path.join(customTemp, 'url_session_1'), { recursive: true });
    await fsp.writeFile(path.join(customTemp, 'url_session_1', 'raw.mp4'), 'raw');
    await fsp.writeFile(path.join(customTemp, 'proxy_abc.mp4'), 'proxy');
    const unrelatedUserFile = path.join(customTemp, 'my_personal_notes.txt');
    await fsp.writeFile(unrelatedUserFile, 'do-not-delete');

    let configuredDir = customTemp;
    const svc = new ClipperService({
      tempDir: defaultTemp,
      getCustomTempDir: () => configuredDir,
      binaryOptions: { isPackaged: false, appPath: tmpDir, resourcesPath: tmpDir },
      registry: new ProcessRegistry(),
      waitForBinaryUpdates: async () => {},
      onLoadProgress: () => {},
      onExportUpdate: () => {},
      onBatchDone: () => {},
      onLog: () => {},
    });

    expect(svc.getTempDir()).toBe(path.resolve(customTemp));
    await svc.sweepTempDir();

    const remaining = await fsp.readdir(customTemp);
    expect(remaining).toEqual(['my_personal_notes.txt']);

    // Resetting custom dir falls back to defaultTemp
    configuredDir = '';
    expect(svc.getTempDir()).toBe(path.resolve(defaultTemp));
    await svc.dispose();
  });

  it('serves 200, 206 Partial Content, HEAD, and enforces 403/404 on ClipperMediaServer', async () => {
    const mediaServer = new ClipperMediaServer();
    try {
      const sampleFile = path.join(tmpDir, '[4K] @artist 뉴진스_clip.mp4');
      const payload = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
      await fsp.writeFile(sampleFile, payload);

      const { id, url } = await mediaServer.registerFile(sampleFile);
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/media\/[a-f0-9]+\?token=/);

      // 200 OK full fetch
      const fullRes = await fetch(url);
      expect(fullRes.status).toBe(200);
      expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
      expect(fullRes.headers.get('content-type')).toBe('video/mp4');
      expect(Buffer.from(await fullRes.arrayBuffer()).toString('utf8')).toBe(payload.toString('utf8'));

      // 206 Partial Content byte range
      const rangeRes = await fetch(url, { headers: { Range: 'bytes=4-11' } });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('content-range')).toBe(`bytes 4-11/${payload.length}`);
      expect(rangeRes.headers.get('content-length')).toBe('8');
      expect(Buffer.from(await rangeRes.arrayBuffer()).toString('utf8')).toBe('456789AB');

      // HEAD request
      const headRes = await fetch(url, { method: 'HEAD' });
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('content-length')).toBe(String(payload.length));

      // 403 on missing or wrong token
      const badTokenUrl = url.replace(/token=.+$/, 'token=wrongtoken');
      const forbiddenRes = await fetch(badTokenUrl);
      expect(forbiddenRes.status).toBe(403);

      // 404 on unknown media ID
      const unknownIdUrl = url.replace(`/media/${id}`, '/media/deadbeef1234');
      const notFoundRes = await fetch(unknownIdUrl);
      expect(notFoundRes.status).toBe(404);

      // 404 after unregistering path
      mediaServer.unregisterPath(sampleFile);
      const afterUnreg = await fetch(url);
      expect(afterUnreg.status).toBe(404);
    } finally {
      await mediaServer.close();
    }
  });

  it('destroys active read streams and closes keep-alive sockets on shutdown so temp files delete immediately', async () => {
    const mediaServer = new ClipperMediaServer();
    const sessionDir = path.join(tmpDir, 'url_active_stream');
    await fsp.mkdir(sessionDir, { recursive: true });
    const tempVideo = path.join(sessionDir, 'streamed.mp4');
    // Write a 2 MB file so the stream stays open while paused on the client
    await fsp.writeFile(tempVideo, Buffer.alloc(2 * 1024 * 1024, 0x41));

    try {
      const { url } = await mediaServer.registerFile(tempVideo);
      const parsed = new URL(url);

      // Start an HTTP GET request with keep-alive and pause reading so the ReadStream stays open
      const req = await new Promise<http.ClientRequest>((resolve, reject) => {
        const r = http.get(
          {
            hostname: parsed.hostname,
            port: parsed.port,
            path: `${parsed.pathname}${parsed.search}`,
            headers: { Connection: 'keep-alive' },
          },
          (res) => {
            res.pause();
            resolve(r);
          }
        );
        r.on('error', () => {
          // Expected when server forcibly closes connection on shutdown
        });
        r.once('socket', (sock) => sock.on('error', () => {}));
        setTimeout(() => reject(new Error('Timed out waiting for stream response')), 3000).unref();
      });

      await mediaServer.shutdown();
      req.destroy();
      expect(mediaServer.getActiveStreamCount()).toBe(0);

      // Temp directory & file must delete cleanly immediately afterward on Windows
      const deleted = await safeRemoveTempPath(sessionDir, 6, 50);
      expect(deleted).toBe(true);
      expect(fs.existsSync(sessionDir)).toBe(false);
    } finally {
      await mediaServer.shutdown();
    }
  });
});

describe('Clipper timeline snapping and save-source path helpers (clipper-utils.ts)', () => {
  it('magnetically snaps to the nearest target within the pixel threshold', () => {
    // 100s video on a 1000px track -> 12px threshold = 1.2s
    const snapped = snapTimelinePosition({
      rawSec: 29.4,
      durationSec: 100,
      trackWidthPx: 1000,
      snapTargetsSec: [0, 15, 30, 31, 100],
      thresholdPx: 12,
    });
    expect(snapped).toEqual({ timeSec: 30, snappedToSec: 30 });

    // Picks closest when multiple targets are inside the threshold
    const closest = snapTimelinePosition({
      rawSec: 30.7,
      durationSec: 100,
      trackWidthPx: 1000,
      snapTargetsSec: [30, 31],
      thresholdPx: 12,
    });
    expect(closest).toEqual({ timeSec: 31, snappedToSec: 31 });

    // Returns raw position when outside threshold
    const miss = snapTimelinePosition({
      rawSec: 45.0,
      durationSec: 100,
      trackWidthPx: 1000,
      snapTargetsSec: [0, 30, 60, 100],
      thresholdPx: 12,
    });
    expect(miss).toEqual({ timeSec: 45.0, snappedToSec: null });

    // Handles zero duration / zero track width gracefully
    expect(
      snapTimelinePosition({
        rawSec: 5,
        durationSec: 0,
        trackWidthPx: 800,
        snapTargetsSec: [0, 5],
      })
    ).toEqual({ timeSec: 5, snappedToSec: null });
  });

  it('resolves Save full source folder priority (configured -> outputDir -> prompt)', () => {
    expect(
      resolveSaveSourceDirectory({
        configuredDir: 'D:\\Sources\\Raw',
        clipperOutputDir: 'D:\\Project\\Clips',
      })
    ).toEqual({ dir: 'D:\\Sources\\Raw', source: 'configured' });

    expect(
      resolveSaveSourceDirectory({
        configuredDir: '   ',
        clipperOutputDir: 'D:\\Project\\Clips',
      })
    ).toEqual({ dir: 'D:\\Project\\Clips', source: 'outputDir' });

    expect(
      resolveSaveSourceDirectory({
        configuredDir: '',
        clipperOutputDir: '',
      })
    ).toEqual({ dir: '', source: 'prompt' });
  });

  it('computes Clipper unsaved close-guard state accurately', () => {
    // Empty Clipper -> no prompt
    const empty = computeClipperUnsavedState({ source: null, sourceSaved: false, clips: [] });
    expect(hasClipperUnsavedWork(empty)).toBe(false);

    // Local file with only exported (done) clips -> no prompt
    const localDone = computeClipperUnsavedState({
      source: { isTempSource: false, fileName: 'local.mp4' },
      sourceSaved: false,
      clips: [{ status: 'done' }, { status: 'done' }],
    });
    expect(hasClipperUnsavedWork(localDone)).toBe(false);

    // Local file with staged/error clips -> prompts with exact unexported count
    const localPending = computeClipperUnsavedState({
      source: { isTempSource: false, fileName: 'local.mp4' },
      sourceSaved: false,
      clips: [{ status: 'done' }, { status: 'staged' }, { status: 'error' }],
    });
    expect(localPending).toEqual({
      hasUnsavedTempSource: false,
      tempSourceName: '',
      unexportedClipCount: 2,
    });
    expect(hasClipperUnsavedWork(localPending)).toBe(true);

    // Unsaved temp URL source -> prompts
    const tempUnsaved = computeClipperUnsavedState({
      source: { isTempSource: true, fileName: 'youtube_clip.mp4' },
      sourceSaved: false,
      clips: [],
    });
    expect(tempUnsaved).toEqual({
      hasUnsavedTempSource: true,
      tempSourceName: 'youtube_clip.mp4',
      unexportedClipCount: 0,
    });
    expect(hasClipperUnsavedWork(tempUnsaved)).toBe(true);

    // Saved temp URL source with all clips exported -> no prompt
    const tempSaved = computeClipperUnsavedState({
      source: { isTempSource: true, fileName: 'youtube_clip.mp4' },
      sourceSaved: true,
      clips: [{ status: 'done' }],
    });
    expect(hasClipperUnsavedWork(tempSaved)).toBe(false);
  });
});
