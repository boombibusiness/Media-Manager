import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  GripVertical,
  RefreshCw,
  Send,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type { SortMode, SubfolderEntry } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import { formatBytes } from '../../utils/format';
import {
  dropPositionToClass,
  getDropPosition,
  reorderList,
  type DropPosition,
} from '../../utils/drag';

export const FolderTree: React.FC = () => {
  const activeProject = useAppStore((s) => s.activeProject);
  const activeProjectNotesMeta = useAppStore((s) => s.activeProjectNotesMeta);
  const subfolders = useAppStore((s) => s.subfolders);
  const folderOrder = useAppStore((s) => s.folderOrder);
  const openNestedFolders = useAppStore((s) => s.openNestedFolders);
  const folderSort = useAppStore((s) => s.filters.folder);
  const updateFilters = useAppStore((s) => s.updateFilters);
  const backToProjects = useAppStore((s) => s.backToProjects);
  const refreshSubfolders = useAppStore((s) => s.refreshSubfolders);
  const createSubfolder = useAppStore((s) => s.createSubfolder);
  const toggleNestedFolder = useAppStore((s) => s.toggleNestedFolder);
  const saveFolderOrder = useAppStore((s) => s.saveFolderOrder);
  const deletePath = useAppStore((s) => s.deletePath);
  const openConfirm = useAppStore((s) => s.openConfirm);
  const runDownload = useAppStore((s) => s.runDownload);
  const setShowNotesModal = useAppStore((s) => s.setShowNotesModal);
  const pushLog = useAppStore((s) => s.pushLog);
  const hasStagedInput = useAppStore(
    (s) => Boolean(s.linksInput.trim() || s.stagedFiles.length > 0)
  );

  const [showAddRow, setShowAddRow] = useState(false);
  const [newFolderValue, setNewFolderValue] = useState('');
  const [draggedName, setDraggedName] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ name: string; pos: DropPosition } | null>(null);
  const newFolderInputRef = useRef<HTMLInputElement | null>(null);

  const openSet = useMemo(() => new Set(openNestedFolders), [openNestedFolders]);

  const { rootFolders, childrenMap, entryMap } = useMemo(() => {
    const map = new Map<string, SubfolderEntry>();
    const allPaths = new Set<string>();

    for (const entry of subfolders) {
      map.set(entry.name, entry);
      const parts = entry.name.split('/');
      let acc = '';
      for (let i = 0; i < parts.length; i++) {
        acc = i === 0 ? parts[i] : `${acc}/${parts[i]}`;
        allPaths.add(acc);
      }
    }

    const sortedPaths = Array.from(allPaths);
    if (folderSort !== 'custom') {
      sortedPaths.sort((a, b) => {
        const statA = map.get(a)?.stats ?? { count: 0, size: 0, time: 0 };
        const statB = map.get(b)?.stats ?? { count: 0, size: 0, time: 0 };
        if (folderSort === 'az') return a.localeCompare(b);
        if (folderSort === 'za') return b.localeCompare(a);
        if (folderSort === 'newest') return statB.time - statA.time;
        if (folderSort === 'oldest') return statA.time - statB.time;
        if (folderSort === 'sizeHigh') return statB.size - statA.size;
        if (folderSort === 'filesHigh') return statB.count - statA.count;
        return 0;
      });
    }

    const children: Record<string, string[]> = {};
    let roots: string[] = [];

    for (const p of sortedPaths) {
      const parts = p.split('/');
      if (parts.length === 1) {
        roots.push(p);
      } else {
        const parent = parts.slice(0, -1).join('/');
        if (!children[parent]) children[parent] = [];
        if (!children[parent].includes(p)) children[parent].push(p);
      }
    }

    if (folderSort === 'custom') {
      const explicitRoots = folderOrder.filter((f) => !f.includes('/') && allPaths.has(f));
      for (const p of sortedPaths) {
        if (!p.includes('/') && !explicitRoots.includes(p)) explicitRoots.push(p);
      }
      roots = explicitRoots;

      for (const parent of Object.keys(children)) {
        children[parent].sort((a, b) => {
          const ia = folderOrder.indexOf(a);
          const ib = folderOrder.indexOf(b);
          return (
            (ia === -1 ? Number.MAX_SAFE_INTEGER : ia) -
            (ib === -1 ? Number.MAX_SAFE_INTEGER : ib)
          );
        });
      }
    }

    return { rootFolders: roots, childrenMap: children, entryMap: map };
  }, [subfolders, folderOrder, folderSort]);

  if (!activeProject) return null;

  const handleOpenExplorer = async (targetPath: string) => {
    const res = await window.api.openExplorer(targetPath);
    if (!res.ok && res.error) pushLog(res.error, 'error');
  };

  const handleSaveSubfolder = async () => {
    const trimmed = newFolderValue.trim();
    if (!trimmed) return;
    const ok = await createSubfolder(trimmed);
    if (ok) {
      setNewFolderValue('');
      setShowAddRow(false);
    }
  };

  const openAddSubfolderWithPrefix = (prefix: string) => {
    setShowAddRow(true);
    setNewFolderValue(prefix);
    window.setTimeout(() => newFolderInputRef.current?.focus(), 30);
  };

  const renderNode = (name: string, depth: number): React.ReactNode => {
    const entry = entryMap.get(name);
    const stats = entry?.stats ?? { count: 0, size: 0, time: 0 };
    const fullPath = entry?.fullPath ?? `${activeProject.path}/${name}`;
    const leafName = name.split('/').pop() || name;
    const children = childrenMap[name] ?? [];
    const hasChildren = children.length > 0;
    const isOpen = openSet.has(name);
    const isCustom = folderSort === 'custom';
    const dragClass =
      hoverTarget && hoverTarget.name === name
        ? dropPositionToClass(hoverTarget.pos, false)
        : '';

    return (
      <div key={name} className="flex flex-col gap-1.5">
        <div
          draggable={isCustom}
          onDragStart={(e) => {
            if (!isCustom) return;
            e.stopPropagation();
            setDraggedName(name);
          }}
          onDragOver={(e) => {
            if (!isCustom || !draggedName) return;
            e.preventDefault();
            e.stopPropagation();
            setHoverTarget({ name, pos: getDropPosition(e, false) });
          }}
          onDragLeave={(e) => {
            if (!isCustom) return;
            e.stopPropagation();
            if (hoverTarget?.name === name) setHoverTarget(null);
          }}
          onDrop={(e) => {
            if (!isCustom || !draggedName) return;
            e.preventDefault();
            e.stopPropagation();
            const pos = hoverTarget?.pos ?? getDropPosition(e, false);
            setHoverTarget(null);
            const reordered = reorderList(folderOrder, draggedName, name, pos, (n) => n);
            setDraggedName(null);
            if (reordered) saveFolderOrder(reordered);
          }}
          onDragEnd={() => {
            setDraggedName(null);
            setHoverTarget(null);
          }}
          className={`group flex items-center gap-1.5 px-2.5 py-2 rounded-lg border transition-colors ${
            hasStagedInput
              ? 'bg-[#1a1d21] border-[#2c333d] hover:border-[#aec6cf]/60 hover:bg-[#1e242a]'
              : 'bg-[#1a1d21] border-[#242830] hover:border-[#343a46] hover:bg-[#20242a]'
          } ${isCustom ? 'cursor-grab active:cursor-grabbing' : ''} ${dragClass}`}
        >
          {isCustom && <GripVertical size={13} className="text-[#4a515d] shrink-0" />}

          {/* Expand / Collapse */}
          {hasChildren ? (
            <button
              type="button"
              className="mm-icon-btn w-6 h-6"
              title={isOpen ? 'Collapse subfolders' : 'Expand subfolders'}
              onClick={() => toggleNestedFolder(name)}
            >
              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span className="w-6 shrink-0" />
          )}

          {/* Main Folder Download Target */}
          <button
            type="button"
            onClick={() => runDownload(name, false)}
            title={`Send media to ${name}`}
            className="flex-1 min-w-0 flex items-center gap-2.5 text-left bg-transparent border-none p-0 cursor-pointer"
          >
            {isOpen && hasChildren ? (
              <FolderOpen size={15} className="text-[#aec6cf] shrink-0" />
            ) : (
              <Folder
                size={15}
                className={depth === 0 ? 'text-[#aec6cf] shrink-0' : 'text-[#7f9aa5] shrink-0'}
              />
            )}
            <span
              className={`truncate ${
                depth === 0
                  ? 'text-[13px] font-medium text-[#eceef2]'
                  : 'text-[12.5px] font-normal text-[#d4d8e0]'
              }`}
            >
              {leafName}
            </span>
            <span className="text-[11.5px] text-[#656e7c] tabular-nums shrink-0 ml-auto pr-2">
              {stats.count} {stats.count === 1 ? 'file' : 'files'} · {formatBytes(stats.size)}
            </span>
          </button>

          {/* Row Actions */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              className="mm-icon-btn"
              title="Create subfolder inside this folder"
              onClick={() => openAddSubfolderWithPrefix(`${name}/`)}
            >
              <FolderPlus size={14} />
            </button>

            <button
              type="button"
              className="mm-icon-btn"
              title="Open in File Explorer"
              onClick={() => handleOpenExplorer(fullPath)}
            >
              <FolderOpen size={14} />
            </button>

            <button
              type="button"
              className="mm-icon-btn danger"
              title="Move folder to Recycle Bin"
              onClick={() =>
                openConfirm({
                  title: 'Move to Recycle Bin',
                  text: `Move "${name}" and all its contents to the Windows Recycle Bin?`,
                  confirmLabel: 'Move to Recycle Bin',
                  isDanger: true,
                  onConfirm: () => deletePath(fullPath, name, false),
                })
              }
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        {hasChildren && isOpen && (
          <div className="ml-5 pl-3 border-l border-[#242830] flex flex-col gap-1.5">
            {children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Top Header with Breadcrumb */}
      <header className="h-[52px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between gap-4 bg-[#0d0e10]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => backToProjects()}
            className="text-[13px] text-[#9aa3af] hover:text-[#eceef2] bg-transparent border-none p-0 cursor-pointer flex items-center gap-1.5 transition-colors"
            title="Return to projects list"
          >
            <ArrowLeft size={14} />
            Projects
          </button>
          <ChevronRight size={14} className="text-[#4a515d] shrink-0" />
          <h2
            id="activeProjectTitle"
            className="text-[14px] font-semibold text-[#aec6cf] m-0 truncate"
          >
            {activeProject.name}
          </h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px]"
            onClick={() => handleOpenExplorer(activeProject.path)}
            title="Open project in File Explorer"
          >
            <FolderOpen size={14} />
            Open folder
          </button>
          <button
            type="button"
            className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px]"
            onClick={() => setShowNotesModal(true)}
            title="Project notes and clip timestamps"
          >
            <StickyNote size={14} />
            Notes
            {activeProjectNotesMeta.timestampCount > 0 ? (
              <span className="px-1.5 py-0.2 rounded-full bg-[#aec6cf]/18 text-[#aec6cf] text-[10.5px] font-semibold tabular-nums">
                {activeProjectNotesMeta.timestampCount}
              </span>
            ) : activeProjectNotesMeta.hasText ? (
              <span className="w-1.5 h-1.5 rounded-full bg-[#aec6cf]" />
            ) : null}
          </button>
        </div>
      </header>

      {/* Main Folder Workspace */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[920px] mx-auto flex flex-col gap-4">
          {/* Staged input hint */}
          {hasStagedInput && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#aec6cf]/10 border border-[#aec6cf]/30 text-[12px] text-[#aec6cf]">
              <Send size={13} className="shrink-0" />
              <span>Input ready — click any folder below or a Global bin to send media there.</span>
            </div>
          )}

          {/* Folder Toolbar */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h3 className="text-[13px] font-semibold text-[#eceef2] m-0">Folders</h3>
              <span className="text-[12px] text-[#656e7c] tabular-nums">
                ({subfolders.length})
              </span>
              <select
                id="folderSort"
                className="mm-select"
                value={folderSort}
                onChange={(e) => updateFilters({ folder: e.target.value as SortMode })}
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="az">Name A–Z</option>
                <option value="za">Name Z–A</option>
                <option value="sizeHigh">Largest size</option>
                <option value="filesHigh">Most files</option>
                <option value="custom">Custom order</option>
              </select>
              <button
                type="button"
                className="mm-icon-btn"
                onClick={() => refreshSubfolders(true, true)}
                title="Refresh folders and file counts"
              >
                <RefreshCw size={14} />
              </button>
            </div>

            <button
              type="button"
              className="mm-btn mm-btn-accent py-1.5 px-3 text-[12px]"
              onClick={() => {
                if (showAddRow) setShowAddRow(false);
                else openAddSubfolderWithPrefix('');
              }}
            >
              <FolderPlus size={14} />
              New folder
            </button>
          </div>

          {/* Inline Create Subfolder Row */}
          {showAddRow && (
            <div
              id="addFolderRow"
              className="flex items-center gap-2 p-2.5 rounded-xl bg-[#131518] border border-[#343a46]"
            >
              <input
                ref={newFolderInputRef}
                type="text"
                id="newFolderInput"
                placeholder="Folder path (e.g., Raw/B-Roll)"
                value={newFolderValue}
                onChange={(e) => setNewFolderValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveSubfolder();
                  if (e.key === 'Escape') setShowAddRow(false);
                }}
                className="mm-input flex-1"
              />
              <button
                type="button"
                className="mm-btn mm-btn-accent px-3.5"
                onClick={handleSaveSubfolder}
              >
                Create
              </button>
              <button
                type="button"
                className="mm-icon-btn"
                onClick={() => setShowAddRow(false)}
                title="Cancel"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* Folder Tree List */}
          <div id="folderGrid" className="flex flex-col gap-2 pb-6">
            {rootFolders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#242830] py-12 text-center">
                <div className="text-[13px] text-[#656e7c] mb-3">
                  No subfolders in this project yet.
                </div>
                <button
                  type="button"
                  className="mm-btn mm-btn-secondary text-[12px]"
                  onClick={() => openAddSubfolderWithPrefix('')}
                >
                  <FolderPlus size={14} />
                  Create first folder
                </button>
              </div>
            ) : (
              rootFolders.map((name) => renderNode(name, 0))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
