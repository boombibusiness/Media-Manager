import React, { useMemo, useState } from 'react';
import type { SortMode } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import { formatBytes } from '../../utils/format';
import {
  dropPositionToClass,
  getDropPosition,
  reorderList,
  type DropPosition,
} from '../../utils/drag';

export const ProjectList: React.FC = () => {
  const projects = useAppStore((s) => s.projects);
  const projectOrder = useAppStore((s) => s.projectOrder);
  const projectSort = useAppStore((s) => s.filters.project);
  const updateFilters = useAppStore((s) => s.updateFilters);
  const resetToSetup = useAppStore((s) => s.resetToSetup);
  const createAndOpenProject = useAppStore((s) => s.createAndOpenProject);
  const openProject = useAppStore((s) => s.openProject);
  const saveProjectOrder = useAppStore((s) => s.saveProjectOrder);
  const deletePath = useAppStore((s) => s.deletePath);
  const openConfirm = useAppStore((s) => s.openConfirm);
  const pushLog = useAppStore((s) => s.pushLog);

  const [newProjectName, setNewProjectName] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [draggedName, setDraggedName] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ name: string; pos: DropPosition } | null>(null);

  const filteredAndSorted = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const list = projects.filter((p) => p.name.toLowerCase().includes(term));

    list.sort((a, b) => {
      if (projectSort === 'custom') {
        return projectOrder.indexOf(a.name) - projectOrder.indexOf(b.name);
      }
      if (projectSort === 'newest') return b.time - a.time;
      if (projectSort === 'oldest') return a.time - b.time;
      if (projectSort === 'az') return a.name.localeCompare(b.name);
      if (projectSort === 'za') return b.name.localeCompare(a.name);
      if (projectSort === 'sizeHigh') return b.stats.size - a.stats.size;
      if (projectSort === 'filesHigh') return b.stats.count - a.stats.count;
      return 0;
    });

    return list;
  }, [projects, projectOrder, projectSort, searchTerm]);

  const handleCreate = async () => {
    const trimmed = newProjectName.trim();
    if (!trimmed) return;
    setNewProjectName('');
    await createAndOpenProject(trimmed);
  };

  const handleOpenExplorer = async (targetPath: string) => {
    const res = await window.api.openExplorer(targetPath);
    if (!res.ok && res.error) pushLog(res.error, 'error');
  };

  return (
    <div id="projectSelectionSection" className="section">
      <div className="header-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
          <h3 style={{ margin: 0 }}>Projects</h3>
          <select
            id="projectSort"
            className="sort-dropdown"
            value={projectSort}
            onChange={(e) => updateFilters({ project: e.target.value as SortMode })}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="az">A-Z</option>
            <option value="za">Z-A</option>
            <option value="sizeHigh">Largest Size</option>
            <option value="filesHigh">Most Files</option>
            <option value="custom">Custom Order</option>
          </select>
        </div>

        <button
          type="button"
          className="btn-outline"
          style={{ padding: '6px 12px', fontSize: '10px' }}
          onClick={() => resetToSetup()}
        >
          Change Workspace
        </button>
      </div>

      <div className="flex-row" style={{ marginBottom: '20px' }}>
        <input
          type="text"
          id="projectNameInput"
          placeholder="Create New Project..."
          value={newProjectName}
          onChange={(e) => setNewProjectName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleCreate();
          }}
        />
        <button type="button" className="btn-primary" onClick={handleCreate}>
          Create
        </button>
      </div>

      <input
        type="search"
        id="projectSearch"
        placeholder="Search projects..."
        value={searchTerm}
        onChange={(e) => setSearchTerm(e.target.value)}
        style={{ marginBottom: '25px' }}
      />

      <div id="existingProjectsGrid" className="list-grid">
        {filteredAndSorted.length === 0 ? (
          <div style={{ fontSize: '12px', color: '#555', textAlign: 'center' }}>
            No projects match.
          </div>
        ) : (
          filteredAndSorted.map((proj) => {
            const isCustom = projectSort === 'custom';
            const dragClass =
              hoverTarget && hoverTarget.name === proj.name
                ? dropPositionToClass(hoverTarget.pos, false)
                : '';

            return (
              <div
                key={proj.path}
                className={`btn-wrapper ${dragClass}`}
                draggable={isCustom}
                onDragStart={(e) => {
                  if (!isCustom) return;
                  e.stopPropagation();
                  setDraggedName(proj.name);
                }}
                onDragOver={(e) => {
                  if (!isCustom || !draggedName) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setHoverTarget({ name: proj.name, pos: getDropPosition(e, false) });
                }}
                onDragLeave={(e) => {
                  if (!isCustom) return;
                  e.stopPropagation();
                  if (hoverTarget?.name === proj.name) setHoverTarget(null);
                }}
                onDrop={(e) => {
                  if (!isCustom || !draggedName) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const pos = hoverTarget?.pos ?? getDropPosition(e, false);
                  setHoverTarget(null);
                  const reordered = reorderList(
                    projectOrder,
                    draggedName,
                    proj.name,
                    pos,
                    (n) => n
                  );
                  setDraggedName(null);
                  if (reordered) saveProjectOrder(reordered);
                }}
                onDragEnd={() => {
                  setDraggedName(null);
                  setHoverTarget(null);
                }}
              >
                <button
                  type="button"
                  className="main-btn"
                  title="Open Project Workspace"
                  onClick={() => openProject(proj.name, proj.path)}
                >
                  <span>{proj.name}</span>
                  <span style={{ color: '#666', fontSize: '10px' }}>
                    ({proj.stats.count} files | {formatBytes(proj.stats.size)})
                  </span>
                </button>

                <button
                  type="button"
                  className="icon-btn"
                  title="Open Folder"
                  onClick={() => handleOpenExplorer(proj.path)}
                >
                  📁
                </button>

                <button
                  type="button"
                  className="icon-btn danger"
                  title="Move Project to Recycle Bin"
                  onClick={() =>
                    openConfirm({
                      title: 'Move to Recycle Bin',
                      text: `Move '${proj.name}' and all its contents to the Windows Recycle Bin?`,
                      confirmLabel: 'Delete',
                      isDanger: true,
                      onConfirm: () => deletePath(proj.path, proj.name, true),
                    })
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
  );
};
