import type { ClipperUnsavedState } from './types';

export interface TimelineSnapParams {
  rawSec: number;
  durationSec: number;
  trackWidthPx: number;
  snapTargetsSec: readonly number[];
  thresholdPx?: number;
}

export interface TimelineSnapResult {
  timeSec: number;
  snappedToSec: number | null;
}

/**
 * Magnetically snaps a raw timeline drag position (in seconds) to the nearest target
 * within `thresholdPx` pixels on screen (default 12px).
 */
export function snapTimelinePosition(params: TimelineSnapParams): TimelineSnapResult {
  const { rawSec, durationSec, trackWidthPx, snapTargetsSec, thresholdPx = 12 } = params;
  if (durationSec <= 0 || trackWidthPx <= 0 || snapTargetsSec.length === 0) {
    return { timeSec: rawSec, snappedToSec: null };
  }

  const thresholdSec = (thresholdPx / trackWidthPx) * durationSec;
  let bestTarget: number | null = null;
  let bestDist = Infinity;

  for (const target of snapTargetsSec) {
    if (!Number.isFinite(target)) continue;
    const dist = Math.abs(rawSec - target);
    if (dist <= thresholdSec && dist < bestDist) {
      bestDist = dist;
      bestTarget = target;
    }
  }

  if (bestTarget !== null) {
    return { timeSec: bestTarget, snappedToSec: bestTarget };
  }
  return { timeSec: rawSec, snappedToSec: null };
}

export interface SaveSourceDirResolution {
  dir: string;
  source: 'configured' | 'outputDir' | 'prompt';
}

/**
 * Resolves the target directory for Clipper's "Save full source" action:
 * 1. Explicit `clipperSaveSourceDir` setting if configured.
 * 2. Active Clipper `outputDir` if already selected.
 * 3. Otherwise prompts the user to browse for a destination folder.
 */
export function resolveSaveSourceDirectory(params: {
  configuredDir?: string | null;
  clipperOutputDir?: string | null;
}): SaveSourceDirResolution {
  const configured = (params.configuredDir || '').trim();
  if (configured) {
    return { dir: configured, source: 'configured' };
  }
  const outputDir = (params.clipperOutputDir || '').trim();
  if (outputDir) {
    return { dir: outputDir, source: 'outputDir' };
  }
  return { dir: '', source: 'prompt' };
}

/**
 * Computes whether Clipper currently has unsaved work that would be lost if the app closes:
 * - An unsaved temporary URL video loaded via Load URL (not yet saved via Save full source).
 * - Any clips in the Clip queue that have not been exported yet (status !== 'done').
 */
export function computeClipperUnsavedState(params: {
  source: { isTempSource?: boolean; fileName?: string } | null;
  sourceSaved: boolean;
  clips: ReadonlyArray<{ status: string }>;
}): ClipperUnsavedState {
  const hasUnsavedTempSource = Boolean(params.source?.isTempSource && !params.sourceSaved);
  const unexportedClipCount = params.clips.filter((c) => c.status !== 'done').length;
  return {
    hasUnsavedTempSource,
    tempSourceName: hasUnsavedTempSource ? params.source?.fileName || '' : '',
    unexportedClipCount,
  };
}

export function hasClipperUnsavedWork(state: ClipperUnsavedState): boolean {
  return state.hasUnsavedTempSource || state.unexportedClipCount > 0;
}
