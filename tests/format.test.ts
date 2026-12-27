import { describe, expect, it } from 'vitest';
import {
  buildTimestampUrl,
  formatBytes,
  formatTimestampInput,
  secondsToTimestamp,
  timeToSeconds,
} from '../src/renderer/utils/format';

describe('renderer formatting utilities', () => {
  it('formats byte sizes cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536 * 1024)).toBe('1.5 MB');
  });

  it('parses, formats, and normalizes timestamps', () => {
    expect(formatTimestampInput('1234')).toBe('12:34');
    expect(formatTimestampInput('10234')).toBe('1:02:34');
    expect(timeToSeconds('12:34')).toBe(754);
    expect(timeToSeconds('1:02:34')).toBe(3754);
    expect(secondsToTimestamp(754)).toBe('12:34');
    expect(secondsToTimestamp(3754)).toBe('1:02:34');
    expect(secondsToTimestamp(65)).toBe('1:05');
  });

  it('builds safe deep-link timestamp URLs without duplicating t=', () => {
    expect(buildTimestampUrl('https://youtu.be/abc?t=10s&si=xyz', '1:30')).toBe(
      'https://youtu.be/abc?t=90s&si=xyz'
    );
    expect(buildTimestampUrl('javascript:alert(1)', '0:10')).toBeNull();
  });
});
