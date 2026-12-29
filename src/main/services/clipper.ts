import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettings,
  ClipperBatchDoneEvent,
  ClipperExportJobUpdateEvent,
  ClipperExportMode,
  ClipperExportRequest,
  ClipperLoadProgressEvent,
  ClipperOutputMode,
  ClipperVideoInfo,
  LogMessageEvent,
} from '../../shared/types';
import { formatSecondsTag } from '../../shared/clip-range';
import {
  getBundledBinDir,
  getUniqueFilePath,
  resolveBinaryPath,
  sanitizeCustomName,
  type BinaryLocatorOptions,
} from './paths';
import {
  buildVideoDownloadArgs,
  classifyAndCleanUrl,
  detectNewOrUpdatedFiles,
  resolveBrowserArg,
  snapshotDirFiles,
} from './downloader';
import { ProcessRegistry } from './process-registry';
import { parseFfmpegProgressPercent, probeVideoFile } from './transcoder';
import { ClipperMediaServer } from './clipper-server';

const FILE_PRINT_PREFIX = '__MM_CLIP_SRC__';
const MIN_VALID_OUTPUT_BYTES = 4096;

interface RawFfprobeFullJson {
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    duration?: string | number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
  }>;
  format?: {
    duration?: string | number;
  };
}

function parseFrameRate(raw?: string): number {
  if (!raw || typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '0/0') return 0;
  if (trimmed.includes('/')) {
    const [numStr, denStr] = trimmed.split('/');
    const num = parseFloat(numStr);
    const den = parseFloat(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) {
      const val = num / den;
      return val > 0 && val <= 240 ? Math.round(val * 1000) / 1000 : 0;
    }
    return 0;
  }
  const val = parseFloat(trimmed);
  return Number.isFinite(val) && val > 0 && val <= 240 ? Math.round(val * 1000) / 1000 : 0;
}

export function parseFfprobeClipperInfo(
  rawJson: string,
  filePath: string,
  sizeBytes: number
): ClipperVideoInfo | null {
  try {
    const data = JSON.parse(rawJson) as RawFfprobeFullJson;
    const videoStream = data.streams?.find((s) => s.codec_type === 'video');
    const audioStream = data.streams?.find((s) => s.codec_type === 'audio');
    if (!videoStream) return null;

    const rawDuration = videoStream.duration ?? data.format?.duration ?? 0;
    const durationSec = Math.max(0, Number(rawDuration) || 0);
    const width = Number(videoStream.width) || 0;
    const height = Number(videoStream.height) || 0;
    const fps =
      parseFrameRate(videoStream.avg_frame_rate) ||
      parseFrameRate(videoStream.r_frame_rate) ||
      30;

    return {
      filePath: path.resolve(filePath),
      fileName: path.basename(filePath),
      sizeBytes,
      durationSec,
      width,
      height,
      fps,
      videoCodec: (videoStream.codec_name || '').toLowerCase().trim(),
      audioCodec: (audioStream?.codec_name || '').toLowerCase().trim(),
      isTempSource: false,
    };
  } catch {
    return null;
  }
}

export function getClipperOutputExtension(
  exportMode: ClipperExportMode,
  sourcePath: string
): string {
  switch (exportMode) {
    case 'prores_422_lt':
      return '.mov';
    case 'audio_mp3':
      return '.mp3';
    case 'stream_copy':
      return path.extname(sourcePath) || '.mp4';
    case 'clean_h264':
    default:
      return '.mp4';
  }
}

export function buildClipperFfmpegArgs(params: {
  inputPath: string;
  outputPath: string;
  startSec: number;
  endSec: number;
  exportMode: ClipperExportMode;
  useNvenc?: boolean;
  videoOnly?: boolean;
}): string[] {
  const {
    inputPath,
    outputPath,
    startSec,
    endSec,
    exportMode,
    useNvenc = false,
    videoOnly = false,
  } = params;

  const safeStart = Math.max(0, startSec);
  const duration = Math.max(0.05, endSec - safeStart);

  const args: string[] = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-nostats',
  ];

  // Fast input seeking before -i
  if (safeStart > 0) {
    args.push('-ss', safeStart.toFixed(3));
  }

  args.push('-i', inputPath, '-t', duration.toFixed(3));

  if (exportMode === 'audio_mp3') {
    args.push('-vn', '-c:a', 'libmp3lame', '-q:a', '0', outputPath);
    return args;
  }

  if (exportMode === 'stream_copy') {
    args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero', outputPath);
    return args;
  }

  if (exportMode === 'prores_422_lt') {
    args.push(
      '-c:v',
      'prores_ks',
      '-profile:v',
      '1',
      '-vendor',
      'apl0',
      '-pix_fmt',
      'yuv422p10le'
    );
    if (videoOnly) args.push('-an');
    else args.push('-c:a', 'pcm_s16le');
    args.push(outputPath);
    return args;
  }

  // 'clean_h264' — fresh I-frame at 0:00, zero macroblocking
  if (useNvenc) {
    args.push(
      '-c:v',
      'h264_nvenc',
      '-cq',
      '16',
      '-preset',
      'p4',
      '-pix_fmt',
      'yuv420p'
    );
  } else {
    args.push(
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-preset',
      'fast',
      '-pix_fmt',
      'yuv420p'
    );
  }
  if (videoOnly) args.push('-an');
  else args.push('-c:a', 'aac', '-b:a', '320k');
  args.push('-movflags', '+faststart', outputPath);
  return args;
}

export async function resolveClipperOutputPath(params: {
  sourcePath: string;
  label?: string;
  startSec: number;
  endSec: number;
  outputMode: ClipperOutputMode;
  outputDir: string;
  exportMode: ClipperExportMode;
}): Promise<string> {
  const { sourcePath, label, startSec, endSec, outputMode, outputDir, exportMode } = params;
  const parsed = path.parse(sourcePath);
  const destDir =
    outputMode === 'alongside' || !outputDir.trim() ? parsed.dir : path.resolve(outputDir);
  const ext = getClipperOutputExtension(exportMode, sourcePath);

  const cleanLabel = sanitizeCustomName(label || '');
  const rangeTag = `[${formatSecondsTag(startSec)}_${formatSecondsTag(endSec)}]`;
  const stem = cleanLabel || `${parsed.name}_${rangeTag}`;

  return getUniqueFilePath(destDir, `${stem}${ext}`);
}

/**
 * Safely deletes a file or directory with short retries on Windows EBUSY/EPERM locks.
 * Never throws if a handle is still briefly held by Chromium's media pipeline.
 */
export async function safeRemoveTempPath(
  targetPath: string,
  retries = 5,
  delayMs = 120
): Promise<boolean> {
  if (!targetPath) return true;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (!fs.existsSync(targetPath)) return true;
      await fsp.rm(targetPath, { recursive: true, force: true });
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const isLockErr = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
      if (!isLockErr || attempt === retries) {
        return false;
      }
      await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
    }
  }
  return false;
}

function getPythonUtf8Env(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
}

export interface ClipperServiceOptions {
  tempDir: string;
  getCustomTempDir?: () => string;
  mediaServer?: ClipperMediaServer;
  binaryOptions: BinaryLocatorOptions;
  registry: ProcessRegistry;
  waitForBinaryUpdates: () => Promise<void>;
  onLoadProgress: (event: ClipperLoadProgressEvent) => void;
  onExportUpdate: (event: ClipperExportJobUpdateEvent) => void;
  onBatchDone: (event: ClipperBatchDoneEvent) => void;
  onLog: (message: string, type?: LogMessageEvent['type']) => void;
}

export class ClipperService {
  private readonly defaultTempDir: string;
  private readonly getCustomTempDir?: () => string;
  private readonly mediaServer: ClipperMediaServer;
  private readonly binaryOptions: BinaryLocatorOptions;
  private readonly registry: ProcessRegistry;
  private readonly waitForBinaryUpdates: () => Promise<void>;
  private readonly onLoadProgress: (event: ClipperLoadProgressEvent) => void;
  private readonly onExportUpdate: (event: ClipperExportJobUpdateEvent) => void;
  private readonly onBatchDone: (event: ClipperBatchDoneEvent) => void;
  private readonly onLog: (message: string, type?: LogMessageEvent['type']) => void;

  private readonly knownTempRoots = new Set<string>();
  private activeLoadProc: ChildProcess | null = null;
  private loadCancelled = false;
  private activeExportProc: ChildProcess | null = null;
  private exportRunning = false;
  private exportCancelled = false;

  constructor(options: ClipperServiceOptions) {
    this.defaultTempDir = path.resolve(options.tempDir);
    this.getCustomTempDir = options.getCustomTempDir;
    this.mediaServer = options.mediaServer ?? new ClipperMediaServer();
    this.binaryOptions = options.binaryOptions;
    this.registry = options.registry;
    this.waitForBinaryUpdates = options.waitForBinaryUpdates;
    this.onLoadProgress = options.onLoadProgress;
    this.onExportUpdate = options.onExportUpdate;
    this.onBatchDone = options.onBatchDone;
    this.onLog = options.onLog;
    this.knownTempRoots.add(this.defaultTempDir);
  }

  getDefaultTempDir(): string {
    return this.defaultTempDir;
  }

  getTempDir(): string {
    const custom = (this.getCustomTempDir?.() || '').trim();
    const resolved = custom ? path.resolve(custom) : this.defaultTempDir;
    this.knownTempRoots.add(resolved);
    return resolved;
  }

  /**
   * Sweeps leftover Clipper temp folders/proxies (`url_*`, `proxy_*.mp4`) inside both the
   * default and active configured temp dirs on app startup or shutdown.
   * For a custom folder chosen by the user, only removes Media Manager's own `url_*` and
   * `proxy_*` artifacts so unrelated files in a user-picked folder are never touched!
   */
  async sweepTempDir(retries = 5, delayMs = 80): Promise<void> {
    const dirsToSweep = new Set<string>([
      this.defaultTempDir,
      this.getTempDir(),
      ...this.knownTempRoots,
    ]);
    for (const dir of dirsToSweep) {
      if (!fs.existsSync(dir)) continue;
      const isDefaultDir = path.resolve(dir).toLowerCase() === this.defaultTempDir.toLowerCase();
      try {
        const entries = await fsp.readdir(dir);
        await Promise.all(
          entries
            .filter(
              (name) =>
                isDefaultDir ||
                name.startsWith('url_') ||
                name.startsWith('proxy_') ||
                name.startsWith('.mm_clip_tmp_')
            )
            .map((entry) => safeRemoveTempPath(path.join(dir, entry), retries, delayMs))
        );
      } catch {
        // ignore
      }
    }
  }

  private isInsideAnyTempRoot(candidatePath: string): boolean {
    const resolved = path.resolve(candidatePath);
    const roots = new Set<string>([
      this.defaultTempDir,
      this.getTempDir(),
      ...this.knownTempRoots,
    ]);
    for (const root of roots) {
      const rel = path.relative(root, resolved);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return true;
      }
    }
    return false;
  }

  async cleanupTempPaths(paths: string[]): Promise<void> {
    for (const raw of paths) {
      if (!raw) continue;
      this.mediaServer.unregisterPath(raw);
      if (!this.isInsideAnyTempRoot(raw)) continue;
      await safeRemoveTempPath(raw, 5, 120);
    }
  }

  async probeVideo(filePath: string): Promise<ClipperVideoInfo> {
    const resolved = path.resolve(filePath);
    const st = await fsp.stat(resolved);
    if (!st.isFile() || st.size <= 0) {
      throw new Error('Selected video file is missing or empty.');
    }

    const ffprobe = resolveBinaryPath('ffprobe', this.binaryOptions);
    if (!fs.existsSync(ffprobe)) {
      throw new Error(`ffprobe not found at ${ffprobe}`);
    }

    const rawJson = await new Promise<string>((resolve, reject) => {
      const proc = spawn(
        ffprobe,
        ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', resolved],
        { windowsHide: true }
      );
      let stdout = '';
      let stderr = '';
      proc.stdout?.on('data', (d: Buffer) => {
        stdout += d.toString('utf8');
      });
      proc.stderr?.on('data', (d: Buffer) => {
        stderr += d.toString('utf8');
      });
      proc.on('error', (err) => reject(err));
      proc.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(stderr.trim() || `ffprobe exited with code ${code}`));
        } else {
          resolve(stdout);
        }
      });
    });

    const parsed = parseFfprobeClipperInfo(rawJson, resolved, st.size);
    if (!parsed) {
      throw new Error('Could not find a readable video stream in this file.');
    }
    const { url } = await this.mediaServer.registerFile(resolved);
    parsed.streamUrl = url;
    return parsed;
  }

  private async prepareCookieArgs(
    settings: AppSettings
  ): Promise<{ args: string[]; cleanup: () => Promise<void> }> {
    const manualCookiePath = (settings.manualCookiePath || '').trim();
    if (manualCookiePath) {
      if (!fs.existsSync(manualCookiePath)) {
        throw new Error(
          `Manual cookie file no longer exists at ${manualCookiePath} — re-select it in Settings.`
        );
      }
      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_clip_cookie_'));
      const tmpCookie = path.join(tmpDir, 'cookies.txt');
      await fsp.copyFile(manualCookiePath, tmpCookie);
      return {
        args: ['--cookies', tmpCookie],
        cleanup: () => fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {}),
      };
    }

    const browser = settings.browser || 'chrome';
    return {
      args: ['--cookies-from-browser', resolveBrowserArg(browser)],
      cleanup: async () => {},
    };
  }

  /**
   * Downloads raw source video into `userData/temp/clipper/` via yt-dlp WITHOUT running
   * the Phase 4 AE auto-transcoder (Chromium plays AV1/VP9 natively; only short exported
   * clips are encoded).
   */
  async loadFromUrl(rawUrl: string, settings: AppSettings): Promise<ClipperVideoInfo> {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) {
      throw new Error('Enter a valid video URL.');
    }

    await this.waitForBinaryUpdates();
    this.cancelLoad();
    this.loadCancelled = false;

    const parsed = classifyAndCleanUrl(trimmed);
    const ytdlp = resolveBinaryPath('yt-dlp', this.binaryOptions);
    if (!fs.existsSync(ytdlp)) {
      throw new Error(`yt-dlp not found at ${ytdlp}`);
    }

    const activeTempDir = this.getTempDir();
    await fsp.mkdir(activeTempDir, { recursive: true });
    const sessionDir = path.join(
      activeTempDir,
      `url_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    );
    await fsp.mkdir(sessionDir, { recursive: true });

    const cookieCtx = await this.prepareCookieArgs(settings);
    const binDir = getBundledBinDir(this.binaryOptions);
    const ffmpegArgs = fs.existsSync(binDir) ? ['--ffmpeg-location', binDir] : [];

    // Force video download (never audioOnly) for Clipper source loading
    const clipperSettings: AppSettings = { ...settings, audioOnly: false };
    const formatArgs = buildVideoDownloadArgs(
      clipperSettings,
      parsed.platform !== 'tiktok'
    );

    const args = [
      ...ffmpegArgs,
      ...(parsed.platform === 'youtube' ? [] : cookieCtx.args),
      '--no-simulate',
      '--progress',
      '--newline',
      '--no-playlist',
      '--print',
      `after_move:${FILE_PRINT_PREFIX}%(filepath)s`,
      ...(parsed.platform === 'tiktok' ? ['--user-agent', 'abc'] : []),
      ...formatArgs,
      '-o',
      path.join(sessionDir, '%(title)s_%(id)s.%(ext)s'),
      parsed.cleanUrl,
    ];

    this.onLoadProgress({ phase: 'downloading', percent: 0, message: 'Starting download...' });
    this.onLog(`Clipper: downloading source URL into temp cache...`);

    const beforeSnap = await snapshotDirFiles(sessionDir);
    const captured: string[] = [];
    let stderrText = '';
    let loggedStderrError = false;

    try {
      const code = await new Promise<number>((resolve, reject) => {
        const proc = this.registry.track(
          spawn(ytdlp, args, { env: getPythonUtf8Env(), windowsHide: true })
        );
        this.activeLoadProc = proc;

        const handleChunk = (raw: string, isStderr: boolean) => {
          for (const rawLine of raw.split(/[\r\n]+/)) {
            const line = rawLine.trim();
            if (!line) continue;

            if (!isStderr && line.startsWith(FILE_PRINT_PREFIX)) {
              const fp = line.slice(FILE_PRINT_PREFIX.length).trim();
              if (fp && !captured.includes(fp)) captured.push(fp);
              continue;
            }

            const pMatch = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
            if (pMatch) {
              const pct = Math.min(99, Math.round(parseFloat(pMatch[1])));
              this.onLoadProgress({
                phase: 'downloading',
                percent: pct,
                message: `Downloading source... ${pct}%`,
              });
              continue;
            }

            if (isStderr && !line.startsWith('[download]')) {
              stderrText += `${line}\n`;
              if (
                !line.includes('No supported JavaScript runtime') &&
                (/^ERROR:/i.test(line) || /HTTP Error\s+403/i.test(line))
              ) {
                loggedStderrError = true;
                this.onLog(`Clipper: ${line}`, 'error');
              }
            }
          }
        };

        proc.stdout?.on('data', (d: Buffer) => handleChunk(d.toString('utf8'), false));
        proc.stderr?.on('data', (d: Buffer) => handleChunk(d.toString('utf8'), true));
        proc.on('error', (err) => reject(err));
        proc.on('close', (exitCode) => {
          if (this.activeLoadProc === proc) this.activeLoadProc = null;
          resolve(exitCode ?? -1);
        });
      });

      if (this.loadCancelled) {
        await safeRemoveTempPath(sessionDir);
        this.onLoadProgress({ phase: 'cancelled', percent: 0 });
        this.onLog('Clipper: cancelled URL load.', 'warn');
        throw new Error('Cancelled');
      }

      const diffFiles = await detectNewOrUpdatedFiles(sessionDir, beforeSnap);
      const candidates = [...captured, ...diffFiles].filter((p) => p && fs.existsSync(p));
      if (candidates.length === 0) {
        await safeRemoveTempPath(sessionDir);
        const firstErr = stderrText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l && !l.includes('JavaScript runtime'));
        throw new Error(firstErr || `yt-dlp exited with code ${code} without saving a video.`);
      }

      this.onLoadProgress({ phase: 'probing', percent: 99, message: 'Inspecting video...' });
      const info = await this.probeVideo(candidates[0]);
      info.isTempSource = true;
      info.sourceUrl = trimmed;
      info.tempDir = sessionDir;

      this.onLoadProgress({ phase: 'done', percent: 100 });
      this.onLog(`Clipper ready: ${info.fileName}`, 'success');
      return info;
    } catch (err) {
      await safeRemoveTempPath(sessionDir);
      if (!this.loadCancelled) {
        const errMsg = (err as Error).message || 'Failed to load URL.';
        if (!loggedStderrError) {
          this.onLog(`Clipper Load URL failed: ${errMsg}`, 'error');
        }
        const combinedErr = `${errMsg}\n${stderrText}`;
        if (/403|forbidden/i.test(combinedErr)) {
          this.onLog(
            'Tip: YouTube HTTP 403 — open or refresh the video in your primary browser, or click Update engines under Settings → Help & updates.',
            'warn'
          );
        }
        this.onLoadProgress({
          phase: 'error',
          percent: 0,
          message: errMsg,
        });
      }
      throw err;
    } finally {
      await cookieCtx.cleanup().catch(() => {});
    }
  }

  cancelLoad(): void {
    this.loadCancelled = true;
    if (this.activeLoadProc) {
      try {
        this.activeLoadProc.kill();
      } catch {
        // ignore
      }
      this.activeLoadProc = null;
    }
  }

  /**
   * Generates a lightweight 720p H.264 temp preview proxy strictly for scrubbing unplayable
   * codecs (e.g. ProRes .mov). Exports ALWAYS read from the original full-quality sourcePath.
   */
  async generatePreviewProxy(
    sourcePath: string
  ): Promise<{ proxyPath: string; proxyStreamUrl: string }> {
    const resolved = path.resolve(sourcePath);
    if (!fs.existsSync(resolved)) {
      throw new Error('Source video file no longer exists.');
    }

    const ffmpegPath = resolveBinaryPath('ffmpeg', this.binaryOptions);
    if (!fs.existsSync(ffmpegPath)) {
      throw new Error(`ffmpeg not found at ${ffmpegPath}`);
    }

    this.loadCancelled = false;
    const probeRes = await probeVideoFile(resolved, this.binaryOptions);
    const durationSec = probeRes.info?.durationSec || 0;

    const activeTempDir = this.getTempDir();
    await fsp.mkdir(activeTempDir, { recursive: true });
    const proxyPath = path.join(activeTempDir, `proxy_${Date.now().toString(36)}.mp4`);

    this.onLoadProgress({
      phase: 'proxy',
      percent: 0,
      message: 'Generating preview proxy...',
    });

    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-nostats',
      '-i',
      resolved,
      '-vf',
      "scale='min(1280,iw)':-2",
      '-c:v',
      'libx264',
      '-profile:v',
      'main',
      '-level',
      '4.1',
      '-preset',
      'ultrafast',
      '-crf',
      '24',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      proxyPath,
    ];

    try {
      const result = await new Promise<{ code: number; stderr: string }>((resolve) => {
        let stderr = '';
        const proc = this.registry.track(spawn(ffmpegPath, args, { windowsHide: true }));
        this.activeLoadProc = proc;

        proc.stdout?.on('data', (d: Buffer) => {
          if (!durationSec) return;
          const pct = parseFfmpegProgressPercent(d.toString('utf8'), durationSec);
          if (pct !== null) {
            this.onLoadProgress({
              phase: 'proxy',
              percent: pct,
              message: `Generating preview proxy... ${pct}%`,
            });
          }
        });
        proc.stderr?.on('data', (d: Buffer) => {
          stderr += d.toString('utf8');
        });
        proc.on('error', (err) => resolve({ code: -1, stderr: err.message }));
        proc.on('close', (code) => {
          if (this.activeLoadProc === proc) this.activeLoadProc = null;
          resolve({ code: code ?? -1, stderr: stderr.trim() });
        });
      });

      if (this.loadCancelled || result.code !== 0 || !fs.existsSync(proxyPath)) {
        await safeRemoveTempPath(proxyPath);
        if (this.loadCancelled) {
          this.onLoadProgress({ phase: 'cancelled', percent: 0 });
          throw new Error('Cancelled');
        }
        throw new Error(result.stderr || `Preview proxy generation failed (code ${result.code}).`);
      }

      const { url: proxyStreamUrl } = await this.mediaServer.registerFile(proxyPath);
      this.onLoadProgress({ phase: 'done', percent: 100 });
      this.onLog('Generated lightweight preview proxy for scrubbing.', 'success');
      return { proxyPath, proxyStreamUrl };
    } catch (err) {
      await safeRemoveTempPath(proxyPath);
      throw err;
    }
  }

  async saveFullSource(sourcePath: string, destDir: string): Promise<{ savedPath: string }> {
    const resolvedSrc = path.resolve(sourcePath);
    if (!fs.existsSync(resolvedSrc)) {
      throw new Error('Source file is no longer available.');
    }
    const resolvedDestDir = path.resolve(destDir);
    await fsp.mkdir(resolvedDestDir, { recursive: true });
    const destPath = await getUniqueFilePath(resolvedDestDir, path.basename(resolvedSrc));
    await fsp.copyFile(resolvedSrc, destPath);
    this.onLog(`Saved full source video: ${path.basename(destPath)}`, 'success');
    return { savedPath: destPath };
  }

  async runExportBatch(req: ClipperExportRequest, settings: AppSettings): Promise<void> {
    if (this.exportRunning) {
      throw new Error('A Clipper export batch is already running.');
    }
    if (!req.sourcePath || !fs.existsSync(req.sourcePath)) {
      throw new Error('Source video file no longer exists.');
    }
    const ffmpegPath = resolveBinaryPath('ffmpeg', this.binaryOptions);
    if (!fs.existsSync(ffmpegPath)) {
      throw new Error(`ffmpeg.exe not found at ${ffmpegPath}`);
    }

    this.exportRunning = true;
    this.exportCancelled = false;

    for (const clip of req.clips) {
      this.onExportUpdate({ clipId: clip.clipId, status: 'queued', progress: 0 });
    }

    let saved = 0;
    let failed = 0;
    let lastOutputDir = req.outputMode === 'folder' && req.outputDir ? req.outputDir : '';

    try {
      for (const clip of req.clips) {
        if (this.exportCancelled) {
          this.onExportUpdate({ clipId: clip.clipId, status: 'cancelled', progress: 0 });
          continue;
        }

        if (clip.endSec <= clip.startSec) {
          failed += 1;
          this.onExportUpdate({
            clipId: clip.clipId,
            status: 'error',
            progress: 0,
            error: 'End time must be greater than start time.',
          });
          continue;
        }

        const outputPath = await resolveClipperOutputPath({
          sourcePath: req.sourcePath,
          label: clip.label,
          startSec: clip.startSec,
          endSec: clip.endSec,
          outputMode: req.outputMode,
          outputDir: req.outputDir,
          exportMode: req.exportMode,
        });

        await fsp.mkdir(path.dirname(outputPath), { recursive: true });
        const ext = path.extname(outputPath);
        const tmpOut = path.join(
          path.dirname(outputPath),
          `.mm_clip_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`
        );

        const durationSec = Math.max(0.1, clip.endSec - clip.startSec);
        const wantNvenc = req.exportMode === 'clean_h264' && Boolean(settings.aeTranscodeNvenc);

        this.onExportUpdate({ clipId: clip.clipId, status: 'exporting', progress: 0 });

        let res = await this.runFfmpegSingleClip(
          ffmpegPath,
          buildClipperFfmpegArgs({
            inputPath: req.sourcePath,
            outputPath: tmpOut,
            startSec: clip.startSec,
            endSec: clip.endSec,
            exportMode: req.exportMode,
            useNvenc: wantNvenc,
            videoOnly: settings.videoOnly,
          }),
          durationSec,
          clip.clipId
        );

        // Automatic fallback from NVENC to libx264 if NVENC fails on this machine
        if (!this.exportCancelled && !res.ok && wantNvenc) {
          await safeRemoveTempPath(tmpOut, 2, 60);
          this.onLog('NVENC unavailable for clip export — falling back to libx264...', 'warn');
          this.onExportUpdate({ clipId: clip.clipId, status: 'exporting', progress: 0 });
          res = await this.runFfmpegSingleClip(
            ffmpegPath,
            buildClipperFfmpegArgs({
              inputPath: req.sourcePath,
              outputPath: tmpOut,
              startSec: clip.startSec,
              endSec: clip.endSec,
              exportMode: req.exportMode,
              useNvenc: false,
              videoOnly: settings.videoOnly,
            }),
            durationSec,
            clip.clipId
          );
        }

        if (this.exportCancelled) {
          await safeRemoveTempPath(tmpOut, 2, 60);
          this.onExportUpdate({ clipId: clip.clipId, status: 'cancelled', progress: 0 });
          continue;
        }

        if (!res.ok) {
          await safeRemoveTempPath(tmpOut, 2, 60);
          failed += 1;
          const errMsg = res.stderr || 'FFmpeg export failed.';
          this.onExportUpdate({
            clipId: clip.clipId,
            status: 'error',
            progress: 0,
            error: errMsg,
          });
          this.onLog(`Clip export failed (${path.basename(outputPath)}): ${errMsg}`, 'error');
          continue;
        }

        // Validate exported file (> 4 KB + ffprobe stream check for videos)
        let sizeBytes = 0;
        let valid = false;
        try {
          const st = await fsp.stat(tmpOut);
          sizeBytes = st.size;
          if (sizeBytes >= MIN_VALID_OUTPUT_BYTES) {
            if (req.exportMode === 'audio_mp3') {
              valid = true;
            } else {
              const probeRes = await probeVideoFile(tmpOut, this.binaryOptions);
              valid = Boolean(probeRes.info && probeRes.info.codec);
            }
          }
        } catch {
          valid = false;
        }

        if (!valid) {
          await safeRemoveTempPath(tmpOut, 2, 60);
          failed += 1;
          const errMsg = 'Exported clip was empty or unreadable.';
          this.onExportUpdate({
            clipId: clip.clipId,
            status: 'error',
            progress: 0,
            error: errMsg,
          });
          this.onLog(`Clip export invalid (${path.basename(outputPath)}): ${errMsg}`, 'error');
          continue;
        }

        await fsp.rename(tmpOut, outputPath);
        saved += 1;
        if (!lastOutputDir) {
          lastOutputDir = path.dirname(outputPath);
        }

        this.onExportUpdate({
          clipId: clip.clipId,
          status: 'done',
          progress: 100,
          outputPath,
          sizeBytes,
        });
        this.onLog(`Exported clip: ${path.basename(outputPath)}`, 'success');
      }
    } finally {
      const wasCancelled = this.exportCancelled;
      this.exportRunning = false;
      this.activeExportProc = null;
      this.onBatchDone({
        total: req.clips.length,
        saved,
        failed,
        cancelled: wasCancelled,
        outputDir: lastOutputDir,
      });
    }
  }

  private runFfmpegSingleClip(
    ffmpegPath: string,
    args: string[],
    durationSec: number,
    clipId: string
  ): Promise<{ ok: boolean; stderr: string }> {
    return new Promise((resolve) => {
      let stderr = '';
      const proc = this.registry.track(spawn(ffmpegPath, args, { windowsHide: true }));
      this.activeExportProc = proc;

      proc.stdout?.on('data', (d: Buffer) => {
        const pct = parseFfmpegProgressPercent(d.toString('utf8'), durationSec);
        if (pct !== null) {
          this.onExportUpdate({ clipId, status: 'exporting', progress: pct });
        }
      });
      proc.stderr?.on('data', (d: Buffer) => {
        const text = d.toString('utf8');
        stderr += text;
        const pct = parseFfmpegProgressPercent(text, durationSec);
        if (pct !== null) {
          this.onExportUpdate({ clipId, status: 'exporting', progress: pct });
        }
      });
      proc.on('error', (err) => resolve({ ok: false, stderr: err.message }));
      proc.on('close', (code) => {
        if (this.activeExportProc === proc) this.activeExportProc = null;
        resolve({ ok: code === 0, stderr: stderr.trim() });
      });
    });
  }

  cancelExport(): void {
    this.exportCancelled = true;
    if (this.activeExportProc) {
      try {
        this.activeExportProc.kill();
      } catch {
        // ignore
      }
      this.activeExportProc = null;
    }
    this.onLog('Cancelled Clipper export batch.', 'warn');
  }

  async dispose(): Promise<void> {
    this.cancelLoad();
    this.cancelExport();
    await this.mediaServer.shutdown().catch(() => {});
    await this.sweepTempDir(6, 80);
  }
}
