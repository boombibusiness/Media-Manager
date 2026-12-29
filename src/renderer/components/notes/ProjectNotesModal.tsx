import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, ExternalLink, GripVertical, Pencil, Plus, StickyNote, X } from 'lucide-react';
import type { ProjectNotesData, TimestampItem, TimestampTab } from '../../../shared/types';
import {
  buildPlatformTimestampUrl,
  inspectTimestampSourceUrl,
} from '../../../shared/clip-range';
import { useAppStore } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';
import {
  formatTimestampInput,
  secondsToTimestamp,
  timeToSeconds,
} from '../../utils/format';
import {
  dropPositionToClass,
  getDropPosition,
  reorderList,
  type DropPosition,
} from '../../utils/drag';

const SAVE_DEBOUNCE_MS = 350;

function summarizeNotesMeta(notes: ProjectNotesData): {
  hasText: boolean;
  timestampCount: number;
} {
  return {
    hasText: Boolean(notes.text?.trim()),
    timestampCount: notes.tabs.reduce((sum, t) => sum + (t.timestamps?.length ?? 0), 0),
  };
}

export const ProjectNotesModal: React.FC = () => {
  const showNotesModal = useAppStore((s) => s.showNotesModal);
  const setShowNotesModal = useAppStore((s) => s.setShowNotesModal);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveProjectNotesMeta = useAppStore((s) => s.setActiveProjectNotesMeta);
  const openConfirm = useAppStore((s) => s.openConfirm);
  const pushLog = useAppStore((s) => s.pushLog);
  const pushToast = useAppStore((s) => s.pushToast);

  const [data, setData] = useState<ProjectNotesData | null>(null);
  const [timeInput, setTimeInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameTabValue, setRenameTabValue] = useState('');

  // Inline timestamp edit state
  const [editingTsId, setEditingTsId] = useState<string | null>(null);
  const [editTsTime, setEditTsTime] = useState('');
  const [editTsNote, setEditTsNote] = useState('');

  const [draggedTsId, setDraggedTsId] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ id: string; pos: DropPosition } | null>(null);

  // Debounced disk persistence refs (always flushed on close or unmount)
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ projectPath: string; payload: ProjectNotesData } | null>(null);

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (pending) {
      pendingSaveRef.current = null;
      window.api.saveProjectNotes(pending.projectPath, pending.payload);
    }
  }, []);

  const handleClose = useCallback(() => {
    flushPendingSave();
    setEditingTsId(null);
    setRenamingTabId(null);
    setShowNotesModal(false);
  }, [flushPendingSave, setShowNotesModal]);

  const backdropDismiss = useBackdropDismiss(handleClose);

  useEffect(() => {
    if (!showNotesModal || !activeProject) return;
    let cancelled = false;
    window.api.getProjectNotes(activeProject.path).then((loaded) => {
      if (!cancelled) {
        setData(loaded);
        setActiveProjectNotesMeta(summarizeNotesMeta(loaded));
      }
    });
    return () => {
      cancelled = true;
      flushPendingSave();
    };
  }, [showNotesModal, activeProject, setActiveProjectNotesMeta, flushPendingSave]);

  useEffect(() => {
    if (!showNotesModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !renamingTabId && !editingTsId) {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showNotesModal, renamingTabId, editingTsId, handleClose]);

  const activeTab: TimestampTab | null = useMemo(() => {
    if (!data) return null;
    return data.tabs.find((t) => t.id === data.activeTabId) ?? data.tabs[0] ?? null;
  }, [data]);

  if (!showNotesModal || !activeProject || !data || !activeTab) return null;

  const persistImmediate = (next: ProjectNotesData) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = null;
    setData(next);
    setActiveProjectNotesMeta(summarizeNotesMeta(next));
    window.api.saveProjectNotes(activeProject.path, next);
  };

  const persistDebounced = (next: ProjectNotesData) => {
    setData(next);
    setActiveProjectNotesMeta(summarizeNotesMeta(next));
    pendingSaveRef.current = { projectPath: activeProject.path, payload: next };
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const pending = pendingSaveRef.current;
      if (pending) {
        pendingSaveRef.current = null;
        window.api.saveProjectNotes(pending.projectPath, pending.payload);
      }
    }, SAVE_DEBOUNCE_MS);
  };

  const updateActiveTab = (updater: (tab: TimestampTab) => TimestampTab, debounced = false) => {
    const next: ProjectNotesData = {
      ...data,
      tabs: data.tabs.map((t) => (t.id === activeTab.id ? updater(t) : t)),
    };
    if (debounced) persistDebounced(next);
    else persistImmediate(next);
  };

  const handleAddTab = () => {
    const newTab: TimestampTab = {
      id: `tab_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name: `Video ${data.tabs.length + 1}`,
      sourceUrl: '',
      sort: 'chrono',
      timestamps: [],
    };
    setEditingTsId(null);
    persistImmediate({
      ...data,
      tabs: [...data.tabs, newTab],
      activeTabId: newTab.id,
    });
  };

  const handleDeleteTab = (tabId: string) => {
    let remaining = data.tabs.filter((t) => t.id !== tabId);
    if (remaining.length === 0) {
      remaining = [
        {
          id: `tab_${Date.now().toString(36)}`,
          name: 'Video 1',
          sourceUrl: '',
          sort: 'chrono',
          timestamps: [],
        },
      ];
    }
    setEditingTsId(null);
    persistImmediate({
      ...data,
      tabs: remaining,
      activeTabId: data.activeTabId === tabId ? remaining[0].id : data.activeTabId,
    });
  };

  const finishTabRename = (tabId: string, fallbackName: string) => {
    const trimmed = renameTabValue.trim() || fallbackName;
    persistImmediate({
      ...data,
      tabs: data.tabs.map((t) => (t.id === tabId ? { ...t, name: trimmed } : t)),
    });
    setRenamingTabId(null);
  };

  const handleSortChange = (newSort: 'chrono' | 'custom') => {
    updateActiveTab((tab) => {
      const nextTimestamps = [...tab.timestamps];
      if (newSort === 'custom' && tab.sort === 'chrono') {
        nextTimestamps.sort(
          (a, b) => (timeToSeconds(a.time) ?? 0) - (timeToSeconds(b.time) ?? 0)
        );
      }
      return { ...tab, sort: newSort, timestamps: nextTimestamps };
    });
  };

  const handleAddTimestamp = () => {
    const rawTime = timeInput.trim();
    const sec = timeToSeconds(rawTime);
    if (!rawTime || sec === null) {
      pushLog('Enter a timestamp like 12:34 or 1:02:34.', 'warn');
      pushToast('Enter a timestamp like 12:34 or 1:02:34', 'warn');
      return;
    }
    const normalized = secondsToTimestamp(sec) ?? rawTime;
    const newItem: TimestampItem = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      time: normalized,
      note: noteInput.trim(),
    };
    updateActiveTab((tab) => ({
      ...tab,
      timestamps: [...tab.timestamps, newItem],
    }));
    setTimeInput('');
    setNoteInput('');
  };

  const startEditTimestamp = (item: TimestampItem) => {
    const displayTime = secondsToTimestamp(timeToSeconds(item.time)) ?? item.time;
    setEditingTsId(item.id);
    setEditTsTime(displayTime);
    setEditTsNote(item.note);
  };

  const commitEditTimestamp = () => {
    if (!editingTsId) return;
    const rawTime = editTsTime.trim();
    const sec = timeToSeconds(rawTime);
    if (!rawTime || sec === null) {
      pushToast('Enter a valid timestamp like 0:30 or 1:02:34', 'warn');
      return;
    }
    const normalized = secondsToTimestamp(sec) ?? rawTime;
    const targetId = editingTsId;
    updateActiveTab((tab) => ({
      ...tab,
      timestamps: tab.timestamps.map((item) =>
        item.id === targetId ? { ...item, time: normalized, note: editTsNote.trim() } : item
      ),
    }));
    setEditingTsId(null);
  };

  const handleOpenTimestamp = async (time: string) => {
    const url = buildPlatformTimestampUrl(activeTab.sourceUrl, time);
    if (!url) return;
    const res = await window.api.openExternal(url);
    if (!res.ok && res.error) pushLog(res.error, 'warn');
  };

  const isCustom = activeTab.sort === 'custom';
  const displayedTimestamps = isCustom
    ? activeTab.timestamps
    : [...activeTab.timestamps].sort(
        (a, b) => (timeToSeconds(a.time) ?? 0) - (timeToSeconds(b.time) ?? 0)
      );

  const sourceInfo = inspectTimestampSourceUrl(activeTab.sourceUrl);
  const canJumpTimestamp = sourceInfo.validUrl && sourceInfo.supportsTimestamp;

  return (
    <div id="notesModal" className="mm-backdrop z-40" {...backdropDismiss}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[580px] max-w-[92vw] max-h-[88vh] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#242830] flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <StickyNote size={15} className="text-[#aec6cf] shrink-0" />
            <h3 className="text-[14px] font-semibold text-[#eceef2] m-0 truncate">
              Project notes — {activeProject.name}
            </h3>
          </div>
          <button type="button" className="mm-icon-btn" onClick={handleClose}>
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex flex-col gap-5">
          <div>
            <label className="block text-[12px] font-medium text-[#9aa3af] mb-1.5">
              General notes
            </label>
            <textarea
              id="projectNotesText"
              placeholder="Free-form notes for this project..."
              value={data.text}
              onChange={(e) => persistDebounced({ ...data, text: e.target.value })}
              className="mm-input h-[90px] resize-y text-[12.5px]"
            />
          </div>

          <div className="pt-4 border-t border-[#242830] flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#eceef2]">
                <Clock size={14} className="text-[#aec6cf]" />
                Timestamps
                <span className="text-[11px] font-normal text-[#656e7c]">(clip marking)</span>
              </div>

              <select
                id="tsSortSelect"
                className="mm-select text-[11.5px] py-1"
                value={activeTab.sort}
                onChange={(e) => handleSortChange(e.target.value as 'chrono' | 'custom')}
              >
                <option value="chrono">Chronological</option>
                <option value="custom">Custom order</option>
              </select>
            </div>

            {/* Video Tabs Bar */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {data.tabs.map((tab) => {
                const isActive = tab.id === activeTab.id;
                const isRenaming = renamingTabId === tab.id;

                return (
                  <div
                    key={tab.id}
                    title="Click to select, double-click to rename"
                    onClick={() => {
                      if (data.activeTabId !== tab.id) {
                        setEditingTsId(null);
                        persistImmediate({ ...data, activeTabId: tab.id });
                      }
                    }}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] border cursor-pointer whitespace-nowrap select-none transition-colors ${
                      isActive
                        ? 'bg-[#aec6cf]/14 border-[#aec6cf]/45 text-[#aec6cf] font-medium'
                        : 'bg-[#1a1d21] border-[#242830] text-[#9aa3af] hover:text-[#eceef2]'
                    }`}
                  >
                    {isRenaming ? (
                      <input
                        type="text"
                        autoFocus
                        value={renameTabValue}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameTabValue(e.target.value)}
                        onBlur={() => finishTabRename(tab.id, tab.name)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') finishTabRename(tab.id, tab.name);
                          if (e.key === 'Escape') setRenamingTabId(null);
                        }}
                        className="bg-[#0d0e10] text-[#eceef2] border border-[#aec6cf] rounded px-1.5 py-0.5 text-[11.5px] w-[84px] outline-none"
                      />
                    ) : (
                      <span
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setRenamingTabId(tab.id);
                          setRenameTabValue(tab.name);
                        }}
                      >
                        {tab.name || 'Video'}
                      </span>
                    )}

                    {data.tabs.length > 1 && (
                      <button
                        type="button"
                        title="Delete tab"
                        onClick={(e) => {
                          e.stopPropagation();
                          openConfirm({
                            title: 'Delete video tab',
                            text: `Permanently delete "${tab.name}" and all its timestamps?`,
                            confirmLabel: 'Delete',
                            isDanger: true,
                            onConfirm: () => handleDeleteTab(tab.id),
                          });
                        }}
                        className="text-[#656e7c] hover:text-[#e06c75] bg-transparent border-none p-0 cursor-pointer flex items-center"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={handleAddTab}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] bg-transparent border border-dashed border-[#343a46] text-[#9aa3af] hover:text-[#eceef2] hover:border-[#4c5564] cursor-pointer whitespace-nowrap"
              >
                <Plus size={11} />
                Add tab
              </button>
            </div>

            <div className="flex flex-col gap-1">
              <input
                type="text"
                id="notesSourceUrl"
                placeholder="Source video URL (YouTube, Twitch, or Vimeo — makes timestamps clickable)"
                value={activeTab.sourceUrl}
                onChange={(e) =>
                  updateActiveTab((tab) => ({ ...tab, sourceUrl: e.target.value }), true)
                }
                className={`mm-input text-[12px] ${
                  !sourceInfo.empty && !sourceInfo.validUrl ? '!border-[#e5c07b]/60' : ''
                }`}
              />
              {!sourceInfo.empty && !sourceInfo.validUrl && (
                <div className="text-[11px] text-[#e5c07b]">
                  Enter a valid URL (e.g., https://youtu.be/...) to enable clickable timestamps.
                </div>
              )}
              {sourceInfo.validUrl && !sourceInfo.supportsTimestamp && (
                <div className="text-[11px] text-[#656e7c]">
                  Clickable jump links support YouTube, Twitch, and Vimeo URLs.
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                id="tsTimeInput"
                placeholder="mm:ss"
                maxLength={8}
                value={timeInput}
                onChange={(e) => setTimeInput(formatTimestampInput(e.target.value))}
                onBlur={() => {
                  const sec = timeToSeconds(timeInput);
                  if (sec !== null) setTimeInput(secondsToTimestamp(sec) ?? timeInput);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddTimestamp();
                }}
                className="mm-input w-[84px] shrink-0 text-[12px] tabular-nums text-center"
              />
              <input
                type="text"
                id="tsNoteInput"
                placeholder="Note (e.g., great reaction)"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddTimestamp();
                }}
                className="mm-input flex-1 text-[12px]"
              />
              <button
                type="button"
                className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px]"
                onClick={handleAddTimestamp}
              >
                <Plus size={13} />
                Add
              </button>
            </div>

            <div
              id="timestampList"
              className="flex flex-col gap-1.5 max-h-[210px] overflow-y-auto"
            >
              {displayedTimestamps.length === 0 ? (
                <div className="text-[12px] text-[#656e7c] py-3 text-center">
                  No timestamps yet.
                </div>
              ) : (
                displayedTimestamps.map((t) => {
                  const displayTime = secondsToTimestamp(timeToSeconds(t.time)) ?? t.time;
                  const isEditingRow = editingTsId === t.id;
                  const dragClass =
                    hoverTarget && hoverTarget.id === t.id
                      ? dropPositionToClass(hoverTarget.pos, false)
                      : '';

                  if (isEditingRow) {
                    return (
                      <div
                        key={t.id}
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#101215] border border-[#aec6cf]/45"
                      >
                        <input
                          type="text"
                          autoFocus
                          maxLength={8}
                          value={editTsTime}
                          onChange={(e) => setEditTsTime(formatTimestampInput(e.target.value))}
                          onBlur={() => {
                            const sec = timeToSeconds(editTsTime);
                            if (sec !== null) {
                              setEditTsTime(secondsToTimestamp(sec) ?? editTsTime);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEditTimestamp();
                            if (e.key === 'Escape') setEditingTsId(null);
                          }}
                          className="mm-input w-[76px] py-1 px-1.5 text-[12px] tabular-nums text-center shrink-0"
                        />
                        <input
                          type="text"
                          value={editTsNote}
                          placeholder="Note"
                          onChange={(e) => setEditTsNote(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEditTimestamp();
                            if (e.key === 'Escape') setEditingTsId(null);
                          }}
                          className="mm-input flex-1 py-1 px-2 text-[12px]"
                        />
                        <button
                          type="button"
                          className="mm-icon-btn w-6 h-6 text-[#6ec498]"
                          title="Save changes (Enter)"
                          onClick={commitEditTimestamp}
                        >
                          <Check size={13} />
                        </button>
                        <button
                          type="button"
                          className="mm-icon-btn w-6 h-6"
                          title="Cancel (Esc)"
                          onClick={() => setEditingTsId(null)}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={t.id}
                      draggable={isCustom}
                      onDragStart={(e) => {
                        if (!isCustom) return;
                        e.stopPropagation();
                        setDraggedTsId(t.id);
                      }}
                      onDragOver={(e) => {
                        if (!isCustom || !draggedTsId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setHoverTarget({ id: t.id, pos: getDropPosition(e, false) });
                      }}
                      onDragLeave={(e) => {
                        if (!isCustom) return;
                        e.stopPropagation();
                        if (hoverTarget?.id === t.id) setHoverTarget(null);
                      }}
                      onDrop={(e) => {
                        if (!isCustom || !draggedTsId) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const pos = hoverTarget?.pos ?? getDropPosition(e, false);
                        setHoverTarget(null);
                        const reordered = reorderList(
                          activeTab.timestamps,
                          draggedTsId,
                          t.id,
                          pos,
                          (x) => x.id
                        );
                        setDraggedTsId(null);
                        if (reordered) {
                          updateActiveTab((tab) => ({ ...tab, timestamps: reordered }));
                        }
                      }}
                      onDragEnd={() => {
                        setDraggedTsId(null);
                        setHoverTarget(null);
                      }}
                      className={`group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#1a1d21] border border-[#242830] ${
                        isCustom ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${dragClass}`}
                    >
                      <div
                        className="flex items-center gap-2 min-w-0 flex-1 text-[12.5px]"
                        onDoubleClick={() => startEditTimestamp(t)}
                        title="Double-click to edit"
                      >
                        {isCustom && <GripVertical size={12} className="text-[#4a515d] shrink-0" />}
                        {canJumpTimestamp ? (
                          <a
                            href="#"
                            onClick={(e) => {
                              e.preventDefault();
                              handleOpenTimestamp(displayTime);
                            }}
                            className="inline-flex items-center gap-1 text-[#aec6cf] hover:text-[#eceef2] font-semibold tabular-nums no-underline shrink-0"
                          >
                            {displayTime}
                            <ExternalLink size={11} />
                          </a>
                        ) : (
                          <span className="text-[#9aa3af] font-semibold tabular-nums shrink-0">
                            {displayTime}
                          </span>
                        )}
                        <span className="text-[#d4d8e0] truncate">{t.note}</span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          className="mm-icon-btn w-6 h-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                          title="Edit timestamp"
                          onClick={() => startEditTimestamp(t)}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="mm-icon-btn danger w-6 h-6"
                          title="Remove timestamp"
                          onClick={() =>
                            updateActiveTab((tab) => ({
                              ...tab,
                              timestamps: tab.timestamps.filter((x) => x.id !== t.id),
                            }))
                          }
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#242830] flex justify-end">
          <button type="button" className="mm-btn mm-btn-accent px-5" onClick={handleClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
