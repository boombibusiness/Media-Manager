import { describe, expect, it, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { extractZipStreaming, resolveSafeZipEntryPath } from '../src/main/services/archive';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_test_archive_'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

// Minimal CRC-32 + Stored ZIP (method 0, UTF-8 flag bit 11) builder for self-contained fixtures
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.content;
    const sum = crc32(data);
    const flags = 0x0800; // UTF-8 filename encoding

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(0, 8); // store
    localHeader.writeUInt32LE(sum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localChunks.push(localHeader, nameBuf, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt32LE(sum, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralSize = centralChunks.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

describe('streaming ZIP archive service (yauzl)', () => {
  it('blocks Zip-Slip traversal and absolute paths', () => {
    const target = path.resolve('C:/Projects/Edit1');
    expect(() => resolveSafeZipEntryPath(target, '../evil.txt')).toThrow(/Zip-Slip/);
    expect(() => resolveSafeZipEntryPath(target, 'nested/../../evil.txt')).toThrow(/Zip-Slip/);
    expect(() => resolveSafeZipEntryPath(target, '/etc/passwd')).toThrow(/absolute/);
    expect(() => resolveSafeZipEntryPath(target, 'C:/Windows/win.ini')).toThrow(/absolute/);

    const ok = resolveSafeZipEntryPath(target, "NewJeans's Pack/뉴진스/clip.mp4");
    expect(ok).toBe(path.resolve(target, "NewJeans's Pack", '뉴진스', 'clip.mp4'));
  });

  it('extracts archives with apostrophes and Unicode filenames and reports progress', async () => {
    const root = await makeTempDir();
    const zipPath = path.join(root, "NewJeans's Pack (한국어).zip");
    const outDir = path.join(root, 'extracted');

    const zipBuf = buildStoredZip([
      { name: "NewJeans's Pack/뉴진스/hello.txt", content: Buffer.from('kpop-edit', 'utf8') },
      { name: 'notes.txt', content: Buffer.from('second-file', 'utf8') },
    ]);
    await fsp.writeFile(zipPath, zipBuf);

    const progressMarks: number[] = [];
    const res = await extractZipStreaming(zipPath, outDir, {
      onProgress: (p) => progressMarks.push(p),
    });

    expect(res.entriesExtracted).toBe(2);
    expect(progressMarks[progressMarks.length - 1]).toBe(100);

    const extractedText = await fsp.readFile(
      path.join(outDir, "NewJeans's Pack", '뉴진스', 'hello.txt'),
      'utf8'
    );
    expect(extractedText).toBe('kpop-edit');
  });

  it('rejects a ZIP containing a Zip-Slip entry without writing outside targetDir', async () => {
    const root = await makeTempDir();
    const zipPath = path.join(root, 'malicious.zip');
    const outDir = path.join(root, 'safe-out');
    const escapedPath = path.join(root, 'escaped.txt');

    const zipBuf = buildStoredZip([
      { name: '../escaped.txt', content: Buffer.from('bad', 'utf8') },
    ]);
    await fsp.writeFile(zipPath, zipBuf);

    await expect(extractZipStreaming(zipPath, outDir)).rejects.toThrow();
    await expect(fsp.access(escapedPath)).rejects.toThrow();
  });
});
