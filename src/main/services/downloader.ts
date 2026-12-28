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

function matchesHost(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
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
    const cleanUrl = `${parsed.origin}${parsed.pathname}`;
    return { platform: 'tiktok', cleanUrl, index: null };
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
    const index = parsed.searchParams.get('img_index');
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
  private isRedditBusy = false;
  private activeAbortControllers = new Set<AbortController>();
  private transferQueueTail: Promise<void> = Promise.resolve();

  constructor(
    binaryOptions: BinaryLocatorOptions,
    registry: ProcessRegistry,
    callbacks: DownloaderCallbacks,
    waitForBinaryUpdates: () => Promise<void>
  ) {
    this.binaryOptions = binaryOptions;
    this.registry = registry;
    this.callbacks = callbacks;
    this.waitForBinaryUpdates = waitForBinaryUpdates;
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
    jobId?: string
  ): void {
    proc.stdout?.on('data', (d: Buffer) => {
      const text = d.toString().trim();
      if (!text) return;
      if (isGallery) {
        this.callbacks.onLog(text);
      } else {
        const pMatch = text.match(/\[download\]\s+(\d+\.?\d*)%/);
        if (pMatch) this.emitJobProgress(jobId, parseFloat(pMatch[1]));
        if (text.includes('[download]') && !text.includes('Destination')) {
          this.callbacks.onLog(text);
        }
      }
    });

    proc.stderr?.on('data', (d: Buffer) => {
      const errText = d.toString().trim();
      if (!errText) return;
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

  private async downloadRedditImagesDirect(
    items: RedditMediaItem[],
    targetDir: string,
    customName: string,
    postId: string,
    jobId?: string
  ): Promise<number> {
    if (items.length > 1) {
      this.callbacks.onLog(
        `Found ${items.length} images - downloading gallery (please wait, may take a moment)...`,
        'warn'
      );
    }

    let completed = 0;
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
    return completed;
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

    const videoFormat = customName ? `${customName}.%(ext)s` : `%(title)s_%(id)s.%(ext)s`;
    let imgFormat = customName ? `${customName}_{num}` : `{category}_{id}_{num}`;
    if (parsed.platform === 'instagram') {
      imgFormat = customName ? `${customName}_{num}` : `{category}_{shortcode}_{num}`;
    } else if (parsed.platform === 'twitter') {
      imgFormat = customName ? `${customName}_{num}` : `{category}_{tweet_id}_{num}`;
    }

    this.callbacks.onLog(`Fetching media -> [${path.basename(targetDir)}]`);

    const ytdlp = this.getBin('yt-dlp');
    const gallerydl = this.getBin('gallery-dl');
    const ffmpegArgs = this.getFfmpegLocationArgs();

    if (parsed.platform === 'youtube') {
      const proc = this.registry.track(
        spawn(ytdlp, [
          ...ffmpegArgs,
          '--no-playlist',
          '--ignore-errors',
          ...buildVideoDownloadArgs(settings, true),
          '-o',
          path.join(targetDir, videoFormat),
          parsed.cleanUrl,
        ])
      );
      this.attachStreamHandlers(proc, false, req.jobId);
      proc.on('close', (code) => {
        cookieCtx.cleanup().catch(() => {});
        if (code === 0) this.callbacks.onLog('Download complete!', 'success');
        this.emitJobDone(req.jobId, code === 0);
        this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
      });
      return;
    }

    if (parsed.platform === 'tiktok') {
      const proc = this.registry.track(
        spawn(ytdlp, [
          ...ffmpegArgs,
          ...cookieCtx.args,
          '--user-agent',
          'abc',
          '--no-playlist',
          '--ignore-errors',
          ...buildVideoDownloadArgs(settings, false),
          '-o',
          path.join(targetDir, videoFormat),
          parsed.cleanUrl,
        ])
      );
      this.attachStreamHandlers(proc, false, req.jobId);
      proc.on('close', (code) => {
        cookieCtx.cleanup().catch(() => {});
        if (code === 0) this.callbacks.onLog('TikTok Download complete!', 'success');
        this.emitJobDone(req.jobId, code === 0);
        this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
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
          .then(() => {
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

      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_reddit_'));
      let redditStderr = '';

      const proc = this.registry.track(
        spawn(
          ytdlp,
          [
            ...ffmpegArgs,
            ...cookieCtx.args,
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
          { cwd: tmpDir }
        )
      );

      proc.stdout?.on('data', (d: Buffer) => {
        const text = d.toString().trim();
        const pMatch = text.match(/\[download\]\s+(\d+\.?\d*)%/);
        if (pMatch) this.emitJobProgress(req.jobId, parseFloat(pMatch[1]));
        if (text.includes('[download]') && !text.includes('Destination')) {
          this.callbacks.onLog(text);
        }
      });

      proc.stderr?.on('data', (d: Buffer) => {
        const errText = d.toString().trim();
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
          if (ytCode === 0) {
            this.callbacks.onLog('Reddit video download complete!', 'success');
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
                await this.downloadRedditImagesDirect(
                  items,
                  targetDir,
                  customName,
                  redditPostId,
                  req.jobId
                );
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

    if (parsed.index && settings.isolate) {
      const proc = this.registry.track(
        spawn(gallerydl, [
          '--range',
          parsed.index,
          ...cookieCtx.args,
          '-D',
          targetDir,
          '-f',
          `${imgFormat}.{extension}`,
          parsed.cleanUrl,
        ])
      );
      this.attachStreamHandlers(proc, true, req.jobId);
      proc.on('close', (code) => {
        cookieCtx.cleanup().catch(() => {});
        if (code === 0) {
          this.callbacks.onLog('Isolated media saved.', 'success');
        } else {
          this.callbacks.onLog(
            `gallery-dl exited with code ${code} - nothing was saved. See the log above for why.`,
            'error'
          );
        }
        this.emitJobDone(req.jobId, code === 0);
        this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
      });
      return;
    }

    const proc = this.registry.track(
      spawn(ytdlp, [
        ...ffmpegArgs,
        ...cookieCtx.args,
        '--ignore-errors',
        ...buildVideoDownloadArgs(settings, true),
        '-o',
        path.join(targetDir, videoFormat),
        parsed.cleanUrl,
      ])
    );
    this.attachStreamHandlers(proc, false, req.jobId);
    proc.on('close', () => {
      const gProc = this.registry.track(
        spawn(gallerydl, [
          ...cookieCtx.args,
          '--filter',
          "extension in ['jpg','jpeg','png','webp','gif']",
          '-D',
          targetDir,
          '-f',
          `${imgFormat}.{extension}`,
          parsed.cleanUrl,
        ])
      );
      this.attachStreamHandlers(gProc, true, req.jobId);
      gProc.on('close', (code) => {
        cookieCtx.cleanup().catch(() => {});
        if (code === 0) {
          this.callbacks.onLog('Media sync complete.', 'success');
        } else {
          this.callbacks.onLog(
            `gallery-dl exited with code ${code} - image sync may have failed. See the log above for why.`,
            'error'
          );
        }
        this.emitJobDone(req.jobId, code === 0);
        this.callbacks.onTargetUpdated(targetDir, req.isAbsolute);
      });
    });
  }

  private enqueueStagedFileBatch(
    items: Array<{ jobId: string; path: string; name: string; isZip: boolean }>,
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
    item: { jobId: string; path: string; name: string; isZip: boolean },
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

        // Only delete source ZIP after zero-error extraction completion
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
