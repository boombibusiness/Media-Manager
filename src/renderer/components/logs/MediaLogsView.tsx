import React, { useMemo, useRef, useState } from 'react';
import {
  ClipboardPaste,
  Eraser,
  GripVertical,
  Plus,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LogSortMode } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';
import {
  dropPositionToClass,
  getDropPosition,
  reorderList,
  type DropPosition,
} from '../../utils/drag';

const MIN_CARD_HEIGHT = 160;
const MAX_CARD_HEIGHT = 340;
const ZOOM_STEP = 20;

export const MediaLogsView: React.FC = () => {
  const logs = useAppStore((s) => s.logs);
  const setLogsState = useAppStore((s) => s.setLogsState);
  const saveLogsState = useAppStore((s) => s.saveLogsState);
  const logSort = useAppStore((s) => s.filters.log);
  const updateFilters = useAppStore((s) => s.updateFilters);
  const logCardSize = useAppStore((s) => s.settings.logCardSize);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const openConfirm = useAppStore((s) => s.openConfirm);
  const setLightboxImage = useAppStore((s) => s.setLightboxImage);
  const pushLog = useAppStore((s) => s.pushLog);
  const pushToast = useAppStore((s) => s.pushToast);

  const [showAddSlot, setShowAddSlot] = useState(false);
  const [newSlotName, setNewSlotName] = useState('');
  const [slotError, setSlotError] = useState('');

  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState('');
  const addSlotBackdrop = useBackdropDismiss(() => setShowAddSlot(false));
  const renameSlotBackdrop = useBackdropDismiss(() => setRenameTarget(null));

  const [draggedSlot, setDraggedSlot] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ slot: string; pos: DropPosition } | null>(null);
  const [imgDragHover, setImgDragHover] = useState<string | null>(null);

  const imgBoxRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const previewHeight = Math.max(
    MIN_CARD_HEIGHT,
    Math.min(MAX_CARD_HEIGHT, Number(logCardSize) || 220)
  );
  // Scales smoothly from ~270px (3 compact cols) through ~350px (2 standard cols) up to ~470px (1-2 large cols)
  const cardMinWidth = Math.round(90 + previewHeight * 1.12);

  const setCardSize = (next: number) => {
    const clamped = Math.max(MIN_CARD_HEIGHT, Math.min(MAX_CARD_HEIGHT, next));
    updateSettings({ logCardSize: clamped });
  };

  const sortedSlots = useMemo(() => {
    const items = logs.slots.map((platform) => {
      const data = logs.data[platform] ?? { img: '', date: 'Never', updatedAt: 0 };
      const timestamp =
        data.updatedAt || (data.date && data.date !== 'Never' ? Date.parse(data.date) || 0 : 0);
      return { platform, data, timestamp };
    });

    if (logSort === 'newest') items.sort((a, b) => b.timestamp - a.timestamp);
    if (logSort === 'az') items.sort((a, b) => a.platform.localeCompare(b.platform));
    if (logSort === 'za') items.sort((a, b) => b.platform.localeCompare(a.platform));
    return items;
  }, [logs, logSort]);

  const handleAddSlot = async (position: 'top' | 'bottom') => {
    const trimmed = newSlotName.trim();
    if (!trimmed) return;
    if (logs.slots.includes(trimmed)) {
      setSlotError('A tracking slot with this name already exists.');
      return;
    }
    const nextSlots =
      position === 'bottom' ? [...logs.slots, trimmed] : [trimmed, ...logs.slots];
    await saveLogsState({ ...logs, slots: nextSlots });
    setNewSlotName('');
    setSlotError('');
    setShowAddSlot(false);
  };

  const handleRenameSlot = async () => {
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === renameTarget) {
      setRenameTarget(null);
      return;
    }
    if (logs.slots.includes(trimmed)) {
      setRenameError('A tracking slot with this name already exists.');
      return;
    }
    const nextSlots = logs.slots.map((s) => (s === renameTarget ? trimmed : s));
    const nextData = { ...logs.data };
    if (nextData[renameTarget]) {
      nextData[trimmed] = nextData[renameTarget];
      delete nextData[renameTarget];
    }
    await saveLogsState({ slots: nextSlots, data: nextData });
    setRenameTarget(null);
    setRenameError('');
  };

  const handleSaveDroppedImage = async (platform: string, file: File) => {
    if (!file.type.startsWith('image/')) return;
    const buf = await file.arrayBuffer();
    const res = await window.api.saveLogImageFromBuffer(platform, file.name, buf);
    if (res.ok && res.data) {
      setLogsState(res.data);
    } else if (res.error) {
      pushLog(res.error, 'error');
      pushToast(res.error, 'error');
    }
  };

  const handlePasteClipboardImage = async (platform: string) => {
    const res = await window.api.saveLogImageFromClipboard(platform);
    if (res.ok && res.data) {
      setLogsState(res.data);
    } else if (res.error) {
      pushLog(res.error, 'warn');
      pushToast(res.error, 'warn');
    }
  };

  const zoomLabel =
    previewHeight <= 180 ? 'Compact' : previewHeight >= 300 ? 'Large' : 'Standard';

  return (
    <div id="logsView" className="flex-1 flex flex-col min-h-0">
      {/* Top Header */}
      <header className="h-[52px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between gap-4 bg-[#0d0e10]">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-[14px] font-semibold text-[#eceef2] m-0 shrink-0">Media logs</h2>
          <select
            id="logSort"
            className="mm-select"
            value={logSort}
            onChange={(e) => updateFilters({ log: e.target.value as LogSortMode })}
          >
            <option value="custom">Custom order</option>
            <option value="newest">Recently updated</option>
            <option value="az">Name A–Z</option>
            <option value="za">Name Z–A</option>
          </select>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {/* Card Size / Zoom Control */}
          <div
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#131518] border border-[#242830]"
            title={`Card size: ${zoomLabel} (${previewHeight}px)`}
          >
            <button
              type="button"
              className="mm-icon-btn w-5 h-5"
              disabled={previewHeight <= MIN_CARD_HEIGHT}
              onClick={() => setCardSize(previewHeight - ZOOM_STEP)}
              title="Smaller cards"
            >
              <ZoomOut size={13} />
            </button>
            <input
              type="range"
              aria-label="Card size"
              min={MIN_CARD_HEIGHT}
              max={MAX_CARD_HEIGHT}
              step={ZOOM_STEP}
              value={previewHeight}
              onChange={(e) => setCardSize(Number(e.target.value))}
              className="mm-range w-[76px] h-1"
            />
            <button
              type="button"
              className="mm-icon-btn w-5 h-5"
              disabled={previewHeight >= MAX_CARD_HEIGHT}
              onClick={() => setCardSize(previewHeight + ZOOM_STEP)}
              title="Larger cards"
            >
              <ZoomIn size={13} />
            </button>
            <span className="text-[11px] text-[#9aa3af] w-[50px] text-right select-none">
              {zoomLabel}
            </span>
          </div>

          <button
            type="button"
            className="mm-btn mm-btn-accent py-1.5 px-3 text-[12px]"
            onClick={() => {
              setNewSlotName('');
              setSlotError('');
              setShowAddSlot(true);
            }}
          >
            <Plus size={14} />
            Custom slot
          </button>

          <button
            type="button"
            className="mm-btn mm-btn-danger py-1.5 px-3 text-[12px]"
            onClick={() =>
              openConfirm({
                title: 'Clear all logs',
                text: 'Clear all images and completion dates from every tracking slot?',
                confirmLabel: 'Clear all',
                isDanger: true,
                onConfirm: async () => {
                  const res = await window.api.clearAllLogs();
                  if (res.ok && res.data) setLogsState(res.data);
                },
              })
            }
          >
            <Trash2 size={13} />
            Clear all
          </button>
        </div>
      </header>

      {/* Main Scrollable Area */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[1160px] mx-auto pb-6">
          <div
            id="logsGrid"
            className="grid gap-4"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${cardMinWidth}px), 1fr))`,
            }}
          >
            {sortedSlots.map(({ platform, data }) => {
              const isCustom = logSort === 'custom';
              const dragClass =
                hoverTarget && hoverTarget.slot === platform
                  ? dropPositionToClass(hoverTarget.pos, true)
                  : '';
              const hasImage = Boolean(data.img);
              const imgSrc = hasImage
                ? window.api.toMediaUrl(data.img, data.updatedAt || 1)
                : '';

              return (
                <div
                  key={platform}
                  draggable={isCustom}
                  onClick={() => imgBoxRefs.current[platform]?.focus()}
                  onDragStart={(e) => {
                    if (!isCustom) return;
                    e.stopPropagation();
                    setDraggedSlot(platform);
                  }}
                  onDragOver={(e) => {
                    if (!isCustom || !draggedSlot) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setHoverTarget({ slot: platform, pos: getDropPosition(e, true) });
                  }}
                  onDragLeave={(e) => {
                    if (!isCustom) return;
                    e.stopPropagation();
                    if (hoverTarget?.slot === platform) setHoverTarget(null);
                  }}
                  onDrop={(e) => {
                    if (!isCustom || !draggedSlot) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const pos = hoverTarget?.pos ?? getDropPosition(e, true);
                    setHoverTarget(null);
                    const reordered = reorderList(logs.slots, draggedSlot, platform, pos, (s) => s);
                    setDraggedSlot(null);
                    if (reordered) saveLogsState({ ...logs, slots: reordered });
                  }}
                  onDragEnd={() => {
                    setDraggedSlot(null);
                    setHoverTarget(null);
                  }}
                  className={`min-w-0 rounded-xl bg-[#1a1d21] border border-[#242830] hover:border-[#343a46] p-3.5 flex flex-col gap-2.5 transition-colors ${
                    isCustom ? 'cursor-grab active:cursor-grabbing' : ''
                  } ${dragClass}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {isCustom && <GripVertical size={13} className="text-[#4a515d] shrink-0" />}
                        <span
                          title="Double-click to rename"
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRenameTarget(platform);
                            setRenameValue(platform);
                            setRenameError('');
                          }}
                          className="text-[13.5px] font-semibold text-[#aec6cf] hover:text-[#eceef2] cursor-pointer truncate select-none transition-colors"
                        >
                          {platform}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#656e7c] tabular-nums mt-0.5 truncate">
                        Last updated: {data.date || 'Never'}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {(hasImage || (data.date && data.date !== 'Never')) && (
                        <button
                          type="button"
                          className="mm-icon-btn w-7 h-7"
                          title="Clear slot image and timestamp"
                          onClick={() =>
                            openConfirm({
                              title: 'Clear tracking slot',
                              text: `Clear completion data and image for "${platform}"?`,
                              confirmLabel: 'Clear',
                              isDanger: false,
                              onConfirm: async () => {
                                const res = await window.api.clearLog(platform);
                                if (res.ok && res.data) setLogsState(res.data);
                              },
                            })
                          }
                        >
                          <Eraser size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="mm-icon-btn danger w-7 h-7"
                        title="Delete tracking slot"
                        onClick={() =>
                          openConfirm({
                            title: 'Delete tracking slot',
                            text: `Permanently delete the "${platform}" tracking slot?`,
                            confirmLabel: 'Delete',
                            isDanger: true,
                            onConfirm: async () => {
                              const res = await window.api.removeLogSlot(platform);
                              if (res.ok && res.data) setLogsState(res.data);
                            },
                          })
                        }
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Fixed-Height Image Preview Surface */}
                  <div
                    ref={(el) => {
                      imgBoxRefs.current[platform] = el;
                    }}
                    tabIndex={0}
                    style={{ height: `${previewHeight}px` }}
                    title={
                      hasImage
                        ? 'Double-click to expand image'
                        : 'Click and press Ctrl+V or drop an image'
                    }
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (hasImage) setLightboxImage(imgSrc);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setImgDragHover(platform);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (imgDragHover === platform) setImgDragHover(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setImgDragHover(null);
                      const file = e.dataTransfer.files?.[0];
                      if (file) handleSaveDroppedImage(platform, file);
                    }}
                    onKeyDown={(e) => {
                      if (e.ctrlKey && e.key.toLowerCase() === 'v') {
                        e.preventDefault();
                        e.stopPropagation();
                        handlePasteClipboardImage(platform);
                      }
                    }}
                    className={`w-full rounded-lg overflow-hidden flex flex-col items-center justify-center cursor-pointer outline-none transition-colors ${
                      imgDragHover === platform
                        ? 'bg-[#aec6cf]/10 border-2 border-dashed border-[#aec6cf]'
                        : hasImage
                          ? 'bg-[#0d0e10] border border-[#242830] focus:border-[#aec6cf]'
                          : 'bg-[#101215] border border-dashed border-[#343a46] hover:border-[#4c5564] focus:border-[#aec6cf]'
                    }`}
                  >
                    {hasImage ? (
                      <img
                        src={imgSrc}
                        alt={platform}
                        className="w-full h-full object-contain pointer-events-none"
                      />
                    ) : (
                      <div className="flex flex-col items-center text-center px-4 text-[#656e7c] pointer-events-none">
                        <ClipboardPaste size={18} className="mb-1.5 opacity-80" />
                        <span className="text-[12px] text-[#9aa3af]">
                          Click here, then press Ctrl+V
                        </span>
                        <span className="text-[11px] text-[#656e7c] mt-0.5">
                          or drag and drop a screenshot
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Add Custom Slot Modal */}
      {showAddSlot && (
        <div className="mm-backdrop z-40" {...addSlotBackdrop}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[380px] rounded-xl bg-[#131518] border border-[#242830] p-6 shadow-2xl"
          >
            <h3 className="text-[15px] font-semibold text-[#eceef2] m-0 mb-4">
              New tracking slot
            </h3>
            <input
              type="text"
              autoFocus
              placeholder="Enter platform name..."
              value={newSlotName}
              onChange={(e) => {
                setNewSlotName(e.target.value);
                setSlotError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddSlot('top');
                if (e.key === 'Escape') setShowAddSlot(false);
              }}
              className="mm-input mb-2"
            />
            {slotError && <div className="text-[12px] text-[#e06c75] mb-3">{slotError}</div>}
            <div className="flex gap-2 mt-4">
              <button
                type="button"
                className="mm-btn mm-btn-accent flex-1"
                onClick={() => handleAddSlot('top')}
              >
                Add to top
              </button>
              <button
                type="button"
                className="mm-btn mm-btn-secondary flex-1"
                onClick={() => handleAddSlot('bottom')}
              >
                Add to bottom
              </button>
            </div>
            <button
              type="button"
              className="mm-btn mm-btn-ghost w-full mt-2"
              onClick={() => setShowAddSlot(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Rename Slot Modal */}
      {renameTarget && (
        <div className="mm-backdrop z-40" {...renameSlotBackdrop}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[380px] rounded-xl bg-[#131518] border border-[#242830] p-6 shadow-2xl"
          >
            <h3 className="text-[15px] font-semibold text-[#eceef2] m-0 mb-4">
              Rename tracking slot
            </h3>
            <input
              type="text"
              autoFocus
              placeholder="Enter new name..."
              value={renameValue}
              onChange={(e) => {
                setRenameValue(e.target.value);
                setRenameError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRenameSlot();
                if (e.key === 'Escape') setRenameTarget(null);
              }}
              className="mm-input mb-2"
            />
            {renameError && <div className="text-[12px] text-[#e06c75] mb-3">{renameError}</div>}
            <div className="flex gap-2 mt-4">
              <button
                type="button"
                className="mm-btn mm-btn-accent flex-1"
                onClick={handleRenameSlot}
              >
                Save
              </button>
              <button
                type="button"
                className="mm-btn mm-btn-secondary flex-1"
                onClick={() => setRenameTarget(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
