import { describe, expect, it, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DownloadArchiveStore,
  extractMediaIdentity,
} from '../src/main/services/duplicates';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_test_dups_'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('universal duplicate detector (duplicates.ts)', () => {
  it('extracts canonical identities across platforms regardless of URL format', () => {
    const yt1 = extractMediaIdentity('https://youtu.be/oisci5gtDCU?t=12');
    const yt2 = extractMediaIdentity('https://www.youtube.com/watch?v=oisci5gtDCU&list=PL123');
    const yt3 = extractMediaIdentity('https://www.youtube.com/shorts/oisci5gtDCU');
    expect(yt1.key).toBe('youtube:oisci5gtDCU');
    expect(yt2.key).toBe('youtube:oisci5gtDCU');
    expect(yt3.key).toBe('youtube:oisci5gtDCU');

    // Non-isolated strips /video/1 and /photo/2 so same post always matches
    expect(extractMediaIdentity('https://x.com/user/status/999888777/video/1', false).key).toBe(
      'twitter:999888777'
    );
    expect(extractMediaIdentity('https://x.com/user/status/999888777/photo/2', true).key).toBe(
      'twitter:999888777:2'
    );
    expect(extractMediaIdentity('https://www.instagram.com/reel/AbC123_xy/?igsh=1', false).key).toBe(
      'instagram:AbC123_xy'
    );
    expect(
      extractMediaIdentity(
        'https://www.tiktok.com/@creator/photo/7582157716227886358?image_index=2',
        true
      ).key
    ).toBe('tiktok:7582157716227886358:2');
    expect(
      extractMediaIdentity(
        'https://www.tiktok.com/@creator/photo/7582157716227886358?image_index=2',
        false
      ).key
    ).toBe('tiktok:7582157716227886358');
    expect(extractMediaIdentity('https://www.reddit.com/gallery/abc123', false).key).toBe(
      'reddit:abc123'
    );
  });

  it('enforces folder, project, and global scopes against persisted download-archive.json', async () => {
    const root = await makeTempDir();
    const dataDir = path.join(root, 'data');
    const projA = path.join(root, 'ProjA');
    const projARaw = path.join(projA, 'Raw');
    const projAAudio = path.join(projA, 'Audio');
    const projB = path.join(root, 'ProjB');
    const projBRaw = path.join(projB, 'Raw');

    await fsp.mkdir(projARaw, { recursive: true });
    await fsp.mkdir(projAAudio, { recursive: true });
    await fsp.mkdir(projBRaw, { recursive: true });

    const savedFile = path.join(projARaw, 'Fancam_oisci5gtDCU.mp4');
    await fsp.writeFile(savedFile, 'video');

    const store = new DownloadArchiveStore(dataDir);
    await store.init();
    await store.recordDownload({
      url: 'https://www.youtube.com/watch?v=oisci5gtDCU',
      filePath: savedFile,
      targetDir: projARaw,
      projectPath: projA,
    });

    // Reload from disk to confirm persistence
    const reloaded = new DownloadArchiveStore(dataDir);
    await reloaded.init();

    // Same folder matches under 'folder' scope
    const folderHit = await reloaded.checkDuplicate({
      url: 'https://youtu.be/oisci5gtDCU',
      targetDir: projARaw,
      projectPath: projA,
      scope: 'folder',
    });
    expect(folderHit.isDuplicate).toBe(true);
    expect(folderHit.match?.source).toBe('archive');

    // Sibling folder in same project: misses 'folder', hits 'project'
    const siblingFolderMiss = await reloaded.checkDuplicate({
      url: 'https://youtu.be/oisci5gtDCU',
      targetDir: projAAudio,
      projectPath: projA,
      scope: 'folder',
    });
    expect(siblingFolderMiss.isDuplicate).toBe(false);

    const siblingProjectHit = await reloaded.checkDuplicate({
      url: 'https://youtu.be/oisci5gtDCU',
      targetDir: projAAudio,
      projectPath: projA,
      scope: 'project',
    });
    expect(siblingProjectHit.isDuplicate).toBe(true);

    // Different project: misses 'project', hits 'global'
    const otherProjMiss = await reloaded.checkDuplicate({
      url: 'https://youtu.be/oisci5gtDCU',
      targetDir: projBRaw,
      projectPath: projB,
      scope: 'project',
    });
    expect(otherProjMiss.isDuplicate).toBe(false);

    const globalHit = await reloaded.checkDuplicate({
      url: 'https://youtu.be/oisci5gtDCU',
      targetDir: projBRaw,
      projectPath: projB,
      scope: 'global',
    });
    expect(globalHit.isDuplicate).toBe(true);

    // Deleting the recorded file on disk clears stale archive hits
    await fsp.unlink(savedFile);
    const afterDelete = await reloaded.checkDuplicate({
      url: 'https://youtu.be/oisci5gtDCU',
      targetDir: projBRaw,
      projectPath: projB,
      scope: 'global',
    });
    expect(afterDelete.isDuplicate).toBe(false);
  });

  it('detects existing local files in targetDir by media ID or custom filename', async () => {
    const root = await makeTempDir();
    const dataDir = path.join(root, 'data');
    const targetDir = path.join(root, 'Footage');
    await fsp.mkdir(targetDir, { recursive: true });

    await fsp.writeFile(path.join(targetDir, 'Performance_dQw4w9WgXcQ.mp4'), 'v');
    await fsp.writeFile(path.join(targetDir, 'MyIntro.mp4'), 'v2');

    const store = new DownloadArchiveStore(dataDir);
    await store.init();

    const byId = await store.checkDuplicate({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      targetDir,
      scope: 'folder',
    });
    expect(byId.isDuplicate).toBe(true);
    expect(byId.match?.source).toBe('local');
    expect(byId.match?.fileName).toBe('Performance_dQw4w9WgXcQ.mp4');

    const byCustom = await store.checkDuplicate({
      url: 'https://example.com/clip',
      customName: 'myintro',
      targetDir,
      scope: 'folder',
    });
    expect(byCustom.isDuplicate).toBe(true);
    expect(byCustom.match?.source).toBe('local');
    expect(byCustom.match?.fileName).toBe('MyIntro.mp4');
  });

  it('detects X/Twitter /video/1 duplicates and keeps isolated TikTok slides distinct', async () => {
    const root = await makeTempDir();
    const dataDir = path.join(root, 'data');
    const targetDir = path.join(root, 'Clips');
    await fsp.mkdir(targetDir, { recursive: true });

    const xFile = path.join(targetDir, 'Clip_999888777.mp4');
    const slide3File = path.join(targetDir, 'tiktok_7582157716227886358_3.jpg');
    await fsp.writeFile(xFile, 'x-video');
    await fsp.writeFile(slide3File, 'slide-3');

    const store = new DownloadArchiveStore(dataDir);
    await store.init();

    // Record X/Twitter /video/1 with isolate=false
    await store.recordDownload({
      url: 'https://x.com/artist/status/999888777/video/1',
      filePath: xFile,
      targetDir,
      isolate: false,
    });

    const xDup = await store.checkDuplicate({
      url: 'https://x.com/artist/status/999888777/video/1',
      targetDir,
      scope: 'folder',
      isolate: false,
    });
    expect(xDup.isDuplicate).toBe(true);

    // Record isolated TikTok slide #3
    await store.recordDownload({
      url: 'https://www.tiktok.com/@user/photo/7582157716227886358?image_index=3',
      filePath: slide3File,
      targetDir,
      isolate: true,
    });

    // Isolating slide #2 from the same post MUST NOT falsely trigger duplicate
    const slide2Check = await store.checkDuplicate({
      url: 'https://www.tiktok.com/@user/photo/7582157716227886358?image_index=2',
      targetDir,
      scope: 'folder',
      isolate: true,
    });
    expect(slide2Check.isDuplicate).toBe(false);

    // Re-downloading isolated slide #3 MUST trigger duplicate
    const slide3Check = await store.checkDuplicate({
      url: 'https://www.tiktok.com/@user/photo/7582157716227886358?image_index=3',
      targetDir,
      scope: 'folder',
      isolate: true,
    });
    expect(slide3Check.isDuplicate).toBe(true);
  });
});
