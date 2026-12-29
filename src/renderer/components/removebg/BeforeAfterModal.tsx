import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Eraser,
  FolderOpen,
  Loader2,
  Maximize,
  MoveHorizontal,
  Paintbrush,
  Redo2,
  RotateCcw,
  Save,
  SquareDashedMousePointer,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  clampCropRect,
  computeTransparentTrimBounds,
  type CropRect,
} from '../../../shared/cutout-math';
import { useAppStore, type RemoveBgJobItem } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

interface BeforeAfterModalProps {
  job: RemoveBgJobItem | null;
  onClose: () => void;
}

type ModalMode = 'compare' | 'edit';
type EditorTool = 'restore' | 'erase' | 'crop';
type CropDragMode = 'new' | 'move' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

interface HistorySnapshot {
  imageData: ImageData;
  offsetX: number;
  offsetY: number;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const MAX_HISTORY = 25;
const HANDLE_HIT_PX = 14;
const MAX_SLICE_CACHE_ENTRIES = 24;

// Module-level cache of cropped Original blob URLs keyed by `${inputPath}|${x},${y},${w},${h}`
// so reopening a cropped cutout in Compare mode is instant with zero misaligned flash.
const slicedOriginalCache = new Map<string, string>();

function makeSliceCacheKey(inputPath: string, rect: CropRect): string {
  return `${inputPath}|${rect.x},${rect.y},${rect.width},${rect.height}`;
}

function putSliceCache(key: string, blobUrl: string): void {
  const existing = slicedOriginalCache.get(key);
  if (existing && existing !== blobUrl) {
    URL.revokeObjectURL(existing);
  }
  slicedOriginalCache.set(key, blobUrl);
  while (slicedOriginalCache.size > MAX_SLICE_CACHE_ENTRIES) {
    const oldestKey = slicedOriginalCache.keys().next().value;
    if (!oldestKey) break;
    const oldUrl = slicedOriginalCache.get(oldestKey);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    slicedOriginalCache.delete(oldestKey);
  }
}

function loadCrossOriginImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for editing.'));
    img.src = url;
  });
}

async function decodeImageUrl(url: string): Promise<void> {
  const img = new Image();
  img.src = url;
  await new Promise<void>((resolve, reject) => {
    if (img.complete && img.naturalWidth > 0) {
      resolve();
      return;
    }
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Image failed to load.'));
  });
  if (typeof img.decode === 'function') {
    await img.decode().catch(() => {});
  }
}

async function renderCroppedOriginalToBlobUrl(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  cropRect: CropRect
): Promise<string | null> {
  const rect = clampCropRect(cropRect, sourceWidth, sourceHeight);
  if (rect.x === 0 && rect.y === 0 && rect.width === sourceWidth && rect.height === sourceHeight) {
    return null;
  }
  const c = document.createElement('canvas');
  c.width = rect.width;
  c.height = rect.height;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(
    source,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    0,
    0,
    rect.width,
    rect.height
  );
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob((b) => resolve(b), 'image/png'));
  if (!blob) return null;
  return URL.createObjectURL(blob);
}

function cropDragModeToCursor(mode: CropDragMode | null): string {
  switch (mode) {
    case 'nw':
    case 'se':
      return 'cursor-nwse-resize';
    case 'ne':
    case 'sw':
      return 'cursor-nesw-resize';
    case 'n':
    case 's':
      return 'cursor-ns-resize';
    case 'e':
    case 'w':
      return 'cursor-ew-resize';
    case 'move':
      return 'cursor-move';
    default:
      return 'cursor-crosshair';
  }
}

function hitTestCropRect(
  px: number,
  py: number,
  rect: CropRect,
  tolCanvasPx: number
): CropDragMode | null {
  const left = rect.x;
  const right = rect.x + rect.width;
  const top = rect.y;
  const bottom = rect.y + rect.height;

  const nearLeft = Math.abs(px - left) <= tolCanvasPx;
  const nearRight = Math.abs(px - right) <= tolCanvasPx;
  const nearTop = Math.abs(py - top) <= tolCanvasPx;
  const nearBottom = Math.abs(py - bottom) <= tolCanvasPx;

  const withinX = px >= left - tolCanvasPx && px <= right + tolCanvasPx;
  const withinY = py >= top - tolCanvasPx && py <= bottom + tolCanvasPx;

  // Corners first
  if (nearLeft && nearTop) return 'nw';
  if (nearRight && nearTop) return 'ne';
  if (nearLeft && nearBottom) return 'sw';
  if (nearRight && nearBottom) return 'se';

  // Edges next
  if (nearTop && withinX) return 'n';
  if (nearBottom && withinX) return 's';
  if (nearLeft && withinY) return 'w';
  if (nearRight && withinY) return 'e';

  // Inside box -> move
  if (px > left && px < right && py > top && py < bottom) {
    return 'move';
  }

  return null;
}

export const BeforeAfterModal: React.FC<BeforeAfterModalProps> = ({ job, onClose }) => {
  const pushToast = useAppStore((s) => s.pushToast);
  const markRemoveBgJobEdited = useAppStore((s) => s.markRemoveBgJobEdited);
  const backdropDismiss = useBackdropDismiss(onClose);

  const [mode, setMode] = useState<ModalMode>('compare');
  const [split, setSplit] = useState(50);

  // Shared Zoom & Pan state (100% - 800%)
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [isPanning, setIsPanning] = useState(false);

  // Editor state
  const [tool, setTool] = useState<EditorTool>('restore');
  const [brushSize, setBrushSize] = useState(40);
  const [softness, setSoftness] = useState(35);
  const [editorReady, setEditorReady] = useState(false);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [historyMeta, setHistoryMeta] = useState({ index: -1, length: 0 });
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Active crop selection inside Edit mode
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [redrawCropMode, setRedrawCropMode] = useState(false);
  const [cropHoverMode, setCropHoverMode] = useState<CropDragMode | null>(null);

  // Cumulative crop rect (in full original-image coordinates) + aligned Compare URLs
  const [appliedCropRect, setAppliedCropRect] = useState<CropRect | null>(null);
  const [croppedOriginalState, setCroppedOriginalState] = useState<{
    key: string;
    url: string;
  } | null>(null);
  const [liveCutoutPreviewUrl, setLiveCutoutPreviewUrl] = useState<string | null>(null);
  const [decodedComparePair, setDecodedComparePair] = useState<{
    origSrc: string;
    cutSrc: string;
  } | null>(null);

  // Brush cursor overlay state (in viewport coordinates)
  const [cursorPos, setCursorPos] = useState<{
    x: number;
    y: number;
    diameterPx: number;
    visible: boolean;
  }>({ x: 0, y: 0, diameterPx: 24, visible: false });

  // Refs
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const compareStageRef = useRef<HTMLDivElement | null>(null);
  const editCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stampCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origFullDimsRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const initialSnapshotRef = useRef<HistorySnapshot | null>(null);
  const historyRef = useRef<HistorySnapshot[]>([]);
  const historyIdxRef = useRef(-1);
  const offsetRef = useRef({ x: 0, y: 0 });

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  zoomRef.current = zoom;
  panRef.current = pan;

  const panOriginRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(
    null
  );
  const draggingSplitRef = useRef(false);
  const paintingRef = useRef<{ lastX: number; lastY: number } | null>(null);
  const cropInteractionRef = useRef<{
    dragMode: CropDragMode;
    startX: number;
    startY: number;
    originRect: CropRect;
  } | null>(null);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const computeEffectiveCropRect = useCallback(
    (offsetX: number, offsetY: number, width: number, height: number): CropRect | null => {
      const full = origFullDimsRef.current;
      if (
        full.width > 0 &&
        full.height > 0 &&
        offsetX === 0 &&
        offsetY === 0 &&
        width === full.width &&
        height === full.height
      ) {
        return null;
      }
      if (width <= 0 || height <= 0) return null;
      return { x: offsetX, y: offsetY, width, height };
    },
    []
  );

  // Reset modal state whenever opened for a different job
  useEffect(() => {
    setMode('compare');
    setSplit(50);
    resetView();
    setTool('restore');
    setEditorReady(false);
    setEditorLoading(false);
    setEditorError(null);
    setIsDirty(false);
    setCropRect(null);
    setRedrawCropMode(false);
    setCropHoverMode(null);
    setAppliedCropRect(job?.cropRect ?? null);
    setDecodedComparePair(null);
    setLiveCutoutPreviewUrl(null);
    setHistoryMeta({ index: -1, length: 0 });
    historyRef.current = [];
    historyIdxRef.current = -1;
    initialSnapshotRef.current = null;
    origFullDimsRef.current = { width: 0, height: 0 };
    offsetRef.current = job?.cropRect ? { x: job.cropRect.x, y: job.cropRect.y } : { x: 0, y: 0 };
  }, [job?.id, resetView]);

  // Synchronize cropped Original image slice for Compare mode whenever cropRect changes
  const compareCropRect = isDirty ? appliedCropRect : (job?.cropRect ?? null);
  const sliceCacheKey =
    job && compareCropRect ? makeSliceCacheKey(job.inputPath, compareCropRect) : null;
  const cachedSlicedOriginalUrl = sliceCacheKey ? slicedOriginalCache.get(sliceCacheKey) ?? null : null;

  useEffect(() => {
    if (!job || !compareCropRect || !sliceCacheKey) {
      return;
    }
    if (slicedOriginalCache.has(sliceCacheKey)) {
      return;
    }

    let cancelled = false;

    const sliceOriginal = async () => {
      try {
        // Fast path: reuse already-loaded full-res origCanvas if available
        let blobUrl: string | null = null;
        if (origCanvasRef.current && origFullDimsRef.current.width > 0) {
          blobUrl = await renderCroppedOriginalToBlobUrl(
            origCanvasRef.current,
            origFullDimsRef.current.width,
            origFullDimsRef.current.height,
            compareCropRect
          );
        } else {
          const origUrl = window.api.toMediaUrl(job.inputPath);
          const origImg = await loadCrossOriginImage(origUrl);
          if (cancelled) return;
          blobUrl = await renderCroppedOriginalToBlobUrl(
            origImg,
            origImg.naturalWidth,
            origImg.naturalHeight,
            compareCropRect
          );
        }
        if (cancelled) {
          if (blobUrl) URL.revokeObjectURL(blobUrl);
          return;
        }
        if (blobUrl) {
          putSliceCache(sliceCacheKey, blobUrl);
          setCroppedOriginalState({ key: sliceCacheKey, url: blobUrl });
        }
      } catch {
        // leave uncached on error
      }
    };

    sliceOriginal();
    return () => {
      cancelled = true;
    };
  }, [job?.inputPath, sliceCacheKey]);

  // When switching back to Compare with unsaved edits/crops, preview the live canvas cutout
  useEffect(() => {
    if (mode !== 'compare' || !isDirty || !editorReady || !editCanvasRef.current) {
      setLiveCutoutPreviewUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    editCanvasRef.current.toBlob((blob) => {
      if (cancelled || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setLiveCutoutPreviewUrl(objectUrl);
    }, 'image/png');
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [mode, isDirty, editorReady, historyMeta.index, canvasDims.width, canvasDims.height]);

  // Compute exact Compare sources: NEVER fall back to uncropped originalUrl when a cropRect is active!
  const originalUrl = job ? window.api.toMediaUrl(job.inputPath) : '';
  const cutoutUrl = job?.outputPath
    ? window.api.toMediaUrl(job.outputPath, job.completedAt ?? Date.now())
    : '';
  const resolvedCroppedOriginal =
    sliceCacheKey
      ? cachedSlicedOriginalUrl ??
        (croppedOriginalState?.key === sliceCacheKey ? croppedOriginalState.url : null)
      : null;
  const compareOriginalSrc: string | null = compareCropRect ? resolvedCroppedOriginal : originalUrl;
  const compareCutoutSrc: string | null = isDirty ? liveCutoutPreviewUrl : cutoutUrl;

  // Decode BOTH Compare images completely before revealing so Compare never flashes an empty divider or misaligned frame
  useEffect(() => {
    if (!job || mode !== 'compare' || !compareOriginalSrc || !compareCutoutSrc) {
      return;
    }
    let cancelled = false;
    Promise.all([decodeImageUrl(compareOriginalSrc), decodeImageUrl(compareCutoutSrc)])
      .then(() => {
        if (!cancelled) {
          setDecodedComparePair({ origSrc: compareOriginalSrc, cutSrc: compareCutoutSrc });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDecodedComparePair({ origSrc: compareOriginalSrc, cutSrc: compareCutoutSrc });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [job?.id, mode, compareOriginalSrc, compareCutoutSrc]);

  const compareReady = Boolean(
    compareOriginalSrc &&
      compareCutoutSrc &&
      decodedComparePair?.origSrc === compareOriginalSrc &&
      decodedComparePair?.cutSrc === compareCutoutSrc
  );

  const applyZoom = useCallback((nextZoom: number, focalClientX?: number, focalClientY?: number) => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(nextZoom * 100) / 100));
    if (clamped <= 1.005) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }

    const oldZoom = zoomRef.current;
    const oldPan = panRef.current;
    const vp = viewportRef.current;

    if (vp && typeof focalClientX === 'number' && typeof focalClientY === 'number') {
      const rect = vp.getBoundingClientRect();
      const mx = focalClientX - (rect.left + rect.width / 2);
      const my = focalClientY - (rect.top + rect.height / 2);
      const ratio = clamped / oldZoom;
      setPan({
        x: mx - (mx - oldPan.x) * ratio,
        y: my - (my - oldPan.y) * ratio,
      });
    } else {
      const ratio = clamped / oldZoom;
      setPan({ x: oldPan.x * ratio, y: oldPan.y * ratio });
    }
    setZoom(clamped);
  }, []);

  // History helpers
  const restoreSnapshot = useCallback(
    (snap: HistorySnapshot) => {
      const canvas = editCanvasRef.current;
      if (!canvas) return;
      canvas.width = snap.imageData.width;
      canvas.height = snap.imageData.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.putImageData(snap.imageData, 0, 0);
      offsetRef.current = { x: snap.offsetX, y: snap.offsetY };
      setCanvasDims({ width: snap.imageData.width, height: snap.imageData.height });
      setAppliedCropRect(
        computeEffectiveCropRect(
          snap.offsetX,
          snap.offsetY,
          snap.imageData.width,
          snap.imageData.height
        )
      );
      setCropRect(null);
      setRedrawCropMode(false);
    },
    [computeEffectiveCropRect]
  );

  const pushHistory = useCallback(() => {
    const canvas = editCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const snap: HistorySnapshot = {
      imageData: ctx.getImageData(0, 0, canvas.width, canvas.height),
      offsetX: offsetRef.current.x,
      offsetY: offsetRef.current.y,
    };

    const truncated = historyRef.current.slice(0, historyIdxRef.current + 1);
    truncated.push(snap);
    if (truncated.length > MAX_HISTORY) {
      truncated.shift();
    }
    historyRef.current = truncated;
    historyIdxRef.current = truncated.length - 1;
    setHistoryMeta({ index: historyIdxRef.current, length: truncated.length });
    setAppliedCropRect(
      computeEffectiveCropRect(offsetRef.current.x, offsetRef.current.y, canvas.width, canvas.height)
    );
    setIsDirty(true);
  }, [computeEffectiveCropRect]);

  const handleUndo = useCallback(() => {
    if (historyIdxRef.current <= 0) return;
    historyIdxRef.current -= 1;
    const snap = historyRef.current[historyIdxRef.current];
    if (snap) {
      restoreSnapshot(snap);
      setHistoryMeta({ index: historyIdxRef.current, length: historyRef.current.length });
      setIsDirty(historyIdxRef.current > 0);
    }
  }, [restoreSnapshot]);

  const handleRedo = useCallback(() => {
    if (historyIdxRef.current >= historyRef.current.length - 1) return;
    historyIdxRef.current += 1;
    const snap = historyRef.current[historyIdxRef.current];
    if (snap) {
      restoreSnapshot(snap);
      setHistoryMeta({ index: historyIdxRef.current, length: historyRef.current.length });
      setIsDirty(true);
    }
  }, [restoreSnapshot]);

  const handleResetToCutout = useCallback(() => {
    const initial = initialSnapshotRef.current;
    if (!initial) return;
    const copy: HistorySnapshot = {
      imageData: new ImageData(
        new Uint8ClampedArray(initial.imageData.data),
        initial.imageData.width,
        initial.imageData.height
      ),
      offsetX: initial.offsetX,
      offsetY: initial.offsetY,
    };
    restoreSnapshot(copy);
    pushHistory();
    setTool('restore');
    pushToast('Reset to original AI cutout', 'info');
  }, [restoreSnapshot, pushHistory, pushToast]);

  // Initialize full-resolution backing canvases when entering Edit mode
  useEffect(() => {
    if (!job || !job.outputPath || mode !== 'edit' || editorReady) return;
    let cancelled = false;

    const initEditor = async () => {
      setEditorLoading(true);
      setEditorError(null);
      try {
        const origUrl = window.api.toMediaUrl(job.inputPath);
        const cutUrl = window.api.toMediaUrl(job.outputPath!, job.completedAt ?? Date.now());
        const [origImg, cutImg] = await Promise.all([
          loadCrossOriginImage(origUrl),
          loadCrossOriginImage(cutUrl),
        ]);
        if (cancelled) return;

        const cutW = cutImg.naturalWidth;
        const cutH = cutImg.naturalHeight;
        const origW = origImg.naturalWidth;
        const origH = origImg.naturalHeight;

        const editCanvas = editCanvasRef.current;
        if (!editCanvas) return;
        editCanvas.width = cutW;
        editCanvas.height = cutH;
        const editCtx = editCanvas.getContext('2d', { willReadFrequently: true });
        if (!editCtx) throw new Error('Could not initialize 2D canvas context.');
        editCtx.clearRect(0, 0, cutW, cutH);
        editCtx.drawImage(cutImg, 0, 0, cutW, cutH);

        // Always keep origCanvas at FULL original natural resolution so Restore brush
        // samples exact original pixels via offsetRef even across multiple crops or reopens!
        const origCanvas = document.createElement('canvas');
        origCanvas.width = origW;
        origCanvas.height = origH;
        const origCtx = origCanvas.getContext('2d', { willReadFrequently: true });
        if (!origCtx) throw new Error('Could not initialize original backing canvas.');
        origCtx.drawImage(origImg, 0, 0, origW, origH);
        origCanvasRef.current = origCanvas;
        origFullDimsRef.current = { width: origW, height: origH };

        const initOffsetX = job.cropRect ? job.cropRect.x : 0;
        const initOffsetY = job.cropRect ? job.cropRect.y : 0;
        offsetRef.current = { x: initOffsetX, y: initOffsetY };

        const baseImageData = editCtx.getImageData(0, 0, cutW, cutH);
        const initialSnap: HistorySnapshot = {
          imageData: new ImageData(new Uint8ClampedArray(baseImageData.data), cutW, cutH),
          offsetX: initOffsetX,
          offsetY: initOffsetY,
        };
        initialSnapshotRef.current = initialSnap;
        historyRef.current = [{ imageData: baseImageData, offsetX: initOffsetX, offsetY: initOffsetY }];
        historyIdxRef.current = 0;

        setCanvasDims({ width: cutW, height: cutH });
        setAppliedCropRect(computeEffectiveCropRect(initOffsetX, initOffsetY, cutW, cutH));
        setHistoryMeta({ index: 0, length: 1 });
        setBrushSize(Math.max(12, Math.min(80, Math.round(Math.min(cutW, cutH) * 0.04))));
        setIsDirty(false);
        setEditorReady(true);
      } catch (err) {
        if (!cancelled) {
          setEditorError((err as Error).message || 'Could not load image into editor.');
        }
      } finally {
        if (!cancelled) setEditorLoading(false);
      }
    };

    initEditor();
    return () => {
      cancelled = true;
    };
  }, [job, mode, editorReady, computeEffectiveCropRect]);

  // Activate Crop tool initialized to full current canvas bounds with all 8 handles active
  const activateCropTool = useCallback(() => {
    setTool('crop');
    setRedrawCropMode(false);
    setCropHoverMode(null);
    if (canvasDims.width > 0 && canvasDims.height > 0) {
      setCropRect({ x: 0, y: 0, width: canvasDims.width, height: canvasDims.height });
    }
  }, [canvasDims.width, canvasDims.height]);

  // Crop & Trim actions
  const applyCropToCanvas = useCallback(
    (rawRect: CropRect) => {
      const canvas = editCanvasRef.current;
      if (!canvas) return;
      const rect = clampCropRect(rawRect, canvas.width, canvas.height);
      if (
        rect.width === canvas.width &&
        rect.height === canvas.height &&
        rect.x === 0 &&
        rect.y === 0
      ) {
        setCropRect(null);
        setRedrawCropMode(false);
        setTool('restore');
        return;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const croppedData = ctx.getImageData(rect.x, rect.y, rect.width, rect.height);
      canvas.width = rect.width;
      canvas.height = rect.height;
      ctx.putImageData(croppedData, 0, 0);

      offsetRef.current = {
        x: offsetRef.current.x + rect.x,
        y: offsetRef.current.y + rect.y,
      };
      setCanvasDims({ width: rect.width, height: rect.height });
      setCropRect(null);
      setRedrawCropMode(false);
      setTool('restore');
      resetView();
      pushHistory();
    },
    [pushHistory, resetView]
  );

  const handleTrimTransparentEdges = useCallback(() => {
    const canvas = editCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const bounds = computeTransparentTrimBounds(imgData.data, canvas.width, canvas.height, 8);
    if (!bounds) {
      pushToast('Image is completely transparent', 'warn');
      return;
    }
    if (
      bounds.x === 0 &&
      bounds.y === 0 &&
      bounds.width === canvas.width &&
      bounds.height === canvas.height
    ) {
      pushToast('Transparent edges are already trimmed', 'info');
      return;
    }
    applyCropToCanvas(bounds);
    pushToast(`Trimmed to ${bounds.width} × ${bounds.height} px`, 'success');
  }, [applyCropToCanvas, pushToast]);

  // Keyboard shortcuts (Esc, Enter to apply crop, Space pan, Ctrl+Z / Ctrl+Shift+Z, +/- zoom, [ / ] brush size)
  useEffect(() => {
    if (!job) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && mode === 'edit' && tool === 'crop' && cropRect) {
        e.preventDefault();
        applyCropToCanvas(cropRect);
        return;
      }
      if (e.key === 'Escape') {
        if (mode === 'edit' && tool === 'crop') {
          setCropRect(null);
          setRedrawCropMode(false);
          setTool('restore');
        } else {
          onClose();
        }
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }
      if (mode === 'edit' && (e.ctrlKey || e.metaKey)) {
        if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') {
          e.preventDefault();
          handleRedo();
          return;
        }
      }
      if (mode === 'edit' && (tool === 'restore' || tool === 'erase')) {
        if (e.key === '[') {
          setBrushSize((s) => Math.max(4, s - 6));
          return;
        }
        if (e.key === ']') {
          setBrushSize((s) => Math.min(250, s + 6));
          return;
        }
      }
      if (e.key === '+' || e.key === '=') {
        applyZoom(zoomRef.current * 1.25);
      } else if (e.key === '-') {
        applyZoom(zoomRef.current / 1.25);
      } else if (e.key === '0') {
        resetView();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    job,
    mode,
    tool,
    cropRect,
    onClose,
    applyCropToCanvas,
    handleUndo,
    handleRedo,
    applyZoom,
    resetView,
  ]);

  // Non-passive wheel listener for smooth zoom toward cursor
  useEffect(() => {
    const vp = viewportRef.current;
    if (!job || !vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      applyZoom(zoomRef.current * factor, e.clientX, e.clientY);
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [job, applyZoom]);

  // Coordinate helpers
  const clientToCanvas = useCallback((clientX: number, clientY: number) => {
    const canvas = editCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
      scaleX: rect.width / canvas.width,
    };
  }, []);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = compareStageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplit(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
  }, []);

  // Paint one soft/hard dab at full backing canvas resolution
  const paintDab = useCallback(
    (cx: number, cy: number, activeTool: 'restore' | 'erase') => {
      const editCanvas = editCanvasRef.current;
      const origCanvas = origCanvasRef.current;
      if (!editCanvas || !origCanvas) return;
      const ctx = editCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const radius = Math.max(1, brushSize / 2);
      const innerRadius = radius * Math.max(0, 1 - softness / 100);

      if (activeTool === 'erase') {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        if (softness <= 2) {
          ctx.fillStyle = 'rgba(0,0,0,1)';
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const grad = ctx.createRadialGradient(cx, cy, innerRadius, cx, cy, radius);
          grad.addColorStop(0, 'rgba(0,0,0,1)');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        return;
      }

      // Restore brush: stamp full-res original pixels aligned via offsetRef
      const diameter = Math.max(2, Math.ceil(radius * 2) + 2);
      let stamp = stampCanvasRef.current;
      if (!stamp) {
        stamp = document.createElement('canvas');
        stampCanvasRef.current = stamp;
      }
      if (stamp.width !== diameter || stamp.height !== diameter) {
        stamp.width = diameter;
        stamp.height = diameter;
      }
      const sctx = stamp.getContext('2d');
      if (!sctx) return;

      const half = diameter / 2;
      sctx.clearRect(0, 0, diameter, diameter);
      sctx.globalCompositeOperation = 'source-over';
      if (softness <= 2) {
        sctx.fillStyle = 'rgba(255,255,255,1)';
        sctx.beginPath();
        sctx.arc(half, half, radius, 0, Math.PI * 2);
        sctx.fill();
      } else {
        const grad = sctx.createRadialGradient(half, half, innerRadius, half, half, radius);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        sctx.fillStyle = grad;
        sctx.beginPath();
        sctx.arc(half, half, radius, 0, Math.PI * 2);
        sctx.fill();
      }

      const srcX = Math.floor(cx + offsetRef.current.x - half);
      const srcY = Math.floor(cy + offsetRef.current.y - half);
      sctx.globalCompositeOperation = 'source-in';
      sctx.drawImage(origCanvas, srcX, srcY, diameter, diameter, 0, 0, diameter, diameter);

      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(stamp, Math.floor(cx - half), Math.floor(cy - half));
      ctx.restore();
    },
    [brushSize, softness]
  );

  const paintStrokeSegment = useCallback(
    (x0: number, y0: number, x1: number, y1: number, activeTool: 'restore' | 'erase') => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dist = Math.hypot(dx, dy);
      const step = Math.max(1, brushSize * 0.18);
      if (dist <= step) {
        paintDab(x1, y1, activeTool);
        return;
      }
      const steps = Math.ceil(dist / step);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        paintDab(x0 + dx * t, y0 + dy * t, activeTool);
      }
    },
    [brushSize, paintDab]
  );

  const handleSaveEdited = useCallback(async () => {
    if (!job || !job.outputPath || !editCanvasRef.current || saving) return;
    setSaving(true);
    try {
      const canvas = editCanvasRef.current;
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) throw new Error('Could not encode edited PNG.');
      const buffer = await blob.arrayBuffer();
      const res = await window.api.saveEditedCutout(job.outputPath, buffer);
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Failed to save edited cutout.');
      }
      const nextCropRect = computeEffectiveCropRect(
        offsetRef.current.x,
        offsetRef.current.y,
        canvas.width,
        canvas.height
      );

      // Pre-warm sliced original cache right on save so reopening this cropped cutout is instant
      if (nextCropRect && origCanvasRef.current && origFullDimsRef.current.width > 0) {
        const key = makeSliceCacheKey(job.inputPath, nextCropRect);
        if (!slicedOriginalCache.has(key)) {
          const blobUrl = await renderCroppedOriginalToBlobUrl(
            origCanvasRef.current,
            origFullDimsRef.current.width,
            origFullDimsRef.current.height,
            nextCropRect
          );
          if (blobUrl) {
            putSliceCache(key, blobUrl);
            setCroppedOriginalState({ key, url: blobUrl });
          }
        }
      }

      markRemoveBgJobEdited(job.id, res.data.size, nextCropRect);
      setIsDirty(false);
      pushToast('Saved edited cutout', 'success');
    } catch (err) {
      pushToast((err as Error).message || 'Failed to save edited cutout', 'error');
    } finally {
      setSaving(false);
    }
  }, [job, saving, computeEffectiveCropRect, markRemoveBgJobEdited, pushToast]);

  // Unified Viewport Pointer Handlers
  const updateHoverVisuals = useCallback(
    (clientX: number, clientY: number) => {
      if (mode !== 'edit' || !editorReady) {
        setCursorPos((c) => (c.visible ? { ...c, visible: false } : c));
        return;
      }

      if (tool === 'crop') {
        setCursorPos((c) => (c.visible ? { ...c, visible: false } : c));
        if (cropInteractionRef.current || redrawCropMode) {
          setCropHoverMode(cropInteractionRef.current?.dragMode ?? 'new');
          return;
        }
        const pt = clientToCanvas(clientX, clientY);
        if (!pt || !cropRect) {
          setCropHoverMode(null);
          return;
        }
        const tol = HANDLE_HIT_PX / Math.max(0.05, pt.scaleX);
        setCropHoverMode(hitTestCropRect(pt.x, pt.y, cropRect, tol));
        return;
      }

      const vp = viewportRef.current;
      const canvas = editCanvasRef.current;
      if (!vp || !canvas) return;
      const vpRect = vp.getBoundingClientRect();
      const cRect = canvas.getBoundingClientRect();
      const overCanvas =
        clientX >= cRect.left &&
        clientX <= cRect.right &&
        clientY >= cRect.top &&
        clientY <= cRect.bottom;
      if (!overCanvas || spaceDown || isPanning) {
        setCursorPos((c) => (c.visible ? { ...c, visible: false } : c));
        return;
      }
      const scale = cRect.width / Math.max(1, canvas.width);
      setCursorPos({
        x: clientX - vpRect.left,
        y: clientY - vpRect.top,
        diameterPx: Math.max(4, brushSize * scale),
        visible: true,
      });
    },
    [mode, tool, editorReady, brushSize, spaceDown, isPanning, redrawCropMode, clientToCanvas, cropRect]
  );

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const isMiddle = e.button === 1;
    const forcePan = isMiddle || spaceDown;

    if (forcePan) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      panOriginRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      setIsPanning(true);
      return;
    }

    if (e.button !== 0) return;

    if (mode === 'compare') {
      const stage = compareStageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const handleX = rect.left + (rect.width * split) / 100;
      const nearHandle = Math.abs(e.clientX - handleX) <= 20;

      if (zoom <= 1 || nearHandle) {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        draggingSplitRef.current = true;
        updateSplitFromClientX(e.clientX);
      } else {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        panOriginRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          panX: pan.x,
          panY: pan.y,
        };
        setIsPanning(true);
      }
      return;
    }

    // Edit mode interactions
    if (!editorReady) return;
    const pt = clientToCanvas(e.clientX, e.clientY);
    if (!pt) return;

    if (tool === 'crop') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);

      const clampedX = Math.max(0, Math.min(canvasDims.width, pt.x));
      const clampedY = Math.max(0, Math.min(canvasDims.height, pt.y));
      const tol = HANDLE_HIT_PX / Math.max(0.05, pt.scaleX);
      const hit =
        redrawCropMode || e.shiftKey || !cropRect
          ? null
          : hitTestCropRect(pt.x, pt.y, cropRect, tol);

      if (hit && cropRect) {
        cropInteractionRef.current = {
          dragMode: hit,
          startX: clampedX,
          startY: clampedY,
          originRect: { ...cropRect },
        };
        setCropHoverMode(hit);
      } else {
        // Draw fresh box from scratch
        const fresh: CropRect = { x: clampedX, y: clampedY, width: 1, height: 1 };
        cropInteractionRef.current = {
          dragMode: 'new',
          startX: clampedX,
          startY: clampedY,
          originRect: fresh,
        };
        setCropRect(fresh);
        setCropHoverMode('new');
      }
      return;
    }

    // Brush paint (Restore / Erase)
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    paintingRef.current = { lastX: pt.x, lastY: pt.y };
    paintDab(pt.x, pt.y, tool);
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    updateHoverVisuals(e.clientX, e.clientY);

    if (panOriginRef.current) {
      const dx = e.clientX - panOriginRef.current.startX;
      const dy = e.clientY - panOriginRef.current.startY;
      setPan({
        x: panOriginRef.current.panX + dx,
        y: panOriginRef.current.panY + dy,
      });
      return;
    }

    if (draggingSplitRef.current) {
      updateSplitFromClientX(e.clientX);
      return;
    }

    if (cropInteractionRef.current) {
      const pt = clientToCanvas(e.clientX, e.clientY);
      if (!pt) return;
      const maxW = canvasDims.width;
      const maxH = canvasDims.height;
      const minSize = Math.min(8, maxW, maxH);
      const cx = Math.max(0, Math.min(maxW, pt.x));
      const cy = Math.max(0, Math.min(maxH, pt.y));
      const { dragMode, startX, startY, originRect } = cropInteractionRef.current;

      if (dragMode === 'new') {
        setCropRect(
          clampCropRect(
            {
              x: Math.min(startX, cx),
              y: Math.min(startY, cy),
              width: Math.max(minSize, Math.abs(cx - startX)),
              height: Math.max(minSize, Math.abs(cy - startY)),
            },
            maxW,
            maxH
          )
        );
        return;
      }

      if (dragMode === 'move') {
        const dx = cx - startX;
        const dy = cy - startY;
        const nextX = Math.max(0, Math.min(maxW - originRect.width, Math.round(originRect.x + dx)));
        const nextY = Math.max(0, Math.min(maxH - originRect.height, Math.round(originRect.y + dy)));
        setCropRect({
          x: nextX,
          y: nextY,
          width: originRect.width,
          height: originRect.height,
        });
        return;
      }

      // Edge / Corner resizing
      let left = originRect.x;
      let top = originRect.y;
      let right = originRect.x + originRect.width;
      let bottom = originRect.y + originRect.height;

      if (dragMode.includes('w')) {
        left = Math.max(0, Math.min(right - minSize, Math.round(cx)));
      }
      if (dragMode.includes('e')) {
        right = Math.min(maxW, Math.max(left + minSize, Math.round(cx)));
      }
      if (dragMode.includes('n')) {
        top = Math.max(0, Math.min(bottom - minSize, Math.round(cy)));
      }
      if (dragMode.includes('s')) {
        bottom = Math.min(maxH, Math.max(top + minSize, Math.round(cy)));
      }

      setCropRect({
        x: left,
        y: top,
        width: Math.max(minSize, right - left),
        height: Math.max(minSize, bottom - top),
      });
      return;
    }

    if (paintingRef.current && (tool === 'restore' || tool === 'erase')) {
      const pt = clientToCanvas(e.clientX, e.clientY);
      if (!pt) return;
      paintStrokeSegment(paintingRef.current.lastX, paintingRef.current.lastY, pt.x, pt.y, tool);
      paintingRef.current = { lastX: pt.x, lastY: pt.y };
    }
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panOriginRef.current) {
      panOriginRef.current = null;
      setIsPanning(false);
    }
    if (draggingSplitRef.current) {
      draggingSplitRef.current = false;
    }
    if (cropInteractionRef.current) {
      const wasNew = cropInteractionRef.current.dragMode === 'new';
      cropInteractionRef.current = null;
      if (wasNew) {
        setRedrawCropMode(false);
      }
    }
    if (paintingRef.current) {
      paintingRef.current = null;
      pushHistory();
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  if (!job || !job.outputPath) return null;

  const elapsedLabel =
    typeof job.elapsedMs === 'number' ? `${(job.elapsedMs / 1000).toFixed(1)}s` : null;

  const canUndo = historyMeta.index > 0;
  const canRedo = historyMeta.index >= 0 && historyMeta.index < historyMeta.length - 1;

  const viewportCursorClass = isPanning
    ? 'cursor-grabbing'
    : spaceDown
      ? 'cursor-grab'
      : mode === 'compare'
        ? zoom > 1
          ? 'cursor-grab'
          : 'cursor-ew-resize'
        : tool === 'crop'
          ? cropDragModeToCursor(redrawCropMode ? 'new' : cropHoverMode)
          : cursorPos.visible
            ? 'cursor-none'
            : 'cursor-default';

  const handleScale = `scale(${1 / zoom})`;

  return (
    <div className="mm-backdrop z-50 p-5" {...backdropDismiss}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[1060px] max-w-[94vw] h-[88vh] max-h-[92vh] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="h-[50px] shrink-0 px-4 border-b border-[#242830] flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            <span className="text-[13.5px] font-semibold text-[#eceef2] truncate max-w-[280px]">
              {job.fileName}
            </span>
            {elapsedLabel && (
              <span className="px-2 py-0.5 rounded-md bg-[#1a1d21] border border-[#242830] text-[11px] text-[#9aa3af] tabular-nums shrink-0">
                {elapsedLabel}
                {job.provider ? ` · ${job.provider.toUpperCase()}` : ''}
              </span>
            )}
            {mode === 'edit' && canvasDims.width > 0 && (
              <span className="text-[11px] text-[#656e7c] tabular-nums shrink-0">
                {canvasDims.width} × {canvasDims.height} px
              </span>
            )}
          </div>

          {/* Compare | Edit Mode Switcher */}
          <div className="inline-flex rounded-lg bg-[#101215] border border-[#242830] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setMode('compare');
                setCropRect(null);
                setRedrawCropMode(false);
                if (tool === 'crop') setTool('restore');
              }}
              className={`px-3 py-1 rounded-md text-[12px] font-medium border-none cursor-pointer transition-colors ${
                mode === 'compare'
                  ? 'bg-[#aec6cf]/18 text-[#eceef2]'
                  : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
              }`}
            >
              Compare
            </button>
            <button
              type="button"
              onClick={() => setMode('edit')}
              className={`px-3 py-1 rounded-md text-[12px] font-medium border-none cursor-pointer transition-colors flex items-center gap-1.5 ${
                mode === 'edit'
                  ? 'bg-[#aec6cf]/18 text-[#eceef2]'
                  : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
              }`}
            >
              Edit
              {isDirty && <span className="w-1.5 h-1.5 rounded-full bg-[#e5c07b]" />}
            </button>
          </div>

          {/* Right Header Controls: Zoom + Reveal + Close */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center gap-0.5 rounded-lg bg-[#101215] border border-[#242830] px-1 py-0.5">
              <button
                type="button"
                className="mm-icon-btn w-6 h-6"
                onClick={() => applyZoom(zoom / 1.25)}
                disabled={zoom <= MIN_ZOOM}
                title="Zoom out (-)"
              >
                <ZoomOut size={13} />
              </button>
              <span className="text-[11px] text-[#eceef2] tabular-nums min-w-[40px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                className="mm-icon-btn w-6 h-6"
                onClick={() => applyZoom(zoom * 1.25)}
                disabled={zoom >= MAX_ZOOM}
                title="Zoom in (+)"
              >
                <ZoomIn size={13} />
              </button>
              <button
                type="button"
                className="mm-icon-btn w-6 h-6"
                onClick={resetView}
                disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
                title="Reset zoom (0)"
              >
                <RotateCcw size={12} />
              </button>
            </div>

            <button
              type="button"
              className="mm-btn mm-btn-secondary py-1 px-2.5 text-[12px]"
              onClick={() => job.outputPath && window.api.revealFile(job.outputPath)}
            >
              <FolderOpen size={13} />
              Reveal
            </button>
            <button
              type="button"
              className="mm-icon-btn"
              onClick={onClose}
              title="Close preview (Esc)"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Edit Mode Toolbar */}
        {mode === 'edit' && (
          <div className="px-4 py-2 border-b border-[#242830] bg-[#101215] flex items-center justify-between gap-3 flex-wrap shrink-0">
            {/* Tool Picker */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setTool('restore');
                  setCropRect(null);
                  setRedrawCropMode(false);
                }}
                className={`mm-btn py-1 px-2.5 text-[12px] ${
                  tool === 'restore'
                    ? 'bg-[#6ec498]/18 text-[#6ec498] border-[#6ec498]/40'
                    : 'mm-btn-secondary'
                }`}
                title="Paint pixels from the original image back into the cutout"
              >
                <Paintbrush size={13} />
                Restore
              </button>
              <button
                type="button"
                onClick={() => {
                  setTool('erase');
                  setCropRect(null);
                  setRedrawCropMode(false);
                }}
                className={`mm-btn py-1 px-2.5 text-[12px] ${
                  tool === 'erase'
                    ? 'bg-[#e06c75]/18 text-[#f3a1a7] border-[#e06c75]/45'
                    : 'mm-btn-secondary'
                }`}
                title="Erase stray pixels back to transparent"
              >
                <Eraser size={13} />
                Erase
              </button>
              <button
                type="button"
                onClick={activateCropTool}
                className={`mm-btn py-1 px-2.5 text-[12px] ${
                  tool === 'crop'
                    ? 'bg-[#aec6cf]/18 text-[#aec6cf] border-[#aec6cf]/40'
                    : 'mm-btn-secondary'
                }`}
                title="Drag any edge or corner handle, or draw a new crop box"
              >
                <Crop size={13} />
                Crop
              </button>

              <div className="w-px h-5 bg-[#242830] mx-1" />

              <button
                type="button"
                className="mm-btn mm-btn-secondary py-1 px-2.5 text-[12px]"
                disabled={!editorReady}
                onClick={handleTrimTransparentEdges}
                title="Auto-crop empty transparent borders"
              >
                <Maximize size={13} />
                Trim transparent edges
              </button>
            </div>

            {/* Brush Sliders or Crop Actions */}
            {tool === 'crop' ? (
              <div className="flex items-center gap-2 flex-wrap">
                {cropRect && (
                  <span className="text-[11.5px] text-[#9aa3af] tabular-nums">
                    {Math.round(cropRect.width)} × {Math.round(cropRect.height)} px
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setRedrawCropMode((r) => !r)}
                  className={`mm-btn py-1 px-2 text-[11.5px] ${
                    redrawCropMode
                      ? 'bg-[#aec6cf]/18 text-[#aec6cf] border-[#aec6cf]/40'
                      : 'mm-btn-secondary'
                  }`}
                  title="Draw a brand-new crop box (or hold Shift+drag anytime)"
                >
                  <SquareDashedMousePointer size={12} />
                  Redraw box
                </button>
                {cropRect && (
                  <button
                    type="button"
                    className="mm-btn mm-btn-accent py-1 px-2.5 text-[12px]"
                    onClick={() => applyCropToCanvas(cropRect)}
                    title="Apply crop (Enter)"
                  >
                    <Check size={13} />
                    Apply
                  </button>
                )}
                <button
                  type="button"
                  className="mm-btn mm-btn-ghost py-1 px-2 text-[12px]"
                  onClick={() => {
                    setCropRect(null);
                    setRedrawCropMode(false);
                    setTool('restore');
                  }}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-3.5 flex-wrap">
                <label className="flex items-center gap-2 text-[11.5px] text-[#9aa3af]">
                  <span>Size</span>
                  <input
                    type="range"
                    min={4}
                    max={250}
                    step={2}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="mm-range w-[96px]"
                  />
                  <span className="tabular-nums text-[#eceef2] min-w-[34px]">{brushSize}px</span>
                </label>

                <label className="flex items-center gap-2 text-[11.5px] text-[#9aa3af]">
                  <span>Softness</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={softness}
                    onChange={(e) => setSoftness(Number(e.target.value))}
                    className="mm-range w-[84px]"
                  />
                  <span className="tabular-nums text-[#eceef2] min-w-[32px]">{softness}%</span>
                </label>
              </div>
            )}

            {/* Undo / Redo / Reset / Save */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="mm-icon-btn w-7 h-7"
                disabled={!canUndo}
                onClick={handleUndo}
                title="Undo (Ctrl+Z)"
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="mm-icon-btn w-7 h-7"
                disabled={!canRedo}
                onClick={handleRedo}
                title="Redo (Ctrl+Shift+Z)"
              >
                <Redo2 size={14} />
              </button>
              <button
                type="button"
                className="mm-btn mm-btn-ghost py-1 px-2 text-[11.5px]"
                disabled={!editorReady}
                onClick={handleResetToCutout}
                title="Reset back to original AI cutout"
              >
                Reset
              </button>
              <button
                type="button"
                className="mm-btn mm-btn-accent py-1 px-3 text-[12px] disabled:opacity-45"
                disabled={!editorReady || !isDirty || saving}
                onClick={handleSaveEdited}
              >
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                {saving ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </div>
        )}

        {/* Main Zoomable / Pannable Viewport */}
        <div
          ref={viewportRef}
          onPointerDown={handleViewportPointerDown}
          onPointerMove={handleViewportPointerMove}
          onPointerUp={handleViewportPointerUp}
          onPointerCancel={handleViewportPointerUp}
          onPointerLeave={() => {
            setCursorPos((c) => (c.visible ? { ...c, visible: false } : c));
            if (!cropInteractionRef.current) setCropHoverMode(null);
          }}
          onAuxClick={(e) => {
            if (e.button === 1) e.preventDefault();
          }}
          className={`relative flex-1 min-h-0 flex items-center justify-center bg-[#0d0e10] overflow-hidden select-none touch-none ${viewportCursorClass}`}
        >
          {/* Transformed Stage */}
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
            }}
            className="will-change-transform flex items-center justify-center"
          >
            {/* Compare View (gated behind compareReady so both aligned images & divider reveal in one clean frame) */}
            {mode === 'compare' && compareReady && compareOriginalSrc && compareCutoutSrc && (
              <div
                ref={compareStageRef}
                className="relative inline-block overflow-hidden rounded-lg border border-[#242830] mm-checkerboard select-none"
              >
                {/* Cutout layer (sets aspect ratio) */}
                <img
                  src={compareCutoutSrc}
                  alt="Cutout preview"
                  draggable={false}
                  className="block max-h-[64vh] max-w-[82vw] w-auto h-auto pointer-events-none select-none"
                />

                {/* Original layer (cropped identically when cutout is cropped/trimmed) */}
                <img
                  src={compareOriginalSrc}
                  alt="Original preview"
                  draggable={false}
                  style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
                  className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
                />

                {/* Vertical divider line & inverse-scaled grabber handle */}
                <div
                  style={{
                    left: `${split}%`,
                    width: `${2 / zoom}px`,
                  }}
                  className="absolute top-0 bottom-0 -translate-x-1/2 bg-[#aec6cf] shadow-[0_0_8px_rgba(0,0,0,0.85)] pointer-events-none"
                >
                  <div
                    style={{
                      transform: `translate(-50%, -50%) ${handleScale}`,
                    }}
                    className="absolute top-1/2 left-1/2 w-8 h-8 rounded-full bg-[#131518]/95 border border-[#aec6cf] text-[#aec6cf] flex items-center justify-center shadow-lg"
                  >
                    <MoveHorizontal size={14} />
                  </div>
                </div>

                {/* Corner labels */}
                <span
                  style={{ transform: handleScale, transformOrigin: 'top left' }}
                  className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#0d0e10]/80 border border-[#242830] text-[11px] font-medium text-[#eceef2] pointer-events-none"
                >
                  Original
                </span>
                <span
                  style={{ transform: handleScale, transformOrigin: 'top right' }}
                  className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-[#0d0e10]/80 border border-[#242830] text-[11px] font-medium text-[#aec6cf] pointer-events-none"
                >
                  Cutout (PNG)
                </span>
              </div>
            )}

            {/* Edit View (stays mounted while modal is open so switching Compare <-> Edit preserves strokes & history) */}
            <div
              className={`relative rounded-lg border border-[#242830] mm-checkerboard select-none ${
                mode === 'edit' ? 'inline-block' : 'hidden'
              }`}
            >
              <canvas
                ref={editCanvasRef}
                className="block max-h-[60vh] max-w-[82vw] w-auto h-auto rounded-lg pointer-events-none select-none"
              />

              {/* Interactive 8-Handle Crop Overlay */}
              {tool === 'crop' && cropRect && canvasDims.width > 0 && canvasDims.height > 0 && (
                <>
                  {/* Dimmed backdrop clipped strictly to image bounds */}
                  <div className="absolute inset-0 overflow-hidden rounded-lg pointer-events-none">
                    <div
                      style={{
                        left: `${(cropRect.x / canvasDims.width) * 100}%`,
                        top: `${(cropRect.y / canvasDims.height) * 100}%`,
                        width: `${(cropRect.width / canvasDims.width) * 100}%`,
                        height: `${(cropRect.height / canvasDims.height) * 100}%`,
                        boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.58)',
                      }}
                      className="absolute pointer-events-none"
                    />
                  </div>

                  {/* Unclipped border, rule-of-thirds guides, and 8 corner/side handles */}
                  <div
                    style={{
                      left: `${(cropRect.x / canvasDims.width) * 100}%`,
                      top: `${(cropRect.y / canvasDims.height) * 100}%`,
                      width: `${(cropRect.width / canvasDims.width) * 100}%`,
                      height: `${(cropRect.height / canvasDims.height) * 100}%`,
                      borderWidth: `${Math.max(1, 1.5 / zoom)}px`,
                    }}
                    className="absolute border-solid border-[#aec6cf] pointer-events-none"
                  >
                    {/* Subtle rule-of-thirds guides */}
                    <div className="absolute inset-0 pointer-events-none opacity-30">
                      <div className="absolute left-1/3 top-0 bottom-0 w-px bg-[#aec6cf]" />
                      <div className="absolute left-2/3 top-0 bottom-0 w-px bg-[#aec6cf]" />
                      <div className="absolute top-1/3 left-0 right-0 h-px bg-[#aec6cf]" />
                      <div className="absolute top-2/3 left-0 right-0 h-px bg-[#aec6cf]" />
                    </div>

                    {/* 4 Corner Handles */}
                    <span
                      style={{ transform: `translate(-50%, -50%) ${handleScale}` }}
                      className="absolute top-0 left-0 w-3 h-3 rounded-xs bg-[#aec6cf] border border-[#0d0e10] shadow"
                    />
                    <span
                      style={{ transform: `translate(50%, -50%) ${handleScale}` }}
                      className="absolute top-0 right-0 w-3 h-3 rounded-xs bg-[#aec6cf] border border-[#0d0e10] shadow"
                    />
                    <span
                      style={{ transform: `translate(-50%, 50%) ${handleScale}` }}
                      className="absolute bottom-0 left-0 w-3 h-3 rounded-xs bg-[#aec6cf] border border-[#0d0e10] shadow"
                    />
                    <span
                      style={{ transform: `translate(50%, 50%) ${handleScale}` }}
                      className="absolute bottom-0 right-0 w-3 h-3 rounded-xs bg-[#aec6cf] border border-[#0d0e10] shadow"
                    />

                    {/* 4 Side Edge Handles */}
                    <span
                      style={{ transform: `translate(-50%, -50%) ${handleScale}` }}
                      className="absolute top-0 left-1/2 w-6 h-1.5 rounded-full bg-[#aec6cf] border border-[#0d0e10] shadow"
                    />
                    <span
                      style={{ transform: `translate(-50%, 50%) ${handleScale}` }}
                      className="absolute bottom-0 left-1/2 w-6 h-1.5 rounded-full bg-[#aec6cf] border border-[#0d0e10] shadow"
                    />
                    <span
                      style={{ transform: `translate(-50%, -50%) ${handleScale}` }}
                      className="absolute left-0 top-1/2 w-1.5 h-6 rounded-full bg-[#aec6cf] border border-[#0d0e10] shadow"
                    />
                    <span
                      style={{ transform: `translate(50%, -50%) ${handleScale}` }}
                      className="absolute right-0 top-1/2 w-1.5 h-6 rounded-full bg-[#aec6cf] border border-[#0d0e10] shadow"
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Compare Mode Loading Placeholder */}
          {mode === 'compare' && !compareReady && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#9aa3af] pointer-events-none">
              <Loader2 size={20} className="animate-spin text-[#aec6cf]" />
              <span className="text-[12px]">Preparing preview...</span>
            </div>
          )}

          {/* Edit Mode Loading / Error Overlay */}
          {mode === 'edit' && editorLoading && (
            <div className="absolute inset-0 bg-[#0d0e10]/80 flex flex-col items-center justify-center gap-2 text-[#9aa3af]">
              <Loader2 size={22} className="animate-spin text-[#aec6cf]" />
              <span className="text-[12.5px]">Loading full-resolution canvas...</span>
            </div>
          )}

          {mode === 'edit' && editorError && (
            <div className="absolute inset-0 bg-[#0d0e10]/85 flex flex-col items-center justify-center gap-2 text-[#e06c75] px-6 text-center">
              <span className="text-[13px] font-medium">{editorError}</span>
            </div>
          )}

          {/* Crisp Scaled Brush Outline Cursor */}
          {mode === 'edit' && cursorPos.visible && (tool === 'restore' || tool === 'erase') && (
            <div
              style={{
                left: `${cursorPos.x}px`,
                top: `${cursorPos.y}px`,
                width: `${cursorPos.diameterPx}px`,
                height: `${cursorPos.diameterPx}px`,
                borderColor: tool === 'restore' ? '#6ec498' : '#e06c75',
              }}
              className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] shadow-[0_0_0_1px_rgba(0,0,0,0.75)] pointer-events-none"
            />
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-[#242830] bg-[#131518] flex items-center justify-between gap-4 flex-wrap shrink-0">
          <div
            title={job.outputPath}
            className="text-[11px] font-mono text-[#656e7c] truncate max-w-[380px]"
          >
            {job.outputPath}
          </div>

          {mode === 'compare' ? (
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-[11px] text-[#656e7c] hidden sm:inline">
                Scroll to zoom · Drag handle or Space+drag to pan
              </span>
              <button
                type="button"
                className="mm-btn mm-btn-ghost py-1 px-2 text-[11.5px]"
                onClick={() => setSplit(0)}
              >
                Cutout
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(split)}
                onChange={(e) => setSplit(Number(e.target.value))}
                className="mm-range w-[140px]"
                aria-label="Before and after split position"
              />
              <button
                type="button"
                className="mm-btn mm-btn-secondary py-1 px-2 text-[11.5px] tabular-nums min-w-[46px]"
                onClick={() => setSplit(50)}
                title="Click to reset split to 50%"
              >
                {Math.round(split)}%
              </button>
              <button
                type="button"
                className="mm-btn mm-btn-ghost py-1 px-2 text-[11.5px]"
                onClick={() => setSplit(100)}
              >
                Original
              </button>
            </div>
          ) : tool === 'crop' ? (
            <div className="text-[11px] text-[#656e7c]">
              Drag edges or corners to adjust · Drag inside to move · Shift+drag to redraw · Enter to apply
            </div>
          ) : (
            <div className="text-[11px] text-[#656e7c]">
              Scroll to zoom · Space+drag or middle-drag to pan · [ / ] brush size · Ctrl+Z undo
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
