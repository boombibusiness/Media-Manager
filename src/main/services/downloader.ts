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
import { parseClipRange, type NormalizedClipRange } from '../../shared/clip-range';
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
import {
  getTranscodeExtension,
  parseFfmpegProgressPercent,
  probeVideoFile,
  shouldTranscodeForAE,
  transcodeVideoForAE,
} from './transcoder';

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
const MIN_VALID_CLIP_BYTES = 4096;
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);

export function parseFfmpegTimeProgress(
  chunk: string,
  targetDurationSec: number | null
): number | null {
  if (!targetDurationSec || targetDurationSec <= 0) return null;
  return parseFfmpegProgressPercent(chunk, targetDurationSec);
}

function isFfmpegStatusLine(line: string): boolean {
  return (
    /(?:^|\s)frame=\s*\d+/.test(line) &&
    /time=\d+:\d+:\d+/.test(line)
  ) || /(?:^|\s)size=\s*\d+/.test(line) && /time=\d+:\d+:\d+/.test(line);
}

export function isClipRangeFailureStderr(stderrText: string): boolean {
  const lower = stderrText.toLowerCase();
  return (
    lower.includes('3436169992') ||
    lower.includes('-858797336') ||
    lower.includes('http error 403') ||
    lower.includes('403 forbidden') ||
    lower.includes('ffmpeg exited with code') ||
    lower.includes('unable to download video data') ||
    lower.includes('invalid data found when processing input')
  );
}

function getClipTargetDurationSec(clipRange: NormalizedClipRange | null): number | null {
  if (!clipRange || clipRange.endSec === null) return null;
  const start = clipRange.startSec ?? 0;
  const dur = clipRange.endSec - start;
  return dur > 0 ? dur : null;
}

async function moveFileSafe(src: string, dest: string): Promise<void> {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
      await fsp.copyFile(src, dest);
      await fsp.unlink(src).catch(() => {});
    } else {
      throw err;
    }
  }
}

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

export function isPartialDownloadArtifact(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith('.part') ||
    lower.includes('.part-frag') ||
    lower.endsWith('.ytdl') ||
    lower.includes('.temp.') ||
    lower.includes('.mm_tmp_')
  );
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
      if (isPartialDownloadArtifact(entry.name)) {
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

/**
 * Removes incomplete/leftover files created since `before` snapshot.
 * - When `keepPaths` is empty (failed download, e.g. HTTP 403): removes ALL newly created
 *   files (`.part`, `.part-Frag*`, `.ytdl`, unmerged `.fNNN.*` streams, corrupt stubs).
 * - When `keepPaths` is non-empty (successful download): removes only stray partial/temp
 *   artifacts not in `keepPaths`.
 */
export async function cleanupLeftoverDownloadFiles(
  dirPath: string,
  before: DirSnapshot,
  keepPaths: ReadonlySet<string> = new Set()
): Promise<string[]> {
  const removed: string[] = [];
  const onlyArtifacts = keepPaths.size > 0;

  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = path.join(dirPath, entry.name);
      const normKey = path.resolve(full).toLowerCase();
      if (keepPaths.has(normKey)) continue;

      let st: fs.Stats;
      try {
        st = await fsp.stat(full);
      } catch {
        continue;
      }

      const prevMtime = before.get(full);
      const isNewOrModified = prevMtime === undefined || st.mtimeMs > prevMtime + 5;
      if (!isNewOrModified) continue;

      if (onlyArtifacts && !isPartialDownloadArtifact(entry.name)) {
        continue;
      }

      try {
        await fsp.unlink(full);
        removed.push(full);
      } catch {
        // ignore locked/already removed file
      }
    }
  } catch {
    // ignore missing dir
  }

  return removed;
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

/**
 * Returns true when Auto-convert AV1 / VP9 is enabled and covers a high-res (>1080p) preset
 * (2K/1440p or 4K/2160p), so yt-dlp prioritizes resolution first instead of falling back to 1080p H.264.
 */
export function shouldPrioritizeResolutionForPreset(
  settings: Pick<AppSettings, 'aeTranscodeEnabled' | 'aeTranscodeScope' | 'audioOnly'>,
  heightCap?: number
): boolean {
  if (!settings.aeTranscodeEnabled || settings.audioOnly || !heightCap || heightCap <= 1080) {
    return false;
  }
  const scope = settings.aeTranscodeScope || '4k';
  if (scope === 'all') return true;
  if (scope === '2k_4k') return heightCap > 1080;
  // scope === '4k'
  return heightCap >= 2160;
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
  const prioritizeResolution = shouldPrioritizeResolutionForPreset(settings, heightCap);

  if (settings.videoOnly) {
    if (heightCap) {
      const sel =
        preferH264 && !prioritizeResolution
          ? `bv*[height<=${heightCap}][vcodec^=avc]/bv*[height<=${heightCap}]/w`
          : `bestvideo[height<=${heightCap}]/best[height<=${heightCap}]`;
      return ['-f', sel, '--merge-output-format', 'mp4'];
    }
    if (quality === 'best' && preferH264) {
      return ['-f', 'bv*[vcodec^=avc]/bv*/w', '--merge-output-format', 'mp4'];
    }
    return ['-f', 'bv*/w', '--merge-output-format', 'mp4'];
  }

  if (heightCap) {
    const sel =
      preferH264 && !prioritizeResolution
        ? `bv*[height<=${heightCap}][vcodec^=avc]+ba[acodec^=mp4a]/bv*[height<=${heightCap}]+ba/b[height<=${heightCap}]/b`
        : `bestvideo[height<=${heightCap}]+bestaudio/best[height<=${heightCap}]`;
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
    // --print implies --quiet in yt-dlp, so --progress --newline is required to keep
    // live download percentage updates streaming (emitted on stderr/stdout).
    return [
      '--no-simulate',
      '--progress',
      '--newline',
      '--print',
      `after_move:${FILE_PRINT_PREFIX}%(filepath)s`,
    ];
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

  private emitJobProgress(
    jobId: string | undefined,
    percent: number,
    options?: { status?: 'running' | 'transcoding'; detail?: string }
  ): void {
    const clamped = Math.max(0, Math.min(100, percent));
    this.callbacks.onProgress(clamped, jobId);
    if (jobId) {
      this.callbacks.onJobUpdate({
        jobId,
        status: clamped >= 100 ? 'done' : (options?.status ?? 'running'),
        progress: clamped,
        detail: options?.detail,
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
    stderrCollector?: { text: string },
    clipDurationSec: number | null = null,
    stageDetail?: string
  ): void {
    proc.stdout?.on('data', (d: Buffer) => {
      const raw = d.toString('utf8');
      const lines = raw.split(/[\r\n]+/);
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
          const pMatch = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
          if (pMatch) {
            this.emitJobProgress(jobId, Math.min(99, parseFloat(pMatch[1])), {
              status: 'running',
              detail: stageDetail || 'Downloading...',
            });
          } else if (clipDurationSec) {
            const ffPct = parseFfmpegTimeProgress(line, clipDurationSec);
            if (ffPct !== null) {
              this.emitJobProgress(jobId, ffPct, {
                status: 'running',
                detail: stageDetail || 'Trimming...',
              });
            }
          }
          if (
            line.includes('[download]') &&
            !line.includes('Destination') &&
            !pMatch
          ) {
            this.callbacks.onLog(line);
          }
        }
      }
    });

    proc.stderr?.on('data', (d: Buffer) => {
      const raw = d.toString('utf8');
      if (clipDurationSec) {
        const ffPct = parseFfmpegTimeProgress(raw, clipDurationSec);
        if (ffPct !== null) {
          this.emitJobProgress(jobId, ffPct, {
            status: 'running',
            detail: stageDetail || 'Trimming...',
          });
        }
      }

      const lines = raw.split(/[\r\n]+/);
      for (const rawLine of lines) {
        const errText = rawLine.trim();
        if (!errText) continue;

        // When --print is active, yt-dlp --progress emits [download] XX.X% lines to stderr
        const pMatch = errText.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (pMatch) {
          this.emitJobProgress(jobId, Math.min(99, parseFloat(pMatch[1])), {
            status: 'running',
            detail: stageDetail || 'Downloading...',
          });
          continue;
        }
        if (errText.startsWith('[download]') && !errText.toLowerCase().includes('error')) {
          continue;
        }

        if (stderrCollector) stderrCollector.text += errText + '\n';
        if (
          errText.includes('JavaScript runtime') ||
          errText.includes('No video formats found') ||
          errText.includes('No video could be found') ||
          isFfmpegStatusLine(errText)
        ) {
          continue;
        }
        this.callbacks.onLog(`Warning: ${errText}`, 'warn');
      }
    });

    proc.on('error', (err) => {
      this.callbacks.onLog(`Process Error: ${err.message}`, 'error');
    });
  }

  private async validateMediaFiles(
    files: string[],
    settings: AppSettings,
    deleteInvalid = false
  ): Promise<{ valid: string[]; invalid: string[] }> {
    const valid: string[] = [];
    const invalid: string[] = [];

    for (const filePath of files) {
      if (!filePath || !fs.existsSync(filePath)) {
        invalid.push(filePath);
        continue;
      }

      let size = 0;
      try {
        size = (await fsp.stat(filePath)).size;
      } catch {
        invalid.push(filePath);
        continue;
      }

      if (size < MIN_VALID_CLIP_BYTES) {
        invalid.push(filePath);
        if (deleteInvalid) {
          await fsp.unlink(filePath).catch(() => {});
        }
        continue;
      }

      const ext = path.extname(filePath).toLowerCase();
      if (!settings.audioOnly && VIDEO_EXTENSIONS.has(ext)) {
        const probeRes = await probeVideoFile(filePath, this.binaryOptions);
        if (!probeRes.info || !probeRes.info.codec) {
          invalid.push(filePath);
          if (deleteInvalid) {
            await fsp.unlink(filePath).catch(() => {});
          }
          continue;
        }
      }

      valid.push(filePath);
    }

    return { valid, invalid };
  }

  private async runFfmpegClipPass(params: {
    inputPath: string;
    outputPath: string;
    clipRange: NormalizedClipRange;
    mode: 'audio_mp3' | 'ae_prores' | 'ae_h264' | 'clean_h264';
    useNvenc: boolean;
    videoOnly: boolean;
    jobId?: string;
    stageStatus: 'running' | 'transcoding';
    stageDetail: string;
    durationSec: number | null;
  }): Promise<{ ok: boolean; stderr: string }> {
    const {
      inputPath,
      outputPath,
      clipRange,
      mode,
      useNvenc,
      videoOnly,
      jobId,
      stageStatus,
      stageDetail,
      durationSec,
    } = params;
    const ffmpegPath = resolveBinaryPath('ffmpeg', this.binaryOptions);
    if (!fs.existsSync(ffmpegPath)) {
      return { ok: false, stderr: 'ffmpeg.exe not found in bin/' };
    }

    const args: string[] = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-nostats',
    ];

    // Fast input-seeking before -i for rapid startup + clean I-frame re-encode at 0:00
    if (clipRange.startSec !== null && clipRange.startSec > 0) {
      args.push('-ss', String(clipRange.startSec));
    }

    args.push('-i', inputPath);

    if (clipRange.endSec !== null) {
      const start = clipRange.startSec ?? 0;
      const trimDuration = Math.max(0.1, clipRange.endSec - start);
      args.push('-t', String(trimDuration));
    }

    if (mode === 'audio_mp3') {
      args.push('-vn', '-c:a', 'libmp3lame', '-q:a', '0', outputPath);
    } else if (mode === 'ae_prores') {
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
    } else {
      // 'ae_h264' or 'clean_h264' (frame-accurate fresh I-frame at 0:00, zero macroblocking)
      if (useNvenc) {
        args.push(
          '-c:v',
          'h264_nvenc',
          '-cq',
          '16',
          '-preset',
          mode === 'ae_h264' ? 'p5' : 'p4',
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
          mode === 'ae_h264' ? 'slow' : 'fast',
          '-pix_fmt',
          'yuv420p'
        );
      }
      if (videoOnly) args.push('-an');
      else args.push('-c:a', 'aac', '-b:a', '320k');
      args.push('-movflags', '+faststart', outputPath);
    }

    return new Promise((resolve) => {
      let stderr = '';
      const proc = this.registry.track(spawn(ffmpegPath, args, { windowsHide: true }));
      proc.stdout?.on('data', (d: Buffer) => {
        if (!durationSec) return;
        const pct = parseFfmpegTimeProgress(d.toString('utf8'), durationSec);
        if (pct !== null) {
          this.emitJobProgress(jobId, pct, { status: stageStatus, detail: stageDetail });
        }
      });
      proc.stderr?.on('data', (d: Buffer) => {
        const text = d.toString('utf8');
        stderr += text;
        if (durationSec) {
          const pct = parseFfmpegTimeProgress(text, durationSec);
          if (pct !== null) {
            this.emitJobProgress(jobId, pct, { status: stageStatus, detail: stageDetail });
          }
        }
      });
      proc.on('error', (err) => resolve({ ok: false, stderr: err.message }));
      proc.on('close', (code) => resolve({ ok: code === 0, stderr: stderr.trim() }));
    });
  }

  /**
   * Downloads the source video cleanly into a temp directory (full native yt-dlp % progress)
   * and executes a single-pass frame-accurate FFmpeg trim (combining AE auto-transcoding into
   * the same FFmpeg pass whenever AV1/VP9 conversion applies — zero double-encoding, zero
   * keyframe macroblocking at 0:00).
   */
  private async downloadAndTrimClipLocally(params: {
    ytdlpArgsWithoutSections: string[];
    url: string;
    archiveUrl: string;
    req: DownloadRequest;
    targetDir: string;
    customName: string;
    keepBothSuffix: string;
    clipRange: NormalizedClipRange;
    settings: AppSettings;
    reasonLog?: string;
    reasonType?: LogMessageEvent['type'];
  }): Promise<boolean> {
    const {
      ytdlpArgsWithoutSections,
      url,
      archiveUrl,
      req,
      targetDir,
      customName,
      keepBothSuffix,
      clipRange,
      settings,
      reasonLog,
      reasonType,
    } = params;

    const ytdlp = this.getBin('yt-dlp');
    const utf8Env = getPythonUtf8Env();
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_clip_tmp_'));

    this.callbacks.onLog(
      reasonLog || 'Remote range request blocked by platform — downloading and trimming locally...',
      reasonType ?? 'warn'
    );
    this.emitJobProgress(req.jobId, 0, { status: 'running', detail: 'Downloading...' });

    try {
      const tmpTemplate = customName
        ? `${customName}.%(ext)s`
        : '%(title)s_%(id)s.%(ext)s';
      const beforeTmp = await snapshotDirFiles(tmpDir);
      const capturedFull: string[] = [];

      const dlCode = await new Promise<number>((resolve) => {
        const proc = this.registry.track(
          spawn(
            ytdlp,
            [
              '--newline',
              ...ytdlpArgsWithoutSections,
              '-o',
              path.join(tmpDir, tmpTemplate),
              url,
            ],
            { env: utf8Env, windowsHide: true }
          )
        );
        this.attachStreamHandlers(
          proc,
          false,
          req.jobId,
          capturedFull,
          undefined,
          null,
          'Downloading...'
        );
        proc.on('close', (code) => resolve(code ?? -1));
      });

      const diffTmp = await detectNewOrUpdatedFiles(tmpDir, beforeTmp);
      const candidates = this.mergeCapturedWithDiff(capturedFull, diffTmp);
      const { valid: validSources } = await this.validateMediaFiles(candidates, settings, false);

      if (validSources.length === 0) {
        this.callbacks.onLog(
          `Clip source download failed (yt-dlp exited with code ${dlCode}).`,
          'error'
        );
        return false;
      }

      const sourcePath = validSources[0];
      const sourceParsed = path.parse(sourcePath);
      const probe = !settings.audioOnly
        ? (await probeVideoFile(sourcePath, this.binaryOptions)).info
        : null;

      // Determine expected clip duration for live FFmpeg percentage progress
      let trimDurationSec = getClipTargetDurationSec(clipRange);
      if (trimDurationSec === null && probe && probe.durationSec > 0) {
        const start = clipRange.startSec ?? 0;
        trimDurationSec = Math.max(1, probe.durationSec - start);
      }

      // Single-pass decision: combine trim + AE transcode when applicable, otherwise clean frame-accurate H.264 cut
      const willAeTranscode = !settings.audioOnly && shouldTranscodeForAE(probe, settings);
      const aeCodec = settings.aeTranscodeCodec || 'h264_high';
      const clipMode: 'audio_mp3' | 'ae_prores' | 'ae_h264' | 'clean_h264' = settings.audioOnly
        ? 'audio_mp3'
        : willAeTranscode
          ? aeCodec === 'prores_422_lt'
            ? 'ae_prores'
            : 'ae_h264'
          : 'clean_h264';

      const finalExt =
        clipMode === 'audio_mp3'
          ? '.mp3'
          : willAeTranscode
            ? getTranscodeExtension(aeCodec)
            : '.mp4';

      const stageStatus: 'running' | 'transcoding' = willAeTranscode ? 'transcoding' : 'running';
      const stageDetail =
        clipMode === 'audio_mp3'
          ? 'Trimming audio...'
          : clipMode === 'ae_prores'
            ? 'Trimming & converting (ProRes 422 LT)...'
            : clipMode === 'ae_h264'
              ? 'Trimming & converting (H.264 High)...'
              : 'Trimming...';

      // Reset progress bar cleanly to 0% for the local FFmpeg trim/convert stage
      this.emitJobProgress(req.jobId, 0, { status: stageStatus, detail: stageDetail });

      if (willAeTranscode && probe) {
        const resLabel =
          probe.width && probe.height ? `${probe.width}x${probe.height}` : 'unknown resolution';
        const targetLabel = aeCodec === 'prores_422_lt' ? 'ProRes 422 LT' : 'H.264 High';
        this.callbacks.onLog(
          `Single-pass clip + AE convert: ${probe.codec} ${resLabel} (${clipRange.label}) -> ${targetLabel}...`
        );
      } else {
        this.callbacks.onLog(`Trimming clip (${clipRange.label}) cleanly via ffmpeg...`);
      }

      const trimmedTmpPath = path.join(tmpDir, `trimmed_clip${finalExt}`);
      const wantNvenc =
        Boolean(settings.aeTranscodeNvenc) &&
        (clipMode === 'ae_h264' || clipMode === 'clean_h264');

      let trimRes = await this.runFfmpegClipPass({
        inputPath: sourcePath,
        outputPath: trimmedTmpPath,
        clipRange,
        mode: clipMode,
        useNvenc: wantNvenc,
        videoOnly: settings.videoOnly,
        jobId: req.jobId,
        stageStatus,
        stageDetail,
        durationSec: trimDurationSec,
      });

      // Automatic fallback from NVENC to libx264 if NVENC fails on this machine
      if (!trimRes.ok && wantNvenc) {
        await fsp.unlink(trimmedTmpPath).catch(() => {});
        this.callbacks.onLog(
          'NVENC unavailable for clip encode — falling back to libx264...',
          'warn'
        );
        this.emitJobProgress(req.jobId, 0, { status: stageStatus, detail: stageDetail });
        trimRes = await this.runFfmpegClipPass({
          inputPath: sourcePath,
          outputPath: trimmedTmpPath,
          clipRange,
          mode: clipMode,
          useNvenc: false,
          videoOnly: settings.videoOnly,
          jobId: req.jobId,
          stageStatus,
          stageDetail,
          durationSec: trimDurationSec,
        });
      }

      if (!trimRes.ok) {
        this.callbacks.onLog(
          `Local ffmpeg trim failed: ${trimRes.stderr || 'unknown error'}`,
          'error'
        );
        return false;
      }

      const { valid: validTrimmed } = await this.validateMediaFiles(
        [trimmedTmpPath],
        settings,
        true
      );
      if (validTrimmed.length === 0) {
        this.callbacks.onLog(
          'Local trim produced an empty or unreadable file (check that Start time is within video duration).',
          'error'
        );
        return false;
      }

      const clipNameTag = !customName ? `_${clipRange.fileTag}` : '';
      const desiredFileName = `${sourceParsed.name}${clipNameTag}${keepBothSuffix}${finalExt}`;
      const destPath =
        req.duplicateAction === 'overwrite'
          ? path.join(targetDir, desiredFileName)
          : await getUniqueFilePath(targetDir, desiredFileName);

      await moveFileSafe(validTrimmed[0], destPath);

      // Skip second AE transcode pass since single-pass FFmpeg already produced the final format
      await this.postProcessAndArchive(
        [destPath],
        [],
        archiveUrl,
        req,
        targetDir,
        settings,
        clipRange,
        true
      );
      this.callbacks.onLog(`Clip saved: ${path.basename(destPath)}`, 'success');
      return true;
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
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
    settings: AppSettings,
    clipRange: NormalizedClipRange | null = null,
    skipAeTranscode = false
  ): Promise<string[]> {
    const projectPath = req.isAbsolute ? '' : req.activeProjectFolder;
    const allFiles = this.mergeCapturedWithDiff(capturedFiles, diffFiles);
    const finalPaths: string[] = [];

    for (const originalPath of allFiles) {
      if (!originalPath || !fs.existsSync(originalPath)) continue;

      let finalPath = originalPath;
      if (!skipAeTranscode && settings.aeTranscodeEnabled && !settings.audioOnly) {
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
        clipKeySuffix: clipRange?.keySuffix ?? null,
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

    const parsedClip = parseClipRange(req.clipStart, req.clipEnd);
    if (!parsedClip.ok) {
      this.callbacks.onLog(parsedClip.error, 'error');
      this.emitJobDone(req.jobId, false, parsedClip.error);
      return;
    }
    const clipRange = parsedClip.range;
    const clipArgs = clipRange ? ['--download-sections', clipRange.ytDlpSection] : [];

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
    if (clipRange) {
      this.callbacks.onLog(`Clip range active: ${clipRange.label} (${clipRange.ytDlpSection}).`);
    }

    const clipNameTag = !customName && clipRange ? `_${clipRange.fileTag}` : '';
    const videoFormat = customName
      ? `${customName}${keepBothSuffix}.%(ext)s`
      : `%(title)s_%(id)s${clipNameTag}${keepBothSuffix}.%(ext)s`;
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

    const clipDurationSec = getClipTargetDurationSec(clipRange);

    if (parsed.platform === 'youtube') {
      const ytBaseArgs = [
        '--newline',
        ...ffmpegArgs,
        ...overwriteArgs,
        ...printArgs,
        '--no-playlist',
        '--ignore-errors',
        ...buildVideoDownloadArgs(settings, true),
      ];

      // For YouTube clipped downloads, go straight to clean download + single-pass local FFmpeg
      // trim/convert (skips YouTube's slow/403-blocked remote range seeks & prevents 0:00 macroblocking).
      if (clipRange) {
        try {
          const ok = await this.downloadAndTrimClipLocally({
            ytdlpArgsWithoutSections: ytBaseArgs,
            url: parsed.cleanUrl,
            archiveUrl: rawUrl,
            req,
            targetDir,
            customName,
            keepBothSuffix,
            clipRange,
            settings,
            reasonLog: `Downloading YouTube source to trim clip (${clipRange.label}) locally...`,
            reasonType: 'normal',
          });
          this.emitJobDone(req.jobId, ok, ok ? undefined : 'Clipped download failed');
          this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
        } finally {
          cookieCtx.cleanup().catch(() => {});
        }
        return;
      }

      const beforeSnap = await snapshotDirFiles(targetDir);
      const captured: string[] = [];
      const stderrCollector = { text: '' };
      this.emitJobProgress(req.jobId, 0, { status: 'running', detail: 'Downloading...' });
      const proc = this.registry.track(
        spawn(
          ytdlp,
          [
            ...ytBaseArgs,
            '-o',
            path.join(targetDir, videoFormat),
            parsed.cleanUrl,
          ],
          { env: utf8Env, windowsHide: true }
        )
      );
      this.attachStreamHandlers(
        proc,
        false,
        req.jobId,
        captured,
        stderrCollector,
        null,
        'Downloading...'
      );
      proc.on('close', async (code) => {
        try {
          const diffFiles = await detectNewOrUpdatedFiles(targetDir, beforeSnap);
          const merged = this.mergeCapturedWithDiff(captured, diffFiles);
          const { valid } = await this.validateMediaFiles(merged, settings, true);
          if (valid.length > 0 && code === 0) {
            await cleanupLeftoverDownloadFiles(
              targetDir,
              beforeSnap,
              new Set(valid.map((p) => path.resolve(p).toLowerCase()))
            );
            this.callbacks.onLog('Download complete!', 'success');
            await this.postProcessAndArchive(
              valid,
              [],
              rawUrl,
              req,
              targetDir,
              settings,
              null
            );
            this.emitJobDone(req.jobId, true);
          } else {
            const cleaned = await cleanupLeftoverDownloadFiles(targetDir, beforeSnap);
            if (cleaned.length > 0) {
              this.callbacks.onLog(
                `Cleaned up ${cleaned.length} incomplete download ${
                  cleaned.length === 1 ? 'file' : 'files'
                }.`
              );
            }
            this.emitJobDone(req.jobId, false, `yt-dlp exited with code ${code}`);
          }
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
        if (clipRange) {
          this.callbacks.onLog('Clip range ignored for TikTok photo slideshow downloads.');
        }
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
      const ttBaseArgs = [
        '--newline',
        ...ffmpegArgs,
        ...cookieCtx.args,
        ...overwriteArgs,
        ...printArgs,
        '--user-agent',
        'abc',
        '--no-playlist',
        '--ignore-errors',
        ...buildVideoDownloadArgs(settings, false),
      ];
      const proc = this.registry.track(
        spawn(
          ytdlp,
          [
            ...ttBaseArgs,
            ...clipArgs,
            '-o',
            path.join(targetDir, videoFormat),
            resolvedCleanUrl,
          ],
          { env: utf8Env, windowsHide: true }
        )
      );
      this.attachStreamHandlers(
        proc,
        false,
        req.jobId,
        captured,
        stderrCollector,
        clipDurationSec
      );
      proc.on('close', async (code) => {
        try {
          const diffFiles = await detectNewOrUpdatedFiles(targetDir, beforeSnap);
          const merged = this.mergeCapturedWithDiff(captured, diffFiles);

          if (clipRange) {
            const { valid } = await this.validateMediaFiles(merged, settings, true);
            if (valid.length > 0) {
              this.callbacks.onLog('TikTok Download complete!', 'success');
              await this.postProcessAndArchive(
                valid,
                [],
                resolvedFullUrl,
                req,
                targetDir,
                settings,
                clipRange
              );
              this.emitJobDone(req.jobId, true);
            } else if (
              !settings.audioOnly &&
              isTikTokSlideshowFallbackStderr(stderrCollector.text)
            ) {
              this.callbacks.onLog('Clip range ignored for TikTok photo slideshow downloads.');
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
              const ok = await this.downloadAndTrimClipLocally({
                ytdlpArgsWithoutSections: ttBaseArgs,
                url: resolvedCleanUrl,
                archiveUrl: resolvedFullUrl,
                req,
                targetDir,
                customName,
                keepBothSuffix,
                clipRange,
                settings,
              });
              this.emitJobDone(req.jobId, ok, ok ? undefined : 'Clipped download failed');
            }
          } else if (code === 0 || diffFiles.length > 0) {
            const { valid } = await this.validateMediaFiles(merged, settings, true);
            if (valid.length > 0) {
              await cleanupLeftoverDownloadFiles(
                targetDir,
                beforeSnap,
                new Set(valid.map((p) => path.resolve(p).toLowerCase()))
              );
              this.callbacks.onLog('TikTok Download complete!', 'success');
              await this.postProcessAndArchive(
                valid,
                [],
                resolvedFullUrl,
                req,
                targetDir,
                settings,
                null
              );
              this.emitJobDone(req.jobId, true);
            } else {
              const cleaned = await cleanupLeftoverDownloadFiles(targetDir, beforeSnap);
              if (cleaned.length > 0) {
                this.callbacks.onLog(
                  `Cleaned up ${cleaned.length} incomplete download ${
                    cleaned.length === 1 ? 'file' : 'files'
                  }.`
                );
              }
              this.emitJobDone(req.jobId, false);
            }
          } else if (
            !settings.audioOnly &&
            isTikTokSlideshowFallbackStderr(stderrCollector.text)
          ) {
            await cleanupLeftoverDownloadFiles(targetDir, beforeSnap);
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
            const cleaned = await cleanupLeftoverDownloadFiles(targetDir, beforeSnap);
            if (cleaned.length > 0) {
              this.callbacks.onLog(
                `Cleaned up ${cleaned.length} incomplete download ${
                  cleaned.length === 1 ? 'file' : 'files'
                }.`
              );
            }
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
            ...clipArgs,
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
        for (const rawLine of d.toString('utf8').split(/[\r\n]+/)) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line.startsWith(FILE_PRINT_PREFIX)) {
            const fp = line.slice(FILE_PRINT_PREFIX.length).trim();
            if (fp && !captured.includes(fp)) captured.push(fp);
            continue;
          }
          const pMatch = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
          if (pMatch) {
            this.emitJobProgress(req.jobId, Math.min(99, parseFloat(pMatch[1])), {
              status: 'running',
              detail: 'Downloading...',
            });
          } else if (line.includes('[download]') && !line.includes('Destination')) {
            this.callbacks.onLog(line);
          }
        }
      });

      proc.stderr?.on('data', (d: Buffer) => {
        for (const rawLine of d.toString('utf8').split(/[\r\n]+/)) {
          const errText = rawLine.trim();
          if (!errText) continue;
          const pMatch = errText.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
          if (pMatch) {
            this.emitJobProgress(req.jobId, Math.min(99, parseFloat(pMatch[1])), {
              status: 'running',
              detail: 'Downloading...',
            });
            continue;
          }
          if (errText.startsWith('[download]') && !errText.toLowerCase().includes('error')) {
            continue;
          }
          redditStderr += errText + '\n';
          if (
            errText.includes('JavaScript runtime') ||
            errText.includes('No video formats found') ||
            errText.includes('Falling back on generic') ||
            errText.includes('Generic extractor is disabled') ||
            errText.includes('Unsupported URL:')
          ) {
            continue;
          }
          this.callbacks.onLog(`Warning: ${errText}`, 'warn');
        }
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
              settings,
              clipRange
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
    // Route X/Twitter video links through yt-dlp (NOT gallery-dl) when a clip range is active.
    const isExplicitTwitterPhoto =
      parsed.platform === 'twitter' && /\/photo\/\d+/i.test(rawUrl);
    const shouldIsolateViaGalleryDl =
      Boolean(parsed.index && settings.isolate) &&
      (!clipRange || isExplicitTwitterPhoto || parsed.platform === 'instagram');

    if (shouldIsolateViaGalleryDl) {
      if (clipRange) {
        this.callbacks.onLog('Clip range ignored for photo/gallery downloads.');
      }
      const beforeSnap = await snapshotDirFiles(targetDir);
      const captured: string[] = [];
      const proc = this.registry.track(
        spawn(
          gallerydl,
          [
            '--range',
            parsed.index!,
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
    const genericStderr = { text: '' };
    const playlistItemArgs =
      clipRange && parsed.index && settings.isolate ? ['--playlist-items', parsed.index] : [];
    const genericBaseArgs = [
      '--newline',
      ...ffmpegArgs,
      ...cookieCtx.args,
      ...overwriteArgs,
      ...playlistItemArgs,
      ...printArgs,
      '--ignore-errors',
      ...buildVideoDownloadArgs(settings, true),
    ];
    const proc = this.registry.track(
      spawn(
        ytdlp,
        [
          ...genericBaseArgs,
          ...clipArgs,
          '-o',
          path.join(targetDir, videoFormat),
          parsed.cleanUrl,
        ],
        { env: utf8Env, windowsHide: true }
      )
    );
    this.attachStreamHandlers(
      proc,
      false,
      req.jobId,
      capturedVideos,
      genericStderr,
      clipDurationSec
    );
    proc.on('close', async (ytCode) => {
      const videoDiffFiles = await detectNewOrUpdatedFiles(targetDir, beforeVideoSnap);

      // If a clip range was requested, validate any video saved by yt-dlp or fall back to local trim
      if (clipRange) {
        const mergedVideos = this.mergeCapturedWithDiff(capturedVideos, videoDiffFiles);
        const { valid: validVideos } = await this.validateMediaFiles(mergedVideos, settings, true);

        if (validVideos.length > 0) {
          try {
            await this.postProcessAndArchive(
              validVideos,
              [],
              rawUrl,
              req,
              targetDir,
              settings,
              clipRange
            );
            this.callbacks.onLog('Clipped media saved.', 'success');
            this.emitJobDone(req.jobId, ytCode === 0 || validVideos.length > 0);
            this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
          } finally {
            cookieCtx.cleanup().catch(() => {});
          }
          return;
        }

        if (isClipRangeFailureStderr(genericStderr.text) || mergedVideos.length > 0) {
          try {
            const ok = await this.downloadAndTrimClipLocally({
              ytdlpArgsWithoutSections: genericBaseArgs,
              url: parsed.cleanUrl,
              archiveUrl: rawUrl,
              req,
              targetDir,
              customName,
              keepBothSuffix,
              clipRange,
              settings,
            });
            this.emitJobDone(req.jobId, ok, ok ? undefined : 'Clipped download failed');
            this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
          } finally {
            cookieCtx.cleanup().catch(() => {});
          }
          return;
        }
      }

      if (clipRange) {
        this.callbacks.onLog('Clip range ignored for photo/gallery downloads.');
      }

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
            settings,
            videoDiffFiles.length > 0 ? clipRange : null
          );

          if (code === 0 || saved.length > 0) {
            await cleanupLeftoverDownloadFiles(
              targetDir,
              beforeVideoSnap,
              new Set(saved.map((p) => path.resolve(p).toLowerCase()))
            );
            this.callbacks.onLog('Media sync complete.', 'success');
          } else {
            const cleaned = await cleanupLeftoverDownloadFiles(targetDir, beforeVideoSnap);
            if (cleaned.length > 0) {
              this.callbacks.onLog(
                `Cleaned up ${cleaned.length} incomplete download ${
                  cleaned.length === 1 ? 'file' : 'files'
                }.`
              );
            }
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
