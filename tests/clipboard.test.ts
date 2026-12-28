import { describe, expect, it, vi } from 'vitest';
import { ClipboardWatcher, matchSupportedMediaUrl } from '../src/main/services/clipboard';

describe('clipboard URL listener service', () => {
  it('matches supported media domains and rejects unsupported or bare URLs', () => {
    expect(matchSupportedMediaUrl('https://youtu.be/oisci5gtDCU')?.platform).toBe('youtube');
    expect(matchSupportedMediaUrl('https://x.com/artist/status/12345')?.platform).toBe('twitter');
    expect(matchSupportedMediaUrl('https://www.instagram.com/p/ABC123/')?.platform).toBe(
      'instagram'
    );
    expect(matchSupportedMediaUrl('https://www.tiktok.com/@id/video/999')?.platform).toBe('tiktok');
    expect(matchSupportedMediaUrl('https://www.reddit.com/r/kpop/comments/abc/test/')?.platform).toBe(
      'reddit'
    );
    expect(matchSupportedMediaUrl('https://www.pinterest.com/pin/123456/')?.platform).toBe(
      'pinterest'
    );
    expect(matchSupportedMediaUrl('https://weverse.io/group/artist/123')?.platform).toBe('weverse');

    // Bare homepages, unsupported domains, non-http, and multiline text should not trigger
    expect(matchSupportedMediaUrl('https://youtube.com/')).toBeNull();
    expect(matchSupportedMediaUrl('https://example.com/video/123')).toBeNull();
    expect(matchSupportedMediaUrl('file:///C:/clip.mp4')).toBeNull();
    expect(matchSupportedMediaUrl('https://youtu.be/abc\nhttps://youtu.be/def')).toBeNull();
  });

  it('seeds initial clipboard on start and deduplicates repeated reads', async () => {
    let clipText = 'https://youtu.be/alreadyCopiedBeforeEnable';
    const onDetected = vi.fn();

    const watcher = new ClipboardWatcher(
      async () => clipText,
      onDetected,
      60_000
    );

    await watcher.start();
    // Initial clipboard value must not fire
    await watcher.pollOnce();
    expect(onDetected).not.toHaveBeenCalled();

    // New supported URL fires once
    clipText = 'https://x.com/user/status/999';
    await watcher.pollOnce();
    await watcher.pollOnce();
    expect(onDetected).toHaveBeenCalledTimes(1);
    expect(onDetected).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'twitter', url: 'https://x.com/user/status/999' })
    );

    // Unsupported URL updates lastText without firing
    clipText = 'just plain notes';
    await watcher.pollOnce();
    expect(onDetected).toHaveBeenCalledTimes(1);

    watcher.stop();
  });
});
