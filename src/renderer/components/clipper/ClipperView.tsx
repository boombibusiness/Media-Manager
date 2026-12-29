import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clapperboard,
  Download,
  Film,
  FolderOpen,
  HelpCircle,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RotateCw,
  Save,
  Scissors,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { CLIPPER_SUPPORTED_EXTENSIONS } from '../../../shared/constants';
import {
  formatClipTimeInput,
  formatSecondsCanonical,
  parseFlexibleTimeToSeconds,
} from '../../../shared/clip-range';
import {
  resolveSaveSourceDirectory,
  snapTimelinePosition,
} from '../../../shared/clipper-utils';
import type { ClipperExportMode } from '../../../shared/types';
import { useAppStore, type ClipperClipItem } from '../../store/useAppStore';
import { formatBytes } from '../../utils/format';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

function hasSupportedVideoExt(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return CLIPPER_SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function formatPreciseTime(sec: number): string {
  const safe = Math.max(0, sec);
  const whole = Math.floor(safe);
  const tenths = Math.floor((safe - whole) * 10);
  const base = formatSecondsCanonical(whole);
  return `${base}.${tenths}`;
}

const EXPORT_MODE_HINTS: Record<ClipperExportMode, string> = {
  clean_h264:
    'Frame-accurate cut starting on a clean I-frame (zero macroblocking). Uses NVENC if enabled in Settings.',
  prores_422_lt:
    'Program-ready 10-bit 4:2:2 editing intermediate (.mov). Larger files, silky timeline scrubbing.',
  stream_copy:
    'Copies raw video in <1s without re-encoding (snaps to nearest keyframe; keeps source codec).',
  audio_mp3: 'Extracts just the audio track for each marked clip as high-quality MP3.',
};

const NON_BROWSER_CODECS = new Set([
  'prores',
  'dnxhd',
  'dnxhr',
  'hevc',
  'h265',
  'mpeg2video',
  'mjpeg',
  'rawvideo',
  'ffv1',
  'cfhd',
]);

interface VideoPlaybackError {
  kind: 'codec' | 'load';
  title: string;
  detail: string;
}

const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

export const ClipperView: React.FC = () => {
  const source = useAppStore((s) => s.clipperSource);
  const loading = useAppStore((s) => s.clipperLoading);
  const loadProgress = useAppStore((s) => s.clipperLoadProgress);
  const clips = useAppStore((s) => s.clipperClips);
  const outputMode = useAppStore((s) => s.clipperOutputMode);
  const outputDir = useAppStore((s) => s.clipperOutputDir);
  const exportMode = useAppStore((s) => s.clipperExportMode);
  const exporting = useAppStore((s) => s.clipperExporting);
  const inSec = useAppStore((s) => s.clipperInSec);
  const outSec = useAppStore((s) => s.clipperOutSec);
  const clipLabelInput = useAppStore((s) => s.clipperClipLabel);
  const customPlayerHeight = useAppStore((s) => s.clipperCustomPlayerHeight);

  const activeProject = useAppStore((s) => s.activeProject);
  const subfolders = useAppStore((s) => s.subfolders);
  const bins = useAppStore((s) => s.bins);
  const isDockOpen = useAppStore((s) => s.isDockOpen);
  const clipperSaveSourceDir = useAppStore((s) => s.settings.clipperSaveSourceDir);

  const loadClipperLocalFile = useAppStore((s) => s.loadClipperLocalFile);
  const loadClipperUrl = useAppStore((s) => s.loadClipperUrl);
  const cancelClipperLoad = useAppStore((s) => s.cancelClipperLoad);
  const generateClipperProxy = useAppStore((s) => s.generateClipperProxy);
  const saveClipperFullSource = useAppStore((s) => s.saveClipperFullSource);
  const clearClipperSource = useAppStore((s) => s.clearClipperSource);
  const addClipperClip = useAppStore((s) => s.addClipperClip);
  const updateClipperClip = useAppStore((s) => s.updateClipperClip);
  const removeClipperClip = useAppStore((s) => s.removeClipperClip);
  const clearClipperClips = useAppStore((s) => s.clearClipperClips);
  const setClipperOutputMode = useAppStore((s) => s.setClipperOutputMode);
  const setClipperOutputDir = useAppStore((s) => s.setClipperOutputDir);
  const setClipperExportMode = useAppStore((s) => s.setClipperExportMode);
  const setInSec = useAppStore((s) => s.setClipperInSec);
  const setOutSec = useAppStore((s) => s.setClipperOutSec);
  const setClipperPlayheadSec = useAppStore((s) => s.setClipperPlayheadSec);
  const setClipLabelInput = useAppStore((s) => s.setClipperClipLabel);
  const setCustomPlayerHeight = useAppStore((s) => s.setClipperCustomPlayerHeight);
  const runClipperExport = useAppStore((s) => s.runClipperExport);
  const cancelClipperExport = useAppStore((s) => s.cancelClipperExport);
  const pushToast = useAppStore((s) => s.pushToast);
  const pushLog = useAppStore((s) => s.pushLog);

  // Source loader inputs
  const [urlInput, setUrlInput] = useState('');
  const [dropHover, setDropHover] = useState(false);
  const dragDepthRef = useRef(0);

  // Player state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoViewportRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const dragTargetRef = useRef<'playhead' | 'in' | 'out' | null>(null);
  const dragAnchorPlayheadRef = useRef<number>(0);
  const previewStopAtRef = useRef<number | null>(null);
  const initialPlayhead = useAppStore.getState().clipperPlayheadSec;
  const currentTimeRef = useRef<number>(initialPlayhead);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(initialPlayhead);
  const [duration, setDuration] = useState(() => Math.max(0, source?.durationSec || 0));
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [videoError, setVideoError] = useState<VideoPlaybackError | null>(null);
  const [videoReloadKey, setVideoReloadKey] = useState(0);

  // Player sizing, fullscreen, magnetic snap, and quick-help modal
  const [isResizingPlayer, setIsResizingPlayer] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [snappedSec, setSnappedSec] = useState<number | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const helpBackdrop = useBackdropDismiss(() => setShowHelp(false));

  // In / Out text fields synced to store markers
  const [inText, setInText] = useState(() => formatSecondsCanonical(Math.round(inSec)));
  const [outText, setOutText] = useState(() => formatSecondsCanonical(Math.round(outSec)));

  const effectiveDuration = duration > 0 ? duration : source?.durationSec || 0;
  const videoSrcUrl = source
    ? source.proxyStreamUrl ||
      source.streamUrl ||
      window.api.toMediaUrl(source.proxyPath || source.filePath)
    : '';

  // Pause & release <video> element file handles cleanly before deleting/replacing temp sources
  const releaseVideoHandle = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    try {
      v.pause();
      v.removeAttribute('src');
      v.load();
    } catch {
      // ignore
    }
    setIsPlaying(false);
  }, []);

  // Auto-pause & persist exact playhead when switching away from the Clipper tab / unmounting
  useEffect(() => {
    return () => {
      const v = videoRef.current;
      const latestPlayhead =
        v && Number.isFinite(v.currentTime) && v.readyState >= 1
          ? v.currentTime
          : currentTimeRef.current;
      if (useAppStore.getState().clipperSource) {
        useAppStore.getState().setClipperPlayheadSec(Math.max(0, latestPlayhead));
      }
      if (v) {
        try {
          v.pause();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  // Sync local view state when source changes (preserving stored In/Out/Playhead on tab-switch remount)
  useEffect(() => {
    setVideoError(null);
    setVideoReloadKey(0);
    setIsPlaying(false);
    setSnappedSec(null);
    previewStopAtRef.current = null;
    if (source) {
      const st = useAppStore.getState();
      const dur = Math.max(0, source.durationSec || 0);
      setDuration(dur);
      const savedPlayhead = Math.max(0, st.clipperPlayheadSec || 0);
      currentTimeRef.current = savedPlayhead;
      setCurrentTime(savedPlayhead);
      const savedIn = Math.max(0, st.clipperInSec || 0);
      const savedOut = st.clipperOutSec > 0 ? st.clipperOutSec : dur;
      setInText(formatSecondsCanonical(Math.round(savedIn)));
      setOutText(formatSecondsCanonical(Math.round(savedOut)));
    } else {
      setIsFullscreen(false);
      setDuration(0);
      currentTimeRef.current = 0;
      setCurrentTime(0);
      setInText('0:00');
      setOutText('0:00');
    }
  }, [source?.filePath]);

  // Clear error state & reload <video> cleanly when preview proxy finishes generating
  useEffect(() => {
    if (source?.proxyStreamUrl || source?.proxyPath) {
      setVideoError(null);
      setVideoReloadKey((k) => k + 1);
    }
  }, [source?.proxyStreamUrl, source?.proxyPath]);

  const seekTo = useCallback(
    (targetSec: number) => {
      const maxDur = effectiveDuration;
      const clamped = Math.max(0, maxDur > 0 ? Math.min(maxDur, targetSec) : targetSec);
      const v = videoRef.current;
      if (v && Number.isFinite(clamped)) {
        v.currentTime = clamped;
      }
      currentTimeRef.current = clamped;
      setCurrentTime(clamped);
      setClipperPlayheadSec(clamped);
    },
    [effectiveDuration, setClipperPlayheadSec]
  );

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || videoError) return;
    previewStopAtRef.current = null;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [videoError]);

  const stepBySeconds = useCallback(
    (delta: number, pauseFirst = false) => {
      const v = videoRef.current;
      if (!v) return;
      if (pauseFirst && !v.paused) v.pause();
      previewStopAtRef.current = null;
      seekTo(v.currentTime + delta);
    },
    [seekTo]
  );

  const setInPoint = useCallback(
    (sec: number) => {
      const maxDur = effectiveDuration;
      const clamped = Math.max(0, Math.min(maxDur, sec));
      setInSec(clamped);
      setInText(formatSecondsCanonical(Math.round(clamped)));
      if (outSec <= clamped && maxDur > clamped) {
        const nextOut = Math.min(maxDur, clamped + Math.min(10, maxDur - clamped));
        setOutSec(nextOut);
        setOutText(formatSecondsCanonical(Math.round(nextOut)));
      }
    },
    [effectiveDuration, outSec]
  );

  const setOutPoint = useCallback(
    (sec: number) => {
      const maxDur = effectiveDuration;
      const clamped = Math.max(0, Math.min(maxDur, sec));
      setOutSec(clamped);
      setOutText(formatSecondsCanonical(Math.round(clamped)));
      if (inSec >= clamped) {
        const nextIn = Math.max(0, clamped - Math.min(10, clamped));
        setInSec(nextIn);
        setInText(formatSecondsCanonical(Math.round(nextIn)));
      }
    },
    [effectiveDuration, inSec]
  );

  const handleAddCurrentClip = useCallback(() => {
    if (!source) return;
    if (outSec <= inSec + 0.05) {
      pushToast('Out time must be greater than In time', 'warn');
      return;
    }
    addClipperClip({
      label: clipLabelInput,
      startSec: Math.round(inSec * 100) / 100,
      endSec: Math.round(outSec * 100) / 100,
    });
    setClipLabelInput('');
  }, [source, inSec, outSec, clipLabelInput, addClipperClip, pushToast]);

  const handlePreviewClip = useCallback(
    (clip: ClipperClipItem) => {
      const v = videoRef.current;
      if (!v || videoError) return;
      previewStopAtRef.current = clip.endSec;
      v.currentTime = clip.startSec;
      currentTimeRef.current = clip.startSec;
      setCurrentTime(clip.startSec);
      setClipperPlayheadSec(clip.startSec);
      setInSec(clip.startSec);
      setOutSec(clip.endSec);
      setInText(formatSecondsCanonical(Math.round(clip.startSec)));
      setOutText(formatSecondsCanonical(Math.round(clip.endSec)));
      v.play().catch(() => {});
    },
    [videoError, setClipperPlayheadSec, setInSec, setOutSec]
  );

  // Escape key closes Quick-Help modal or exits Clipper Fullscreen
  useEffect(() => {
    if (!showHelp && !isFullscreen) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showHelp) {
        e.preventDefault();
        setShowHelp(false);
      } else if (isFullscreen) {
        e.preventDefault();
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [showHelp, isFullscreen]);

  // Keyboard shortcuts (strictly guarded against inputs/textareas/selects + true FPS stepping)
  useEffect(() => {
    if (!source || showHelp) return;
    const frameStep = 1 / (source.fps > 0 ? source.fps : 30);

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        setInPoint(videoRef.current?.currentTime ?? currentTime);
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        setOutPoint(videoRef.current?.currentTime ?? currentTime);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBySeconds(e.shiftKey ? -5 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepBySeconds(e.shiftKey ? 5 : 1);
      } else if (e.key === ',') {
        e.preventDefault();
        stepBySeconds(-frameStep, true);
      } else if (e.key === '.') {
        e.preventDefault();
        stepBySeconds(frameStep, true);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setIsFullscreen((prev) => !prev);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleAddCurrentClip();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    source,
    showHelp,
    currentTime,
    togglePlay,
    setInPoint,
    setOutPoint,
    stepBySeconds,
    handleAddCurrentClip,
  ]);

  // Quick-pick folder presets (matching Remove BG)
  const quickPickOptions = useMemo(() => {
    const projectOpts: Array<{ label: string; path: string }> = [];
    if (activeProject) {
      projectOpts.push({ label: `${activeProject.name} (project root)`, path: activeProject.path });
      for (const sf of subfolders) {
        const sep = activeProject.path.includes('\\') ? '\\' : '/';
        const full = `${activeProject.path}${sep}${sf.name.replace(/\//g, sep)}`;
        projectOpts.push({ label: `${activeProject.name} / ${sf.name}`, path: full });
      }
    }
    const binOpts = bins.map((b) => ({ label: b.name, path: b.path }));
    const knownPaths = new Set([
      ...projectOpts.map((o) => o.path.toLowerCase()),
      ...binOpts.map((o) => o.path.toLowerCase()),
    ]);
    const hasCustom = Boolean(outputDir && !knownPaths.has(outputDir.toLowerCase()));
    return { projectOpts, binOpts, hasCustom };
  }, [activeProject, subfolders, bins, outputDir]);

  // Source actions (always release <video> handle before swapping/clearing temp files)
  const handleBrowseVideo = async () => {
    const chosen = await window.api.selectClipperVideo();
    if (!chosen) return;
    releaseVideoHandle();
    await loadClipperLocalFile(chosen);
  };

  const handleLoadUrlSubmit = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    releaseVideoHandle();
    setUrlInput('');
    await loadClipperUrl(trimmed);
  };

  const handleClearSource = async () => {
    releaseVideoHandle();
    await clearClipperSource();
  };

  const handleSaveFullSource = async () => {
    if (!source) return;
    const resolved = resolveSaveSourceDirectory({
      configuredDir: clipperSaveSourceDir,
      clipperOutputDir: outputDir,
    });
    let dest = resolved.dir;
    if (resolved.source === 'prompt') {
      const picked = await window.api.selectFolder('Choose folder to save full source video');
      if (!picked) return;
      dest = picked;
      setClipperOutputDir(picked);
    }
    await saveClipperFullSource(dest);
  };

  const handleBrowseOutputDir = async () => {
    const chosen = await window.api.selectFolder('Select Clipper output folder');
    if (chosen) {
      setClipperOutputMode('folder');
      setClipperOutputDir(chosen);
    }
  };

  const handleOpenOutputDir = async () => {
    if (!outputDir) return;
    const res = await window.api.openExplorer(outputDir);
    if (!res.ok && res.error) pushLog(res.error, 'error');
  };

  // Flicker-free dropzone handlers
  const handleDropEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setDropHover(true);
  };

  const handleDropOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (!dropHover) setDropHover(true);
  };

  const handleDropLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (
      dragDepthRef.current === 0 ||
      !e.currentTarget.contains(e.relatedTarget as Node | null)
    ) {
      dragDepthRef.current = 0;
      setDropHover(false);
    }
  };

  const handleDropVideo = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDropHover(false);

    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    const firstPath = window.api.getPathForFile(files[0]);
    if (!firstPath) return;
    if (!hasSupportedVideoExt(firstPath)) {
      pushToast('Unsupported file type — drop MP4, MOV, MKV, WEBM, M4V, or AVI', 'warn');
      return;
    }
    releaseVideoHandle();
    await loadClipperLocalFile(firstPath);
  };

  // Player vertical drag-to-resize handle
  const handlePlayerResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isFullscreen) return;
    e.preventDefault();
    const viewportEl = videoViewportRef.current;
    if (!viewportEl) return;
    const startY = e.clientY;
    const startHeight = viewportEl.getBoundingClientRect().height;
    setIsResizingPlayer(true);

    const onMove = (ev: PointerEvent) => {
      const next = Math.max(180, Math.min(760, Math.round(startHeight + (ev.clientY - startY))));
      setCustomPlayerHeight(next);
    };
    const onUp = () => {
      setIsResizingPlayer(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Timeline drag math + Shift-drag magnetic snapping
  const clientXToTime = useCallback(
    (clientX: number): { rawSec: number; trackWidthPx: number } => {
      const el = timelineRef.current;
      if (!el || effectiveDuration <= 0) return { rawSec: 0, trackWidthPx: 0 };
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return { rawSec: 0, trackWidthPx: 0 };
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return { rawSec: ratio * effectiveDuration, trackWidthPx: rect.width };
    },
    [effectiveDuration]
  );

  const resolveDraggedTime = useCallback(
    (
      target: 'playhead' | 'in' | 'out',
      clientX: number,
      shiftKey: boolean
    ): { timeSec: number; snappedToSec: number | null } => {
      const { rawSec, trackWidthPx } = clientXToTime(clientX);
      if (!shiftKey || effectiveDuration <= 0 || trackWidthPx <= 0) {
        return { timeSec: rawSec, snappedToSec: null };
      }

      const clipEdges = clips.flatMap((c) => [c.startSec, c.endSec]);
      let targets: number[];
      if (target === 'in') {
        const maxIn = Math.max(0, outSec - 0.1);
        targets = [0, dragAnchorPlayheadRef.current, outSec, ...clipEdges].filter(
          (v) => v >= 0 && v <= maxIn
        );
      } else if (target === 'out') {
        const minOut = Math.min(effectiveDuration, inSec + 0.1);
        targets = [effectiveDuration, dragAnchorPlayheadRef.current, inSec, ...clipEdges].filter(
          (v) => v >= minOut && v <= effectiveDuration
        );
      } else {
        targets = [0, effectiveDuration, inSec, outSec, ...clipEdges];
      }

      return snapTimelinePosition({
        rawSec,
        durationSec: effectiveDuration,
        trackWidthPx,
        snapTargetsSec: targets,
        thresholdPx: 12,
      });
    },
    [clientXToTime, effectiveDuration, clips, inSec, outSec]
  );

  const handleTimelinePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    explicitTarget?: 'in' | 'out'
  ) => {
    if (effectiveDuration <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    const target = explicitTarget ?? 'playhead';
    dragTargetRef.current = target;
    dragAnchorPlayheadRef.current = videoRef.current?.currentTime ?? currentTime;
    timelineRef.current?.setPointerCapture(e.pointerId);

    const { timeSec, snappedToSec } = resolveDraggedTime(target, e.clientX, e.shiftKey);
    setSnappedSec(snappedToSec);

    if (target === 'in') {
      const capped = Math.min(timeSec, Math.max(0, outSec - 0.1));
      setInSec(capped);
      setInText(formatSecondsCanonical(Math.round(capped)));
      seekTo(capped);
    } else if (target === 'out') {
      const floored = Math.max(timeSec, Math.min(effectiveDuration, inSec + 0.1));
      setOutSec(floored);
      setOutText(formatSecondsCanonical(Math.round(floored)));
      seekTo(floored);
    } else {
      previewStopAtRef.current = null;
      seekTo(timeSec);
    }
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = dragTargetRef.current;
    if (!target || effectiveDuration <= 0) return;
    const { timeSec, snappedToSec } = resolveDraggedTime(target, e.clientX, e.shiftKey);
    setSnappedSec(snappedToSec);

    if (target === 'in') {
      const capped = Math.min(timeSec, Math.max(0, outSec - 0.1));
      setInSec(capped);
      setInText(formatSecondsCanonical(Math.round(capped)));
      seekTo(capped);
    } else if (target === 'out') {
      const floored = Math.max(timeSec, Math.min(effectiveDuration, inSec + 0.1));
      setOutSec(floored);
      setOutText(formatSecondsCanonical(Math.round(floored)));
      seekTo(floored);
    } else {
      seekTo(timeSec);
    }
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragTargetRef.current) return;
    dragTargetRef.current = null;
    setSnappedSec(null);
    if (timelineRef.current?.hasPointerCapture(e.pointerId)) {
      timelineRef.current.releasePointerCapture(e.pointerId);
    }
  };

  const runnableCount = useMemo(
    () =>
      clips.filter(
        (c) => c.status === 'staged' || c.status === 'error' || c.status === 'cancelled'
      ).length,
    [clips]
  );
  const doneCount = useMemo(() => clips.filter((c) => c.status === 'done').length, [clips]);

  const effectiveOutputMode = source?.isTempSource ? 'folder' : outputMode;
  const hasValidOutput = effectiveOutputMode === 'alongside' || Boolean(outputDir.trim());
  const canExport = Boolean(source) && !exporting && !loading && runnableCount > 0 && hasValidOutput;
  const canReexport = Boolean(source) && !exporting && !loading && doneCount > 0 && hasValidOutput;

  const inPct = effectiveDuration > 0 ? (inSec / effectiveDuration) * 100 : 0;
  const outPct = effectiveDuration > 0 ? (outSec / effectiveDuration) * 100 : 100;
  const playheadPct = effectiveDuration > 0 ? (currentTime / effectiveDuration) * 100 : 0;
  const snappedPct =
    snappedSec !== null && effectiveDuration > 0 ? (snappedSec / effectiveDuration) * 100 : null;
  const selectionDuration = Math.max(0, outSec - inSec);
  const autoViewportHeightClass = isDockOpen
    ? 'h-[clamp(180px,34vh,460px)]'
    : 'h-[clamp(220px,52vh,720px)]';

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Top Bar */}
      <header className="h-[52px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Clapperboard size={16} className="text-[#aec6cf] shrink-0" />
          <h2 className="text-[15px] font-semibold text-[#eceef2] m-0">Clipper</h2>
          {source && (
            <span
              title={source.filePath}
              className="px-2 py-0.5 rounded-md bg-[#1a1d21] border border-[#242830] text-[11px] text-[#9aa3af] truncate max-w-[340px]"
            >
              {source.fileName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {source && (
            <>
              <span className="text-[11px] text-[#656e7c] tabular-nums hidden md:inline">
                {source.width > 0 && source.height > 0 ? `${source.width}×${source.height}` : ''}
                {source.fps > 0 ? ` · ${Math.round(source.fps * 100) / 100}fps` : ''}
                {source.videoCodec ? ` · ${source.videoCodec.toUpperCase()}` : ''}
                {effectiveDuration > 0
                  ? ` · ${formatSecondsCanonical(Math.round(effectiveDuration))}`
                  : ''}
              </span>

              {source.isTempSource && (
                <button
                  type="button"
                  className="mm-btn mm-btn-secondary py-1.5 px-2.5 text-[12px]"
                  onClick={handleSaveFullSource}
                  disabled={exporting}
                  title={
                    clipperSaveSourceDir.trim()
                      ? `Save full source video directly into ${clipperSaveSourceDir}`
                      : 'Copy the full downloaded source video into a permanent folder'
                  }
                >
                  <Save size={13} />
                  Save full source
                </button>
              )}

              <button
                type="button"
                className="mm-btn mm-btn-secondary py-1.5 px-2.5 text-[12px]"
                onClick={handleBrowseVideo}
                disabled={exporting || loading}
              >
                <FolderOpen size={13} />
                Open video
              </button>

              <button
                type="button"
                className="mm-icon-btn danger"
                onClick={handleClearSource}
                disabled={exporting}
                title="Close video & clean temp cache"
              >
                <X size={15} />
              </button>
            </>
          )}

          <button
            type="button"
            className="mm-icon-btn"
            onClick={() => setShowHelp(true)}
            title="Clipper guide & shortcuts"
            aria-label="Clipper quick help"
          >
            <HelpCircle size={15} />
          </button>
        </div>
      </header>

      {/* Main Scrollable Workspace */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 flex flex-col gap-4">
        {/* Loading Progress Banner (URL download or preview proxy generation) */}
        {loading && loadProgress && (
          <section className="shrink-0 rounded-xl bg-[#131518] border border-[#aec6cf]/35 p-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[#eceef2]">
                <Loader2 size={15} className="animate-spin text-[#aec6cf]" />
                <span>{loadProgress.message || 'Loading video...'}</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="text-[12px] text-[#aec6cf] tabular-nums">
                  {Math.round(loadProgress.percent)}%
                </span>
                <button
                  type="button"
                  className="mm-btn mm-btn-danger py-1 px-2.5 text-[11.5px]"
                  onClick={() => cancelClipperLoad()}
                >
                  Cancel
                </button>
              </div>
            </div>
            <div className="h-1.5 rounded-full bg-[#242830] overflow-hidden">
              <div
                className="h-full bg-[#aec6cf] transition-all duration-150"
                style={{ width: `${Math.max(4, loadProgress.percent)}%` }}
              />
            </div>
          </section>
        )}

        {/* Empty State: Dual Source Loader (Local File + Load URL) */}
        {!source && !loading && (
          <section className="shrink-0 rounded-xl bg-[#131518] border border-[#242830] p-5 flex flex-col gap-4">
            {/* Flicker-free Video Dropzone */}
            <div
              id="clipperDropZone"
              role="button"
              tabIndex={0}
              onClick={handleBrowseVideo}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleBrowseVideo();
                }
              }}
              onDragEnter={handleDropEnter}
              onDragOver={handleDropOver}
              onDragLeave={handleDropLeave}
              onDrop={handleDropVideo}
              className={`min-h-[168px] rounded-xl border border-dashed px-4 py-8 flex flex-col items-center justify-center text-center gap-2 transition-colors cursor-pointer select-none ${
                dropHover
                  ? 'border-[#aec6cf] bg-[#aec6cf]/10'
                  : 'border-[#343a46] bg-[#101215] hover:border-[#4b5362] hover:bg-[#14171c]'
              }`}
            >
              <div className="pointer-events-none flex flex-col items-center justify-center gap-2">
                <div
                  className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                    dropHover
                      ? 'bg-[#aec6cf]/20 text-[#aec6cf]'
                      : 'bg-[#1a1d21] text-[#9aa3af]'
                  }`}
                >
                  <Upload size={19} />
                </div>
                <div className="text-[13.5px] font-medium text-[#eceef2]">
                  {dropHover
                    ? 'Drop video to open in Clipper'
                    : 'Drop a local video here or click to browse'}
                </div>
                <div className="text-[11.5px] text-[#656e7c]">
                  Supports MP4, MOV, MKV, WEBM, M4V, and AVI
                </div>
              </div>
            </div>

            {/* Divider */}
            <div className="flex items-center gap-3 text-[11px] text-[#656e7c]">
              <div className="flex-1 h-px bg-[#242830]" />
              <span>or load a URL directly into Clipper</span>
              <div className="flex-1 h-px bg-[#242830]" />
            </div>

            {/* Load URL Bar */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleLoadUrlSubmit();
                  }}
                  placeholder="Paste YouTube, X, TikTok, or video URL to download into temp cache and clip..."
                  className="mm-input pr-9 text-[12.5px]"
                />
                <Link2
                  size={14}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#656e7c] pointer-events-none"
                />
              </div>
              <button
                type="button"
                className="mm-btn mm-btn-accent py-2 px-4 text-[12.5px] shrink-0 disabled:opacity-45"
                disabled={!urlInput.trim()}
                onClick={handleLoadUrlSubmit}
              >
                <Download size={13} />
                Load URL
              </button>
            </div>
            <div className="text-[11px] text-[#656e7c]">
              URL videos download raw into an auto-cleaned temp cache (no full-video transcoding) —
              only your marked clips are encoded on export.
            </div>
          </section>
        )}

        {/* Active Video Player + Visual Timeline */}
        {source && (
          <>
            <section
              className={
                isFullscreen
                  ? 'fixed inset-0 z-40 bg-[#0d0e10] flex flex-col overflow-hidden'
                  : 'shrink-0 rounded-xl bg-[#131518] border border-[#242830] overflow-hidden flex flex-col'
              }
            >
              {/* Responsive Video Viewport — auto-scales cleanly, supports drag-resize & fullscreen */}
              <div
                ref={videoViewportRef}
                style={
                  !isFullscreen && customPlayerHeight !== null
                    ? { height: `${customPlayerHeight}px` }
                    : undefined
                }
                className={`relative bg-[#090a0c] flex items-center justify-center overflow-hidden ${
                  isFullscreen
                    ? 'flex-1 min-h-0'
                    : customPlayerHeight === null
                      ? autoViewportHeightClass
                      : 'shrink-0'
                }`}
              >
                {videoSrcUrl && !videoError ? (
                  <video
                    ref={videoRef}
                    key={`${videoSrcUrl}_${videoReloadKey}`}
                    src={videoSrcUrl}
                    preload="metadata"
                    onClick={togglePlay}
                    onLoadedMetadata={(e) => {
                      const vid = e.currentTarget;
                      const d = vid.duration;
                      const st = useAppStore.getState();
                      if (Number.isFinite(d) && d > 0) {
                        setDuration(d);
                        if (st.clipperOutSec <= 0 || st.clipperOutSec > d) {
                          setOutSec(d);
                          setOutText(formatSecondsCanonical(Math.round(d)));
                        }
                        const savedPlayhead = Math.max(0, Math.min(d, st.clipperPlayheadSec || 0));
                        if (savedPlayhead > 0) {
                          vid.currentTime = savedPlayhead;
                          currentTimeRef.current = savedPlayhead;
                          setCurrentTime(savedPlayhead);
                        }
                      }
                      vid.playbackRate = playbackRate;
                      vid.volume = volume;
                      vid.muted = muted;

                      // Audio loaded but no decodable video frames (common with ProRes .mov / HEVC in Chromium)
                      if (vid.videoWidth === 0 && source.width > 0) {
                        const codecLabel = (source.videoCodec || 'unknown').toUpperCase();
                        setVideoError({
                          kind: 'codec',
                          title: `Video track (${codecLabel}) cannot be decoded by Chromium`,
                          detail:
                            'Generate a lightweight 720p preview proxy for smooth scrubbing — exports always cut from the full-quality original.',
                        });
                      }
                    }}
                    onTimeUpdate={(e) => {
                      const ct = e.currentTarget.currentTime;
                      currentTimeRef.current = ct;
                      setCurrentTime(ct);
                      setClipperPlayheadSec(ct);
                      if (
                        previewStopAtRef.current !== null &&
                        ct >= previewStopAtRef.current
                      ) {
                        previewStopAtRef.current = null;
                        e.currentTarget.pause();
                      }
                    }}
                    onPlay={() => setIsPlaying(true)}
                    onPause={(e) => {
                      setIsPlaying(false);
                      const ct = e.currentTarget.currentTime;
                      if (Number.isFinite(ct)) {
                        currentTimeRef.current = ct;
                        setClipperPlayheadSec(ct);
                      }
                    }}
                    onEnded={() => {
                      setIsPlaying(false);
                      previewStopAtRef.current = null;
                    }}
                    onError={(e) => {
                      const mediaErr = e.currentTarget.error;
                      const code = mediaErr?.code ?? 0;
                      const codecLower = (source.videoCodec || '').toLowerCase();
                      const codecLabel = (source.videoCodec || 'unknown').toUpperCase();
                      const codeName =
                        code === MediaError.MEDIA_ERR_ABORTED
                          ? 'MEDIA_ERR_ABORTED'
                          : code === MediaError.MEDIA_ERR_NETWORK
                            ? 'MEDIA_ERR_NETWORK'
                            : code === MediaError.MEDIA_ERR_DECODE
                              ? 'MEDIA_ERR_DECODE'
                              : code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
                                ? 'MEDIA_ERR_SRC_NOT_SUPPORTED'
                                : `CODE_${code}`;

                      const isCodecIssue =
                        !source.proxyPath &&
                        (code === MediaError.MEDIA_ERR_DECODE ||
                          (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED &&
                            (NON_BROWSER_CODECS.has(codecLower) ||
                              source.fileName.toLowerCase().endsWith('.mov') ||
                              source.fileName.toLowerCase().endsWith('.mkv'))));

                      if (isCodecIssue) {
                        setVideoError({
                          kind: 'codec',
                          title: `Preview codec not supported by Chromium (${codecLabel})`,
                          detail:
                            'Type In/Out times below to cut directly from the original file, or generate a lightweight 720p preview proxy strictly for scrubbing.',
                        });
                      } else {
                        setVideoError({
                          kind: 'load',
                          title: `Video preview failed to load (${codeName})`,
                          detail:
                            mediaErr?.message ||
                            'The player could not stream or decode this video. Try reloading the preview or generating a lightweight preview proxy.',
                        });
                      }
                      setIsPlaying(false);
                    }}
                    className="max-h-full max-w-full w-auto h-auto object-contain cursor-pointer select-none"
                  />
                ) : (
                  <div className="p-5 text-center flex flex-col items-center gap-2.5 max-w-[460px]">
                    <div className="w-9 h-9 rounded-lg bg-[#e5c07b]/15 border border-[#e5c07b]/35 text-[#e5c07b] flex items-center justify-center">
                      <Film size={17} />
                    </div>
                    <div className="text-[13px] font-medium text-[#eceef2]">
                      {videoError?.title || 'Video preview unavailable'}
                    </div>
                    <p className="text-[11.5px] text-[#9aa3af] m-0 leading-relaxed">
                      {videoError?.detail ||
                        'You can still type In/Out times below to cut directly from the original file.'}
                    </p>
                    <div className="flex items-center gap-2 mt-0.5">
                      {videoError?.kind === 'load' && (
                        <button
                          type="button"
                          className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px]"
                          onClick={() => {
                            setVideoError(null);
                            setVideoReloadKey((k) => k + 1);
                          }}
                        >
                          Retry preview
                        </button>
                      )}
                      {!source.proxyPath && (
                        <button
                          type="button"
                          className="mm-btn mm-btn-accent py-1.5 px-3.5 text-[12px]"
                          disabled={loading}
                          onClick={() => generateClipperProxy()}
                        >
                          <Wand2 size={13} />
                          Generate preview proxy
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {source.proxyPath && !videoError && (
                  <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-[#0d0e10]/85 border border-[#242830] text-[10.5px] text-[#aec6cf] pointer-events-none">
                    Proxy preview · exports use full original
                  </span>
                )}

                {isFullscreen && (
                  <div
                    className={`absolute top-2.5 left-3 flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#0d0e10]/85 border border-[#242830] text-[11.5px] text-[#eceef2] pointer-events-none max-w-[60%] transition-opacity duration-300 ${
                      isPlaying ? 'opacity-0' : 'opacity-100'
                    }`}
                  >
                    <span className="truncate">{source.fileName}</span>
                    <span className="text-[#656e7c] shrink-0">· Esc or F to exit</span>
                  </div>
                )}
              </div>

              {/* Subtle Drag-to-Resize Handle beneath Video Viewport (hidden in Fullscreen) */}
              {!isFullscreen && (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  title="Drag to resize player height · Double-click to reset"
                  onPointerDown={handlePlayerResizeStart}
                  onDoubleClick={() => setCustomPlayerHeight(null)}
                  className={`h-2 shrink-0 flex items-center justify-center cursor-ns-resize select-none border-t border-[#242830] transition-colors group ${
                    isResizingPlayer
                      ? 'bg-[#aec6cf]/18'
                      : 'bg-[#101215] hover:bg-[#1a1d21]'
                  }`}
                >
                  <div
                    className={`w-10 h-0.5 rounded-full transition-colors ${
                      isResizingPlayer
                        ? 'bg-[#aec6cf]'
                        : 'bg-[#343a46] group-hover:bg-[#656e7c]'
                    }`}
                  />
                </div>
              )}

              {/* Transport & Visual Timeline Area */}
              <div
                className={`p-4 flex flex-col gap-3.5 shrink-0 ${
                  isFullscreen ? 'border-t border-[#242830] bg-[#131518]' : ''
                }`}
              >
                {/* Interactive Scrubbable Timeline Bar */}
                <div className="flex flex-col gap-1.5">
                  <div
                    ref={timelineRef}
                    onPointerDown={(e) => handleTimelinePointerDown(e)}
                    onPointerMove={handleTimelinePointerMove}
                    onPointerUp={handleTimelinePointerUp}
                    onPointerCancel={handleTimelinePointerUp}
                    className="relative h-9 flex items-center cursor-pointer select-none touch-none"
                  >
                    {/* Base Track */}
                    <div className="relative w-full h-2.5 rounded-full bg-[#1a1d21] border border-[#2c313b] overflow-hidden">
                      {/* Previously queued clip ticks */}
                      {effectiveDuration > 0 &&
                        clips.map((c) => {
                          const left = (c.startSec / effectiveDuration) * 100;
                          const width = Math.max(
                            0.5,
                            ((c.endSec - c.startSec) / effectiveDuration) * 100
                          );
                          return (
                            <div
                              key={c.id}
                              style={{ left: `${left}%`, width: `${width}%` }}
                              className="absolute top-0 bottom-0 bg-[#6ec498]/35 pointer-events-none"
                            />
                          );
                        })}

                      {/* Active In -> Out Selection Range */}
                      <div
                        style={{
                          left: `${Math.max(0, Math.min(100, inPct))}%`,
                          width: `${Math.max(0.4, Math.min(100, outPct - inPct))}%`,
                        }}
                        className="absolute top-0 bottom-0 bg-[#aec6cf]/45 border-y border-[#aec6cf]/75 pointer-events-none"
                      />
                    </div>

                    {/* Magnetic Snap Highlight Line (shown while Shift-dragging onto a target) */}
                    {snappedPct !== null && (
                      <div
                        style={{ left: `${Math.max(0, Math.min(100, snappedPct))}%` }}
                        className="absolute top-0 bottom-0 w-0.5 -translate-x-1/2 bg-[#e5c07b] shadow-[0_0_8px_rgba(229,192,123,0.9)] pointer-events-none"
                      />
                    )}

                    {/* In Handle */}
                    <div
                      onPointerDown={(e) => handleTimelinePointerDown(e, 'in')}
                      style={{ left: `${Math.max(0, Math.min(100, inPct))}%` }}
                      title={`In: ${formatPreciseTime(inSec)} (drag, Shift+drag to snap, or press I)`}
                      className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-6 rounded-sm border border-[#0d0e10] shadow-md cursor-ew-resize flex items-center justify-center transition-colors ${
                        snappedSec !== null && dragTargetRef.current === 'in'
                          ? 'bg-[#e5c07b]'
                          : 'bg-[#aec6cf] hover:bg-[#c8dce4]'
                      }`}
                    >
                      <span className="w-0.5 h-3 bg-[#0d0e10]/70 rounded-full" />
                    </div>

                    {/* Out Handle */}
                    <div
                      onPointerDown={(e) => handleTimelinePointerDown(e, 'out')}
                      style={{ left: `${Math.max(0, Math.min(100, outPct))}%` }}
                      title={`Out: ${formatPreciseTime(outSec)} (drag, Shift+drag to snap, or press O)`}
                      className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-6 rounded-sm border border-[#0d0e10] shadow-md cursor-ew-resize flex items-center justify-center transition-colors ${
                        snappedSec !== null && dragTargetRef.current === 'out'
                          ? 'bg-[#e5c07b]'
                          : 'bg-[#aec6cf] hover:bg-[#c8dce4]'
                      }`}
                    >
                      <span className="w-0.5 h-3 bg-[#0d0e10]/70 rounded-full" />
                    </div>

                    {/* Playhead */}
                    <div
                      style={{ left: `${Math.max(0, Math.min(100, playheadPct))}%` }}
                      className={`absolute top-0.5 bottom-0.5 w-0.5 -translate-x-1/2 shadow-[0_0_6px_rgba(0,0,0,0.9)] pointer-events-none ${
                        snappedSec !== null && dragTargetRef.current === 'playhead'
                          ? 'bg-[#e5c07b]'
                          : 'bg-[#eceef2]'
                      }`}
                    >
                      <div
                        className={`absolute -top-1 left-1/2 -translate-x-1/2 w-2.5 h-2.5 rotate-45 rounded-[1px] ${
                          snappedSec !== null && dragTargetRef.current === 'playhead'
                            ? 'bg-[#e5c07b]'
                            : 'bg-[#eceef2]'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Transport Controls Row */}
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        className="mm-btn mm-btn-secondary py-1 px-2.5 text-[12px]"
                        onClick={togglePlay}
                        disabled={Boolean(videoError)}
                        title="Play / Pause (Space)"
                      >
                        {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                        {isPlaying ? 'Pause' : 'Play'}
                      </button>

                      <div className="inline-flex items-center rounded-md bg-[#101215] border border-[#242830] p-0.5 gap-0.5">
                        <button
                          type="button"
                          className="px-2 py-0.5 rounded text-[11.5px] font-medium text-[#9aa3af] hover:bg-[#1a1d21] hover:text-[#eceef2] border-none bg-transparent cursor-pointer tabular-nums transition-colors"
                          onClick={(e) => stepBySeconds(e.shiftKey ? -5 : -1)}
                          title="Back 1s (←) · Hold Shift for -5s"
                        >
                          -1s
                        </button>
                        <button
                          type="button"
                          className="px-2 py-0.5 rounded text-[11.5px] font-medium text-[#9aa3af] hover:bg-[#1a1d21] hover:text-[#eceef2] border-none bg-transparent cursor-pointer tabular-nums transition-colors"
                          onClick={() =>
                            stepBySeconds(-1 / (source.fps > 0 ? source.fps : 30), true)
                          }
                          title="Previous frame (,)"
                        >
                          « 1f
                        </button>
                        <button
                          type="button"
                          className="px-2 py-0.5 rounded text-[11.5px] font-medium text-[#9aa3af] hover:bg-[#1a1d21] hover:text-[#eceef2] border-none bg-transparent cursor-pointer tabular-nums transition-colors"
                          onClick={() =>
                            stepBySeconds(1 / (source.fps > 0 ? source.fps : 30), true)
                          }
                          title="Next frame (.)"
                        >
                          1f »
                        </button>
                        <button
                          type="button"
                          className="px-2 py-0.5 rounded text-[11.5px] font-medium text-[#9aa3af] hover:bg-[#1a1d21] hover:text-[#eceef2] border-none bg-transparent cursor-pointer tabular-nums transition-colors"
                          onClick={(e) => stepBySeconds(e.shiftKey ? 5 : 1)}
                          title="Forward 1s (→) · Hold Shift for +5s"
                        >
                          +1s
                        </button>
                      </div>

                      <span className="ml-1 text-[12px] font-mono text-[#eceef2] tabular-nums">
                        {formatPreciseTime(currentTime)}
                        <span className="text-[#656e7c]">
                          {' '}
                          / {formatPreciseTime(effectiveDuration)}
                        </span>
                      </span>

                      {snappedSec !== null && (
                        <span className="px-1.5 py-0.5 rounded bg-[#e5c07b]/15 border border-[#e5c07b]/35 text-[10.5px] font-medium text-[#e5c07b] tabular-nums">
                          Snapped · {formatPreciseTime(snappedSec)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5">
                      {/* Speed Pills */}
                      <div className="inline-flex rounded-md bg-[#101215] border border-[#242830] p-0.5">
                        {PLAYBACK_RATES.map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => {
                              setPlaybackRate(rate);
                              if (videoRef.current) videoRef.current.playbackRate = rate;
                            }}
                            className={`px-2 py-0.5 rounded text-[11px] font-medium border-none cursor-pointer tabular-nums transition-colors ${
                              playbackRate === rate
                                ? 'bg-[#aec6cf]/18 text-[#aec6cf]'
                                : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
                            }`}
                          >
                            {rate}×
                          </button>
                        ))}
                      </div>

                      {/* Volume */}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="mm-icon-btn w-7 h-7"
                          onClick={() => {
                            const next = !muted;
                            setMuted(next);
                            if (videoRef.current) videoRef.current.muted = next;
                          }}
                          title={muted ? 'Unmute' : 'Mute'}
                        >
                          {muted || volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={muted ? 0 : volume}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setVolume(val);
                            setMuted(val === 0);
                            if (videoRef.current) {
                              videoRef.current.volume = val;
                              videoRef.current.muted = val === 0;
                            }
                          }}
                          className="mm-range w-[64px]"
                          aria-label="Playback volume"
                        />
                      </div>

                      {/* Fullscreen Toggle */}
                      <button
                        type="button"
                        className="mm-icon-btn w-7 h-7"
                        onClick={() => setIsFullscreen((prev) => !prev)}
                        title={isFullscreen ? 'Exit fullscreen (F or Esc)' : 'Theater fullscreen (F)'}
                        aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                      >
                        {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Mark Clip Bar (In / Out / Label / Add Clip) */}
                <div className="pt-3 border-t border-[#242830] flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    className="mm-btn mm-btn-secondary py-1.5 px-2.5 text-[12px]"
                    onClick={() => setInPoint(videoRef.current?.currentTime ?? currentTime)}
                    title="Set In point to current playhead (I)"
                  >
                    Set In
                  </button>
                  <input
                    type="text"
                    maxLength={8}
                    value={inText}
                    onChange={(e) => setInText(formatClipTimeInput(e.target.value))}
                    onBlur={() => {
                      const sec = parseFlexibleTimeToSeconds(inText);
                      if (sec !== null) setInPoint(sec);
                      else setInText(formatSecondsCanonical(Math.round(inSec)));
                    }}
                    aria-label="Clip In time"
                    className="mm-input w-[72px] py-1.5 px-2 text-[12px] tabular-nums text-center"
                  />

                  <span className="text-[11px] text-[#656e7c]">to</span>

                  <input
                    type="text"
                    maxLength={8}
                    value={outText}
                    onChange={(e) => setOutText(formatClipTimeInput(e.target.value))}
                    onBlur={() => {
                      const sec = parseFlexibleTimeToSeconds(outText);
                      if (sec !== null) setOutPoint(sec);
                      else setOutText(formatSecondsCanonical(Math.round(outSec)));
                    }}
                    aria-label="Clip Out time"
                    className="mm-input w-[72px] py-1.5 px-2 text-[12px] tabular-nums text-center"
                  />
                  <button
                    type="button"
                    className="mm-btn mm-btn-secondary py-1.5 px-2.5 text-[12px]"
                    onClick={() => setOutPoint(videoRef.current?.currentTime ?? currentTime)}
                    title="Set Out point to current playhead (O)"
                  >
                    Set Out
                  </button>

                  <span className="text-[11.5px] text-[#9aa3af] tabular-nums px-1">
                    ({formatPreciseTime(selectionDuration)}s)
                  </span>

                  <input
                    type="text"
                    value={clipLabelInput}
                    onChange={(e) => setClipLabelInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCurrentClip();
                      }
                    }}
                    placeholder="Optional clip name (e.g., dance break)"
                    className="mm-input flex-1 min-w-[160px] py-1.5 text-[12px]"
                  />

                  <button
                    type="button"
                    className="mm-btn mm-btn-accent py-1.5 px-3.5 text-[12px] shrink-0"
                    onClick={handleAddCurrentClip}
                    title="Queue this clip (Enter)"
                  >
                    <Plus size={13} />
                    Add clip
                  </button>
                </div>

                <div className="text-[11px] text-[#656e7c]">
                  Shortcuts: <code>Space</code> Play/Pause · <code>I</code> / <code>O</code> Set
                  In/Out · <code>←</code>/<code>→</code> ±1s (<code>Shift</code> ±5s) ·{' '}
                  <code>,</code>/<code>.</code> Frame step · <code>F</code> Fullscreen ·{' '}
                  <code>Shift+drag</code> Snap · <code>Enter</code> Add clip
                </div>
              </div>
            </section>

            {/* Output Destination & Export Format Card */}
            <section className="shrink-0 rounded-xl bg-[#131518] border border-[#242830] p-4 flex flex-col gap-3.5">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Left: Export Mode */}
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12.5px] font-semibold text-[#eceef2]">Export mode</label>
                  <select
                    className="mm-select w-full py-1.5 text-[12px]"
                    value={exportMode}
                    disabled={exporting}
                    onChange={(e) => setClipperExportMode(e.target.value as ClipperExportMode)}
                  >
                    <option value="clean_h264">Clean H.264 (.mp4) — recommended</option>
                    <option value="prores_422_lt">ProRes 422 LT (.mov)</option>
                    <option value="stream_copy">Lossless Copy (instant, no re-encode)</option>
                    <option value="audio_mp3">Audio only (.mp3)</option>
                  </select>
                  <div className="text-[11.5px] text-[#656e7c] leading-snug">
                    {EXPORT_MODE_HINTS[exportMode]}
                  </div>
                </div>

                {/* Right: Output Destination */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[12.5px] font-semibold text-[#eceef2]">
                      Output destination
                    </span>
                    {!source.isTempSource && (
                      <div className="inline-flex rounded-md bg-[#101215] border border-[#242830] p-0.5">
                        <button
                          type="button"
                          onClick={() => setClipperOutputMode('alongside')}
                          className={`px-2.5 py-1 rounded text-[11.5px] font-medium border-none cursor-pointer transition-colors ${
                            outputMode === 'alongside'
                              ? 'bg-[#aec6cf]/18 text-[#eceef2]'
                              : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
                          }`}
                        >
                          Alongside source
                        </button>
                        <button
                          type="button"
                          onClick={() => setClipperOutputMode('folder')}
                          className={`px-2.5 py-1 rounded text-[11.5px] font-medium border-none cursor-pointer transition-colors ${
                            outputMode === 'folder'
                              ? 'bg-[#aec6cf]/18 text-[#eceef2]'
                              : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
                          }`}
                        >
                          Choose folder
                        </button>
                      </div>
                    )}
                  </div>

                  {effectiveOutputMode === 'folder' ? (
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        className="mm-select flex-1 min-w-[180px] py-1.5 text-[12px]"
                        value={outputDir}
                        disabled={exporting}
                        onChange={(e) => setClipperOutputDir(e.target.value)}
                        aria-label="Quick pick Clipper output folder"
                      >
                        <option value="">Select project folder, Global bin, or browse...</option>
                        {quickPickOptions.hasCustom && (
                          <option value={outputDir}>Custom: {outputDir}</option>
                        )}
                        {quickPickOptions.projectOpts.length > 0 && (
                          <optgroup label="Active project">
                            {quickPickOptions.projectOpts.map((opt) => (
                              <option key={opt.path} value={opt.path}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {quickPickOptions.binOpts.length > 0 && (
                          <optgroup label="Global bins">
                            {quickPickOptions.binOpts.map((opt) => (
                              <option key={opt.path} value={opt.path}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      <button
                        type="button"
                        className="mm-btn mm-btn-secondary py-1.5 px-2.5 text-[12px]"
                        disabled={exporting}
                        onClick={handleBrowseOutputDir}
                      >
                        <FolderOpen size={13} />
                        Browse
                      </button>
                      <button
                        type="button"
                        className="mm-btn mm-btn-secondary py-1.5 px-2.5 text-[12px]"
                        disabled={!outputDir}
                        onClick={handleOpenOutputDir}
                      >
                        Open
                      </button>
                    </div>
                  ) : (
                    <div className="text-[11.5px] text-[#656e7c]">
                      Clips will be saved next to the source video with collision-safe filenames.
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Clip Queue & Batch Export */}
            <section className="shrink-0 rounded-xl bg-[#131518] border border-[#242830] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 text-[12.5px] text-[#9aa3af]">
                  <Scissors size={14} className="text-[#aec6cf]" />
                  <span className="font-semibold text-[#eceef2]">Clip queue</span>
                  <span className="tabular-nums text-[#656e7c]">
                    {clips.length} {clips.length === 1 ? 'clip' : 'clips'}
                    {doneCount > 0 ? ` · ${doneCount} exported` : ''}
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {doneCount > 0 && !exporting && (
                    <button
                      type="button"
                      className="mm-btn mm-btn-ghost py-1.5 px-2.5 text-[12px]"
                      onClick={() => clearClipperClips(true)}
                    >
                      Clear exported
                    </button>
                  )}
                  {runnableCount > 0 && doneCount > 0 && !exporting && (
                    <button
                      type="button"
                      className="mm-btn mm-btn-secondary py-1.5 px-2.5 text-[12px] disabled:opacity-45 disabled:cursor-not-allowed"
                      disabled={!canReexport}
                      onClick={() => runClipperExport({ includeDone: true })}
                      title="Re-export every clip in the queue using the current Export mode & destination"
                    >
                      <RotateCw size={12} />
                      Re-export all
                    </button>
                  )}
                  {clips.length > 0 && !exporting && (
                    <button
                      type="button"
                      className="mm-btn mm-btn-ghost py-1.5 px-2.5 text-[12px]"
                      onClick={() => clearClipperClips(false)}
                    >
                      Clear all
                    </button>
                  )}
                  {exporting ? (
                    <button
                      type="button"
                      className="mm-btn mm-btn-danger py-1.5 px-3.5 text-[12px]"
                      onClick={() => cancelClipperExport()}
                    >
                      <Square size={12} />
                      Cancel export
                    </button>
                  ) : runnableCount === 0 && doneCount > 0 ? (
                    <button
                      type="button"
                      className="mm-btn mm-btn-accent py-1.5 px-4 text-[12.5px] disabled:opacity-45 disabled:cursor-not-allowed"
                      disabled={!canReexport}
                      onClick={() => runClipperExport({ includeDone: true })}
                    >
                      <RotateCw size={13} />
                      Re-export all ({clips.length})
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="mm-btn mm-btn-accent py-1.5 px-4 text-[12.5px] disabled:opacity-45 disabled:cursor-not-allowed"
                      disabled={!canExport}
                      onClick={() => runClipperExport()}
                    >
                      <Scissors size={13} />
                      {runnableCount > 1 ? `Export all (${runnableCount} clips)` : 'Export clip'}
                    </button>
                  )}
                </div>
              </div>

              {clips.length === 0 ? (
                <div className="py-6 text-center text-[12px] text-[#656e7c]">
                  Scrub the video, press <code>I</code> and <code>O</code> to mark a range, then
                  click <strong>Add clip</strong> (or press <code>Enter</code>).
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {clips.map((clip, idx) => (
                    <ClipQueueRow
                      key={clip.id}
                      index={idx}
                      clip={clip}
                      disabled={exporting}
                      canReexport={canReexport}
                      onPreview={() => handlePreviewClip(clip)}
                      onRename={(label) => updateClipperClip(clip.id, { label })}
                      onReexport={() => runClipperExport({ clipIds: [clip.id] })}
                      onReveal={() => clip.outputPath && window.api.revealFile(clip.outputPath)}
                      onRemove={() => removeClipperClip(clip.id)}
                    />
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Clipper Quick-Help Modal */}
      {showHelp && (
        <div className="mm-backdrop z-50" {...helpBackdrop}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[540px] max-w-[92vw] max-h-[85vh] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-[#242830] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <HelpCircle size={16} className="text-[#aec6cf]" />
                <h3 className="text-[15px] font-semibold text-[#eceef2] m-0">
                  Clipper quick guide
                </h3>
              </div>
              <button
                type="button"
                className="mm-icon-btn"
                onClick={() => setShowHelp(false)}
                title="Close guide"
              >
                <X size={15} />
              </button>
            </div>

            <div className="px-6 py-4 overflow-y-auto text-[12.5px] text-[#9aa3af] leading-relaxed flex flex-col gap-4">
              <div>
                <div className="text-[12px] font-semibold text-[#eceef2] mb-1">
                  How to use Clipper
                </div>
                <ol className="m-0 pl-4 flex flex-col gap-1">
                  <li>
                    Drop a local video file or paste a link into <strong>Load URL</strong>.
                  </li>
                  <li>
                    Scrub the timeline and mark your range with <code>I</code> (In) and{' '}
                    <code>O</code> (Out), then press <code>Enter</code> or click{' '}
                    <strong>Add clip</strong> to queue as many segments as you need.
                  </li>
                  <li>
                    Pick your <strong>Export mode</strong> and <strong>Output destination</strong>,
                    then click <strong>Export</strong>. Already-exported clips can be re-exported at
                    any time in a different format or folder.
                  </li>
                </ol>
              </div>

              <div>
                <div className="text-[12px] font-semibold text-[#eceef2] mb-1.5">
                  Keyboard &amp; timeline shortcuts
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
                  <div>
                    <code>Space</code> — Play / pause
                  </div>
                  <div>
                    <code>I</code> / <code>O</code> — Set In / Out point
                  </div>
                  <div>
                    <code>←</code> / <code>→</code> — Step ±1 second
                  </div>
                  <div>
                    <code>Shift + ←</code> / <code>→</code> — Step ±5 seconds
                  </div>
                  <div>
                    <code>,</code> / <code>.</code> — Step ±1 frame
                  </div>
                  <div>
                    <code>F</code> — Toggle theater fullscreen
                  </div>
                  <div>
                    <code>Enter</code> — Add marked clip to queue
                  </div>
                  <div>
                    <code>Shift + drag</code> — Snap to In/Out &amp; queued clips
                  </div>
                </div>
              </div>

              <div>
                <div className="text-[12px] font-semibold text-[#eceef2] mb-1">
                  Export modes explained
                </div>
                <ul className="m-0 pl-4 flex flex-col gap-1">
                  <li>
                    <strong className="text-[#eceef2]">Clean H.264 (.mp4):</strong> Frame-accurate
                    cut starting on a clean I-frame (zero macroblocking). Uses NVIDIA NVENC when
                    enabled in Settings.
                  </li>
                  <li>
                    <strong className="text-[#eceef2]">ProRes 422 LT (.mov):</strong> Program-ready
                    10-bit 4:2:2 editing intermediate — larger files, silky timeline scrubbing.
                  </li>
                  <li>
                    <strong className="text-[#eceef2]">Lossless Copy:</strong> Instant raw stream
                    copy (&lt;1s, no re-encode). Snaps to nearest keyframe and keeps the source
                    codec (e.g., AV1 won&rsquo;t open in many editing programs).
                  </li>
                  <li>
                    <strong className="text-[#eceef2]">Audio only (.mp3):</strong> Extracts just
                    the audio track for each queued clip.
                  </li>
                </ul>
              </div>

              <div className="rounded-lg bg-[#101215] border border-[#242830] px-3.5 py-2.5 text-[12px]">
                <strong className="text-[#eceef2]">Download &amp; folder settings:</strong>{' '}
                <strong>Load URL</strong> downloads the raw full-quality source (e.g. max/4K based
                on your <strong>Settings → Downloads</strong> quality preset, skipping slow upfront
                transcoding so only your short clips are encoded). Both the{' '}
                <strong>Save full source</strong> folder and{' '}
                <strong>Clipper cache &amp; proxy</strong> folder can be customized under{' '}
                <strong>Settings → General</strong>.
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-[#242830] flex justify-end shrink-0">
              <button
                type="button"
                className="mm-btn mm-btn-accent px-5"
                onClick={() => setShowHelp(false)}
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface ClipQueueRowProps {
  index: number;
  clip: ClipperClipItem;
  disabled: boolean;
  canReexport: boolean;
  onPreview: () => void;
  onRename: (label: string) => void;
  onReexport: () => void;
  onReveal: () => void;
  onRemove: () => void;
}

const ClipQueueRow: React.FC<ClipQueueRowProps> = ({
  index,
  clip,
  disabled,
  canReexport,
  onPreview,
  onRename,
  onReexport,
  onReveal,
  onRemove,
}) => {
  const dur = Math.max(0, clip.endSec - clip.startSec);

  return (
    <div className="rounded-lg bg-[#101215] border border-[#242830] px-3 py-2 flex items-center gap-3">
      <button
        type="button"
        className="mm-icon-btn w-7 h-7 text-[#aec6cf] shrink-0"
        onClick={onPreview}
        title="Jump to clip and preview segment"
      >
        <Play size={13} />
      </button>

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-mono text-[#656e7c] shrink-0">#{index + 1}</span>
          <input
            type="text"
            value={clip.label}
            disabled={disabled || clip.status === 'exporting'}
            onChange={(e) => onRename(e.target.value)}
            placeholder={`Clip ${index + 1} (auto-named with timestamps)`}
            className="bg-transparent border-none text-[12.5px] font-medium text-[#eceef2] placeholder:text-[#656e7c] outline-none flex-1 min-w-0"
          />
          <span className="text-[11.5px] font-mono text-[#aec6cf] tabular-nums shrink-0">
            {formatPreciseTime(clip.startSec)} – {formatPreciseTime(clip.endSec)}
          </span>
          <span className="text-[11px] text-[#656e7c] tabular-nums shrink-0">
            ({formatPreciseTime(dur)}s)
          </span>
        </div>

        {clip.status === 'exporting' && (
          <div className="flex items-center gap-2">
            <div className="flex-1 h-1.5 rounded-full bg-[#242830] overflow-hidden">
              <div
                className="h-full bg-[#aec6cf] transition-all duration-150"
                style={{ width: `${Math.max(5, clip.progress)}%` }}
              />
            </div>
            <span className="text-[11px] text-[#aec6cf] tabular-nums shrink-0">
              {clip.progress}%
            </span>
          </div>
        )}

        {clip.status === 'error' && clip.error && (
          <div className="text-[11px] text-[#e06c75] truncate flex items-center gap-1">
            <AlertCircle size={11} className="shrink-0" />
            <span className="truncate">{clip.error}</span>
          </div>
        )}

        {clip.outputPath && (
          <div className="text-[11px] font-mono text-[#656e7c] truncate">
            {clip.outputPath}
            {clip.sizeBytes ? ` · ${formatBytes(clip.sizeBytes)}` : ''}
          </div>
        )}
      </div>

      {/* Status + Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {clip.status === 'staged' && (
          <span className="px-2 py-0.5 rounded bg-[#1a1d21] border border-[#242830] text-[11px] text-[#9aa3af]">
            Ready
          </span>
        )}
        {clip.status === 'queued' && (
          <span className="px-2 py-0.5 rounded bg-[#1a1d21] border border-[#242830] text-[11px] text-[#9aa3af]">
            Queued
          </span>
        )}
        {clip.status === 'exporting' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#aec6cf]/15 border border-[#aec6cf]/35 text-[11px] text-[#aec6cf]">
            <Loader2 size={11} className="animate-spin" />
            Exporting
          </span>
        )}
        {clip.status === 'done' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#6ec498]/12 border border-[#6ec498]/35 text-[11px] text-[#6ec498]">
            <CheckCircle2 size={11} />
            Done
          </span>
        )}
        {clip.status === 'cancelled' && (
          <span className="px-2 py-0.5 rounded bg-[#e5c07b]/12 border border-[#e5c07b]/35 text-[11px] text-[#e5c07b]">
            Cancelled
          </span>
        )}
        {clip.status === 'error' && (
          <span className="px-2 py-0.5 rounded bg-[#e06c75]/15 border border-[#e06c75]/35 text-[11px] text-[#e06c75]">
            Failed
          </span>
        )}

        {clip.status === 'done' && (
          <button
            type="button"
            className="mm-icon-btn disabled:opacity-40 disabled:cursor-not-allowed"
            title="Re-export clip"
            disabled={!canReexport}
            onClick={onReexport}
          >
            <RotateCw size={13} />
          </button>
        )}

        {clip.status === 'done' && clip.outputPath && (
          <button
            type="button"
            className="mm-icon-btn"
            title="Reveal exported clip in File Explorer"
            onClick={onReveal}
          >
            <FolderOpen size={14} />
          </button>
        )}

        {clip.status !== 'exporting' && (
          <button
            type="button"
            className="mm-icon-btn danger"
            title="Remove clip"
            onClick={onRemove}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
    </div>
  );
};
