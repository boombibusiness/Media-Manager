import { describe, expect, it, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  findLocalTransferConflict,
  shouldExtractZip,
  transferFileStreaming,
} from '../src/main/services/transfer';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_test_transfer_'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('streaming file transfer service', () => {
  it('copies files asynchronously with progress and avoids overwriting collisions', async () => {
    const root = await makeTempDir();
    const srcDir = path.join(root, 'src');
    const destDir = path.join(root, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });

    const srcFile = path.join(srcDir, "Don't Stop.mp4");
    await fsp.writeFile(srcFile, Buffer.alloc(64 * 1024, 0x61));

    const progressMarks: number[] = [];
    const first = await transferFileStreaming(srcFile, destDir, {
      copy: true,
      onProgress: (p) => progressMarks.push(p),
    });

    expect(first.skipped).toBe(false);
    expect(first.moved).toBe(false);
    expect(path.basename(first.destPath)).toBe("Don't Stop.mp4");
    expect(progressMarks[progressMarks.length - 1]).toBe(100);

    // Second copy should auto-rename instead of overwriting
    const second = await transferFileStreaming(srcFile, destDir, { copy: true });
    expect(path.basename(second.destPath)).toBe("Don't Stop (1).mp4");
  });

  it('skips moving a file when it is already inside the destination directory', async () => {
    const root = await makeTempDir();
    const file = path.join(root, 'clip.mp4');
    await fsp.writeFile(file, 'keep-me');

    const res = await transferFileStreaming(file, root, { copy: false });
    expect(res.skipped).toBe(true);
    expect(await fsp.readFile(file, 'utf8')).toBe('keep-me');
  });

  it('moves a file into another directory cleanly', async () => {
    const root = await makeTempDir();
    const srcDir = path.join(root, 'from');
    const destDir = path.join(root, 'to');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });

    const file = path.join(srcDir, 'raw.mov');
    await fsp.writeFile(file, 'video-bytes');

    const res = await transferFileStreaming(file, destDir, { copy: false });
    expect(res.moved).toBe(true);
    expect(await fsp.readFile(res.destPath, 'utf8')).toBe('video-bytes');
    await expect(fsp.access(file)).rejects.toThrow();
  });

  it('bypasses ZIP extraction when skipZipExtraction is enabled and transfers .zip as-is', async () => {
    expect(shouldExtractZip('C:\\Downloads\\pack.zip', false)).toBe(true);
    expect(shouldExtractZip('C:\\Downloads\\PACK.ZIP', false)).toBe(true);
    expect(shouldExtractZip('C:\\Downloads\\pack.zip', true, true)).toBe(false);
    expect(shouldExtractZip('C:\\Downloads\\clip.mp4', false)).toBe(false);

    const root = await makeTempDir();
    const srcDir = path.join(root, 'src');
    const destDir = path.join(root, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });

    const zipFile = path.join(srcDir, 'assets.zip');
    await fsp.writeFile(zipFile, 'raw-zip-payload');

    // Copy mode with skipZipExtraction preserves original .zip untouched
    const copied = await transferFileStreaming(zipFile, destDir, { copy: true });
    expect(copied.moved).toBe(false);
    expect(path.basename(copied.destPath)).toBe('assets.zip');
    expect(await fsp.readFile(copied.destPath, 'utf8')).toBe('raw-zip-payload');
    expect(await fsp.readFile(zipFile, 'utf8')).toBe('raw-zip-payload');
  });

  it('detects local file transfer conflicts and supports overwrite mode cleanly', async () => {
    const root = await makeTempDir();
    const srcDir = path.join(root, 'src');
    const destDir = path.join(root, 'dest');
    await fsp.mkdir(srcDir, { recursive: true });
    await fsp.mkdir(destDir, { recursive: true });

    const srcFile = path.join(srcDir, 'clip.mp4');
    const existingDest = path.join(destDir, 'clip.mp4');
    await fsp.writeFile(srcFile, 'new-version');
    await fsp.writeFile(existingDest, 'old-version');

    const conflict = await findLocalTransferConflict(srcFile, destDir, {
      copy: true,
      skipZipExtraction: false,
    });
    expect(conflict).toBe(path.resolve(existingDest));

    // ZIPs that will be extracted are not flagged as single-file conflicts unless skipZipExtraction is on
    const srcZip = path.join(srcDir, 'pack.zip');
    const existingZip = path.join(destDir, 'pack.zip');
    await fsp.writeFile(srcZip, 'z1');
    await fsp.writeFile(existingZip, 'z2');
    expect(
      await findLocalTransferConflict(srcZip, destDir, { copy: true, skipZipExtraction: false })
    ).toBeNull();
    expect(
      await findLocalTransferConflict(srcZip, destDir, { copy: true, skipZipExtraction: true })
    ).toBe(path.resolve(existingZip));

    // Overwrite mode replaces the destination file cleanly
    const overwritten = await transferFileStreaming(srcFile, destDir, {
      copy: true,
      conflictAction: 'overwrite',
    });
    expect(overwritten.destPath).toBe(existingDest);
    expect(await fsp.readFile(existingDest, 'utf8')).toBe('new-version');
  });
});
