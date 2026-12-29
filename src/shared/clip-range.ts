export interface NormalizedClipRange {
  startSec: number | null;
  endSec: number | null;
  ytDlpSection: string; // e.g. "*0:30-1:00", "*1:15-inf", "*0:00-1:15"
  fileTag: string; // e.g. "[00-30_01-00]"
  keySuffix: string; // e.g. "00-30_01-00"
  label: string; // e.g. "0:30 - 1:00"
}

export type ClipRangeParseResult =
  | { ok: true; range: NormalizedClipRange | null }
  | { ok: false; error: string };

/**
 * Auto-colon digit grouping matching Project Notes:
 * - "30" -> "30"
 * - "130" -> "1:30"
 * - "100" -> "1:00"
 * - "1234" -> "12:34"
 * - "10203" -> "1:02:03"
 */
export function formatClipTimeInput(rawValue: string): string {
  const digits = rawValue.replace(/\D/g, '').slice(0, 6);
  let parts: string[];
  if (digits.length > 4) {
    parts = [digits.slice(0, digits.length - 4), digits.slice(-4, -2), digits.slice(-2)];
  } else if (digits.length > 2) {
    parts = [digits.slice(0, -2), digits.slice(-2)];
  } else {
    parts = [digits];
  }
  return parts.join(':');
}

/**
 * Parses flexible time strings into non-negative integer seconds, matching Project Notes
 * digit-grouping (3-4 raw digits = m:ss/mm:ss, 5-6 raw digits = h:mm:ss) and seconds rollover
 * when the seconds component is >= 60:
 * - "30" -> 30 (0:30)
 * - "70" -> 70 (1:10)
 * - "100" -> 60 (1:00)
 * - "130" -> 90 (1:30)
 * - "0:70" -> 70 (1:10)
 * - "0:90" -> 90 (1:30)
 * - "1:75" -> 135 (2:15)
 * - "1:02:03" -> 3723
 */
export function parseFlexibleTimeToSeconds(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Uncolonized 3-6 digit shorthand: group like Project Notes (130 -> 1:30, 100 -> 1:00, 10203 -> 1:02:03)
  let normalized = trimmed;
  if (!trimmed.includes(':') && /^\d{3,6}$/.test(trimmed)) {
    normalized = formatClipTimeInput(trimmed);
  }

  const segments = normalized.split(':');
  if (segments.length < 1 || segments.length > 3) return null;

  const nums: number[] = [];
  for (const seg of segments) {
    if (!/^\d+$/.test(seg.trim())) return null;
    const val = parseInt(seg.trim(), 10);
    if (!Number.isFinite(val) || val < 0) return null;
    nums.push(val);
  }

  return nums.reduce((acc, val) => acc * 60 + val, 0);
}

/**
 * Formats non-negative seconds to canonical "m:ss" or "h:mm:ss" string.
 */
export function formatSecondsCanonical(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const secStr = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${secStr}`;
  }
  return `${minutes}:${secStr}`;
}

/**
 * Formats non-negative seconds to zero-padded filename/key tag:
 * - 30 -> "00-30"
 * - 60 -> "01-00"
 * - 3723 -> "01-02-03"
 */
export function formatSecondsTag(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const minStr = String(minutes).padStart(2, '0');
  const secStr = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}-${minStr}-${secStr}`;
  }
  return `${minStr}-${secStr}`;
}

/**
 * Parses and validates optional Start / End clip range inputs.
 * Supports closed ranges (Start + End), open-end (Start only -> *START-inf),
 * and open-start (End only -> *0:00-END).
 */
export function parseClipRange(rawStart?: string, rawEnd?: string): ClipRangeParseResult {
  const sTrim = (rawStart || '').trim();
  const eTrim = (rawEnd || '').trim();
  if (!sTrim && !eTrim) {
    return { ok: true, range: null };
  }

  const startSec = sTrim ? parseFlexibleTimeToSeconds(sTrim) : null;
  if (sTrim && startSec === null) {
    return { ok: false, error: `Invalid clip start time "${sTrim}". Use mm:ss or hh:mm:ss.` };
  }

  const endSec = eTrim ? parseFlexibleTimeToSeconds(eTrim) : null;
  if (eTrim && endSec === null) {
    return { ok: false, error: `Invalid clip end time "${eTrim}". Use mm:ss or hh:mm:ss.` };
  }

  if (endSec !== null && endSec <= 0) {
    return { ok: false, error: 'Clip end time must be greater than 0:00.' };
  }

  if (startSec !== null && endSec !== null && endSec <= startSec) {
    return { ok: false, error: 'Clip end time must be greater than start time.' };
  }

  const sectionStart = startSec !== null ? formatSecondsCanonical(startSec) : '0:00';
  const sectionEnd = endSec !== null ? formatSecondsCanonical(endSec) : 'inf';

  const startTag = startSec !== null ? formatSecondsTag(startSec) : '00-00';
  const endTag = endSec !== null ? formatSecondsTag(endSec) : 'end';
  const endKey = endSec !== null ? formatSecondsTag(endSec) : 'inf';

  const startLabel = startSec !== null ? formatSecondsCanonical(startSec) : '0:00';
  const endLabel = endSec !== null ? formatSecondsCanonical(endSec) : 'end';

  return {
    ok: true,
    range: {
      startSec,
      endSec,
      ytDlpSection: `*${sectionStart}-${sectionEnd}`,
      fileTag: `[${startTag}_${endTag}]`,
      keySuffix: `${startTag}_${endKey}`,
      label: `${startLabel} – ${endLabel}`,
    },
  };
}

function parseTimestampTokenToSeconds(token: string): number | null {
  const cleaned = token.trim().toLowerCase();
  if (!cleaned) return null;

  // Plain integer seconds with optional trailing 's' (e.g. "85", "85s")
  if (/^\d+s?$/.test(cleaned)) {
    const val = parseInt(cleaned.replace(/s$/, ''), 10);
    return Number.isFinite(val) ? val : null;
  }

  // HMS notation (e.g. "1h2m3s", "1m25s", "2h5s")
  const hms = cleaned.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const h = hms[1] ? parseInt(hms[1], 10) : 0;
    const m = hms[2] ? parseInt(hms[2], 10) : 0;
    const s = hms[3] ? parseInt(hms[3], 10) : 0;
    return h * 3600 + m * 60 + s;
  }

  // Colon notation (e.g. "1:25", "1:02:03")
  if (cleaned.includes(':')) {
    return parseFlexibleTimeToSeconds(cleaned);
  }

  return null;
}

/**
 * Extracts a positive timestamp (in seconds) from a URL's query or hash parameters
 * (`?t=85`, `&t=1m25s`, `?t=1h2m3s`, `?start=45`, `#t=90s`). Returns null if none or <= 0.
 */
export function extractTimestampSecondsFromUrl(rawUrl: string): number | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const queryToken =
    parsed.searchParams.get('t') ??
    parsed.searchParams.get('start') ??
    parsed.searchParams.get('time_continue');

  if (queryToken) {
    const sec = parseTimestampTokenToSeconds(queryToken);
    if (sec !== null && sec > 0) return sec;
  }

  if (parsed.hash) {
    const hashMatch = parsed.hash.match(/(?:^#|&)t=([^&]+)/i);
    if (hashMatch && hashMatch[1]) {
      const sec = parseTimestampTokenToSeconds(hashMatch[1]);
      if (sec !== null && sec > 0) return sec;
    }
  }

  return null;
}

function matchesHost(hostname: string, domain: string): boolean {
  const h = hostname.toLowerCase();
  return h === domain || h.endsWith(`.${domain}`);
}

export function inspectTimestampSourceUrl(rawUrl: string): {
  empty: boolean;
  validUrl: boolean;
  supportsTimestamp: boolean;
  platform: 'youtube' | 'twitch' | 'vimeo' | 'other' | null;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { empty: true, validUrl: false, supportsTimestamp: false, platform: null };
  }

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return { empty: false, validUrl: false, supportsTimestamp: false, platform: null };
  }

  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    !parsed.hostname.includes('.')
  ) {
    return { empty: false, validUrl: false, supportsTimestamp: false, platform: null };
  }

  const host = parsed.hostname.toLowerCase();
  if (matchesHost(host, 'youtube.com') || matchesHost(host, 'youtu.be')) {
    return { empty: false, validUrl: true, supportsTimestamp: true, platform: 'youtube' };
  }
  if (matchesHost(host, 'twitch.tv')) {
    return { empty: false, validUrl: true, supportsTimestamp: true, platform: 'twitch' };
  }
  if (matchesHost(host, 'vimeo.com')) {
    return { empty: false, validUrl: true, supportsTimestamp: true, platform: 'vimeo' };
  }
  return { empty: false, validUrl: true, supportsTimestamp: false, platform: 'other' };
}

export function buildPlatformTimestampUrl(sourceUrl: string, time: string): string | null {
  const info = inspectTimestampSourceUrl(sourceUrl);
  if (!info.validUrl || !info.supportsTimestamp) return null;

  const seconds = parseFlexibleTimeToSeconds(time);
  if (seconds === null) return null;

  const trimmed = sourceUrl.trim();
  const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);

  if (info.platform === 'youtube') {
    u.searchParams.set('t', `${seconds}s`);
    return u.toString();
  }
  if (info.platform === 'twitch') {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    u.searchParams.set('t', `${h}h${m}m${s}s`);
    return u.toString();
  }
  if (info.platform === 'vimeo') {
    u.hash = `t=${seconds}s`;
    return u.toString();
  }
  return null;
}
