import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';

export type BinaryName = 'yt-dlp' | 'gallery-dl' | 'ffmpeg' | 'ffprobe';

const WINDOWS_RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

// eslint-disable-next-line no-control-regex
const ILLEGAL_WIN_CHARS = /[<>:"/\\|?*\x00-\x1f]/;

export function normalizePathKey(
  inputPath: string,
  platform: NodeJS.Platform = process.platform
): string {
  if (!inputPath) return '';
  const resolved = path.resolve(inputPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isSamePath(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!a || !b) return false;
  return normalizePathKey(a, platform) === normalizePathKey(b, platform);
}

export function validateWindowsSegment(segment: string): { ok: true } | { ok: false; error: string } {
  const trimmed = segment.trim();
  if (!trimmed) {
    return { ok: false, error: 'Folder name cannot be empty.' };
  }
  if (trimmed === '.' || trimmed === '..') {
    return { ok: false, error: 'Relative path segments ("." or "..") are not allowed.' };
  }
  if (ILLEGAL_WIN_CHARS.test(segment)) {
    return { ok: false, error: 'Name contains invalid Windows characters (< > : " / \\ | ? *).' };
  }
  if (/[. ]$/.test(segment)) {
    return { ok: false, error: 'Name cannot end with a space or period on Windows.' };
  }
  const baseName = trimmed.split('.')[0].toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(baseName)) {
    return { ok: false, error: `"${trimmed}" is a reserved Windows device name.` };
  }
  return { ok: true };
}

export function sanitizeCustomName(rawName: string): string {
  return rawName
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
}

export function resolveSafeChildPath(
  baseDir: string,
  relativeInput: string
): { ok: true; fullPath: string; normalizedRelative: string } | { ok: false; error: string } {
  const rawSegments = relativeInput
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (rawSegments.length === 0) {
    return { ok: false, error: 'Please enter a valid folder name.' };
  }

  for (const seg of rawSegments) {
    const check = validateWindowsSegment(seg);
    if (!check.ok) return check;
  }

  const resolvedBase = path.resolve(baseDir);
  const fullPath = path.resolve(resolvedBase, ...rawSegments);
  const relCheck = path.relative(resolvedBase, fullPath);

  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    return { ok: false, error: 'Target folder escapes the project directory.' };
  }

  return {
    ok: true,
    fullPath,
    normalizedRelative: rawSegments.join('/'),
  };
}

export interface BinaryLocatorOptions {
  isPackaged: boolean;
  appPath: string;
  resourcesPath: string;
  userDataPath?: string;
  platform?: NodeJS.Platform;
}

export function getBundledBinDir(options: BinaryLocatorOptions): string {
  return options.isPackaged
    ? path.join(options.resourcesPath, 'bin')
    : path.join(options.appPath, 'bin');
}

export function getUserBinDir(userDataPath: string): string {
  return path.join(userDataPath, 'bin');
}

export function resolveBinaryPath(name: BinaryName, options: BinaryLocatorOptions): string {
  const ext = (options.platform ?? process.platform) === 'win32' ? '.exe' : '';
  const fileName = `${name}${ext}`;

  if (options.userDataPath) {
    const userCandidate = path.join(getUserBinDir(options.userDataPath), fileName);
    if (fs.existsSync(userCandidate)) {
      return userCandidate;
    }
  }

  return path.join(getBundledBinDir(options), fileName);
}

export function validateExternalUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: `Unsupported URL protocol: ${parsed.protocol}` };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: 'Invalid URL.' };
  }
}

export async function getUniqueFilePath(targetDir: string, fileName: string): Promise<string> {
  const parsed = path.parse(fileName);
  let candidate = path.join(targetDir, fileName);
  let counter = 1;

  while (true) {
    try {
      await fsp.access(candidate);
      candidate = path.join(targetDir, `${parsed.name} (${counter})${parsed.ext}`);
      counter += 1;
    } catch {
      return candidate;
    }
  }
}
