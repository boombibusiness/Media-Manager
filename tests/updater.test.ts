import { describe, expect, it } from 'vitest';
import { checkGitHubRelease, compareSemver, parseSemver } from '../src/main/services/updater';

describe('GitHub Releases update checker service', () => {
  it('parses and compares SemVer strings including v-prefixes and prereleases', () => {
    expect(parseSemver('v2.1.0')).toEqual({
      major: 2,
      minor: 1,
      patch: 0,
      prerelease: [],
    });

    expect(compareSemver('2.0.0', '2.0.0-alpha.1')).toBeGreaterThan(0);
    expect(compareSemver('2.0.0-alpha.2', '2.0.0-alpha.1')).toBeGreaterThan(0);
    expect(compareSemver('v2.1.0', '2.0.9')).toBeGreaterThan(0);
    expect(compareSemver('v1.0.3', '1.0.3')).toBe(0);
    expect(compareSemver('1.0.2', '1.0.3')).toBeLessThan(0);
  });

  it('detects newer releases from GitHub API response', async () => {
    const fakeFetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: 'v2.1.0',
          name: 'Media Manager v2.1.0',
          body: '- Faster ZIP extraction\n- Clipboard listener',
          html_url: 'https://github.com/boombibusiness/Media-Manager/releases/tag/v2.1.0',
          published_at: '2026-12-27T18:00:00Z',
        }),
      }) as Response) as typeof fetch;

    const info = await checkGitHubRelease('2.0.0-alpha.1', 'boombibusiness/Media-Manager', fakeFetch);
    expect(info.hasUpdate).toBe(true);
    expect(info.latestVersion).toBe('2.1.0');
    expect(info.releaseName).toBe('Media Manager v2.1.0');
    expect(info.error).toBeUndefined();
  });

  it('handles 404 (no releases published yet) gracefully without error', async () => {
    const fakeFetch = (async () =>
      ({
        ok: false,
        status: 404,
      }) as Response) as typeof fetch;

    const info = await checkGitHubRelease('2.0.0', 'boombibusiness/Media-Manager', fakeFetch);
    expect(info.hasUpdate).toBe(false);
    expect(info.error).toBeUndefined();
  });

  it('handles offline/network errors gracefully', async () => {
    const fakeFetch = (async () => {
      throw new Error('Network offline');
    }) as typeof fetch;

    const info = await checkGitHubRelease('2.0.0', 'boombibusiness/Media-Manager', fakeFetch);
    expect(info.hasUpdate).toBe(false);
    expect(info.error).toContain('Network offline');
  });
});
