import React, { useMemo, useState } from 'react';
import { ExternalLink, GripVertical, Link2, Plus, Search, X } from 'lucide-react';
import type { HotlinkItem, HotlinkSortMode } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import {
  dropPositionToClass,
  getDropPosition,
  reorderList,
  type DropPosition,
} from '../../utils/drag';

function getHotlinkTimestamp(h: HotlinkItem): number {
  if (typeof h.createdAt === 'number' && !Number.isNaN(h.createdAt)) return h.createdAt;
  const parsed = parseInt(h.id, 36);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export const HotlinksView: React.FC = () => {
  const hotlinks = useAppStore((s) => s.hotlinks);
  const saveHotlinks = useAppStore((s) => s.saveHotlinks);
  const hotlinkSort = useAppStore((s) => s.filters.hotlink);
  const updateFilters = useAppStore((s) => s.updateFilters);
  const pushLog = useAppStore((s) => s.pushLog);
  const pushToast = useAppStore((s) => s.pushToast);

  const [label, setLabel] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ id: string; pos: DropPosition } | null>(null);

  const filteredAndSorted = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const list = hotlinks.filter(
      (h) =>
        !term ||
        h.label.toLowerCase().includes(term) ||
        h.url.toLowerCase().includes(term)
    );

    if (hotlinkSort === 'newest') {
      list.sort((a, b) => getHotlinkTimestamp(b) - getHotlinkTimestamp(a));
    } else if (hotlinkSort === 'az') {
      list.sort((a, b) => a.label.localeCompare(b.label));
    } else if (hotlinkSort === 'za') {
      list.sort((a, b) => b.label.localeCompare(a.label));
    }

    return list;
  }, [hotlinks, hotlinkSort, searchTerm]);

  const handleAddHotlink = async () => {
    let url = urlInput.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const displayLabel = label.trim() || url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    const now = Date.now();
    const next: HotlinkItem[] = [
      { id: now.toString(36), label: displayLabel, url, createdAt: now },
      ...hotlinks,
    ];
    await saveHotlinks(next);
    setLabel('');
    setUrlInput('');
  };

  const handleOpenExternal = async (url: string) => {
    const res = await window.api.openExternal(url);
    if (!res.ok && res.error) {
      pushLog(res.error, 'warn');
      pushToast(res.error, 'warn');
    }
  };

  const isCustom = hotlinkSort === 'custom' && !searchTerm.trim();

  return (
    <div id="hotlinksView" className="flex-1 flex flex-col min-h-0">
      {/* Top Header */}
      <header className="h-[52px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between gap-4 bg-[#0d0e10]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <h2 className="text-[14px] font-semibold text-[#eceef2] m-0">Hotlinks</h2>
            <span className="text-[12px] text-[#656e7c] tabular-nums">({hotlinks.length})</span>
          </div>

          <select
            id="hotlinkSort"
            className="mm-select"
            value={hotlinkSort}
            onChange={(e) => updateFilters({ hotlink: e.target.value as HotlinkSortMode })}
          >
            <option value="custom">Custom order</option>
            <option value="newest">Newest added</option>
            <option value="az">Name A–Z</option>
            <option value="za">Name Z–A</option>
          </select>
        </div>

        {/* Right-aligned Filter Input */}
        <div className="relative w-[240px] max-w-[40vw] min-w-0">
          <input
            type="text"
            id="hotlinkSearch"
            placeholder="Filter hotlinks..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="mm-input pr-9 py-1.5 text-[12px]"
          />
          {searchTerm ? (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              title="Clear filter"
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
      </header>

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[920px] mx-auto flex flex-col gap-4 pb-6">
          {/* Add Hotlink Form */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 p-3 rounded-xl bg-[#131518] border border-[#242830]">
            <input
              type="text"
              id="hotlinkLabelInput"
              placeholder="Label (optional)"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddHotlink();
              }}
              className="mm-input w-full sm:w-[210px] sm:shrink-0"
            />
            <input
              type="text"
              id="hotlinkUrlInput"
              placeholder="Paste a URL (e.g., https://youtube.com/@channel)"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddHotlink();
              }}
              className="mm-input flex-1 min-w-0"
            />
            <button
              type="button"
              className="mm-btn mm-btn-accent px-4 shrink-0"
              onClick={handleAddHotlink}
            >
              <Plus size={14} />
              Add
            </button>
          </div>

          {/* Saved Hotlinks List */}
          <div id="hotlinksList" className="flex flex-col gap-1.5">
            {filteredAndSorted.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#242830] py-12 px-6 text-center">
                <div className="w-10 h-10 rounded-lg bg-[#1a1d21] border border-[#242830] text-[#656e7c] flex items-center justify-center mx-auto mb-3">
                  <Link2 size={18} />
                </div>
                <div className="text-[13px] font-medium text-[#9aa3af]">
                  {searchTerm ? 'No hotlinks match your search' : 'No hotlinks saved yet'}
                </div>
                {!searchTerm && (
                  <div className="text-[12px] text-[#656e7c] mt-1">
                    Save frequently visited channels, accounts, or reference pages for one-click
                    access.
                  </div>
                )}
              </div>
            ) : (
              filteredAndSorted.map((h) => {
                const dragClass =
                  hoverTarget && hoverTarget.id === h.id
                    ? dropPositionToClass(hoverTarget.pos, false)
                    : '';

                return (
                  <div
                    key={h.id}
                    draggable={isCustom}
                    onDragStart={(e) => {
                      if (!isCustom) return;
                      e.stopPropagation();
                      setDraggedId(h.id);
                    }}
                    onDragOver={(e) => {
                      if (!isCustom || !draggedId) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setHoverTarget({ id: h.id, pos: getDropPosition(e, false) });
                    }}
                    onDragLeave={(e) => {
                      if (!isCustom) return;
                      e.stopPropagation();
                      if (hoverTarget?.id === h.id) setHoverTarget(null);
                    }}
                    onDrop={(e) => {
                      if (!isCustom || !draggedId) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const pos = hoverTarget?.pos ?? getDropPosition(e, false);
                      setHoverTarget(null);
                      const reordered = reorderList(hotlinks, draggedId, h.id, pos, (x) => x.id);
                      setDraggedId(null);
                      if (reordered) saveHotlinks(reordered);
                    }}
                    onDragEnd={() => {
                      setDraggedId(null);
                      setHoverTarget(null);
                    }}
                    className={`group flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg bg-[#1a1d21] border border-[#242830] hover:border-[#343a46] hover:bg-[#20242a] transition-colors ${
                      isCustom ? 'cursor-grab active:cursor-grabbing' : ''
                    } ${dragClass}`}
                  >
                    {isCustom && <GripVertical size={13} className="text-[#4a515d] shrink-0" />}

                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault();
                        handleOpenExternal(h.url);
                      }}
                      title={h.url}
                      className="flex items-center gap-3 min-w-0 flex-1 no-underline"
                    >
                      <ExternalLink size={14} className="text-[#aec6cf] shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-[#eceef2] group-hover:text-[#aec6cf] truncate transition-colors">
                          {h.label}
                        </div>
                        <div className="text-[11.5px] text-[#656e7c] truncate">{h.url}</div>
                      </div>
                    </a>

                    <button
                      type="button"
                      className="mm-icon-btn danger"
                      title="Remove hotlink"
                      onClick={() => saveHotlinks(hotlinks.filter((x) => x.id !== h.id))}
                    >
                      <X size={14} />
                    </button>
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
