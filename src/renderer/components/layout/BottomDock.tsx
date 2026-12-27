import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eraser,
  File,
  FileArchive,
  Focus,
  Link2,
  ListChecks,
  Loader2,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export const BottomDock: React.FC = () => {
  const isDockOpen = useAppStore((s) => s.isDockOpen);
  const toggleDock = useAppStore((s) => s.toggleDock);
  const dockTab = useAppStore((s) => s.dockTab);
  const setDockTab = useAppStore((s) => s.setDockTab);
  const dockHeight = useAppStore((s) => s.dockHeight);
  const setDockHeight = useAppStore((s) => s.setDockHeight);

  const isolate = useAppStore((s) => s.settings.isolate);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const linksInput = useAppStore((s) => s.linksInput);
  const setLinksInput = useAppStore((s) => s.setLinksInput);
  const customNameInput = useAppStore((s) => s.customNameInput);
  const setCustomNameInput = useAppStore((s) => s.setCustomNameInput);
  const stagedFile = useAppStore((s) => s.stagedFile);
  const setStagedFile = useAppStore((s) => s.setStagedFile);
  const clearMediaInput = useAppStore((s) => s.clearMediaInput);

  const jobs = useAppStore((s) => s.jobs);
  const clearCompletedJobs = useAppStore((s) => s.clearCompletedJobs);
  const cancelAllDownloads = useAppStore((s) => s.cancelAllDownloads);
  const logLines = useAppStore((s) => s.logLines);
  const clearLogLines = useAppStore((s) => s.clearLogLines);
  const progress = useAppStore((s) => s.progress);
  const pushLog = useAppStore((s) => s.pushLog);
  const pushToast = useAppStore((s) => s.pushToast);

  const [linksHover, setLinksHover] = useState(false);
  const [dropHover, setDropHover] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const logBoxRef = useRef<HTMLDivElement | null>(null);

  const runningCount = jobs.filter((j) => j.status === 'running').length;
  const hasStaged = Boolean(linksInput.trim() || stagedFile);

  useEffect(() => {
    if (dockTab === 'output' && logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logLines, dockTab, isDockOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    const hide = () => setContextMenu(null);
    window.addEventListener('click', hide);
    return () => window.removeEventListener('click', hide);
  }, [contextMenu]);

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = dockHeight;

    const onMove = (moveEvent: MouseEvent) => {
      const delta = startY - moveEvent.clientY;
      setDockHeight(startHeight + delta);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handlePasteFromMenu = async () => {
    setContextMenu(null);
    try {
      const text = await window.api.readClipboardText();
      if (text) {
        setLinksInput(text);
        pushLog('Pasted link from clipboard.');
        pushToast('Pasted link from clipboard', 'info');
      }
    } catch {
      pushLog('Clipboard read failed.', 'warn');
    }
  };

  const handleBrowseLocalFile = async () => {
    const picked = await window.api.selectLocalFile();
    if (picked) {
      setStagedFile(picked);
    }
  };

  const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDropHover(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const resolvedPath = window.api.getPathForFile(file);
    if (resolvedPath) {
      setStagedFile({ path: resolvedPath, name: file.name });
    } else {
      pushLog('Could not resolve path for dropped file.', 'error');
    }
  };

  return (
    <>
      {contextMenu && (
        <div
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 bg-[#1a1d21] border border-[#343a46] rounded-lg p-1 shadow-xl"
        >
          <button
            type="button"
            onClick={handlePasteFromMenu}
            className="block w-full text-left px-3 py-1.5 text-[12px] text-[#eceef2] hover:bg-[#22262c] hover:text-[#aec6cf] rounded-md bg-transparent border-none cursor-pointer"
          >
            Paste from clipboard
          </button>
        </div>
      )}

      <section
        className="shrink-0 bg-[#131518] border-t border-[#242830] flex flex-col select-none"
        style={{ height: isDockOpen ? `${dockHeight}px` : '40px' }}
      >
        {/* Top Resize Handle */}
        {isDockOpen && (
          <div
            onMouseDown={handleResizeStart}
            title="Drag to resize dock"
            className="h-1 w-full cursor-ns-resize hover:bg-[#aec6cf]/35 transition-colors shrink-0"
          />
        )}

        {/* Dock Header Bar */}
        <div className="h-[39px] shrink-0 px-3.5 flex items-center justify-between gap-3 border-b border-[#242830]/80">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={toggleDock}
              className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#eceef2] hover:text-[#aec6cf] transition-colors bg-transparent border-none p-0 cursor-pointer"
              title={isDockOpen ? 'Collapse media dock' : 'Expand media dock'}
            >
              {isDockOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
              Media input
            </button>

            {hasStaged && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#aec6cf]/15 text-[#aec6cf] border border-[#aec6cf]/30 truncate max-w-[180px]">
                {stagedFile ? `File: ${stagedFile.name}` : 'Link ready'}
              </span>
            )}

            <div className="h-3.5 w-px bg-[#242830] mx-1" />

            {/* Quick Isolate Pill */}
            <button
              type="button"
              onClick={() => updateSettings({ isolate: !isolate })}
              title="Isolate media (single photo/video — mirrors Settings)"
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] font-medium border transition-colors cursor-pointer ${
                isolate
                  ? 'bg-[#aec6cf]/18 text-[#aec6cf] border-[#aec6cf]/45'
                  : 'bg-transparent text-[#9aa3af] border-[#242830] hover:border-[#343a46] hover:text-[#eceef2]'
              }`}
            >
              <Focus size={12} />
              Isolate
            </button>

            {/* Quick Clear Pill */}
            <button
              type="button"
              onClick={clearMediaInput}
              disabled={!hasStaged && !customNameInput}
              title="Clear link, custom name, and staged file"
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] font-medium border border-[#242830] bg-transparent text-[#9aa3af] hover:border-[#343a46] hover:text-[#eceef2] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Eraser size={12} />
              Clear
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Compact progress indicator */}
            {progress > 0 && (
              <div className="flex items-center gap-2">
                <div className="w-24 h-1.5 rounded-full bg-[#22262c] overflow-hidden">
                  <div
                    className="h-full bg-[#aec6cf] transition-all duration-150"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <span className="text-[11px] tabular-nums text-[#aec6cf] w-8 text-right">
                  {Math.round(progress)}%
                </span>
              </div>
            )}

            {runningCount > 0 && (
              <button
                type="button"
                onClick={() => cancelAllDownloads()}
                title="Stop all active downloads"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-medium bg-[#e06c75]/15 text-[#f3a1a7] border border-[#e06c75]/35 hover:bg-[#e06c75] hover:text-[#0d0e10] transition-colors cursor-pointer"
              >
                <Square size={11} />
                Stop
              </button>
            )}

            {/* Right Pane Segmented Tabs */}
            <div className="flex items-center p-0.5 rounded-lg bg-[#0d0e10] border border-[#242830]">
              <button
                type="button"
                onClick={() => {
                  setDockTab('queue');
                  if (!isDockOpen) toggleDock();
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer border-none ${
                  dockTab === 'queue'
                    ? 'bg-[#1a1d21] text-[#eceef2]'
                    : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
                }`}
              >
                <ListChecks size={12} />
                Queue
                {runningCount > 0 && (
                  <span className="px-1.5 rounded-full text-[10px] tabular-nums bg-[#aec6cf]/20 text-[#aec6cf]">
                    {runningCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setDockTab('output');
                  if (!isDockOpen) toggleDock();
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer border-none ${
                  dockTab === 'output'
                    ? 'bg-[#1a1d21] text-[#eceef2]'
                    : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
                }`}
              >
                <Terminal size={12} />
                Output log
              </button>
            </div>
          </div>
        </div>

        {/* Expanded Dock Body */}
        {isDockOpen && (
          <div className="flex-1 min-h-0 grid grid-cols-12 divide-x divide-[#242830]">
            {/* Left: Media Input & Local File Staging */}
            <div className="col-span-7 p-3 flex gap-3 min-h-0">
              <div className="flex-1 min-w-0 flex flex-col gap-2">
                <textarea
                  id="links"
                  value={linksInput}
                  onChange={(e) => setLinksInput(e.target.value)}
                  placeholder="Paste media link (Ctrl+V or right-click), then click any folder or Global bin..."
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({ x: e.clientX, y: e.clientY });
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setLinksHover(true);
                  }}
                  onDragLeave={() => setLinksHover(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setLinksHover(false);
                    const dropped =
                      e.dataTransfer.getData('text/plain') ||
                      e.dataTransfer.getData('text/uri-list');
                    if (dropped) setLinksInput(dropped);
                  }}
                  className={`mm-input flex-1 resize-none text-[12.5px] leading-snug ${
                    linksHover ? '!border-[#aec6cf]' : ''
                  }`}
                />
                <input
                  id="customNameInput"
                  type="text"
                  value={customNameInput}
                  onChange={(e) => setCustomNameInput(e.target.value)}
                  placeholder="Override filename (optional)"
                  className="mm-input text-[12px] py-1.5"
                />
              </div>

              {/* Dropzone */}
              <div
                id="dropZone"
                onClick={handleBrowseLocalFile}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropHover(true);
                }}
                onDragLeave={() => setDropHover(false)}
                onDrop={handleFileDrop}
                title="Click to browse, or drop a local file or ZIP"
                className={`w-[215px] shrink-0 rounded-lg border border-dashed flex flex-col items-center justify-center text-center px-3 py-2 cursor-pointer transition-colors relative ${
                  dropHover
                    ? 'border-[#aec6cf] bg-[#aec6cf]/10 text-[#eceef2]'
                    : stagedFile
                      ? 'border-[#aec6cf]/50 bg-[#1a1d21] text-[#eceef2]'
                      : 'border-[#343a46] bg-[#101215] text-[#9aa3af] hover:border-[#4b5463] hover:text-[#eceef2]'
                }`}
              >
                {stagedFile ? (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setStagedFile(null);
                      }}
                      title="Remove staged file"
                      className="mm-icon-btn w-6 h-6 absolute top-1.5 right-1.5"
                    >
                      <X size={13} />
                    </button>
                    {stagedFile.name.toLowerCase().endsWith('.zip') ? (
                      <FileArchive size={20} className="text-[#aec6cf] mb-1.5" />
                    ) : (
                      <File size={20} className="text-[#aec6cf] mb-1.5" />
                    )}
                    <div className="text-[12px] font-medium text-[#eceef2] line-clamp-2 break-all px-1">
                      {stagedFile.name}
                    </div>
                    <div className="text-[11px] text-[#656e7c] mt-1">
                      Click a destination folder
                    </div>
                  </>
                ) : (
                  <>
                    <Upload size={18} className="text-[#656e7c] mb-1.5" />
                    <div className="text-[12px] font-medium">Local file or ZIP</div>
                    <div className="text-[11px] text-[#656e7c] mt-0.5">
                      Click to browse or drag here
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Right: Queue / Output Console */}
            <div className="col-span-5 flex flex-col min-h-0 bg-[#101215]">
              {dockTab === 'queue' ? (
                <div className="flex-1 min-h-0 flex flex-col">
                  <div className="px-3 py-1.5 border-b border-[#242830]/70 flex items-center justify-between">
                    <span className="text-[11px] text-[#656e7c]">
                      {jobs.length === 0
                        ? 'No recent transfers'
                        : `${jobs.length} recent ${jobs.length === 1 ? 'item' : 'items'}`}
                    </span>
                    {jobs.some((j) => j.status !== 'running') && (
                      <button
                        type="button"
                        onClick={clearCompletedJobs}
                        className="text-[11px] text-[#9aa3af] hover:text-[#eceef2] bg-transparent border-none cursor-pointer p-0"
                      >
                        Clear finished
                      </button>
                    )}
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1.5">
                    {jobs.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-[12px] text-[#656e7c]">
                        Downloads and local transfers appear here
                      </div>
                    ) : (
                      jobs.map((job) => (
                        <div
                          key={job.id}
                          className="rounded-md bg-[#16191e] border border-[#242830] px-2.5 py-2 flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {job.kind === 'url' ? (
                                <Link2 size={13} className="text-[#aec6cf] shrink-0" />
                              ) : job.kind === 'zip' ? (
                                <FileArchive size={13} className="text-[#e5c07b] shrink-0" />
                              ) : (
                                <File size={13} className="text-[#9aa3af] shrink-0" />
                              )}
                              <span
                                className="text-[12px] text-[#eceef2] truncate"
                                title={job.label}
                              >
                                {job.label}
                              </span>
                            </div>

                            <div className="shrink-0">
                              {job.status === 'running' ? (
                                <Loader2 size={13} className="text-[#aec6cf] animate-spin" />
                              ) : job.status === 'done' ? (
                                <CheckCircle2 size={13} className="text-[#6ec498]" />
                              ) : (
                                <AlertCircle size={13} className="text-[#e06c75]" />
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-[#656e7c]">
                            <span className="truncate">→ {job.targetName}</span>
                            {job.status === 'running' && (
                              <span className="tabular-nums text-[#aec6cf]">
                                {Math.round(job.progress)}%
                              </span>
                            )}
                          </div>

                          {job.status === 'running' && (
                            <div className="w-full h-1 rounded-full bg-[#22262c] overflow-hidden mt-0.5">
                              <div
                                className="h-full bg-[#aec6cf] transition-all duration-150"
                                style={{ width: `${Math.max(4, job.progress)}%` }}
                              />
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-0 flex flex-col">
                  <div className="px-3 py-1.5 border-b border-[#242830]/70 flex items-center justify-between">
                    <span className="text-[11px] text-[#656e7c]">Live console output</span>
                    <button
                      type="button"
                      onClick={clearLogLines}
                      title="Clear output log"
                      className="inline-flex items-center gap-1 text-[11px] text-[#9aa3af] hover:text-[#eceef2] bg-transparent border-none cursor-pointer p-0"
                    >
                      <Trash2 size={11} />
                      Clear
                    </button>
                  </div>
                  <div
                    id="statusLog"
                    ref={logBoxRef}
                    className="flex-1 min-h-0 overflow-y-auto px-3 py-2 font-mono text-[11.5px] leading-relaxed text-[#9aa3af] select-text break-words"
                  >
                    {logLines.map((line) => {
                      const cls =
                        line.type === 'error'
                          ? 'log-error'
                          : line.type === 'success'
                            ? 'log-success'
                            : line.type === 'warn'
                              ? 'log-warn'
                              : '';
                      return (
                        <div key={line.id} className={cls}>
                          {`> ${line.message}`}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </>
  );
};
