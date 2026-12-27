import React, { useMemo, useState } from 'react';
import {
  FolderKanban,
  FolderOpen,
  FolderSync,
  GripVertical,
  HelpCircle,
  LayoutGrid,
  Layers,
  Link2,
  Plus,
  RefreshCw,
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
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const workspacePath = useAppStore((s) => s.workspacePath);
  const workspaceReady = useAppStore((s) => s.workspaceReady);
  const projectsCount = useAppStore((s) => s.projects.length);
  const slotsCount = useAppStore((s) => s.logs.slots.length);
  const hotlinksCount = useAppStore((s) => s.hotlinks.length);
  const selectWorkspace = useAppStore((s) => s.selectWorkspace);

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
  const pushLog = useAppStore((s) => s.pushLog);
  const hasStagedInput = useAppStore((s) => Boolean(s.linksInput.trim() || s.stagedFile));

  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ path: string; pos: DropPosition } | null>(null);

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

  const workspaceLabel = workspacePath
    ? workspacePath.split(/[\\/]/).filter(Boolean).pop() || workspacePath
    : 'No workspace';

  const handleOpenExplorer = async (targetPath: string) => {
    const res = await window.api.openExplorer(targetPath);
    if (!res.ok && res.error) pushLog(res.error, 'error');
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

      {/* Active Workspace Pill */}
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={() => selectWorkspace()}
          title={workspacePath || 'Select workspace folder'}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#1a1d21] hover:bg-[#22262c] border border-[#242830] hover:border-[#343a46] transition-colors cursor-pointer text-left"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[10.5px] text-[#656e7c] leading-none mb-1">Workspace</div>
            <div className="text-[12.5px] font-medium text-[#eceef2] truncate">
              {workspaceReady ? workspaceLabel : 'Select folder...'}
            </div>
          </div>
          <FolderSync size={14} className="text-[#9aa3af] shrink-0" />
        </button>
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
                  {isCustom && (
                    <GripVertical size={12} className="text-[#4a515d] shrink-0" />
                  )}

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
      <div className="p-3 border-t border-[#242830] flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowSettings(true)}
          className="flex-1 flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12.5px] font-medium text-[#9aa3af] hover:text-[#eceef2] hover:bg-[#1a1d21] transition-colors cursor-pointer bg-transparent border-none"
        >
          <Settings size={15} />
          Settings
        </button>
        <span className="text-[11px] tabular-nums text-[#4f5663] px-1.5">v2.0</span>
      </div>
    </aside>
  );
};
