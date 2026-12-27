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

export const GlobalBinsPanel: React.FC = () => {
  const isFavsOpen = useAppStore((s) => s.isFavsOpen);
  const toggleFavs = useAppStore((s) => s.toggleFavs);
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
  const pushLog = useAppStore((s) => s.pushLog);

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

  const handleOpenExplorer = async (targetPath: string) => {
    const res = await window.api.openExplorer(targetPath);
    if (!res.ok && res.error) pushLog(res.error, 'error');
  };

  return (
    <div id="favPanel" className={isFavsOpen ? 'open' : ''}>
      <div id="favTab" onClick={() => toggleFavs()} title="Open Global Bins">
        GLOBAL BINS
      </div>

      <div
        style={{
          padding: '20px',
          borderBottom: '1px solid #333',
          display: 'flex',
          flexDirection: 'column',
          gap: '15px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h3 style={{ color: '#aec6cf', margin: 0 }}>Global Bins</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <button
                type="button"
                className="icon-btn"
                style={{
                  padding: '2px 6px',
                  fontSize: '12px',
                  background: 'transparent',
                  border: 'none',
                  color: '#888',
                }}
                onClick={() => refreshBins(true, true)}
                title="Force Refresh Bins & File Counts"
              >
                🔄
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{
                  padding: '2px 6px',
                  fontSize: '11px',
                  background: 'transparent',
                  border: '1px solid #444',
                  color: '#888',
                  marginLeft: '2px',
                  borderRadius: '50%',
                }}
                onClick={() => setHelpModal('globalBins')}
                title="What are sync limits?"
              >
                ?
              </button>
            </div>
          </div>

          <button
            type="button"
            className="btn-outline"
            style={{ padding: '6px 12px', fontSize: '10px' }}
            onClick={() => addBin()}
            title="Add a folder to Global Bins"
          >
            + ADD
          </button>
        </div>

        <select
          className="sort-dropdown"
          value={favSort}
          onChange={(e) => updateFilters({ fav: e.target.value as SortMode })}
          style={{ width: '100%' }}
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

      <div
        id="favGrid"
        style={{
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          overflowY: 'auto',
        }}
      >
        {sortedBins.length === 0 ? (
          <div style={{ textAlign: 'center', color: '#555', fontSize: '12px', marginTop: '10px' }}>
            No bins added.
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
                className={`btn-wrapper ${dragClass}`}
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
              >
                <button
                  type="button"
                  className="main-btn"
                  title={`Download to ${fav.path}`}
                  onClick={() => runDownload(fav.path, true)}
                >
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      gap: '4px',
                      overflow: 'hidden',
                      width: '100%',
                    }}
                  >
                    <span
                      style={{
                        fontWeight: 'bold',
                        fontSize: '12px',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        width: '100%',
                      }}
                    >
                      {fav.name}
                    </span>
                    <span
                      style={{
                        color: '#666',
                        fontSize: '10px',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {fav.stats?.count ?? 0} files | {formatBytes(fav.stats?.size ?? 0)}
                      {fav.syncSkipped ? ' (manual sync)' : ''}
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  className="icon-btn"
                  title="Open Folder"
                  onClick={() => handleOpenExplorer(fav.path)}
                >
                  📁
                </button>

                <button
                  type="button"
                  className="icon-btn danger"
                  title="Remove Favorite"
                  onClick={() =>
                    openConfirm({
                      title: 'Remove Global Bin',
                      text: `Remove '${fav.name}' from favorites? (Files will NOT be deleted)`,
                      confirmLabel: 'Remove',
                      isDanger: false,
                      onConfirm: () => removeBin(fav.path),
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
