import type { ClipboardUrlEvent } from '../../shared/types';

const SUPPORTED_DOMAINS: Array<{ domain: string; platform: string; label: string }> = [
  { domain: 'youtube.com', platform: 'youtube', label: 'YouTube' },
  { domain: 'youtu.be', platform: 'youtube', label: 'YouTube' },
  { domain: 'x.com', platform: 'twitter', label: 'X / Twitter' },
  { domain: 'twitter.com', platform: 'twitter', label: 'X / Twitter' },
  { domain: 'instagram.com', platform: 'instagram', label: 'Instagram' },
  { domain: 'tiktok.com', platform: 'tiktok', label: 'TikTok' },
  { domain: 'reddit.com', platform: 'reddit', label: 'Reddit' },
  { domain: 'redd.it', platform: 'reddit', label: 'Reddit' },
  { domain: 'pinterest.com', platform: 'pinterest', label: 'Pinterest' },
  { domain: 'pin.it', platform: 'pinterest', label: 'Pinterest' },
  { domain: 'weverse.io', platform: 'weverse', label: 'Weverse' },
];

function matchesHost(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

export function matchSupportedMediaUrl(rawText: string): ClipboardUrlEvent | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  // Ignore multi-line text blocks or whitespace-separated prose
  if (!trimmed || /\s/.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  // Require an actual media path or query (skip bare homepages like https://youtube.com/)
  if (parsed.pathname.length <= 1 && parsed.search.length <= 1) {
    return null;
  }

  for (const entry of SUPPORTED_DOMAINS) {
    if (matchesHost(parsed.hostname, entry.domain)) {
      return {
        url: parsed.toString(),
        platform: entry.platform,
        platformLabel: entry.label,
      };
    }
  }

  return null;
}

export class ClipboardWatcher {
  private readonly readText: () => Promise<string>;
  private readonly onDetected: (event: ClipboardUrlEvent) => void;
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private lastText = '';
  private running = false;

  constructor(
    readText: () => Promise<string>,
    onDetected: (event: ClipboardUrlEvent) => void,
    intervalMs = 750
  ) {
    this.readText = readText;
    this.onDetected = onDetected;
    this.intervalMs = intervalMs;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    // Seed with current clipboard so toggling ON does not re-trigger old clipboard text
    try {
      this.lastText = (await this.readText()) || '';
    } catch {
      this.lastText = '';
    }
    if (!this.running) return;
    this.timer = setInterval(() => {
      this.pollOnce().catch(() => {});
    }, this.intervalMs);
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async pollOnce(): Promise<void> {
    if (!this.running) return;
    let current = '';
    try {
      current = (await this.readText()) || '';
    } catch {
      return;
    }

    if (!current || current === this.lastText) return;
    this.lastText = current;

    const match = matchSupportedMediaUrl(current);
    if (match) {
      this.onDetected(match);
    }
  }

  isRunning(): boolean {
    return this.running;
  }
}
