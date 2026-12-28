import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSync,
  GripVertical,
  Search,
  Trash2,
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

export const ProjectList: React.FC = () => {
  const workspacePath = useAppStore((s) => s.workspacePath);
  const projects = useAppStore((s) => s.projects);
  const projectOrder = useAppStore((s) => s.projectOrder);
  const projectSort = useAppStore((s) => s.filters.project);
  const templates = useAppStore((s) => s.templates);
  const defaultTemplateId = useAppStore((s) => s.defaultTemplateId);
  const updateFilters = useAppStore((s) => s.updateFilters);
  const resetToSetup = useAppStore((s) => s.resetToSetup);
  const createAndOpenProject = useAppStore((s) => s.createAndOpenProject);
  const openProject = useAppStore((s) => s.openProject);
  const saveProjectOrder = useAppStore((s) => s.saveProjectOrder);
  const deletePath = useAppStore((s) => s.deletePath);
  const openConfirm = useAppStore((s) => s.openConfirm);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const pushLog = useAppStore((s) => s.pushLog);

  const [newProjectName, setNewProjectName] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState(defaultTemplateId);
  const [searchTerm, setSearchTerm] = useState('');
  const [draggedName, setDraggedName] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ name: string; pos: DropPosition } | null>(null);

  useEffect(() => {
    setSelectedTemplateId(defaultTemplateId);
  }, [defaultTemplateId]);

  const workspaceLabel = workspacePath
    ? workspacePath.split(/[\\/]/).filter(Boolean).pop() || workspacePath
    : 'Workspace';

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
    await createAndOpenProject(trimmed, selectedTemplateId);
  };

  const handleOpenExplorer = async (targetPath: string) => {
    const res = await window.api.openExplorer(targetPath);
    if (!res.ok && res.error) pushLog(res.error, 'error');
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Top Header */}
      <header className="h-[52px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between gap-4 bg-[#0d0e10]">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-[14px] font-semibold text-[#eceef2] m-0">Projects</h2>
          <span className="text-[12px] text-[#656e7c] truncate" title={workspacePath}>
            · {workspaceLabel}
          </span>
        </div>

        <button
          type="button"
          className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px]"
          onClick={() => resetToSetup()}
        >
          <FolderSync size={14} />
          Change workspace
        </button>
      </header>

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[920px] mx-auto flex flex-col gap-4">
          {/* Create Project Row with Inline Template Selector */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 p-3 rounded-xl bg-[#131518] border border-[#242830]">
            <input
              type="text"
              id="projectNameInput"
              placeholder="Create a new project..."
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
              }}
              className="mm-input flex-1 min-w-0"
            />
            <select
              aria-label="Project folder template"
              title="Folder template for new project"
              value={selectedTemplateId}
              onChange={(e) => {
                if (e.target.value === '__manage__') {
                  setShowSettings(true, 'templates');
                  return;
                }
                setSelectedTemplateId(e.target.value);
              }}
              className="mm-select py-2 max-w-[225px] shrink-0"
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
              <option value="__manage__">+ Add / Manage Templates</option>
            </select>
            <button
              type="button"
              className="mm-btn mm-btn-accent px-4 shrink-0"
              onClick={handleCreate}
            >
              <FolderPlus size={14} />
              Create project
            </button>
          </div>

          {/* Search & Sort Bar */}
          <div className="flex items-center justify-between gap-3">
            <div className="relative flex-1 max-w-[360px] min-w-0">
              <input
                type="text"
                id="projectSearch"
                placeholder="Filter projects..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="mm-input pr-9 py-1.5 text-[12.5px]"
              />
              {searchTerm ? (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  title="Clear search"
                  className="mm-icon-btn w-6 h-6 absolute right-1.5 top-1/2 -translate-y-1/2"
                >
                  <X size={13} />
                </button>
              ) : (
                <Search
                  size={14}
                  className="text-[#656e7c] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[12px] text-[#656e7c] tabular-nums">
                {filteredAndSorted.length}{' '}
                {filteredAndSorted.length === 1 ? 'project' : 'projects'}
              </span>
              <select
                id="projectSort"
                className="mm-select"
                value={projectSort}
                onChange={(e) => updateFilters({ project: e.target.value as SortMode })}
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
          </div>

          {/* Projects List */}
          <div id="existingProjectsGrid" className="flex flex-col gap-1.5 pb-6">
            {filteredAndSorted.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#242830] py-12 text-center text-[13px] text-[#656e7c]">
                {searchTerm ? 'No projects match your search.' : 'No projects in this workspace yet.'}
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
                    className={`group flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#1a1d21] border border-[#242830] hover:border-[#343a46] hover:bg-[#20242a] transition-colors ${
                      isCustom ? 'cursor-grab active:cursor-grabbing' : ''
                    } ${dragClass}`}
                  >
                    {isCustom && <GripVertical size={14} className="text-[#4a515d] shrink-0" />}

                    <button
                      type="button"
                      onClick={() => openProject(proj.name, proj.path)}
                      title="Open project workspace"
                      className="flex-1 min-w-0 flex items-center gap-3 text-left bg-transparent border-none p-0 cursor-pointer"
                    >
                      <Folder size={16} className="text-[#aec6cf] shrink-0" />
                      <span className="text-[13.5px] font-medium text-[#eceef2] truncate">
                        {proj.name}
                      </span>
                      <span className="text-[12px] text-[#656e7c] tabular-nums shrink-0 ml-auto pr-2">
                        {proj.stats.count} {proj.stats.count === 1 ? 'file' : 'files'} ·{' '}
                        {formatBytes(proj.stats.size)}
                      </span>
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="mm-icon-btn"
                        title="Open in File Explorer"
                        onClick={() => handleOpenExplorer(proj.path)}
                      >
                        <FolderOpen size={14} />
                      </button>

                      <button
                        type="button"
                        className="mm-icon-btn danger"
                        title="Move project to Recycle Bin"
                        onClick={() =>
                          openConfirm({
                            title: 'Move to Recycle Bin',
                            text: `Move "${proj.name}" and all its contents to the Windows Recycle Bin?`,
                            confirmLabel: 'Move to Recycle Bin',
                            isDanger: true,
                            onConfirm: () => deletePath(proj.path, proj.name, true),
                          })
                        }
                      >
                        <Trash2 size={14} />
                      </button>

                      <ChevronRight
                        size={14}
                        className="text-[#4a515d] group-hover:text-[#9aa3af] transition-colors ml-0.5 pointer-events-none"
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
