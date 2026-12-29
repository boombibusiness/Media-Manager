import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  ChevronsUpDown,
  Clapperboard,
  FolderKanban,
  FolderOpen,
  GripVertical,
  HelpCircle,
  LayoutGrid,
  Layers,
  Link2,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Scissors,
  Settings,
  X,
} from 'lucide-react';
import type { SortMode } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import { formatBytes } from '../../utils/format';
import {
  dropPositionToClass,
  getDropPosition,
  reorderList,
  type DropPosition,
} from '../../utils/drag';

export const Sidebar: React.FC = () => {
  const appVersion = useAppStore((s) => s.appVersion);
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const workspacePath = useAppStore((s) => s.workspacePath);
  const workspaceReady = useAppStore((s) => s.workspaceReady);
  const workspaces = useAppStore((s) => s.workspaces);
  const projectsCount = useAppStore((s) => s.projects.length);
  const slotsCount = useAppStore((s) => s.logs.slots.length);
  const hotlinksCount = useAppStore((s) => s.hotlinks.length);
  const showMediaLogsTab = useAppStore((s) => s.settings.showMediaLogsTab);
  const showHotlinksTab = useAppStore((s) => s.settings.showHotlinksTab);
  const showClipperTab = useAppStore((s) => s.settings.showClipperTab);
  const clipperActiveCount = useAppStore(
    (s) =>
      s.clipperClips.filter(
        (c) => c.status === 'staged' || c.status === 'queued' || c.status === 'exporting'
      ).length
  );
  const clipperExporting = useAppStore((s) => s.clipperExporting);
  const showRemoveBgTab = useAppStore((s) => s.settings.showRemoveBgTab);
  const removeBgActiveCount = useAppStore(
    (s) =>
      s.removeBgJobs.filter(
        (j) => j.status === 'staged' || j.status === 'queued' || j.status === 'processing'
      ).length
  );
  const removeBgRunning = useAppStore((s) => s.removeBgBatchRunning);
  const selectWorkspace = useAppStore((s) => s.selectWorkspace);
  const switchWorkspace = useAppStore((s) => s.switchWorkspace);
  const pinWorkspace = useAppStore((s) => s.pinWorkspace);
  const removeWorkspace = useAppStore((s) => s.removeWorkspace);

  const bins = useAppStore((s) => s.bins);
  const favSort = useAppStore((s) => s.filters.fav);
  const updateFilters = useAppStore((s) => s.updateFilters);
  const refreshBins = useAppStore((s) => s.refreshBins);
  const addBin = useAppStore((s) => s.addBin);
  const removeBin = useAppStore((s) => s.removeBin);
  const reorderBins = useAppStore((s) => s.reorderBins);
  const runDownload = useAppStore((s) => s.runDownload);
  const openConfirm = useAppStore((s) => s.openConfirm);
  const setHelpModal = useAppStore((s) => s.setHelpModal);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const updateInfo = useAppStore((s) => s.updateInfo);
  const setShowUpdateModal = useAppStore((s) => s.setShowUpdateModal);
  const pushLog = useAppStore((s) => s.pushLog);
  const hasStagedInput = useAppStore(
    (s) => Boolean(s.linksInput.trim() || s.stagedFiles.length > 0)
  );

  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const wsMenuRef = useRef<HTMLDivElement | null>(null);
  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ path: string; pos: DropPosition } | null>(null);

  useEffect(() => {
    if (!wsMenuOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target as Node)) {
        setWsMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWsMenuOpen(false);
    };
    window.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [wsMenuOpen]);

  const sortedBins = useMemo(() => {
    const list = [...bins];
    if (favSort === 'newest') list.sort((a, b) => (b.stats?.time ?? 0) - (a.stats?.time ?? 0));
    if (favSort === 'oldest') list.sort((a, b) => (a.stats?.time ?? 0) - (b.stats?.time ?? 0));
    if (favSort === 'az') list.sort((a, b) => a.name.localeCompare(b.name));
    if (favSort === 'za') list.sort((a, b) => b.name.localeCompare(a.name));
    if (favSort === 'sizeHigh') list.sort((a, b) => (b.stats?.size ?? 0) - (a.stats?.size ?? 0));
    if (favSort === 'filesHigh') list.sort((a, b) => (b.stats?.count ?? 0) - (a.stats?.count ?? 0));
    return list;
  }, [bins, favSort]);

  const pinnedWorkspaces = useMemo(() => workspaces.filter((w) => w.pinned), [workspaces]);
  const recentWorkspaces = useMemo(() => workspaces.filter((w) => !w.pinned), [workspaces]);

  const workspaceLabel = workspacePath
    ? workspacePath.split(/[\\/]/).filter(Boolean).pop() || workspacePath
    : 'No workspace';

  const handleOpenExplorer = async (targetPath: string) => {
    const res = await window.api.openExplorer(targetPath);
    if (!res.ok && res.error) pushLog(res.error, 'error');
  };

  const renderWorkspaceRow = (ws: (typeof workspaces)[number]) => {
    const isActive =
      workspacePath && ws.path.toLowerCase() === workspacePath.toLowerCase();
    const isMissing = ws.exists === false;

    return (
      <div
        key={ws.path}
        className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-md transition-colors ${
          isActive
            ? 'bg-[#aec6cf]/12 text-[#eceef2]'
            : 'hover:bg-[#22262c] text-[#d4d8e0]'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            setWsMenuOpen(false);
            if (!isActive) switchWorkspace(ws.path);
          }}
          title={isMissing ? `Folder missing: ${ws.path}` : ws.path}
          className="flex-1 min-w-0 text-left bg-transparent border-none p-0 cursor-pointer flex items-center gap-2"
        >
          {isMissing ? (
            <AlertTriangle size={13} className="text-[#e5c07b] shrink-0" />
          ) : isActive ? (
            <Check size={13} className="text-[#aec6cf] shrink-0" />
          ) : (
            <span className="w-[13px] shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-medium truncate flex items-center gap-1.5">
              <span className="truncate">{ws.name}</span>
              {isMissing && (
                <span className="text-[10px] text-[#e5c07b] shrink-0">Missing</span>
              )}
            </div>
            <div className="text-[10.5px] text-[#656e7c] truncate">{ws.path}</div>
          </div>
        </button>

        <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100">
          <button
            type="button"
            className={`mm-icon-btn w-6 h-6 ${ws.pinned ? 'text-[#aec6cf]' : ''}`}
            title={ws.pinned ? 'Unpin workspace' : 'Pin workspace'}
            onClick={(e) => {
              e.stopPropagation();
              pinWorkspace(ws.path, !ws.pinned);
            }}
          >
            {ws.pinned ? <PinOff size={12} /> : <Pin size={12} />}
          </button>
          <button
            type="button"
            className="mm-icon-btn danger w-6 h-6"
            title="Remove from list"
            onClick={(e) => {
              e.stopPropagation();
              removeWorkspace(ws.path);
            }}
          >
            <X size={12} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside className="w-[256px] shrink-0 h-full bg-[#131518] border-r border-[#242830] flex flex-col select-none">
      {/* Brand Header */}
      <div className="px-4 pt-4 pb-3 flex items-center gap-2.5">
        <div className="w-7 h-7 rounded-lg bg-[#aec6cf]/15 border border-[#aec6cf]/30 flex items-center justify-center text-[#aec6cf]">
          <Layers size={15} strokeWidth={2} />
        </div>
        <div className="min-w-0">
          <h1 className="text-[14px] font-semibold tracking-tight text-[#eceef2] leading-tight m-0">
            Media Manager
          </h1>
          <div className="text-[11px] text-[#656e7c] leading-tight">Local media workspace</div>
        </div>
      </div>

      {/* Recent & Favorited Workspace Switcher */}
      <div className="px-3 pb-3 relative" ref={wsMenuRef}>
        <button
          type="button"
          onClick={() => setWsMenuOpen((o) => !o)}
          title={workspacePath || 'Switch or browse workspace'}
          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#1a1d21] hover:bg-[#22262c] border transition-colors cursor-pointer text-left ${
            wsMenuOpen ? 'border-[#aec6cf]/45' : 'border-[#242830] hover:border-[#343a46]'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-[10.5px] text-[#656e7c] leading-none mb-1">Workspace</div>
            <div className="text-[12.5px] font-medium text-[#eceef2] truncate">
              {workspaceReady ? workspaceLabel : 'Select folder...'}
            </div>
          </div>
          <ChevronsUpDown size={14} className="text-[#9aa3af] shrink-0" />
        </button>

        {wsMenuOpen && (
          <div className="absolute left-3 right-3 top-[calc(100%-6px)] z-40 rounded-xl bg-[#181b20] border border-[#343a46] shadow-2xl overflow-hidden flex flex-col">
            <div className="max-h-[290px] overflow-y-auto p-1.5 flex flex-col gap-1">
              {pinnedWorkspaces.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-[10.5px] font-semibold text-[#656e7c]">
                    Pinned
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {pinnedWorkspaces.map(renderWorkspaceRow)}
                  </div>
                </div>
              )}

              {recentWorkspaces.length > 0 && (
                <div className={pinnedWorkspaces.length > 0 ? 'pt-1 border-t border-[#242830]' : ''}>
                  <div className="px-2 py-1 text-[10.5px] font-semibold text-[#656e7c]">
                    Recent
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {recentWorkspaces.map(renderWorkspaceRow)}
                  </div>
                </div>
              )}

              {workspaces.length === 0 && (
                <div className="px-3 py-4 text-center text-[11.5px] text-[#656e7c]">
                  No recent workspaces yet
                </div>
              )}
            </div>

            <div className="p-1.5 border-t border-[#242830] bg-[#131518]">
              <button
                type="button"
                onClick={() => {
                  setWsMenuOpen(false);
                  selectWorkspace();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[12px] font-medium text-[#aec6cf] hover:bg-[#1a1d21] bg-transparent border-none cursor-pointer"
              >
                <FolderOpen size={13} />
                Browse folder...
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Primary Navigation */}
      <nav className="px-3 pb-3 flex flex-col gap-1 border-b border-[#242830]">
        <button
          type="button"
          onClick={() => setActiveTab('downloader')}
          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer border ${
            activeTab === 'downloader'
              ? 'bg-[#aec6cf]/12 text-[#eceef2] border-[#aec6cf]/25'
              : 'bg-transparent text-[#9aa3af] border-transparent hover:bg-[#1a1d21] hover:text-[#eceef2]'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <FolderKanban
              size={15}
              className={activeTab === 'downloader' ? 'text-[#aec6cf]' : 'text-[#656e7c]'}
            />
            Projects
          </span>
          {workspaceReady && (
            <span className="text-[11px] tabular-nums text-[#656e7c]">{projectsCount}</span>
          )}
        </button>

        {showMediaLogsTab && (
          <button
            type="button"
            onClick={() => setActiveTab('logs')}
            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer border ${
              activeTab === 'logs'
                ? 'bg-[#aec6cf]/12 text-[#eceef2] border-[#aec6cf]/25'
                : 'bg-transparent text-[#9aa3af] border-transparent hover:bg-[#1a1d21] hover:text-[#eceef2]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <LayoutGrid
                size={15}
                className={activeTab === 'logs' ? 'text-[#aec6cf]' : 'text-[#656e7c]'}
              />
              Media logs
            </span>
            <span className="text-[11px] tabular-nums text-[#656e7c]">{slotsCount}</span>
          </button>
        )}

        {showHotlinksTab && (
          <button
            type="button"
            onClick={() => setActiveTab('hotlinks')}
            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer border ${
              activeTab === 'hotlinks'
                ? 'bg-[#aec6cf]/12 text-[#eceef2] border-[#aec6cf]/25'
                : 'bg-transparent text-[#9aa3af] border-transparent hover:bg-[#1a1d21] hover:text-[#eceef2]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Link2
                size={15}
                className={activeTab === 'hotlinks' ? 'text-[#aec6cf]' : 'text-[#656e7c]'}
              />
              Hotlinks
            </span>
            <span className="text-[11px] tabular-nums text-[#656e7c]">{hotlinksCount}</span>
          </button>
        )}

        {showClipperTab && (
          <button
            type="button"
            onClick={() => setActiveTab('clipper')}
            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer border ${
              activeTab === 'clipper'
                ? 'bg-[#aec6cf]/12 text-[#eceef2] border-[#aec6cf]/25'
                : 'bg-transparent text-[#9aa3af] border-transparent hover:bg-[#1a1d21] hover:text-[#eceef2]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Clapperboard
                size={15}
                className={activeTab === 'clipper' ? 'text-[#aec6cf]' : 'text-[#656e7c]'}
              />
              Clipper
            </span>
            {clipperActiveCount > 0 && (
              <span
                className={`text-[11px] tabular-nums ${
                  clipperExporting ? 'text-[#aec6cf]' : 'text-[#656e7c]'
                }`}
              >
                {clipperActiveCount}
              </span>
            )}
          </button>
        )}

        {showRemoveBgTab && (
          <button
            type="button"
            onClick={() => setActiveTab('removebg')}
            className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer border ${
              activeTab === 'removebg'
                ? 'bg-[#aec6cf]/12 text-[#eceef2] border-[#aec6cf]/25'
                : 'bg-transparent text-[#9aa3af] border-transparent hover:bg-[#1a1d21] hover:text-[#eceef2]'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Scissors
                size={15}
                className={activeTab === 'removebg' ? 'text-[#aec6cf]' : 'text-[#656e7c]'}
              />
              Remove BG
            </span>
            {removeBgActiveCount > 0 && (
              <span
                className={`text-[11px] tabular-nums ${
                  removeBgRunning ? 'text-[#aec6cf]' : 'text-[#656e7c]'
                }`}
              >
                {removeBgActiveCount}
              </span>
            )}
          </button>
        )}
      </nav>

      {/* Integrated Global Bins */}
      <div className="flex-1 min-h-0 flex flex-col pt-3">
        <div className="px-3.5 pb-2 flex items-center justify-between gap-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[12px] font-semibold text-[#9aa3af] truncate">Global bins</span>
            <span className="text-[11px] tabular-nums text-[#656e7c]">({bins.length})</span>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              className="mm-icon-btn"
              onClick={() => refreshBins(true, true)}
              title="Refresh Global bins & file counts"
            >
              <RefreshCw size={13} />
            </button>
            <button
              type="button"
              className="mm-icon-btn"
              onClick={() => setHelpModal('globalBins')}
              title="About sync limits"
            >
              <HelpCircle size={13} />
            </button>
            <button
              type="button"
              className="mm-icon-btn text-[#aec6cf]"
              onClick={() => addBin()}
              title="Add folder to Global bins"
            >
              <Plus size={14} />
            </button>
          </div>
        </div>

        <div className="px-3 pb-2">
          <select
            className="mm-select w-full"
            value={favSort}
            onChange={(e) => updateFilters({ fav: e.target.value as SortMode })}
            aria-label="Sort Global bins"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="az">Name A–Z</option>
            <option value="za">Name Z–A</option>
            <option value="sizeHigh">Largest size</option>
            <option value="filesHigh">Most files</option>
            <option value="custom">Custom order</option>
          </select>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-3 flex flex-col gap-1">
          {sortedBins.length === 0 ? (
            <div className="mt-2 px-3 py-5 rounded-lg border border-dashed border-[#242830] text-center">
              <div className="text-[12px] text-[#656e7c] mb-2">No Global bins yet</div>
              <button
                type="button"
                className="mm-btn mm-btn-secondary text-[11.5px] py-1 px-2.5"
                onClick={() => addBin()}
              >
                <Plus size={12} />
                Add folder
              </button>
            </div>
          ) : (
            sortedBins.map((fav) => {
              const isCustom = favSort === 'custom';
              const dragClass =
                hoverTarget && hoverTarget.path === fav.path
                  ? dropPositionToClass(hoverTarget.pos, false)
                  : '';

              return (
                <div
                  key={fav.path}
                  draggable={isCustom}
                  onDragStart={(e) => {
                    if (!isCustom) return;
                    e.stopPropagation();
                    setDraggedPath(fav.path);
                  }}
                  onDragOver={(e) => {
                    if (!isCustom || !draggedPath) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setHoverTarget({ path: fav.path, pos: getDropPosition(e, false) });
                  }}
                  onDragLeave={(e) => {
                    if (!isCustom) return;
                    e.stopPropagation();
                    if (hoverTarget?.path === fav.path) setHoverTarget(null);
                  }}
                  onDrop={(e) => {
                    if (!isCustom || !draggedPath) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const pos = hoverTarget?.pos ?? getDropPosition(e, false);
                    setHoverTarget(null);
                    const reordered = reorderList(bins, draggedPath, fav.path, pos, (b) => b.path);
                    setDraggedPath(null);
                    if (reordered) reorderBins(reordered);
                  }}
                  onDragEnd={() => {
                    setDraggedPath(null);
                    setHoverTarget(null);
                  }}
                  className={`group flex items-center gap-1 rounded-lg border px-2 py-1.5 transition-colors ${
                    hasStagedInput
                      ? 'bg-[#1a1d21] border-[#2d343e] hover:border-[#aec6cf]/60 hover:bg-[#1e242a]'
                      : 'bg-[#1a1d21]/60 border-transparent hover:bg-[#1a1d21] hover:border-[#242830]'
                  } ${isCustom ? 'cursor-grab active:cursor-grabbing' : ''} ${dragClass}`}
                >
                  {isCustom && <GripVertical size={12} className="text-[#4a515d] shrink-0" />}

                  <button
                    type="button"
                    onClick={() => runDownload(fav.path, true)}
                    title={`Send media to ${fav.path}`}
                    className="flex-1 min-w-0 text-left bg-transparent border-none p-0 cursor-pointer"
                  >
                    <div className="text-[12.5px] font-medium text-[#eceef2] truncate">
                      {fav.name}
                    </div>
                    <div className="text-[11px] text-[#656e7c] tabular-nums truncate">
                      {fav.stats?.count ?? 0} files · {formatBytes(fav.stats?.size ?? 0)}
                      {fav.syncSkipped ? ' · manual' : ''}
                    </div>
                  </button>

                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button
                      type="button"
                      className="mm-icon-btn w-6 h-6"
                      title="Open in File Explorer"
                      onClick={() => handleOpenExplorer(fav.path)}
                    >
                      <FolderOpen size={13} />
                    </button>
                    <button
                      type="button"
                      className="mm-icon-btn danger w-6 h-6"
                      title="Remove from Global bins"
                      onClick={() =>
                        openConfirm({
                          title: 'Remove Global bin',
                          text: `Remove "${fav.name}" from Global bins? Files on disk will not be deleted.`,
                          confirmLabel: 'Remove',
                          isDanger: false,
                          onConfirm: () => removeBin(fav.path),
                        })
                      }
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Sidebar Footer */}
      <div className="p-3 border-t border-[#242830] flex flex-col gap-2">
        {updateInfo?.hasUpdate && (
          <button
            type="button"
            onClick={() => setShowUpdateModal(true)}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#aec6cf]/14 hover:bg-[#aec6cf]/22 border border-[#aec6cf]/35 text-[12px] font-medium text-[#aec6cf] transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-1.5 truncate">
              <ArrowUpCircle size={14} className="shrink-0" />
              Update v{updateInfo.latestVersion}
            </span>
            <span className="text-[10.5px] opacity-80">View</span>
          </button>
        )}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowSettings(true, 'general')}
            className="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12.5px] font-medium text-[#9aa3af] hover:text-[#eceef2] hover:bg-[#1a1d21] transition-colors cursor-pointer bg-transparent border-none"
          >
            <Settings size={15} />
            Settings
          </button>
          <span className="text-[11px] tabular-nums text-[#4f5663] px-1.5">v{appVersion}</span>
        </div>
      </div>
    </aside>
  );
};
