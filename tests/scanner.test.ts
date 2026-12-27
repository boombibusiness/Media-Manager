import { describe, expect, it, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  listImmediateDirectories,
  listSubfoldersRecursive,
  scanFolderStats,
} from '../src/main/services/scanner';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_test_scanner_'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('async scanner service', () => {
  it('counts nested files, bytes, and Unicode subfolders accurately', async () => {
    const root = await makeTempDir();
    const rawDir = path.join(root, 'Raw');
    const nestedUnicode = path.join(rawDir, '뉴진스');
    const audioDir = path.join(root, 'Audio');

    await fsp.mkdir(nestedUnicode, { recursive: true });
    await fsp.mkdir(audioDir, { recursive: true });

    await fsp.writeFile(path.join(root, 'root.txt'), Buffer.alloc(100));
    await fsp.writeFile(path.join(rawDir, 'a.mp4'), Buffer.alloc(250));
    await fsp.writeFile(path.join(nestedUnicode, 'b.mp4'), Buffer.alloc(400));
    await fsp.writeFile(path.join(audioDir, 'c.mp3'), Buffer.alloc(50));

    const stats = await scanFolderStats(root);
    expect(stats.count).toBe(4);
    expect(stats.size).toBe(800);
    expect(stats.time).toBeGreaterThan(0);

    const immediate = await listImmediateDirectories(root);
    expect(immediate.map((d) => d.name).sort()).toEqual(['Audio', 'Raw']);

    const recursive = await listSubfoldersRecursive(root);
    expect(recursive.sort()).toEqual(['Audio', 'Raw', 'Raw/뉴진스']);
  });

  it('returns zero stats immediately when aborted', async () => {
    const root = await makeTempDir();
    await fsp.writeFile(path.join(root, 'a.bin'), Buffer.alloc(512));

    const ac = new AbortController();
    ac.abort();
    const stats = await scanFolderStats(root, ac.signal);
    expect(stats.count).toBe(0);
    expect(stats.size).toBe(0);
  });
});
