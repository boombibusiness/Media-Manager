import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  DuplicateCheckResult,
  DuplicateMatch,
  DuplicateScope,
} from '../../shared/types';
import { isSamePath, normalizePathKey, sanitizeCustomName } from './paths';

export interface MediaIdentity {
  extractor: string;
  mediaId: string;
  itemIndex: string | null;
  clipKeySuffix: string | null;
  key: string; // e.g. "youtube:oisci5gtDCU" or "youtube:oisci5gtDCU@00-30_01-00"
  baseKey: string; // post-level key without itemIndex or clip suffix
  normalizedUrl: string;
}

export interface DownloadArchiveEntry {
  id: string;
  key: string;
  extractor: string;
  mediaId: string;
  itemIndex?: string | null;
  clipKeySuffix?: string | null;
  normalizedUrl: string;
  filePath: string;
  fileName: string;
  targetDir: string;
  projectPath: string;
  downloadedAt: number;
}

interface ArchiveFile {
  entries: DownloadArchiveEntry[];
}

const MAX_ARCHIVE_ENTRIES = 10000;

function matchesHost(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

function withClipKey(identity: Omit<MediaIdentity, 'clipKeySuffix'>, clipKeySuffix?: string | null): MediaIdentity {
  const cleanClip = clipKeySuffix && clipKeySuffix.trim() ? clipKeySuffix.trim() : null;
  return {
    ...identity,
    clipKeySuffix: cleanClip,
    key: cleanClip ? `${identity.key}@${cleanClip}` : identity.key,
  };
}

export function extractMediaIdentity(
  rawUrl: string,
  isolate = false,
  clipKeySuffix?: string | null
): MediaIdentity {
  const base = extractBaseMediaIdentity(rawUrl, isolate);
  return withClipKey(base, clipKeySuffix);
}

function extractBaseMediaIdentity(
  rawUrl: string,
  isolate = false
): Omit<MediaIdentity, 'clipKeySuffix'> {
  const trimmed = (rawUrl || '').trim();
  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    const key = `url:${trimmed.toLowerCase()}`;
    return {
      extractor: 'url',
      mediaId: '',
      itemIndex: null,
      key,
      baseKey: key,
      normalizedUrl: trimmed,
    };
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  // YouTube
  if (matchesHost(host, 'youtu.be')) {
    const id = pathname.replace(/^\/+/, '').split('/')[0] || '';
    if (id) {
      const key = `youtube:${id}`;
      return {
        extractor: 'youtube',
        mediaId: id,
        itemIndex: null,
        key,
        baseKey: key,
        normalizedUrl: `https://www.youtube.com/watch?v=${id}`,
      };
    }
  }
  if (matchesHost(host, 'youtube.com')) {
    const vParam = parsed.searchParams.get('v');
    if (vParam) {
      const key = `youtube:${vParam}`;
      return {
        extractor: 'youtube',
        mediaId: vParam,
        itemIndex: null,
        key,
        baseKey: key,
        normalizedUrl: `https://www.youtube.com/watch?v=${vParam}`,
      };
    }
    const shortMatch = pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]+)/i);
    if (shortMatch) {
      const id = shortMatch[1];
      const key = `youtube:${id}`;
      return {
        extractor: 'youtube',
        mediaId: id,
        itemIndex: null,
        key,
        baseKey: key,
        normalizedUrl: `https://www.youtube.com/watch?v=${id}`,
      };
    }
  }

  // X / Twitter — strip /photo/N or /video/N unless isolate is ON
  if (matchesHost(host, 'x.com') || matchesHost(host, 'twitter.com')) {
    const m = pathname.match(/\/status\/(\d+)/i);
    if (m) {
      const id = m[1];
      const idxMatch = pathname.match(/\/(photo|video)\/(\d+)/i);
      const itemIndex = isolate && idxMatch ? idxMatch[2] : null;
      const baseKey = `twitter:${id}`;
      const key = itemIndex ? `${baseKey}:${itemIndex}` : baseKey;
      return {
        extractor: 'twitter',
        mediaId: id,
        itemIndex,
        key,
        baseKey,
        normalizedUrl: `https://twitter.com/i/status/${id}`,
      };
    }
  }

  // Instagram — include img_index only when isolate is ON
  if (matchesHost(host, 'instagram.com')) {
    const m = pathname.match(/\/(?:p|reel|reels|tv)\/([a-zA-Z0-9_-]+)/i);
    if (m) {
      const id = m[1];
      const imgIdx = parsed.searchParams.get('img_index');
      const itemIndex = isolate && imgIdx ? imgIdx : null;
      const baseKey = `instagram:${id}`;
      const key = itemIndex ? `${baseKey}:${itemIndex}` : baseKey;
      return {
        extractor: 'instagram',
        mediaId: id,
        itemIndex,
        key,
        baseKey,
        normalizedUrl: `https://www.instagram.com/p/${id}/`,
      };
    }
  }

  // TikTok — include image_index / img_index when isolate is ON
  if (matchesHost(host, 'tiktok.com')) {
    const m = pathname.match(/\/(?:video|photo)\/(\d+)/i);
    if (m) {
      const id = m[1];
      const slideIdx =
        parsed.searchParams.get('image_index') || parsed.searchParams.get('img_index');
      const itemIndex = isolate && slideIdx ? slideIdx : null;
      const baseKey = `tiktok:${id}`;
      const key = itemIndex ? `${baseKey}:${itemIndex}` : baseKey;
      return {
        extractor: 'tiktok',
        mediaId: id,
        itemIndex,
        key,
        baseKey,
        normalizedUrl: `https://www.tiktok.com${pathname}`,
      };
    }
  }

  // Reddit
  if (matchesHost(host, 'reddit.com') || matchesHost(host, 'redd.it')) {
    const m = pathname.match(/\/(?:comments|gallery)\/([a-zA-Z0-9]+)/i);
    if (m) {
      const id = m[1];
      const key = `reddit:${id}`;
      return {
        extractor: 'reddit',
        mediaId: id,
        itemIndex: null,
        key,
        baseKey: key,
        normalizedUrl: `https://www.reddit.com/comments/${id}`,
      };
    }
    if (host === 'i.redd.it' || host === 'preview.redd.it') {
      const fileStem = path.parse(pathname).name;
      if (fileStem) {
        const key = `reddit:${fileStem}`;
        return {
          extractor: 'reddit',
          mediaId: fileStem,
          itemIndex: null,
          key,
          baseKey: key,
          normalizedUrl: `${parsed.origin}${pathname}`,
        };
      }
    }
  }

  // Pinterest
  if (matchesHost(host, 'pinterest.com')) {
    const m = pathname.match(/\/pin\/(\d+)/i);
    if (m) {
      const id = m[1];
      const key = `pinterest:${id}`;
      return {
        extractor: 'pinterest',
        mediaId: id,
        itemIndex: null,
        key,
        baseKey: key,
        normalizedUrl: `https://www.pinterest.com/pin/${id}/`,
      };
    }
  }

  const normalizedUrl = `${parsed.origin}${pathname}`.replace(/\/+$/, '');
  const key = `url:${normalizedUrl.toLowerCase()}`;
  return {
    extractor: 'url',
    mediaId: '',
    itemIndex: null,
    key,
    baseKey: key,
    normalizedUrl,
  };
}

function isInsideOrSameDir(candidateDir: string, parentDir: string): boolean {
  if (!candidateDir || !parentDir) return false;
  const normCand = normalizePathKey(candidateDir);
  const normParent = normalizePathKey(parentDir);
  return normCand === normParent || normCand.startsWith(normParent + path.sep);
}

export class DownloadArchiveStore {
  private readonly filePath: string;
  private entries: DownloadArchiveEntry[] = [];
  private writeChain: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'download-archive.json');
  }

  async init(): Promise<void> {
    try {
      const raw = await fsp.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ArchiveFile>;
      if (Array.isArray(parsed.entries)) {
        this.entries = parsed.entries;
      }
    } catch {
      this.entries = [];
    }
  }

  getEntries(): DownloadArchiveEntry[] {
    return [...this.entries];
  }

  async recordDownload(params: {
    url: string;
    filePath: string;
    targetDir: string;
    projectPath?: string;
    isolate?: boolean;
    clipKeySuffix?: string | null;
  }): Promise<void> {
    const identity = extractMediaIdentity(
      params.url,
      Boolean(params.isolate),
      params.clipKeySuffix
    );
    const resolvedFile = path.resolve(params.filePath);
    const entry: DownloadArchiveEntry = {
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      key: identity.key,
      extractor: identity.extractor,
      mediaId: identity.mediaId,
      itemIndex: identity.itemIndex,
      clipKeySuffix: identity.clipKeySuffix,
      normalizedUrl: identity.normalizedUrl,
      filePath: resolvedFile,
      fileName: path.basename(resolvedFile),
      targetDir: path.resolve(params.targetDir),
      projectPath: params.projectPath ? path.resolve(params.projectPath) : '',
      downloadedAt: Date.now(),
    };

    const fileKey = normalizePathKey(resolvedFile);
    this.entries = [
      entry,
      ...this.entries.filter(
        (e) => !(e.key === entry.key && normalizePathKey(e.filePath) === fileKey)
      ),
    ].slice(0, MAX_ARCHIVE_ENTRIES);

    await this.save();
  }

  async checkDuplicate(params: {
    url: string;
    customName?: string;
    targetDir: string;
    projectPath?: string;
    scope: DuplicateScope;
    isolate?: boolean;
    clipKeySuffix?: string | null;
    clipFileTag?: string | null;
  }): Promise<DuplicateCheckResult> {
    const {
      url,
      customName,
      targetDir,
      projectPath,
      scope,
      isolate = false,
      clipKeySuffix = null,
      clipFileTag = null,
    } = params;
    const identity = extractMediaIdentity(url, isolate, clipKeySuffix);

    // Layer 1: Check persisted download archive within configured scope
    for (const entry of this.entries) {
      let keyMatches = false;
      const entryHasClip = Boolean(entry.clipKeySuffix) || entry.key.includes('@');

      if (identity.clipKeySuffix) {
        // Clipped download: match ONLY the exact same clipped segment key so different clips
        // from the same video never trigger false duplicate prompts.
        keyMatches = entry.key === identity.key;
      } else if (entryHasClip) {
        // Full-video download should not collide with a previously clipped segment.
        keyMatches = false;
      } else if (identity.itemIndex) {
        // Isolated slide/item: match exact slide key (e.g. tiktok:id:2) OR a full-post download (tiktok:id),
        // NEVER a different isolated slide (tiktok:id:3).
        keyMatches = entry.key === identity.key || entry.key === identity.baseKey;
      } else {
        // Non-isolated post download: match post key or normalized URL (skipping unrelated isolated slide entries
        // unless entry is also non-isolated, or match exact key)
        const entryIsIsolatedSlide = Boolean(entry.itemIndex) || entry.key.split(':').length >= 3;
        keyMatches =
          entry.key === identity.key ||
          (!entryIsIsolatedSlide &&
            entry.normalizedUrl.toLowerCase() === identity.normalizedUrl.toLowerCase());
      }

      if (!keyMatches) continue;

      const inScope =
        scope === 'global'
          ? true
          : scope === 'folder'
            ? isSamePath(entry.targetDir, targetDir)
            : projectPath
              ? isInsideOrSameDir(entry.targetDir, projectPath) ||
                isSamePath(entry.projectPath, projectPath)
              : isSamePath(entry.targetDir, targetDir);

      if (!inScope) continue;

      if (entry.filePath && fs.existsSync(entry.filePath)) {
        const match: DuplicateMatch = {
          source: 'archive',
          kind: 'url',
          filePath: entry.filePath,
          fileName: entry.fileName || path.basename(entry.filePath),
          targetDir: entry.targetDir,
          downloadedAt: entry.downloadedAt,
          url: entry.normalizedUrl,
        };
        return { isDuplicate: true, match };
      }
    }

    // Layer 2: Check local targetDir for matching customName or mediaId (respecting itemIndex & clip range)
    const localMatch = await this.findLocalFileMatch(
      targetDir,
      identity.mediaId,
      identity.itemIndex,
      customName,
      clipFileTag
    );
    if (localMatch) {
      return { isDuplicate: true, match: localMatch };
    }

    return { isDuplicate: false };
  }

  private async findLocalFileMatch(
    targetDir: string,
    mediaId: string,
    itemIndex: string | null,
    customName?: string,
    clipFileTag?: string | null
  ): Promise<DuplicateMatch | null> {
    if (!targetDir || !fs.existsSync(targetDir)) return null;

    let files: fs.Dirent[];
    try {
      files = await fsp.readdir(targetDir, { withFileTypes: true });
    } catch {
      return null;
    }

    const cleanCustom = customName ? sanitizeCustomName(customName).toLowerCase() : '';
    const lowerId = mediaId && mediaId.length >= 6 ? mediaId.toLowerCase() : '';
    const lowerClipTag = clipFileTag ? clipFileTag.toLowerCase() : '';

    for (const entry of files) {
      if (!entry.isFile()) continue;
      const lowerName = entry.name.toLowerCase();
      const lowerStem = path.parse(entry.name).name.toLowerCase();

      let matched = false;
      if (cleanCustom) {
        if (itemIndex) {
          matched = lowerStem === cleanCustom || lowerStem === `${cleanCustom}_${itemIndex}`;
        } else {
          matched = lowerStem === cleanCustom || lowerStem === `${cleanCustom}_1`;
        }
      } else if (lowerId) {
        if (lowerClipTag) {
          // Clipped download: match ONLY local files carrying the same mediaId AND same clip tag
          matched = lowerName.includes(lowerId) && lowerName.includes(lowerClipTag);
        } else if (itemIndex) {
          // Only match the exact isolated slide/item index (e.g. tiktok_ID_2.jpg, NOT tiktok_ID_3.jpg)
          matched =
            lowerName.includes(`_${lowerId}_${itemIndex}.`) ||
            lowerName.includes(`_${lowerId}_${itemIndex}_`) ||
            lowerStem === `${lowerId}_${itemIndex}`;
        } else {
          // Full-video download should not false-match an already-clipped segment file like `_[00-30_01-00]`
          const isClippedLocalFile = /_\[\d{2}-\d{2}(?:-\d{2})?_(?:\d{2}-\d{2}(?:-\d{2})?|end)\]/.test(
            lowerName
          );
          if (!isClippedLocalFile) {
            matched =
              lowerName.includes(`_${lowerId}.`) ||
              lowerName.includes(`_${lowerId}_`) ||
              lowerName.includes(`[${lowerId}]`) ||
              lowerStem === lowerId;
          }
        }
      }

      if (matched) {
        const fullPath = path.join(targetDir, entry.name);
        let mtimeMs: number | undefined;
        try {
          mtimeMs = (await fsp.stat(fullPath)).mtimeMs;
        } catch {
          // ignore
        }
        return {
          source: 'local',
          kind: 'url',
          filePath: fullPath,
          fileName: entry.name,
          targetDir: path.resolve(targetDir),
          downloadedAt: mtimeMs,
        };
      }
    }

    return null;
  }

  private save(): Promise<void> {
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(async () => {
        await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
        const payload = JSON.stringify({ entries: this.entries }, null, 2);
        const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
        await fsp.writeFile(tmpPath, payload, 'utf8');
        try {
          await fsp.rename(tmpPath, this.filePath);
        } catch {
          await fsp.writeFile(this.filePath, payload, 'utf8');
          await fsp.unlink(tmpPath).catch(() => {});
        }
      });
    return this.writeChain;
  }
}
