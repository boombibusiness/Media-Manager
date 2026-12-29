import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildPlatformTimestampUrl,
  extractTimestampSecondsFromUrl,
  formatClipTimeInput,
  formatSecondsCanonical,
  inspectTimestampSourceUrl,
  parseClipRange,
  parseFlexibleTimeToSeconds,
} from '../src/shared/clip-range';
import { DownloadArchiveStore, extractMediaIdentity } from '../src/main/services/duplicates';
import {
  BinaryUpdater,
  classifyEngineUpdateResult,
} from '../src/main/services/updater-bins';
import {
  isClipRangeFailureStderr,
  parseFfmpegTimeProgress,
} from '../src/main/services/downloader';
import { ProcessRegistry } from '../src/main/services/process-registry';

describe('Clip range parsing & formatting', () => {
  it('groups digits like Project Notes (130 -> 1:30, 100 -> 1:00) and rolls over seconds >= 60', () => {
    expect(formatClipTimeInput('30')).toBe('30');
    expect(formatClipTimeInput('100')).toBe('1:00');
    expect(formatClipTimeInput('130')).toBe('1:30');
    expect(formatClipTimeInput('1234')).toBe('12:34');
    expect(formatClipTimeInput('10203')).toBe('1:02:03');

    expect(parseFlexibleTimeToSeconds('30')).toBe(30);
    expect(parseFlexibleTimeToSeconds('70')).toBe(70);
    expect(parseFlexibleTimeToSeconds('100')).toBe(60);
    expect(parseFlexibleTimeToSeconds('130')).toBe(90);
    expect(parseFlexibleTimeToSeconds('0:70')).toBe(70);
    expect(parseFlexibleTimeToSeconds('0:90')).toBe(90);
    expect(parseFlexibleTimeToSeconds('1:75')).toBe(135);
    expect(parseFlexibleTimeToSeconds('1:25')).toBe(85);
    expect(parseFlexibleTimeToSeconds('10203')).toBe(3723);
    expect(parseFlexibleTimeToSeconds('1:02:03')).toBe(3723);

    expect(formatSecondsCanonical(70)).toBe('1:10');
    expect(formatSecondsCanonical(90)).toBe('1:30');
    expect(formatSecondsCanonical(135)).toBe('2:15');
    expect(formatSecondsCanonical(3723)).toBe('1:02:03');
    expect(parseFlexibleTimeToSeconds('')).toBeNull();
    expect(parseFlexibleTimeToSeconds('abc')).toBeNull();
    expect(parseFlexibleTimeToSeconds('1:2:3:4')).toBeNull();
  });

  it('parses ffmpeg stderr time= progress and detects clip range 403/3436169992 failures', () => {
    expect(parseFfmpegTimeProgress('frame= 120 fps=30 time=00:00:10.00 bitrate=1234kbits/s', 20)).toBe(50);
    expect(parseFfmpegTimeProgress('out_time_us=15000000', 20)).toBe(75);
    expect(parseFfmpegTimeProgress('no time here', 20)).toBeNull();

    expect(isClipRangeFailureStderr('ERROR: ffmpeg exited with code 3436169992')).toBe(true);
    expect(isClipRangeFailureStderr('HTTP Error 403: Forbidden')).toBe(true);
    expect(isClipRangeFailureStderr('normal warning')).toBe(false);
  });

  it('treats gallery-dl stderr [update][info] up-to-date messages cleanly without warning', () => {
    const gUpToDate = classifyEngineUpdateResult({
      stdout: '',
      stderr: '[update][info] gallery-dl is up to date (1.32.23)\n',
      exitCode: 0,
      beforeVersion: '1.32.23',
      afterVersion: '1.32.23',
    });
    expect(gUpToDate.status).toBe('up-to-date');

    const gUpdated = classifyEngineUpdateResult({
      stdout: '',
      stderr: '[update][info] Updating to 1.32.24\n',
      exitCode: 0,
      beforeVersion: '1.32.23',
      afterVersion: '1.32.24',
    });
    expect(gUpdated.status).toBe('updated');

    const gFailed = classifyEngineUpdateResult({
      stdout: '',
      stderr: '[update][error] Connection timed out\n',
      exitCode: 1,
      beforeVersion: '1.32.23',
      afterVersion: '1.32.23',
    });
    expect(gFailed.status).toBe('error');
  });

  it('builds closed, start-only, and end-only clip ranges and rejects End <= Start', () => {
    expect(parseClipRange('', '')).toEqual({ ok: true, range: null });

    const closed = parseClipRange('0:30', '1:00');
    expect(closed.ok).toBe(true);
    if (closed.ok) {
      expect(closed.range?.ytDlpSection).toBe('*0:30-1:00');
      expect(closed.range?.fileTag).toBe('[00-30_01-00]');
      expect(closed.range?.keySuffix).toBe('00-30_01-00');
    }

    const startOnly = parseClipRange('1:15', '');
    expect(startOnly.ok).toBe(true);
    if (startOnly.ok) {
      expect(startOnly.range?.ytDlpSection).toBe('*1:15-inf');
      expect(startOnly.range?.fileTag).toBe('[01-15_end]');
      expect(startOnly.range?.keySuffix).toBe('01-15_inf');
    }

    const endOnly = parseClipRange('', '1:15');
    expect(endOnly.ok).toBe(true);
    if (endOnly.ok) {
      expect(endOnly.range?.ytDlpSection).toBe('*0:00-1:15');
      expect(endOnly.range?.fileTag).toBe('[00-00_01-15]');
      expect(endOnly.range?.keySuffix).toBe('00-00_01-15');
    }

    expect(parseClipRange('1:00', '1:00').ok).toBe(false);
    expect(parseClipRange('2:00', '1:30').ok).toBe(false);
    expect(parseClipRange('', '0:00').ok).toBe(false);
  });

  it('extracts timestamps from URL query and hash parameters', () => {
    expect(extractTimestampSecondsFromUrl('https://youtu.be/dQw4w9WgXcQ?t=85')).toBe(85);
    expect(extractTimestampSecondsFromUrl('https://www.youtube.com/watch?v=abc&t=1m25s')).toBe(85);
    expect(extractTimestampSecondsFromUrl('https://www.youtube.com/watch?v=abc&t=1h2m3s')).toBe(3723);
    expect(extractTimestampSecondsFromUrl('https://vimeo.com/123456#t=90s')).toBe(90);
    expect(extractTimestampSecondsFromUrl('https://www.youtube.com/watch?v=abc&t=0')).toBeNull();
    expect(extractTimestampSecondsFromUrl('https://www.youtube.com/watch?v=abc')).toBeNull();
  });

  it('validates timestamp-capable platforms and builds jump URLs', () => {
    expect(inspectTimestampSourceUrl('not a url').validUrl).toBe(false);
    expect(inspectTimestampSourceUrl('https://example.com/video').supportsTimestamp).toBe(false);
    expect(buildPlatformTimestampUrl('https://example.com/video', '1:25')).toBeNull();

    expect(buildPlatformTimestampUrl('https://youtu.be/abc123', '1:25')).toBe(
      'https://youtu.be/abc123?t=85s'
    );
    expect(buildPlatformTimestampUrl('https://www.twitch.tv/videos/999', '1:02:03')).toBe(
      'https://www.twitch.tv/videos/999?t=1h2m3s'
    );
    expect(buildPlatformTimestampUrl('https://vimeo.com/12345', '0:45')).toBe(
      'https://vimeo.com/12345#t=45s'
    );
  });
});

describe('Clip-range duplicate archive keys & BinaryUpdater 0-byte recovery', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm-preclipper-test-'));
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('scopes duplicate keys per clip segment so different clips do not collide', async () => {
    const dataDir = path.join(tmpDir, 'data');
    const targetDir = path.join(tmpDir, 'project', 'Footage');
    await fsp.mkdir(targetDir, { recursive: true });

    const clip1File = path.join(targetDir, 'Performance_abc12345_[00-30_01-00].mp4');
    await fsp.writeFile(clip1File, 'clip-1-bytes');

    const url = 'https://www.youtube.com/watch?v=abc12345';
    expect(extractMediaIdentity(url, false, '00-30_01-00').key).toBe(
      'youtube:abc12345@00-30_01-00'
    );

    const archive = new DownloadArchiveStore(dataDir);
    await archive.init();
    await archive.recordDownload({
      url,
      filePath: clip1File,
      targetDir,
      projectPath: path.join(tmpDir, 'project'),
      clipKeySuffix: '00-30_01-00',
    });

    // Same clip segment -> duplicate detected
    const sameClip = await archive.checkDuplicate({
      url,
      targetDir,
      projectPath: path.join(tmpDir, 'project'),
      scope: 'project',
      clipKeySuffix: '00-30_01-00',
      clipFileTag: '[00-30_01-00]',
    });
    expect(sameClip.isDuplicate).toBe(true);

    // Different clip segment from the same video -> NOT a duplicate
    const diffClip = await archive.checkDuplicate({
      url,
      targetDir,
      projectPath: path.join(tmpDir, 'project'),
      scope: 'project',
      clipKeySuffix: '01-30_02-00',
      clipFileTag: '[01-30_02-00]',
    });
    expect(diffClip.isDuplicate).toBe(false);

    // Full video download -> NOT false-matched by an existing clipped segment
    const fullVideo = await archive.checkDuplicate({
      url,
      targetDir,
      projectPath: path.join(tmpDir, 'project'),
      scope: 'project',
    });
    expect(fullVideo.isDuplicate).toBe(false);
  });

  it('automatically recovers 0-byte userData binary from resources/bin in packaged mode', async () => {
    const resourcesDir = path.join(tmpDir, 'resources');
    const bundledBinDir = path.join(resourcesDir, 'bin');
    const userDataDir = path.join(tmpDir, 'userData');
    const userBinDir = path.join(userDataDir, 'bin');
    await fsp.mkdir(bundledBinDir, { recursive: true });
    await fsp.mkdir(userBinDir, { recursive: true });

    const bundledExe = path.join(bundledBinDir, 'yt-dlp.exe');
    const userExe = path.join(userBinDir, 'yt-dlp.exe');
    await fsp.writeFile(bundledExe, 'FRESH_VALID_BINARY_BYTES');
    await fsp.writeFile(userExe, ''); // 0-byte corrupted binary (e.g. interrupted -U)

    const updater = new BinaryUpdater(
      {
        isPackaged: true,
        appPath: tmpDir,
        resourcesPath: resourcesDir,
        userDataPath: userDataDir,
        platform: 'win32',
      },
      new ProcessRegistry(),
      () => {}
    );

    const recoveredPath = await updater.ensureWritableBinary('yt-dlp');
    expect(recoveredPath).toBe(userExe);
    expect(fs.existsSync(userExe)).toBe(true);
    const content = await fsp.readFile(userExe, 'utf8');
    expect(content).toBe('FRESH_VALID_BINARY_BYTES');
  });
});
