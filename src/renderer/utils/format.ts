export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function formatTimestampInput(rawValue: string): string {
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

export function timeToSeconds(str: string): number | null {
  if (!str || typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':').map((n) => parseInt(n, 10));
  if (parts.length === 0 || parts.some(Number.isNaN)) return null;
  return parts.reduce((acc, val) => acc * 60 + val, 0);
}

export function secondsToTimestamp(totalSeconds: number | null): string | null {
  if (totalSeconds === null || Number.isNaN(totalSeconds) || totalSeconds < 0) return null;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const secStr = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${secStr}`;
  }
  return `${minutes}:${secStr}`;
}

export function buildTimestampUrl(sourceUrl: string, time: string): string | null {
  const trimmed = sourceUrl.trim();
  if (!trimmed) return null;
  const seconds = timeToSeconds(time);
  if (seconds === null) return null;

  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.searchParams.set('t', `${seconds}s`);
    return u.toString();
  } catch {
    return null;
  }
}
