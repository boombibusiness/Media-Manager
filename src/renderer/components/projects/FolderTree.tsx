import React, { useMemo, useRef, useState } from 'react';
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
          return (ia === -1 ? Number.MAX_SAFE_INTEGER : ia) - (ib === -1 ? Number.MAX_SAFE_INTEGER : ib);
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
    const displayName = depth === 0 ? name : `↳ ${name.split('/').pop()}`;
    const children = childrenMap[name] ?? [];
    const hasChildren = children.length > 0;
    const isOpen = openSet.has(name);
    const isCustom = folderSort === 'custom';
    const dragClass =
      hoverTarget && hoverTarget.name === name
        ? dropPositionToClass(hoverTarget.pos, false)
        : '';

    return (
      <React.Fragment key={name}>
        <div
          className={`btn-wrapper ${dragClass}`}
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
        >
          <button
            type="button"
            className="main-btn"
            style={{ fontSize: depth === 0 ? '12px' : '11px' }}
            title={`Download to ${name}`}
            onClick={() => runDownload(name, false)}
          >
            <span>{displayName}</span>
            <span style={{ color: '#666', fontSize: '10px' }}>
              ({stats.count} files | {formatBytes(stats.size)})
            </span>
          </button>

          {hasChildren && (
            <button
              type="button"
              className="icon-btn"
              title="Expand / Collapse Subfolders"
              onClick={() => toggleNestedFolder(name)}
            >
              {isOpen ? '▲' : '▼'}
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            title="Create a Subfolder inside this folder"
            onClick={() => openAddSubfolderWithPrefix(`${name}/`)}
          >
            +
          </button>

          <button
            type="button"
            className="icon-btn"
            title="Open Folder"
            onClick={() => handleOpenExplorer(fullPath)}
          >
            📁
          </button>

          <button
            type="button"
            className="icon-btn danger"
            title="Move Folder to Recycle Bin"
            onClick={() =>
              openConfirm({
                title: 'Move to Recycle Bin',
                text: `Move '${name}' and all its contents to the Windows Recycle Bin?`,
                confirmLabel: 'Delete',
                isDanger: true,
                onConfirm: () => deletePath(fullPath, name, false),
              })
            }
          >
            ✕
          </button>
        </div>

        {hasChildren && isOpen && (
          <div className="nested-container">
            {children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </React.Fragment>
    );
  };

  return (
    <div id="workspaceSection" className="section">
      <div className="header-bar">
        <h3 id="activeProjectTitle" style={{ color: '#aec6cf', margin: 0 }}>
          {activeProject.name.toUpperCase()}
        </h3>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            type="button"
            className="icon-btn"
            onClick={() => handleOpenExplorer(activeProject.path)}
            title="Open Project in File Explorer"
          >
            📂 OPEN
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowNotesModal(true)}
            title="Project Notes & Timestamps"
          >
            📝 NOTES
          </button>
          <button
            type="button"
            className="btn-outline"
            style={{ padding: '6px 12px', fontSize: '10px' }}
            onClick={() => backToProjects()}
            title="Return to Projects List"
          >
            Back
          </button>
        </div>
      </div>

      <div className="header-bar" style={{ border: 'none', marginBottom: 0, paddingBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
          <h3 style={{ margin: 0 }}>FOLDERS</h3>
          <select
            id="folderSort"
            className="sort-dropdown"
            value={folderSort}
            onChange={(e) => updateFilters({ folder: e.target.value as SortMode })}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="az">A-Z</option>
            <option value="za">Z-A</option>
            <option value="sizeHigh">Largest Size</option>
            <option value="filesHigh">Most Files</option>
            <option value="custom">Custom Order</option>
          </select>
          <button
            type="button"
            className="icon-btn"
            style={{ padding: '4px 8px', fontSize: '12px', background: 'transparent', border: 'none' }}
            onClick={() => refreshSubfolders(true, true)}
            title="Refresh Folders & File Counts"
          >
            🔄
          </button>
        </div>
        <button
          type="button"
          className="btn-outline"
          style={{ padding: '6px 12px', fontSize: '10px' }}
          onClick={() => {
            if (showAddRow) {
              setShowAddRow(false);
            } else {
              openAddSubfolderWithPrefix('');
            }
          }}
          title="Create a new root folder"
        >
          + Add Folder
        </button>
      </div>

      {showAddRow && (
        <div
          id="addFolderRow"
          className="flex-row"
          style={{
            marginTop: '15px',
            background: '#111',
            padding: '12px',
            borderRadius: '6px',
            border: '1px solid #333',
          }}
        >
          <input
            ref={newFolderInputRef}
            type="text"
            id="newFolderInput"
            placeholder="New subfolder (e.g., Raw/B-Roll)..."
            style={{ background: '#0a0a0a' }}
            value={newFolderValue}
            onChange={(e) => setNewFolderValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveSubfolder();
            }}
          />
          <button type="button" className="btn-primary" onClick={handleSaveSubfolder}>
            Save
          </button>
        </div>
      )}

      <div id="folderGrid" className="list-grid" style={{ marginBottom: '100px' }}>
        {rootFolders.map((name) => (
          <div key={name} className="folder-group">
            {renderNode(name, 0)}
          </div>
        ))}
      </div>
    </div>
  );
};
