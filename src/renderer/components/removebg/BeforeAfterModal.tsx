import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, MoveHorizontal, X } from 'lucide-react';
import type { RemoveBgJobItem } from '../../store/useAppStore';

interface BeforeAfterModalProps {
  job: RemoveBgJobItem | null;
  onClose: () => void;
}

export const BeforeAfterModal: React.FC<BeforeAfterModalProps> = ({ job, onClose }) => {
  const [split, setSplit] = useState(50);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    setSplit(50);
  }, [job?.id]);

  useEffect(() => {
    if (!job) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [job, onClose]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplit(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
  }, []);

  if (!job || !job.outputPath) return null;

  const originalUrl = window.api.toMediaUrl(job.inputPath);
  const cutoutUrl = window.api.toMediaUrl(job.outputPath, job.completedAt ?? Date.now());

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const elapsedLabel =
    typeof job.elapsedMs === 'number' ? `${(job.elapsedMs / 1000).toFixed(1)}s` : null;

  return (
    <div className="mm-backdrop z-50 p-6" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-fit max-w-[92vw] max-h-[90vh] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="h-[48px] shrink-0 px-4 border-b border-[#242830] flex items-center justify-between gap-4">
          <div className="min-w-0 flex items-center gap-2.5">
            <span className="text-[13.5px] font-semibold text-[#eceef2] truncate max-w-[420px]">
              {job.fileName}
            </span>
            {elapsedLabel && (
              <span className="px-2 py-0.5 rounded-md bg-[#1a1d21] border border-[#242830] text-[11px] text-[#9aa3af] tabular-nums shrink-0">
                {elapsedLabel}
                {job.provider ? ` · ${job.provider.toUpperCase()}` : ''}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              className="mm-btn mm-btn-secondary py-1 px-2.5 text-[12px]"
              onClick={() => job.outputPath && window.api.revealFile(job.outputPath)}
            >
              <FolderOpen size={13} />
              Reveal cutout
            </button>
            <button
              type="button"
              className="mm-icon-btn"
              onClick={onClose}
              title="Close preview"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Interactive Before / After Checkerboard Stage */}
        <div className="p-4 flex items-center justify-center bg-[#0d0e10] overflow-hidden">
          <div
            ref={stageRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative inline-block overflow-hidden rounded-lg border border-[#242830] mm-checkerboard select-none cursor-ew-resize touch-none"
          >
            {/* Cutout layer (full-width base, sets natural aspect ratio) */}
            <img
              src={cutoutUrl}
              alt="Cutout preview"
              draggable={false}
              className="block max-h-[64vh] max-w-[82vw] w-auto h-auto pointer-events-none select-none"
            />

            {/* Original layer clipped to left of split handle */}
            <img
              src={originalUrl}
              alt="Original preview"
              draggable={false}
              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
              className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
            />

            {/* Vertical divider line & grab handle */}
            <div
              style={{ left: `${split}%` }}
              className="absolute top-0 bottom-0 w-[2px] -translate-x-1/2 bg-[#aec6cf] shadow-[0_0_8px_rgba(0,0,0,0.85)] pointer-events-none"
            >
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#131518]/95 border border-[#aec6cf] text-[#aec6cf] flex items-center justify-center shadow-lg">
                <MoveHorizontal size={14} />
              </div>
            </div>

            {/* Corner labels */}
            <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#0d0e10]/80 border border-[#242830] text-[11px] font-medium text-[#eceef2] pointer-events-none">
              Original
            </span>
            <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-[#0d0e10]/80 border border-[#242830] text-[11px] font-medium text-[#aec6cf] pointer-events-none">
              Cutout (PNG)
            </span>
          </div>
        </div>

        {/* Footer controls */}
        <div className="px-4 py-3 border-t border-[#242830] bg-[#131518] flex items-center justify-between gap-4 flex-wrap">
          <div
            title={job.outputPath}
            className="text-[11px] font-mono text-[#656e7c] truncate max-w-[360px]"
          >
            {job.outputPath}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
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
              className="mm-range w-[160px]"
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
        </div>
      </div>
    </div>
  );
};
