import { describe, expect, it, afterEach } from 'vitest';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  getBundledBinDir,
  getUniqueFilePath,
  isSamePath,
  normalizePathKey,
  resolveBinaryPath,
  resolveSafeChildPath,
  sanitizeCustomName,
  validateExternalUrl,
  validateWindowsSegment,
} from '../src/main/services/paths';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_test_paths_'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('paths service', () => {
  it('normalizes Windows path keys case-insensitively', () => {
    const a = normalizePathKey('C:\\Projects\\MyEdit', 'win32');
    const b = normalizePathKey('c:\\projects\\myedit\\', 'win32');
    expect(a).toBe(b);
    expect(isSamePath('C:\\Projects\\MyEdit', 'c:\\projects\\myedit', 'win32')).toBe(true);
  });

  it('rejects invalid Windows folder segments and reserved names', () => {
    expect(validateWindowsSegment('CON').ok).toBe(false);
    expect(validateWindowsSegment('nul.txt').ok).toBe(false);
    expect(validateWindowsSegment('bad:name').ok).toBe(false);
    expect(validateWindowsSegment('trailing.').ok).toBe(false);
    expect(validateWindowsSegment('trailing ').ok).toBe(false);
    expect(validateWindowsSegment('..').ok).toBe(false);
    expect(validateWindowsSegment('뉴진스 B-Roll').ok).toBe(true);
  });

  it('blocks path traversal and normalizes nested child paths', () => {
    const base = path.resolve('C:/Projects/Edit1');
    expect(resolveSafeChildPath(base, '../escape').ok).toBe(false);
    expect(resolveSafeChildPath(base, 'Raw/../../other').ok).toBe(false);

    const okRes = resolveSafeChildPath(base, 'Raw\\뉴진스\\Fancams');
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.normalizedRelative).toBe('Raw/뉴진스/Fancams');
      expect(okRes.fullPath).toBe(path.resolve(base, 'Raw', '뉴진스', 'Fancams'));
    }
  });

  it('sanitizes custom output filenames for Windows', () => {
    expect(sanitizeCustomName('Clip: 01? *test*. ')).toBe('Clip_ 01_ _test_');
  });

  it('resolves bundled vs packaged vs userData binary paths', async () => {
    const dir = await makeTempDir();
    const userData = path.join(dir, 'userData');
    const appPath = path.join(dir, 'app');
    const resourcesPath = path.join(dir, 'resources');

    expect(
      getBundledBinDir({ isPackaged: false, appPath, resourcesPath, platform: 'win32' })
    ).toBe(path.join(appPath, 'bin'));
    expect(
      getBundledBinDir({ isPackaged: true, appPath, resourcesPath, platform: 'win32' })
    ).toBe(path.join(resourcesPath, 'bin'));

    expect(
      resolveBinaryPath('yt-dlp', {
        isPackaged: true,
        appPath,
        resourcesPath,
        userDataPath: userData,
        platform: 'win32',
      })
    ).toBe(path.join(resourcesPath, 'bin', 'yt-dlp.exe'));

    // When a userData updated binary exists, prefer it
    const userBin = path.join(userData, 'bin', 'yt-dlp.exe');
    await fsp.mkdir(path.dirname(userBin), { recursive: true });
    fs.writeFileSync(userBin, 'stub');

    expect(
      resolveBinaryPath('yt-dlp', {
        isPackaged: true,
        appPath,
        resourcesPath,
        userDataPath: userData,
        platform: 'win32',
      })
    ).toBe(userBin);
  });

  it('validates external URLs strictly to http/https', () => {
    expect(validateExternalUrl('https://youtu.be/abc').ok).toBe(true);
    expect(validateExternalUrl('http://example.com').ok).toBe(true);
    expect(validateExternalUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateExternalUrl('file:///C:/Windows/win.ini').ok).toBe(false);
  });

  it('generates collision-safe unique file paths', async () => {
    const dir = await makeTempDir();
    const first = await getUniqueFilePath(dir, 'clip.mp4');
    expect(first).toBe(path.join(dir, 'clip.mp4'));
    await fsp.writeFile(first, 'a');

    const second = await getUniqueFilePath(dir, 'clip.mp4');
    expect(second).toBe(path.join(dir, 'clip (1).mp4'));
    await fsp.writeFile(second, 'b');

    const third = await getUniqueFilePath(dir, 'clip.mp4');
    expect(third).toBe(path.join(dir, 'clip (2).mp4'));
  });
});
