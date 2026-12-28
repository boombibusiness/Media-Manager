import type { UpdateInfo } from '../../shared/types';
import { GITHUB_RELEASE_REPO } from '../../shared/constants';

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = (raw || '').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
  if (!match) return null;
  return {
    major: parseInt(match[1], 10),
    minor: parseInt(match[2], 10),
    patch: parseInt(match[3], 10),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Returns > 0 if a > b, < 0 if a < b, 0 if equal (per SemVer 2.0.0 precedence).
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;

  // Release version has higher precedence than pre-release
  if (pa.prerelease.length === 0 && pb.prerelease.length > 0) return 1;
  if (pa.prerelease.length > 0 && pb.prerelease.length === 0) return -1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i++) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;

    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) return parseInt(idA, 10) - parseInt(idB, 10);
    if (numA && !numB) return -1;
    if (!numA && numB) return 1;
    return idA.localeCompare(idB);
  }

  return 0;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
}

export async function checkGitHubRelease(
  currentVersion: string,
  repo: string = GITHUB_RELEASE_REPO,
  fetchImpl: typeof fetch = fetch
): Promise<UpdateInfo> {
  const checkedAt = Date.now();
  const baseResult: UpdateInfo = {
    currentVersion,
    latestVersion: currentVersion,
    hasUpdate: false,
    releaseName: '',
    releaseNotes: '',
    htmlUrl: `https://github.com/${repo}/releases`,
    publishedAt: '',
    checkedAt,
  };

  try {
    const response = await fetchImpl(
      `https://api.github.com/repos/${repo}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Media-Manager/${currentVersion}`,
        },
      }
    );

    if (response.status === 404) {
      // No published releases yet
      return baseResult;
    }

    if (!response.ok) {
      return {
        ...baseResult,
        error: `GitHub returned HTTP ${response.status}`,
      };
    }

    const data = (await response.json()) as GitHubReleaseResponse;
    const latestTag = (data.tag_name || '').trim();
    const latestVersion = latestTag.replace(/^v/i, '') || currentVersion;
    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;

    return {
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseName: data.name || latestTag || `v${latestVersion}`,
      releaseNotes: data.body || '',
      htmlUrl: data.html_url || baseResult.htmlUrl,
      publishedAt: data.published_at || '',
      checkedAt,
    };
  } catch (err) {
    return {
      ...baseResult,
      error: (err as Error).message || 'Could not reach GitHub Releases.',
    };
  }
}
