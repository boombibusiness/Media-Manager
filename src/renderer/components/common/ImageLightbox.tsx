import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

export const ImageLightbox: React.FC = () => {
  const lightboxImage = useAppStore((s) => s.lightboxImage);
  const setLightboxImage = useAppStore((s) => s.setLightboxImage);
  const backdropDismiss = useBackdropDismiss(() => setLightboxImage(null));

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panOriginRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(
    null
  );
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  zoomRef.current = zoom;
  panRef.current = pan;

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (!lightboxImage) return;
    resetView();
  }, [lightboxImage, resetView]);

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

  useEffect(() => {
    if (!lightboxImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxImage(null);
      } else if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpaceDown(true);
      } else if (e.key === '+' || e.key === '=') {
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
  }, [lightboxImage, setLightboxImage, applyZoom, resetView]);

  // Attach non-passive wheel listener for smooth zoom toward cursor
  useEffect(() => {
    const vp = viewportRef.current;
    if (!lightboxImage || !vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      applyZoom(zoomRef.current * factor, e.clientX, e.clientY);
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [lightboxImage, applyZoom]);

  if (!lightboxImage) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const isMiddle = e.button === 1;
    const canPan = isMiddle || spaceDown || (e.button === 0 && zoom > 1);
    if (!canPan) return;

    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    panOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    setIsPanning(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panOriginRef.current) return;
    const dx = e.clientX - panOriginRef.current.startX;
    const dy = e.clientY - panOriginRef.current.startY;
    setPan({
      x: panOriginRef.current.panX + dx,
      y: panOriginRef.current.panY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panOriginRef.current) return;
    panOriginRef.current = null;
    setIsPanning(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : zoom > 1 || spaceDown
      ? 'cursor-grab'
      : 'cursor-default';

  return (
    <div
      className="mm-backdrop z-50 flex-col p-6 select-none"
      {...backdropDismiss}
    >
      {/* Top Floating Controls */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="fixed top-4 right-4 z-10 flex items-center gap-1.5 rounded-lg bg-[#131518]/95 border border-[#343a46] px-2 py-1.5 shadow-xl"
      >
        <button
          type="button"
          className="mm-icon-btn w-7 h-7"
          onClick={() => applyZoom(zoom / 1.25)}
          disabled={zoom <= MIN_ZOOM}
          title="Zoom out (-)"
        >
          <ZoomOut size={14} />
        </button>
        <span className="text-[11.5px] font-medium text-[#eceef2] tabular-nums min-w-[44px] text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          className="mm-icon-btn w-7 h-7"
          onClick={() => applyZoom(zoom * 1.25)}
          disabled={zoom >= MAX_ZOOM}
          title="Zoom in (+)"
        >
          <ZoomIn size={14} />
        </button>
        <button
          type="button"
          className="mm-icon-btn w-7 h-7"
          onClick={resetView}
          disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
          title="Reset zoom (0)"
        >
          <RotateCcw size={13} />
        </button>
        <div className="w-px h-4 bg-[#242830] mx-0.5" />
        <button
          type="button"
          onClick={() => setLightboxImage(null)}
          title="Close preview (Esc)"
          className="mm-icon-btn w-7 h-7 text-[#eceef2]"
        >
          <X size={15} />
        </button>
      </div>

      {/* Zoomable / Pannable Viewport */}
      <div
        ref={viewportRef}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        className={`relative w-[92vw] h-[86vh] flex items-center justify-center overflow-hidden rounded-xl ${cursorClass}`}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
          className="will-change-transform flex items-center justify-center"
        >
          <img
            src={lightboxImage}
            alt="Expanded log preview"
            draggable={false}
            className="max-w-[90vw] max-h-[84vh] object-contain rounded-lg border border-[#242830] shadow-2xl pointer-events-none select-none"
          />
        </div>
      </div>

      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#131518]/90 border border-[#242830] text-[11px] text-[#9aa3af] pointer-events-none">
        Scroll to zoom · Drag or Space+drag to pan · Esc to close
      </div>
    </div>
  );
};
