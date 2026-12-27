import React, { useEffect, useMemo, useState } from 'react';
import type { ProjectNotesData, TimestampTab } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import {
  buildTimestampUrl,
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

export const ProjectNotesModal: React.FC = () => {
  const showNotesModal = useAppStore((s) => s.showNotesModal);
  const setShowNotesModal = useAppStore((s) => s.setShowNotesModal);
  const activeProject = useAppStore((s) => s.activeProject);
  const openConfirm = useAppStore((s) => s.openConfirm);
  const pushLog = useAppStore((s) => s.pushLog);

  const [data, setData] = useState<ProjectNotesData | null>(null);
  const [timeInput, setTimeInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameTabValue, setRenameTabValue] = useState('');

  const [draggedTsId, setDraggedTsId] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ id: string; pos: DropPosition } | null>(null);

  useEffect(() => {
    if (!showNotesModal || !activeProject) return;
    let cancelled = false;
    window.api.getProjectNotes(activeProject.path).then((loaded) => {
      if (!cancelled) setData(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [showNotesModal, activeProject]);

  const activeTab: TimestampTab | null = useMemo(() => {
    if (!data) return null;
    return data.tabs.find((t) => t.id === data.activeTabId) ?? data.tabs[0] ?? null;
  }, [data]);

  if (!showNotesModal || !activeProject || !data || !activeTab) return null;

  const persist = (next: ProjectNotesData) => {
    setData(next);
    window.api.saveProjectNotes(activeProject.path, next);
  };

  const updateActiveTab = (updater: (tab: TimestampTab) => TimestampTab) => {
    const next: ProjectNotesData = {
      ...data,
      tabs: data.tabs.map((t) => (t.id === activeTab.id ? updater(t) : t)),
    };
    persist(next);
  };

  const handleAddTab = () => {
    const newTab: TimestampTab = {
      id: `tab_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name: `Video ${data.tabs.length + 1}`,
      sourceUrl: '',
      sort: 'chrono',
      timestamps: [],
    };
    persist({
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
    persist({
      ...data,
      tabs: remaining,
      activeTabId: data.activeTabId === tabId ? remaining[0].id : data.activeTabId,
    });
  };

  const finishTabRename = (tabId: string, fallbackName: string) => {
    const trimmed = renameTabValue.trim() || fallbackName;
    persist({
      ...data,
      tabs: data.tabs.map((t) => (t.id === tabId ? { ...t, name: trimmed } : t)),
    });
    setRenamingTabId(null);
  };

  const handleSortChange = (newSort: 'chrono' | 'custom') => {
    updateActiveTab((tab) => {
      let nextTimestamps = [...tab.timestamps];
      if (newSort === 'custom' && tab.sort === 'chrono') {
        nextTimestamps.sort((a, b) => (timeToSeconds(a.time) ?? 0) - (timeToSeconds(b.time) ?? 0));
      }
      return { ...tab, sort: newSort, timestamps: nextTimestamps };
    });
  };

  const handleAddTimestamp = () => {
    const rawTime = timeInput.trim();
    const sec = timeToSeconds(rawTime);
    if (!rawTime || sec === null) {
      pushLog('Enter a timestamp like 12:34 or 1:02:34.', 'warn');
      return;
    }
    const normalized = secondsToTimestamp(sec) ?? rawTime;
    const newItem = {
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

  const handleOpenTimestamp = async (time: string) => {
    const url = buildTimestampUrl(activeTab.sourceUrl, time);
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
  const hasSource = Boolean(activeTab.sourceUrl.trim());

  return (
    <div id="notesModal" className="settings-modal" style={{ zIndex: 400 }}>
      <div className="settings-content" style={{ width: '500px' }}>
        <h3>Project Notes</h3>
        <textarea
          id="projectNotesText"
          placeholder="Free-form notes for this project..."
          style={{
            width: '100%',
            height: '85px',
            background: '#0a0a0a',
            color: '#fff',
            border: '1px solid #444',
            borderRadius: '6px',
            padding: '8px',
            fontSize: '12px',
            resize: 'vertical',
            boxSizing: 'border-box',
          }}
          value={data.text}
          onChange={(e) => persist({ ...data, text: e.target.value })}
        />

        <div style={{ marginTop: '15px', paddingTop: '15px', borderTop: '1px solid #222' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '8px',
            }}
          >
            <div style={{ fontSize: '13px', color: '#ccc' }}>
              Timestamps <span style={{ fontSize: '10px', color: '#666' }}>(clip-marking)</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <select
                id="tsSortSelect"
                className="sort-dropdown"
                style={{ fontSize: '10px', padding: '3px 6px' }}
                value={activeTab.sort}
                onChange={(e) => handleSortChange(e.target.value as 'chrono' | 'custom')}
              >
                <option value="chrono">Chronological</option>
                <option value="custom">Custom</option>
              </select>
            </div>
          </div>

          {/* Video Tabs Bar */}
          <div
            id="tsTabBar"
            style={{
              display: 'flex',
              gap: '6px',
              alignItems: 'center',
              overflowX: 'auto',
              paddingBottom: '6px',
              marginBottom: '10px',
              scrollbarWidth: 'thin',
            }}
          >
            {data.tabs.map((tab) => {
              const isActive = tab.id === activeTab.id;
              const isRenaming = renamingTabId === tab.id;

              return (
                <div
                  key={tab.id}
                  title="Click to select, double-click to rename"
                  onClick={() => {
                    if (data.activeTabId !== tab.id) {
                      persist({ ...data, activeTabId: tab.id });
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 8px',
                    fontSize: '11px',
                    borderRadius: '4px',
                    border: `1px solid ${isActive ? '#aec6cf' : '#333'}`,
                    background: isActive ? '#182428' : '#111',
                    color: isActive ? '#aec6cf' : '#888',
                    fontWeight: isActive ? 'bold' : 'normal',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    transition: '0.2s',
                    userSelect: 'none',
                  }}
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
                      style={{
                        background: '#000',
                        color: '#fff',
                        border: '1px solid #aec6cf',
                        borderRadius: '3px',
                        padding: '2px 4px',
                        fontSize: '11px',
                        width: '75px',
                        outline: 'none',
                      }}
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
                      className="icon-btn danger"
                      style={{
                        padding: '1px 5px',
                        fontSize: '9px',
                        lineHeight: 1,
                        borderRadius: '3px',
                        cursor: 'pointer',
                      }}
                      title="Delete Tab"
                      onClick={(e) => {
                        e.stopPropagation();
                        openConfirm({
                          title: 'Delete Video Tab',
                          text: `Permanently delete '${tab.name}' and all its timestamps?`,
                          confirmLabel: 'Delete',
                          isDanger: true,
                          onConfirm: () => handleDeleteTab(tab.id),
                        });
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
              );
            })}

            <button
              type="button"
              onClick={handleAddTab}
              style={{
                padding: '4px 8px',
                fontSize: '10px',
                background: 'transparent',
                border: '1px dashed #444',
                color: '#888',
                borderRadius: '4px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              + Add Tab
            </button>
          </div>

          <input
            type="text"
            id="notesSourceUrl"
            placeholder="Source video URL (optional - makes timestamps clickable)..."
            style={{ width: '100%', marginBottom: '8px' }}
            value={activeTab.sourceUrl}
            onChange={(e) =>
              updateActiveTab((tab) => ({ ...tab, sourceUrl: e.target.value }))
            }
          />

          <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
            <input
              type="text"
              id="tsTimeInput"
              placeholder="mm:ss"
              maxLength={8}
              style={{ width: '70px' }}
              value={timeInput}
              onChange={(e) => setTimeInput(formatTimestampInput(e.target.value))}
              onBlur={() => {
                const sec = timeToSeconds(timeInput);
                if (sec !== null) setTimeInput(secondsToTimestamp(sec) ?? timeInput);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddTimestamp();
              }}
            />
            <input
              type="text"
              id="tsNoteInput"
              placeholder="Note (e.g. great reaction)..."
              style={{ flex: 1 }}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddTimestamp();
              }}
            />
            <button
              type="button"
              className="btn-outline"
              style={{ padding: '6px 12px', fontSize: '10px' }}
              onClick={handleAddTimestamp}
            >
              + Add
            </button>
          </div>

          <div
            id="timestampList"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
              maxHeight: '160px',
              overflowY: 'auto',
            }}
          >
            {displayedTimestamps.length === 0 ? (
              <div style={{ fontSize: '11px', color: '#555', padding: '6px 0' }}>
                No timestamps yet.
              </div>
            ) : (
              displayedTimestamps.map((t) => {
                const displayTime = secondsToTimestamp(timeToSeconds(t.time)) ?? t.time;
                const dragClass =
                  hoverTarget && hoverTarget.id === t.id
                    ? dropPositionToClass(hoverTarget.pos, false)
                    : '';

                return (
                  <div
                    key={t.id}
                    className={`ts-item ${dragClass}`}
                    draggable={isCustom}
                    style={{ cursor: isCustom ? 'grab' : 'default' }}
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
                  >
                    <span style={{ fontSize: '12px', display: 'flex', alignItems: 'center' }}>
                      {isCustom && (
                        <span
                          style={{
                            color: '#555',
                            marginRight: '8px',
                            fontSize: '10px',
                            userSelect: 'none',
                          }}
                        >
                          ⋮⋮
                        </span>
                      )}
                      {hasSource ? (
                        <a
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            handleOpenTimestamp(displayTime);
                          }}
                          style={{ color: '#aec6cf', textDecoration: 'none', fontWeight: 'bold' }}
                        >
                          {displayTime}
                        </a>
                      ) : (
                        <span style={{ color: '#888', fontWeight: 'bold' }}>{displayTime}</span>
                      )}
                      <span style={{ color: '#ccc', marginLeft: '8px' }}>{t.note}</span>
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{
                        padding: '2px 6px',
                        fontSize: '11px',
                        background: 'transparent',
                        border: 'none',
                        color: '#888',
                      }}
                      title="Remove"
                      onClick={() =>
                        updateActiveTab((tab) => ({
                          ...tab,
                          timestamps: tab.timestamps.filter((x) => x.id !== t.id),
                        }))
                      }
                    >
                      ✕
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <button
          type="button"
          className="btn-primary"
          onClick={() => setShowNotesModal(false)}
          style={{ width: '100%', marginTop: '20px' }}
        >
          Close
        </button>
      </div>
    </div>
  );
};
