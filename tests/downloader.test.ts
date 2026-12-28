import { describe, expect, it, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTINGS } from '../src/shared/constants';
import {
  buildVideoDownloadArgs,
  classifyAndCleanUrl,
  detectNewOrUpdatedFiles,
  extractRedditImagesFromDumps,
  isTikTokPhotoUrl,
  isTikTokShortlink,
  isTikTokSlideshowFallbackStderr,
  resolveBrowserArg,
  resolveTikTokRedirectUrl,
  snapshotDirFiles,
  unwrapRedditMediaUrl,
} from '../src/main/services/downloader';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_test_dl_'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('downloader helpers', () => {
  it('classifies URLs by hostname without false-matching dropbox.com or box.com', () => {
    const dropbox = classifyAndCleanUrl('https://www.dropbox.com/s/abc/clip.mp4');
    expect(dropbox.platform).toBe('generic');
    expect(dropbox.cleanUrl).toBe('https://www.dropbox.com/s/abc/clip.mp4');

    const box = classifyAndCleanUrl('https://app.box.com/file/123');
    expect(box.platform).toBe('generic');
    expect(box.cleanUrl).toBe('https://app.box.com/file/123');

    const xPhoto = classifyAndCleanUrl('https://x.com/user/status/12345/photo/2');
    expect(xPhoto.platform).toBe('twitter');
    expect(xPhoto.cleanUrl).toBe('https://twitter.com/user/status/12345');
    expect(xPhoto.index).toBe('2');

    const ig = classifyAndCleanUrl('https://www.instagram.com/p/XYZ123/?img_index=3&igsh=abc');
    expect(ig.platform).toBe('instagram');
    expect(ig.cleanUrl).toBe('https://www.instagram.com/p/XYZ123/');
    expect(ig.index).toBe('3');

    const tt = classifyAndCleanUrl('https://www.tiktok.com/@artist/video/999?is_from_webapp=1');
    expect(tt.platform).toBe('tiktok');
    expect(tt.cleanUrl).toBe('https://www.tiktok.com/@artist/video/999');

    const yt = classifyAndCleanUrl('https://youtu.be/oisci5gtDCU');
    expect(yt.platform).toBe('youtube');

    const redditGal = classifyAndCleanUrl('https://www.reddit.com/gallery/abc123');
    expect(redditGal.platform).toBe('reddit');
    expect(redditGal.cleanUrl).toBe('https://www.reddit.com/comments/abc123');
  });

  it('builds yt-dlp video/audio format arguments properly', () => {
    expect(buildVideoDownloadArgs({ ...DEFAULT_SETTINGS, audioOnly: true }, true)).toEqual([
      '-x',
      '--audio-format',
      'mp3',
      '--audio-quality',
      '0',
    ]);

    expect(buildVideoDownloadArgs({ ...DEFAULT_SETTINGS, videoQuality: 'best' }, true)).toEqual([
      '-f',
      'bv*[vcodec^=avc]+ba[acodec^=mp4a]/bv*+ba/b',
      '--merge-output-format',
      'mp4',
    ]);

    const q4k = buildVideoDownloadArgs({ ...DEFAULT_SETTINGS, videoQuality: '4k' }, true);
    expect(q4k[1]).toContain('height<=2160');
    expect(q4k[1]).toContain('vcodec^=avc');

    expect(
      buildVideoDownloadArgs({ ...DEFAULT_SETTINGS, videoQuality: 'worst', videoOnly: true }, true)
    ).toEqual(['-f', 'wv*/w', '--merge-output-format', 'mp4']);
  });

  it('resolves Opera GX profile path and preserves other browsers', () => {
    expect(resolveBrowserArg('firefox')).toBe('firefox');
    const gx = resolveBrowserArg('opera-gx', 'C:\\Users\\Alice');
    expect(gx).toBe(
      `opera:${path.join('C:\\Users\\Alice', 'AppData', 'Roaming', 'Opera Software', 'Opera GX Stable')}`
    );
  });

  it('unwraps reddit media URLs and extracts gallery dumps in order', async () => {
    expect(
      unwrapRedditMediaUrl('https://www.reddit.com/media?url=https%3A%2F%2Fi.redd.it%2Fimg1.jpg')
    ).toBe('https://i.redd.it/img1.jpg');

    const tmpDir = await makeTempDir();
    const dump = [
      {
        data: {
          children: [
            {
              data: {
                gallery_data: { items: [{ media_id: 'second' }, { media_id: 'first' }] },
                media_metadata: {
                  first: { status: 'valid', m: 'image/png', s: { u: 'https://preview.redd.it/first.png?a=1&amp;b=2' } },
                  second: { status: 'valid', m: 'image/jpg', s: { u: 'https://preview.redd.it/second.jpg' } },
                },
              },
            },
          ],
        },
      },
    ];
    await fsp.writeFile(path.join(tmpDir, 'page.dump'), JSON.stringify(dump), 'utf8');

    const items = extractRedditImagesFromDumps(tmpDir, '');
    expect(items).toHaveLength(2);
    expect(items[0].primary).toBe('https://i.redd.it/second.jpg');
    expect(items[1].primary).toBe('https://i.redd.it/first.png');
    expect(items[1].backup).toBe('https://preview.redd.it/first.png?a=1&b=2');
  });

  it('detects TikTok shortlinks, /photo/ slideshow URLs, redirects, and fallback stderr', async () => {
    expect(isTikTokShortlink('https://vm.tiktok.com/ZM8abcdef/')).toBe(true);
    expect(isTikTokShortlink('https://vt.tiktok.com/ZS8xyz123/')).toBe(true);
    expect(isTikTokShortlink('https://www.tiktok.com/t/ZP8abc123/')).toBe(true);
    expect(isTikTokShortlink('https://www.tiktok.com/@artist/video/123456')).toBe(false);

    expect(isTikTokPhotoUrl('https://www.tiktok.com/@artist/photo/73999111222333')).toBe(true);
    expect(isTikTokPhotoUrl('https://www.tiktok.com/@artist/video/73999111222333')).toBe(false);

    expect(isTikTokSlideshowFallbackStderr('ERROR: [TikTok] No video formats found!')).toBe(true);
    expect(isTikTokSlideshowFallbackStderr('ERROR: HTTP Error 403')).toBe(false);

    // Mocked redirect chain vm.tiktok.com -> tiktok.com/@user/photo/999?is_from_webapp=1
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      if (calls === 1) {
        return {
          status: 301,
          headers: new Headers({
            location: 'https://www.tiktok.com/@artist/photo/73999111222333?is_from_webapp=1',
          }),
        } as Response;
      }
      return {
        status: 200,
        headers: new Headers(),
      } as Response;
    }) as typeof fetch;

    const resolved = await resolveTikTokRedirectUrl('https://vm.tiktok.com/ZM8abc/', fakeFetch);
    expect(resolved).toBe('https://www.tiktok.com/@artist/photo/73999111222333');
    expect(isTikTokPhotoUrl(resolved)).toBe(true);

    // Parses image_index BEFORE stripping query params on TikTok photo URLs
    const ttSlide = classifyAndCleanUrl(
      'https://www.tiktok.com/@user/photo/7582157716227886358?image_index=2&is_from_webapp=1'
    );
    expect(ttSlide.platform).toBe('tiktok');
    expect(ttSlide.cleanUrl).toBe('https://www.tiktok.com/@user/photo/7582157716227886358');
    expect(ttSlide.index).toBe('2');
  });

  it('detects newly written Unicode/Korean video files via directory diff fallback', async () => {
    const dir = await makeTempDir();
    await fsp.writeFile(path.join(dir, 'existing.mp4'), 'old');
    const before = await snapshotDirFiles(dir);

    const koreanVideo = path.join(dir, '뉴진스_4K_무대_abc123.mp4');
    await fsp.writeFile(koreanVideo, 'new-video-bytes');
    await fsp.writeFile(path.join(dir, 'ignored.mp4.part'), 'partial');

    const detected = await detectNewOrUpdatedFiles(dir, before);
    expect(detected).toEqual([koreanVideo]);
  });
});
