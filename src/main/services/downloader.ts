import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import type {
  AppSettings,
  BrowserOption,
  DownloadRequest,
  DuplicateAction,
  JobUpdateEvent,
  LogMessageEvent,
} from '../../shared/types';
import {
  getBundledBinDir,
  getUniqueFilePath,
  resolveBinaryPath,
  sanitizeCustomName,
  type BinaryLocatorOptions,
} from './paths';
import { ProcessRegistry } from './process-registry';
import { extractZipStreaming } from './archive';
import { shouldExtractZip, transferFileStreaming } from './transfer';
import { DownloadArchiveStore } from './duplicates';
import { transcodeVideoForAE } from './transcoder';

export type PlatformKind = 'youtube' | 'tiktok' | 'reddit' | 'twitter' | 'instagram' | 'generic';

export interface ParsedMediaUrl {
  platform: PlatformKind;
  cleanUrl: string;
  index: string | null;
}

export interface DownloaderCallbacks {
  onLog: (message: string, type?: LogMessageEvent['type']) => void;
  onProgress: (percent: number, jobId?: string) => void;
  onJobUpdate: (event: JobUpdateEvent) => void;
  onTargetUpdated: (targetDir: string, isAbsolute: boolean) => void;
}

export interface RedditMediaItem {
  primary: string;
  backup: string | null;
}

export type DirSnapshot = Map<string, number>;

const FILE_PRINT_PREFIX = '__MM_FILE__';
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);

const HEIGHT_LIMITS: Record<string, number> = {
  '4k': 2160,
  '2k': 1440,
  '1080p': 1080,
  '720p': 720,
  '480p': 480,
  '360p': 360,
  '240p': 240,
  '144p': 144,
};

function getPythonUtf8Env(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
}

function matchesHost(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

export async function snapshotDirFiles(dirPath: string): Promise<DirSnapshot> {
  const snap: DirSnapshot = new Map();
  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = path.join(dirPath, entry.name);
      try {
        const st = await fsp.stat(full);
        snap.set(full, st.mtimeMs);
      } catch {
        // ignore transient file
      }
    }
  } catch {
    // ignore missing dir
  }
  return snap;
}

export async function detectNewOrUpdatedFiles(
  dirPath: string,
  before: DirSnapshot
): Promise<string[]> {
  const detected: string[] = [];
  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      // Skip temporary partial files
      if (entry.name.endsWith('.part') || entry.name.endsWith('.ytdl') || entry.name.includes('.mm_tmp_')) {
        continue;
      }
      const full = path.join(dirPath, entry.name);
      try {
        const st = await fsp.stat(full);
        const prevMtime = before.get(full);
        if (prevMtime === undefined || st.mtimeMs > prevMtime + 5) {
          detected.push(full);
        }
      } catch {
        // ignore transient
      }
    }
  } catch {
    // ignore
  }
  return detected;
}

export function isTikTokShortlink(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') return true;
    if (matchesHost(host, 'tiktok.com') && /^\/t\/[a-zA-Z0-9]+/i.test(u.pathname)) return true;
  } catch {
    // ignore
  }
  return false;
}

export function isTikTokPhotoUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    if (!matchesHost(u.hostname, 'tiktok.com')) return false;
    return /\/photo\/\d+/i.test(u.pathname);
  } catch {
    return false;
  }
}

export function isTikTokSlideshowFallbackStderr(stderrText: string): boolean {
  const lower = (stderrText || '').toLowerCase();
  return (
    lower.includes('no video formats found') ||
    lower.includes('requested format is not available') ||
    lower.includes('/photo/') ||
    lower.includes('slideshow')
  );
}

export async function resolveTikTokRedirectUrl(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
  maxRedirects = 5
): Promise<string> {
  let initialImageIndex: string | null = null;
  try {
    const orig = new URL(rawUrl.trim());
    initialImageIndex =
      orig.searchParams.get('image_index') || orig.searchParams.get('img_index');
  } catch {
    // ignore
  }

  let current = rawUrl.trim();
  for (let hop = 0; hop < maxRedirects; hop++) {
    try {
      let res = await fetchImpl(current, {
        method: 'HEAD',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      });
      if (res.status === 405 || res.status === 403) {
        res = await fetchImpl(current, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
        });
      }

      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        current = new URL(location, current).toString();
        continue;
      }
      break;
    } catch {
      break;
    }
  }

  try {
    const finalParsed = new URL(current);
    const preservedIdx =
      finalParsed.searchParams.get('image_index') ||
      finalParsed.searchParams.get('img_index') ||
      initialImageIndex;
    const base = `${finalParsed.origin}${finalParsed.pathname}`;
    return preservedIdx ? `${base}?image_index=${encodeURIComponent(preservedIdx)}` : base;
  } catch {
    return current;
  }
}

export function classifyAndCleanUrl(rawUrl: string): ParsedMediaUrl {
  const trimmed = rawUrl.trim();
  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { platform: 'generic', cleanUrl: trimmed, index: null };
  }

  const host = parsed.hostname.toLowerCase();

  if (matchesHost(host, 'youtube.com') || matchesHost(host, 'youtu.be')) {
    return { platform: 'youtube', cleanUrl: trimmed, index: null };
  }

  if (matchesHost(host, 'tiktok.com')) {
    // Capture image_index / img_index BEFORE stripping query params
    const index =
      parsed.searchParams.get('image_index') || parsed.searchParams.get('img_index');
    const cleanUrl = `${parsed.origin}${parsed.pathname}`;
    return { platform: 'tiktok', cleanUrl, index };
  }

  if (matchesHost(host, 'reddit.com') || matchesHost(host, 'redd.it')) {
    let cleanUrl = trimmed;
    const galMatch = cleanUrl.match(/reddit\.com\/gallery\/([a-zA-Z0-9]+)/i);
    if (galMatch) {
      cleanUrl = `https://www.reddit.com/comments/${galMatch[1]}`;
    }
    return { platform: 'reddit', cleanUrl, index: null };
  }

  if (matchesHost(host, 'x.com') || matchesHost(host, 'twitter.com')) {
    const rewritten = new URL(trimmed);
    if (rewritten.hostname.toLowerCase() === 'x.com') {
      rewritten.hostname = 'twitter.com';
    } else if (rewritten.hostname.toLowerCase().endsWith('.x.com')) {
      rewritten.hostname = rewritten.hostname.replace(/\.x\.com$/i, '.twitter.com');
    }

    let index: string | null = null;
    const match = rewritten.pathname.match(/\/(photo|video)\/(\d+)/i);
    if (match) {
      index = match[2];
      rewritten.pathname = rewritten.pathname.replace(/\/(photo|video)\/\d+/i, '');
    }
    return { platform: 'twitter', cleanUrl: rewritten.toString(), index };
  }

  if (matchesHost(host, 'instagram.com')) {
    const index =
      parsed.searchParams.get('img_index') || parsed.searchParams.get('image_index');
    const cleanUrl = `${parsed.origin}${parsed.pathname}`;
    return { platform: 'instagram', cleanUrl, index };
  }

  return { platform: 'generic', cleanUrl: trimmed, index: null };
}

export function resolveBrowserArg(value: BrowserOption, homeDir: string = os.homedir()): string {
  if (value === 'opera-gx') {
    const gxProfile = path.join(homeDir, 'AppData', 'Roaming', 'Opera Software', 'Opera GX Stable');
    return `opera:${gxProfile}`;
  }
  return value;
}

export function buildVideoDownloadArgs(settings: AppSettings, preferH264 = true): string[] {
  if (settings.audioOnly) {
    return ['-x', '--audio-format', 'mp3', '--audio-quality', '0'];
  }

  const quality = settings.videoQuality || 'best';

  if (quality === 'worst') {
    if (settings.videoOnly) {
      return ['-f', 'wv*/w', '--merge-output-format', 'mp4'];
    }
    return ['-f', 'wv*+wa/w', '--merge-output-format', 'mp4'];
  }

  const heightCap = HEIGHT_LIMITS[quality];

  if (settings.videoOnly) {
    if (heightCap) {
      const sel = preferH264
        ? `bv*[height<=${heightCap}][vcodec^=avc]/bv*[height<=${heightCap}]/w`
        : `bv*[height<=${heightCap}]/w`;
      return ['-f', sel, '--merge-output-format', 'mp4'];
    }
    if (quality === 'best' && preferH264) {
      return ['-f', 'bv*[vcodec^=avc]/bv*/w', '--merge-output-format', 'mp4'];
    }
    return ['-f', 'bv*/w', '--merge-output-format', 'mp4'];
  }

  if (heightCap) {
    const sel = preferH264
      ? `bv*[height<=${heightCap}][vcodec^=avc]+ba[acodec^=mp4a]/bv*[height<=${heightCap}]+ba/b[height<=${heightCap}]/b`
      : `bv*[height<=${heightCap}]+ba/b[height<=${heightCap}]/b`;
    return ['-f', sel, '--merge-output-format', 'mp4'];
  }

  if (quality === 'best' && preferH264) {
    return ['-f', 'bv*[vcodec^=avc]+ba[acodec^=mp4a]/bv*+ba/b', '--merge-output-format', 'mp4'];
  }

  return ['-f', 'bv*+ba/b', '--merge-output-format', 'mp4'];
}

export function unwrapRedditMediaUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (
      matchesHost(u.hostname, 'reddit.com') &&
      u.pathname.startsWith('/media') &&
      u.searchParams.get('url')
    ) {
      return u.searchParams.get('url');
    }
    const host = u.hostname.toLowerCase();
    if (host === 'i.redd.it' || host === 'preview.redd.it') {
      return raw;
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

export function fetchImageBuffer(url: string, redirects = 5): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (redirects <= 0) return reject(new Error('Too many redirects'));
    const client = url.startsWith('https') ? https : http;
    const req = client.get(
      url,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        },
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, url).toString();
          if (nextUrl.includes('reddit.com/')) {
            return reject(new Error('Redirected to reddit.com HTML wrapper'));
          }
          return resolve(fetchImageBuffer(nextUrl, redirects - 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        const cType = (res.headers['content-type'] || '').toLowerCase();
        if (cType.includes('text/html')) {
          res.resume();
          return reject(new Error('Received HTML instead of image'));
        }
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      }
    );
    req.on('error', reject);
  });
}

export function extractRedditImagesFromDumps(tmpDir: string, stderrText: string): RedditMediaItem[] {
  const items: RedditMediaItem[] = [];
  const seen = new Set<string>();
  const addUrl = (primary: string | null, backup: string | null = null) => {
    if (!primary || seen.has(primary)) return;
    seen.add(primary);
    items.push({ primary, backup });
  };

  const unsupportedMatches = [...(stderrText || '').matchAll(/Unsupported URL:\s*(\S+)/gi)];
  for (const m of unsupportedMatches) {
    const unwrapped = unwrapRedditMediaUrl(m[1]);
    if (unwrapped) addUrl(unwrapped);
  }

  if (fs.existsSync(tmpDir)) {
    const files = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.dump'));
    for (const file of files) {
      try {
        const raw = fs.readFileSync(path.join(tmpDir, file), 'utf8');
        const parsed = JSON.parse(raw);
        const listings = Array.isArray(parsed) ? parsed : [parsed];
        for (const listing of listings) {
          const children = listing?.data?.children || [];
          for (const child of children) {
            let post = child?.data;
            if (!post) continue;
            if (post.crosspost_parent_list && post.crosspost_parent_list.length > 0) {
              post = post.crosspost_parent_list[0];
            }
            if (post.media_metadata) {
              const order: string[] =
                post.gallery_data?.items?.map((i: { media_id: string }) => i.media_id) ||
                Object.keys(post.media_metadata);
              for (const mediaId of order) {
                const meta = post.media_metadata[mediaId];
                if (!meta || meta.status !== 'valid') continue;
                const backup =
                  (meta.s?.u || meta.s?.gif || '').replace(/&amp;/g, '&') || null;
                let ext = 'jpg';
                if (backup) {
                  try {
                    const m = new URL(backup).pathname.match(/\.([a-zA-Z0-9]+)$/);
                    if (m) ext = m[1].toLowerCase();
                  } catch {
                    // fallback jpg
                  }
                } else if (meta.m) {
                  ext = String(meta.m).split('/').pop()?.toLowerCase() || 'jpg';
                }
                addUrl(`https://i.redd.it/${mediaId}.${ext}`, backup);
              }
            }
            const direct = unwrapRedditMediaUrl(post.url_overridden_by_dest || post.url);
            if (direct) addUrl(direct);
          }
        }
      } catch {
        // ignore unparseable dumps
      }
    }
  }
  return items;
}

export class DownloaderService {
  private readonly binaryOptions: BinaryLocatorOptions;
  private readonly registry: ProcessRegistry;
  private readonly callbacks: DownloaderCallbacks;
  private readonly waitForBinaryUpdates: () => Promise<void>;
  private readonly archive: DownloadArchiveStore;
  private isRedditBusy = false;
  private activeAbortControllers = new Set<AbortController>();
  private transferQueueTail: Promise<void> = Promise.resolve();

  constructor(
    binaryOptions: BinaryLocatorOptions,
    registry: ProcessRegistry,
    callbacks: DownloaderCallbacks,
    waitForBinaryUpdates: () => Promise<void>,
    archive: DownloadArchiveStore
  ) {
    this.binaryOptions = binaryOptions;
    this.registry = registry;
    this.callbacks = callbacks;
    this.waitForBinaryUpdates = waitForBinaryUpdates;
    this.archive = archive;
  }

  cancelActiveTransfers(): void {
    for (const ac of Array.from(this.activeAbortControllers)) {
      ac.abort();
    }
    this.activeAbortControllers.clear();
  }

  private getBin(name: 'yt-dlp' | 'gallery-dl'): string {
    return resolveBinaryPath(name, this.binaryOptions);
  }

  private getFfmpegLocationArgs(): string[] {
    const binDir = getBundledBinDir(this.binaryOptions);
    if (fs.existsSync(binDir)) {
      return ['--ffmpeg-location', binDir];
    }
    return [];
  }

  private getPrintFileArgs(): string[] {
    return ['--no-simulate', '--print', `after_move:${FILE_PRINT_PREFIX}%(filepath)s`];
  }

  private async prepareCookieArgs(
    settings: AppSettings
  ): Promise<{ args: string[]; cleanup: () => Promise<void>; label: string }> {
    const manualCookiePath = (settings.manualCookiePath || '').trim();
    if (manualCookiePath) {
      if (!fs.existsSync(manualCookiePath)) {
        throw new Error(
          `Manual cookie file no longer exists at ${manualCookiePath} - re-select it in Settings.`
        );
      }
      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_cookie_'));
      const tmpCookie = path.join(tmpDir, 'cookies.txt');
      await fsp.copyFile(manualCookiePath, tmpCookie);
      return {
        args: ['--cookies', tmpCookie],
        cleanup: () => fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {}),
        label: `manual cookie file (${path.basename(manualCookiePath)})`,
      };
    }

    const browser = settings.browser || 'chrome';
    return {
      args: ['--cookies-from-browser', resolveBrowserArg(browser)],
      cleanup: async () => {},
      label: `${browser} browser cookies`,
    };
  }

  private emitJobProgress(jobId: string | undefined, percent: number): void {
    this.callbacks.onProgress(percent, jobId);
    if (jobId) {
      this.callbacks.onJobUpdate({
        jobId,
        status: percent >= 100 ? 'done' : 'running',
        progress: percent,
      });
    }
  }

  private emitJobDone(jobId: string | undefined, ok: boolean, detail?: string): void {
    this.callbacks.onProgress(100, jobId);
    if (jobId) {
      this.callbacks.onJobUpdate({
        jobId,
        status: ok ? 'done' : 'error',
        progress: ok ? 100 : 0,
        detail,
      });
    }
  }

  private attachStreamHandlers(
    proc: ReturnType<typeof spawn>,
    isGallery = false,
    jobId?: string,
    capturedFiles?: string[],
    stderrCollector?: { text: string }
  ): void {
    proc.stdout?.on('data', (d: Buffer) => {
      const raw = d.toString('utf8');
      const lines = raw.split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        if (line.startsWith(FILE_PRINT_PREFIX)) {
          const fp = line.slice(FILE_PRINT_PREFIX.length).trim();
          if (fp && capturedFiles && !capturedFiles.includes(fp)) {
            capturedFiles.push(fp);
          }
          continue;
        }

        if (isGallery) {
          this.callbacks.onLog(line);
          const cleanPath = line.replace(/^#\s*/, '').trim();
          if (cleanPath && capturedFiles && fs.existsSync(cleanPath)) {
            if (!capturedFiles.includes(cleanPath)) capturedFiles.push(cleanPath);
          }
        } else {
          const pMatch = line.match(/\[download\]\s+(\d+\.?\d*)%/);
          if (pMatch) this.emitJobProgress(jobId, parseFloat(pMatch[1]));
          if (line.includes('[download]') && !line.includes('Destination')) {
            this.callbacks.onLog(line);
          }
        }
      }
    });

    proc.stderr?.on('data', (d: Buffer) => {
      const errText = d.toString('utf8').trim();
      if (!errText) return;
      if (stderrCollector) stderrCollector.text += errText + '\n';
      if (
        errText.includes('JavaScript runtime') ||
        errText.includes('No video formats found') ||
        errText.includes('No video could be found')
      ) {
        return;
      }
      this.callbacks.onLog(`Warning: ${errText}`, 'warn');
    });

    proc.on('error', (err) => {
      this.callbacks.onLog(`Process Error: ${err.message}`, 'error');
    });
  }

  private mergeCapturedWithDiff(captured: string[], diffFiles: string[]): string[] {
    const valid = new Map<string, string>();
    for (const p of captured) {
      if (p && fs.existsSync(p)) {
        valid.set(path.resolve(p).toLowerCase(), path.resolve(p));
      }
    }
    for (const p of diffFiles) {
      if (p && fs.existsSync(p)) {
        valid.set(path.resolve(p).toLowerCase(), path.resolve(p));
      }
    }
    return Array.from(valid.values());
  }

  private async postProcessAndArchive(
    capturedFiles: string[],
    diffFiles: string[],
    archiveUrl: string,
    req: DownloadRequest,
    targetDir: string,
    settings: AppSettings
  ): Promise<string[]> {
    const projectPath = req.isAbsolute ? '' : req.activeProjectFolder;
    const allFiles = this.mergeCapturedWithDiff(capturedFiles, diffFiles);
    const finalPaths: string[] = [];

    for (const originalPath of allFiles) {
      if (!originalPath || !fs.existsSync(originalPath)) continue;

      let finalPath = originalPath;
      if (settings.aeTranscodeEnabled && !settings.audioOnly) {
        const ext = path.extname(originalPath).toLowerCase();
        if (VIDEO_EXTENSIONS.has(ext)) {
          const res = await transcodeVideoForAE(originalPath, settings, {
            binaryOptions: this.binaryOptions,
            registry: this.registry,
            onLog: this.callbacks.onLog,
            onTranscodeStart: (detail) => {
              if (req.jobId) {
                this.callbacks.onJobUpdate({
                  jobId: req.jobId,
                  status: 'transcoding',
                  progress: 0,
                  detail,
                });
              }
            },
            onProgress: (pct) => {
              this.callbacks.onProgress(pct, req.jobId);
              if (req.jobId) {
                this.callbacks.onJobUpdate({
                  jobId: req.jobId,
                  status: 'transcoding',
                  progress: pct,
                });
              }
            },
          });
          finalPath = res.outputPath;
        }
      }

      finalPaths.push(finalPath);
      await this.archive.recordDownload({
        url: archiveUrl,
        filePath: finalPath,
        targetDir,
        projectPath,
        isolate: settings.isolate,
      });
    }

    return finalPaths;
  }

  private async runTikTokSlideshow(params: {
    resolvedCleanUrl: string;
    archiveUrl: string;
    targetDir: string;
    imgFormat: string;
    audioFormat: string;
    cookieArgs: string[];
    ffmpegArgs: string[];
    req: DownloadRequest;
    settings: AppSettings;
    index: string | null;
  }): Promise<boolean> {
    const {
      resolvedCleanUrl,
      archiveUrl,
      targetDir,
      imgFormat,
      audioFormat,
      cookieArgs,
      ffmpegArgs,
      req,
      settings,
      index,
    } = params;

    const gallerydl = this.getBin('gallery-dl');
    const ytdlp = this.getBin('yt-dlp');
    const imageFilter = "extension in ('jpg','jpeg','png','webp')";
    const isolateIndex = settings.isolate && index ? parseInt(index, 10) : null;
    const isIsolatingSlide = Boolean(isolateIndex && isolateIndex >= 1);

    // Stage into a temp dir when isolating a specific slide so if TikTok's extractor ignores --range,
    // we cleanly slice and keep ONLY slide #N without cluttering targetDir.
    const tmpSlideDir = isIsolatingSlide
      ? await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_tt_slide_'))
      : null;
    const downloadDest = tmpSlideDir ?? targetDir;
    const beforeSnap = await snapshotDirFiles(downloadDest);
    const capturedImages: string[] = [];

    const gArgs = [
      '--filter',
      imageFilter,
      ...(isIsolatingSlide ? ['--range', String(isolateIndex)] : []),
      ...cookieArgs,
      '-D',
      downloadDest,
      '-f',
      `${imgFormat}.{extension}`,
      resolvedCleanUrl,
    ];

    this.callbacks.onLog(
      isIsolatingSlide
        ? `Detected TikTok photo slideshow — isolating slide #${isolateIndex} via gallery-dl...`
        : 'Detected TikTok photo slideshow — downloading slides via gallery-dl...'
    );

    const gCode = await new Promise<number>((resolve) => {
      const gProc = this.registry.track(
        spawn(gallerydl, gArgs, { env: getPythonUtf8Env(), windowsHide: true })
      );
      this.attachStreamHandlers(gProc, true, req.jobId, capturedImages);
      gProc.on('close', (code) => resolve(code ?? -1));
    });

    let finalSavedImages: string[] = [];
    try {
      const diffFiles = await detectNewOrUpdatedFiles(downloadDest, beforeSnap);
      let candidateImages = this.mergeCapturedWithDiff(capturedImages, diffFiles).filter((fp) =>
        IMAGE_EXTENSIONS.has(path.extname(fp).toLowerCase())
      );

      if (tmpSlideDir) {
        // Natural numeric sort so _1, _2, ..., _10 order properly
        candidateImages.sort((a, b) =>
          path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true })
        );

        let chosen: string | null = null;
        if (candidateImages.length === 1) {
          chosen = candidateImages[0];
        } else if (candidateImages.length > 1 && isolateIndex) {
          const targetIdx = Math.min(isolateIndex - 1, candidateImages.length - 1);
          chosen = candidateImages[targetIdx];
          this.callbacks.onLog(
            `TikTok extractor returned ${candidateImages.length} slides — sliced to slide #${isolateIndex}.`,
            'warn'
          );
        }

        if (chosen && fs.existsSync(chosen)) {
          const ext = path.extname(chosen);
          const parsedChosen = path.parse(chosen);
          // Ensure filename reflects the requested slide index cleanly
          const desiredName = parsedChosen.name.endsWith(`_${isolateIndex}`)
            ? `${parsedChosen.name}${ext}`
            : `${parsedChosen.name.replace(/_\d+$/, '')}_${isolateIndex}${ext}`;
          const destPath =
            req.duplicateAction === 'overwrite'
              ? path.join(targetDir, desiredName)
              : await getUniqueFilePath(targetDir, desiredName);
          await fsp.copyFile(chosen, destPath);
          finalSavedImages = [destPath];
        }
      } else {
        finalSavedImages = candidateImages;
      }
    } finally {
      if (tmpSlideDir) {
        await fsp.rm(tmpSlideDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    if (finalSavedImages.length > 0 || gCode === 0) {
      this.callbacks.onLog(
        isIsolatingSlide
          ? `TikTok slide #${isolateIndex} saved.`
          : 'TikTok slideshow images saved.',
        'success'
      );
    } else {
      this.callbacks.onLog(
        `gallery-dl exited with code ${gCode} while fetching TikTok slideshow.`,
        'error'
      );
    }

    const capturedAudio: string[] = [];
    if (settings.tiktokSlideshowAudio) {
      const beforeAudioSnap = await snapshotDirFiles(targetDir);
      this.callbacks.onLog('Downloading TikTok slideshow audio (MP3)...');
      await new Promise<void>((resolve) => {
        const aProc = this.registry.track(
          spawn(
            ytdlp,
            [
              ...ffmpegArgs,
              ...cookieArgs,
              '--no-playlist',
              '--ignore-errors',
              ...this.getPrintFileArgs(),
              '-x',
              '--audio-format',
              'mp3',
              '--audio-quality',
              '0',
              '-o',
              path.join(targetDir, audioFormat),
              resolvedCleanUrl,
            ],
            { env: getPythonUtf8Env(), windowsHide: true }
          )
        );
        this.attachStreamHandlers(aProc, false, req.jobId, capturedAudio);
        aProc.on('close', (code) => {
          if (code === 0) this.callbacks.onLog('TikTok slideshow audio saved (MP3).', 'success');
          resolve();
        });
      });
      const audioDiff = await detectNewOrUpdatedFiles(targetDir, beforeAudioSnap);
      for (const f of audioDiff) {
        if (!capturedAudio.includes(f)) capturedAudio.push(f);
      }
    }

    const allSaved = [...finalSavedImages, ...capturedAudio];
    if (allSaved.length > 0) {
      const projectPath = req.isAbsolute ? '' : req.activeProjectFolder;
      await this.archive.recordDownload({
        url: archiveUrl,
        filePath: allSaved[0],
        targetDir,
        projectPath,
        isolate: settings.isolate,
      });
    }

    return finalSavedImages.length > 0 || gCode === 0 || capturedAudio.length > 0;
  }

  private async downloadRedditImagesDirect(
    items: RedditMediaItem[],
    targetDir: string,
    customName: string,
    postId: string,
    jobId?: string
  ): Promise<string[]> {
    if (items.length > 1) {
      this.callbacks.onLog(
        `Found ${items.length} images - downloading gallery (please wait, may take a moment)...`,
        'warn'
      );
    }

    let completed = 0;
    const savedPaths: string[] = [];
    const concurrency = 3;
    let currentIndex = 0;

    const worker = async () => {
      while (currentIndex < items.length) {
        const i = currentIndex++;
        const { primary, backup } = items[i];
        let buf: Buffer;
        let usedUrl = primary;
        try {
          buf = await fetchImageBuffer(primary);
        } catch (err) {
          if (backup) {
            usedUrl = backup;
            buf = await fetchImageBuffer(backup);
          } else {
            throw err;
          }
        }
        let ext = 'jpg';
        try {
          const pathname = new URL(usedUrl).pathname;
          const m = pathname.match(/\.([a-zA-Z0-9]+)$/);
          if (m) ext = m[1].toLowerCase();
        } catch {
          // keep jpg
        }
        const baseName = customName
          ? items.length === 1
            ? customName
            : `${customName}_${i + 1}`
          : `reddit_${postId}_${i + 1}`;
        const destPath = await getUniqueFilePath(targetDir, `${baseName}.${ext}`);
        await fsp.writeFile(destPath, buf);
        savedPaths.push(destPath);
        completed++;
        this.emitJobProgress(jobId, Math.round((completed / items.length) * 100));
        this.callbacks.onLog(destPath);
      }
    };

    const workers: Promise<void>[] = [];
    for (let w = 0; w < Math.min(concurrency, items.length); w++) {
      workers.push(worker());
    }
    await Promise.all(workers);
    return savedPaths;
  }

  async run(req: DownloadRequest, settings: AppSettings): Promise<void> {
    const targetDir = req.isAbsolute
      ? req.targetSubfolder
      : path.join(req.activeProjectFolder, req.targetSubfolder);

    if (!targetDir || !fs.existsSync(targetDir)) {
      this.callbacks.onLog(`Target directory does not exist: ${targetDir}`, 'error');
      this.emitJobDone(req.jobId, false, 'Target directory missing');
      return;
    }

    this.callbacks.onProgress(0, req.jobId);

    // 1. Multi-file or single staged local file / ZIP queue
    const fileBatch =
      req.stagedFiles && req.stagedFiles.length > 0
        ? req.stagedFiles
        : req.stagedFile
          ? [
              {
                jobId: req.jobId || `file_${Date.now()}`,
                path: req.stagedFile,
                name: path.basename(req.stagedFile),
                isZip: req.stagedFile.toLowerCase().endsWith('.zip'),
                conflictAction: req.duplicateAction,
              },
            ]
          : [];

    if (fileBatch.length > 0) {
      this.enqueueStagedFileBatch(fileBatch, targetDir, req.isAbsolute, settings);
      return;
    }

    const rawUrl = (req.url || '').trim();
    if (!rawUrl) {
      this.callbacks.onLog('No valid link or file provided.', 'warn');
      this.emitJobDone(req.jobId, false, 'No input');
      return;
    }

    await this.waitForBinaryUpdates();

    if (req.duplicateAction === 'overwrite' && req.overwriteFilePath) {
      if (fs.existsSync(req.overwriteFilePath)) {
        await fsp.unlink(req.overwriteFilePath).catch(() => {});
      }
    }

    const keepBothSuffix =
      req.duplicateAction === 'keep' ? `_${Date.now().toString(36).slice(-4)}` : '';
    const overwriteArgs = req.duplicateAction === 'overwrite' ? ['--force-overwrites'] : [];

    const customName = sanitizeCustomName(req.customName || '');
    const parsed = classifyAndCleanUrl(rawUrl);

    let cookieCtx: { args: string[]; cleanup: () => Promise<void>; label: string };
    try {
      cookieCtx = await this.prepareCookieArgs(settings);
    } catch (err) {
      this.callbacks.onLog((err as Error).message, 'error');
      this.emitJobDone(req.jobId, false, (err as Error).message);
      return;
    }

    this.callbacks.onLog(`Auth: using ${cookieCtx.label}.`);

    const videoFormat = customName
      ? `${customName}${keepBothSuffix}.%(ext)s`
      : `%(title)s_%(id)s${keepBothSuffix}.%(ext)s`;
    let imgFormat = customName
      ? `${customName}${keepBothSuffix}_{num}`
      : `{category}_{id}${keepBothSuffix}_{num}`;
    if (parsed.platform === 'instagram') {
      imgFormat = customName
        ? `${customName}${keepBothSuffix}_{num}`
        : `{category}_{shortcode}${keepBothSuffix}_{num}`;
    } else if (parsed.platform === 'twitter') {
      imgFormat = customName
        ? `${customName}${keepBothSuffix}_{num}`
        : `{category}_{tweet_id}${keepBothSuffix}_{num}`;
    } else if (parsed.platform === 'tiktok') {
      imgFormat = customName
        ? `${customName}${keepBothSuffix}_{num}`
        : `tiktok_{id}${keepBothSuffix}_{num}`;
    }

    this.callbacks.onLog(`Fetching media -> [${path.basename(targetDir)}]`);

    const ytdlp = this.getBin('yt-dlp');
    const gallerydl = this.getBin('gallery-dl');
    const ffmpegArgs = this.getFfmpegLocationArgs();
    const printArgs = this.getPrintFileArgs();
    const utf8Env = getPythonUtf8Env();

    if (parsed.platform === 'youtube') {
      const beforeSnap = await snapshotDirFiles(targetDir);
      const captured: string[] = [];
      const proc = this.registry.track(
        spawn(
          ytdlp,
          [
            ...ffmpegArgs,
            ...overwriteArgs,
            ...printArgs,
            '--no-playlist',
            '--ignore-errors',
            ...buildVideoDownloadArgs(settings, true),
            '-o',
            path.join(targetDir, videoFormat),
            parsed.cleanUrl,
          ],
          { env: utf8Env, windowsHide: true }
        )
      );
      this.attachStreamHandlers(proc, false, req.jobId, captured);
      proc.on('close', async (code) => {
        try {
          const diffFiles = await detectNewOrUpdatedFiles(targetDir, beforeSnap);
          if (code === 0 || diffFiles.length > 0) {
            this.callbacks.onLog('Download complete!', 'success');
            await this.postProcessAndArchive(
              captured,
              diffFiles,
              rawUrl,
              req,
              targetDir,
              settings
            );
          }
          this.emitJobDone(req.jobId, code === 0 || diffFiles.length > 0);
          this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
        } finally {
          cookieCtx.cleanup().catch(() => {});
        }
      });
      return;
    }

    if (parsed.platform === 'tiktok') {
      let resolvedFullUrl = rawUrl;
      let resolvedCleanUrl = parsed.cleanUrl;
      let slideIndex = parsed.index;

      if (isTikTokShortlink(resolvedCleanUrl)) {
        this.callbacks.onLog('Resolving TikTok short link...');
        resolvedFullUrl = await resolveTikTokRedirectUrl(rawUrl);
        const reparsed = classifyAndCleanUrl(resolvedFullUrl);
        resolvedCleanUrl = reparsed.cleanUrl;
        slideIndex = reparsed.index || slideIndex;
      }

      if (isTikTokPhotoUrl(resolvedCleanUrl) && !settings.audioOnly) {
        try {
          const ok = await this.runTikTokSlideshow({
            resolvedCleanUrl,
            archiveUrl: resolvedFullUrl,
            targetDir,
            imgFormat,
            audioFormat: videoFormat,
            cookieArgs: cookieCtx.args,
            ffmpegArgs,
            req,
            settings,
            index: slideIndex,
          });
          this.emitJobDone(req.jobId, ok);
          this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
        } finally {
          cookieCtx.cleanup().catch(() => {});
        }
        return;
      }

      const beforeSnap = await snapshotDirFiles(targetDir);
      const captured: string[] = [];
      const stderrCollector = { text: '' };
      const proc = this.registry.track(
        spawn(
          ytdlp,
          [
            ...ffmpegArgs,
            ...cookieCtx.args,
            ...overwriteArgs,
            ...printArgs,
            '--user-agent',
            'abc',
            '--no-playlist',
            '--ignore-errors',
            ...buildVideoDownloadArgs(settings, false),
            '-o',
            path.join(targetDir, videoFormat),
            resolvedCleanUrl,
          ],
          { env: utf8Env, windowsHide: true }
        )
      );
      this.attachStreamHandlers(proc, false, req.jobId, captured, stderrCollector);
      proc.on('close', async (code) => {
        try {
          const diffFiles = await detectNewOrUpdatedFiles(targetDir, beforeSnap);
          if (code === 0 || diffFiles.length > 0) {
            this.callbacks.onLog('TikTok Download complete!', 'success');
            await this.postProcessAndArchive(
              captured,
              diffFiles,
              resolvedFullUrl,
              req,
              targetDir,
              settings
            );
            this.emitJobDone(req.jobId, true);
          } else if (
            !settings.audioOnly &&
            isTikTokSlideshowFallbackStderr(stderrCollector.text)
          ) {
            const ok = await this.runTikTokSlideshow({
              resolvedCleanUrl,
              archiveUrl: resolvedFullUrl,
              targetDir,
              imgFormat,
              audioFormat: videoFormat,
              cookieArgs: cookieCtx.args,
              ffmpegArgs,
              req,
              settings,
              index: slideIndex,
            });
            this.emitJobDone(req.jobId, ok);
          } else {
            this.emitJobDone(req.jobId, false);
          }
          this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
        } finally {
          cookieCtx.cleanup().catch(() => {});
        }
      });
      return;
    }

    if (parsed.platform === 'reddit') {
      if (this.isRedditBusy) {
        await cookieCtx.cleanup();
        this.callbacks.onLog(
          'A Reddit download is already in progress - please wait for it to finish.',
          'warn'
        );
        this.emitJobDone(req.jobId, false, 'Reddit busy');
        return;
      }
      this.isRedditBusy = true;

      const postIdMatch = parsed.cleanUrl.match(/(?:comments|gallery)\/([a-zA-Z0-9]+)/i);
      const redditPostId = postIdMatch ? postIdMatch[1] : Date.now().toString(36);
      const directImgUrl = unwrapRedditMediaUrl(parsed.cleanUrl);

      if (directImgUrl) {
        this.downloadRedditImagesDirect(
          [{ primary: directImgUrl, backup: null }],
          targetDir,
          customName,
          redditPostId,
          req.jobId
        )
          .then(async (saved) => {
            if (saved.length > 0) {
              await this.archive.recordDownload({
                url: rawUrl,
                filePath: saved[0],
                targetDir,
                projectPath: req.isAbsolute ? '' : req.activeProjectFolder,
                isolate: settings.isolate,
              });
            }
            this.callbacks.onLog('Media sync complete.', 'success');
            this.emitJobDone(req.jobId, true);
            this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
          })
          .catch((err) => {
            this.callbacks.onLog(`Reddit image download failed: ${(err as Error).message}`, 'error');
            this.emitJobDone(req.jobId, false, (err as Error).message);
          })
          .finally(() => {
            this.isRedditBusy = false;
            cookieCtx.cleanup().catch(() => {});
          });
        return;
      }

      const beforeSnap = await snapshotDirFiles(targetDir);
      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_reddit_'));
      const captured: string[] = [];
      let redditStderr = '';

      const proc = this.registry.track(
        spawn(
          ytdlp,
          [
            ...ffmpegArgs,
            ...cookieCtx.args,
            ...overwriteArgs,
            ...printArgs,
            '--impersonate',
            'chrome',
            '--ies',
            'all,-generic',
            '--write-pages',
            '--no-playlist',
            ...buildVideoDownloadArgs(settings, true),
            '-o',
            path.join(targetDir, videoFormat),
            parsed.cleanUrl,
          ],
          { cwd: tmpDir, env: utf8Env, windowsHide: true }
        )
      );

      proc.stdout?.on('data', (d: Buffer) => {
        for (const rawLine of d.toString('utf8').split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line.startsWith(FILE_PRINT_PREFIX)) {
            const fp = line.slice(FILE_PRINT_PREFIX.length).trim();
            if (fp && !captured.includes(fp)) captured.push(fp);
            continue;
          }
          const pMatch = line.match(/\[download\]\s+(\d+\.?\d*)%/);
          if (pMatch) this.emitJobProgress(req.jobId, parseFloat(pMatch[1]));
          if (line.includes('[download]') && !line.includes('Destination')) {
            this.callbacks.onLog(line);
          }
        }
      });

      proc.stderr?.on('data', (d: Buffer) => {
        const errText = d.toString('utf8').trim();
        if (!errText) return;
        redditStderr += errText + '\n';
        if (
          errText.includes('JavaScript runtime') ||
          errText.includes('No video formats found') ||
          errText.includes('Falling back on generic') ||
          errText.includes('Generic extractor is disabled') ||
          errText.includes('Unsupported URL:')
        ) {
          return;
        }
        this.callbacks.onLog(`Warning: ${errText}`, 'warn');
      });

      proc.on('error', (err) => {
        this.isRedditBusy = false;
        cookieCtx.cleanup().catch(() => {});
        fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        this.callbacks.onLog(`Process Error: ${err.message}`, 'error');
        this.emitJobDone(req.jobId, false, err.message);
      });

      proc.on('close', async (ytCode) => {
        try {
          const diffFiles = await detectNewOrUpdatedFiles(targetDir, beforeSnap);
          if (ytCode === 0 || diffFiles.length > 0) {
            this.callbacks.onLog('Reddit video download complete!', 'success');
            await this.postProcessAndArchive(
              captured,
              diffFiles,
              rawUrl,
              req,
              targetDir,
              settings
            );
            this.emitJobDone(req.jobId, true);
            this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
          } else {
            let items = extractRedditImagesFromDumps(tmpDir, redditStderr);
            let ok = false;
            if (items.length > 0) {
              if (parsed.index && settings.isolate) {
                const idx = parseInt(parsed.index, 10) - 1;
                if (items[idx]) items = [items[idx]];
              }
              try {
                const saved = await this.downloadRedditImagesDirect(
                  items,
                  targetDir,
                  customName,
                  redditPostId,
                  req.jobId
                );
                if (saved.length > 0) {
                  await this.archive.recordDownload({
                    url: rawUrl,
                    filePath: saved[0],
                    targetDir,
                    projectPath: req.isAbsolute ? '' : req.activeProjectFolder,
                    isolate: settings.isolate,
                  });
                }
                this.callbacks.onLog('Media sync complete.', 'success');
                ok = true;
              } catch (err) {
                this.callbacks.onLog(
                  `Reddit image download failed: ${(err as Error).message}`,
                  'error'
                );
              }
            } else if (redditStderr.includes('429')) {
              this.callbacks.onLog(
                'Reddit rate-limited the request (HTTP 429). Wait 2-3 minutes for the cooldown to clear and try again.',
                'error'
              );
            } else {
              this.callbacks.onLog(
                'Could not extract media from Reddit link. Check if the post contains downloadable video/images.',
                'error'
              );
            }
            this.emitJobDone(req.jobId, ok);
            this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
          }
        } finally {
          this.isRedditBusy = false;
          await cookieCtx.cleanup().catch(() => {});
          await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        }
      });
      return;
    }

    // X/Twitter, Instagram, Weverse, Pinterest, generic
    if (parsed.index && settings.isolate) {
      const beforeSnap = await snapshotDirFiles(targetDir);
      const captured: string[] = [];
      const proc = this.registry.track(
        spawn(
          gallerydl,
          [
            '--range',
            parsed.index,
            ...cookieCtx.args,
            '-D',
            targetDir,
            '-f',
            `${imgFormat}.{extension}`,
            parsed.cleanUrl,
          ],
          { env: utf8Env, windowsHide: true }
        )
      );
      this.attachStreamHandlers(proc, true, req.jobId, captured);
      proc.on('close', async (code) => {
        try {
          const diffFiles = await detectNewOrUpdatedFiles(targetDir, beforeSnap);
          const saved = await this.postProcessAndArchive(
            captured,
            diffFiles,
            rawUrl,
            req,
            targetDir,
            settings
          );
          if (code === 0 || saved.length > 0) {
            this.callbacks.onLog('Isolated media saved.', 'success');
          } else {
            this.callbacks.onLog(
              `gallery-dl exited with code ${code} - nothing was saved. See the log above for why.`,
              'error'
            );
          }
          this.emitJobDone(req.jobId, code === 0 || saved.length > 0);
          this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
        } finally {
          cookieCtx.cleanup().catch(() => {});
        }
      });
      return;
    }

    const beforeVideoSnap = await snapshotDirFiles(targetDir);
    const capturedVideos: string[] = [];
    const proc = this.registry.track(
      spawn(
        ytdlp,
        [
          ...ffmpegArgs,
          ...cookieCtx.args,
          ...overwriteArgs,
          ...printArgs,
          '--ignore-errors',
          ...buildVideoDownloadArgs(settings, true),
          '-o',
          path.join(targetDir, videoFormat),
          parsed.cleanUrl,
        ],
        { env: utf8Env, windowsHide: true }
      )
    );
    this.attachStreamHandlers(proc, false, req.jobId, capturedVideos);
    proc.on('close', async () => {
      const videoDiffFiles = await detectNewOrUpdatedFiles(targetDir, beforeVideoSnap);
      const beforeImgSnap = await snapshotDirFiles(targetDir);
      const capturedImages: string[] = [];
      const gProc = this.registry.track(
        spawn(
          gallerydl,
          [
            ...cookieCtx.args,
            '--filter',
            "extension in ['jpg','jpeg','png','webp','gif']",
            '-D',
            targetDir,
            '-f',
            `${imgFormat}.{extension}`,
            parsed.cleanUrl,
          ],
          { env: utf8Env, windowsHide: true }
        )
      );
      this.attachStreamHandlers(gProc, true, req.jobId, capturedImages);
      gProc.on('close', async (code) => {
        try {
          const imgDiffFiles = await detectNewOrUpdatedFiles(targetDir, beforeImgSnap);
          const allCaptured = [...capturedVideos, ...capturedImages];
          const allDiff = [...videoDiffFiles, ...imgDiffFiles];
          const saved = await this.postProcessAndArchive(
            allCaptured,
            allDiff,
            rawUrl,
            req,
            targetDir,
            settings
          );

          if (code === 0 || saved.length > 0) {
            this.callbacks.onLog('Media sync complete.', 'success');
          } else {
            this.callbacks.onLog(
              `gallery-dl exited with code ${code} - image sync may have failed. See the log above for why.`,
              'error'
            );
          }
          this.emitJobDone(req.jobId, code === 0 || saved.length > 0);
          this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
        } finally {
          cookieCtx.cleanup().catch(() => {});
        }
      });
    });
  }

  private enqueueStagedFileBatch(
    items: Array<{
      jobId: string;
      path: string;
      name: string;
      isZip: boolean;
      conflictAction?: DuplicateAction;
    }>,
    targetDir: string,
    isAbsolute: boolean,
    settings: AppSettings
  ): void {
    for (const item of items) {
      this.callbacks.onJobUpdate({
        jobId: item.jobId,
        status: 'queued',
        progress: 0,
      });
    }

    this.transferQueueTail = this.transferQueueTail
      .catch(() => {})
      .then(async () => {
        let anySucceeded = false;
        for (const item of items) {
          const ok = await this.processOneStagedFile(item, targetDir, settings);
          if (ok) anySucceeded = true;
        }
        if (anySucceeded) {
          this.callbacks.onTargetUpdated(targetDir, isAbsolute);
        }
      });
  }

  private async processOneStagedFile(
    item: {
      jobId: string;
      path: string;
      name: string;
      isZip: boolean;
      conflictAction?: DuplicateAction;
    },
    targetDir: string,
    settings: AppSettings
  ): Promise<boolean> {
    if (!fs.existsSync(item.path)) {
      this.callbacks.onLog(`Staged file no longer exists: ${item.path}`, 'error');
      this.emitJobDone(item.jobId, false, 'File missing');
      return false;
    }

    const ac = new AbortController();
    this.activeAbortControllers.add(ac);
    this.callbacks.onJobUpdate({ jobId: item.jobId, status: 'running', progress: 0 });
    this.callbacks.onLog(`Processing "${item.name}" -> [${path.basename(targetDir)}]...`);

    try {
      if (shouldExtractZip(item.path, settings.skipZipExtraction, item.isZip)) {
        const result = await extractZipStreaming(item.path, targetDir, {
          signal: ac.signal,
          onProgress: (pct) => this.emitJobProgress(item.jobId, pct),
        });
        this.callbacks.onLog(
          `Extracted "${item.name}" (${result.entriesExtracted} ${
            result.entriesExtracted === 1 ? 'file' : 'files'
          }).`,
          'success'
        );

        if (settings.autoDelZip) {
          try {
            await fsp.unlink(item.path);
            this.callbacks.onLog(`Removed extracted archive "${item.name}".`, 'warn');
          } catch (err) {
            this.callbacks.onLog(
              `Could not remove source ZIP "${item.name}": ${(err as Error).message}`,
              'warn'
            );
          }
        }
        this.emitJobDone(item.jobId, true);
        return true;
      }

      const result = await transferFileStreaming(item.path, targetDir, {
        copy: settings.copyFiles,
        conflictAction: item.conflictAction ?? 'keep',
        signal: ac.signal,
        onProgress: (pct) => this.emitJobProgress(item.jobId, pct),
      });

      if (result.skipped) {
        this.callbacks.onLog(`"${item.name}" is already in that destination folder.`, 'warn');
      } else if (result.moved) {
        this.callbacks.onLog(`Moved "${path.basename(result.destPath)}".`, 'success');
      } else {
        this.callbacks.onLog(`Copied "${path.basename(result.destPath)}".`, 'success');
      }
      this.emitJobDone(item.jobId, true);
      return !result.skipped;
    } catch (err) {
      const msg = (err as Error).message;
      this.callbacks.onLog(`Transfer failed for "${item.name}": ${msg}`, 'error');
      this.emitJobDone(item.jobId, false, msg);
      return false;
    } finally {
      this.activeAbortControllers.delete(ac);
    }
  }
}
