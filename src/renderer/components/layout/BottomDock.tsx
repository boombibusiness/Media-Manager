import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clipboard,
  Clock,
  Eraser,
  File,
  FileArchive,
  Focus,
  Link2,
  ListChecks,
  Loader2,
  Music,
  Plus,
  Scissors,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatClipTimeInput,
  formatSecondsCanonical,
  parseClipRange,
  parseFlexibleTimeToSeconds,
} from '../../../shared/clip-range';
import { useAppStore } from '../../store/useAppStore';
import { formatBytes } from '../../utils/format';

export const BottomDock: React.FC = () => {
  const isDockOpen = useAppStore((s) => s.isDockOpen);
  const toggleDock = useAppStore((s) => s.toggleDock);
  const dockTab = useAppStore((s) => s.dockTab);
  const setDockTab = useAppStore((s) => s.setDockTab);
  const dockHeight = useAppStore((s) => s.dockHeight);
  const setDockHeight = useAppStore((s) => s.setDockHeight);

  const isolate = useAppStore((s) => s.settings.isolate);
  const audioOnly = useAppStore((s) => s.settings.audioOnly);
  const videoOnly = useAppStore((s) => s.settings.videoOnly);
  const clipboardListener = useAppStore((s) => s.settings.clipboardListener);
  const clipboardMode = useAppStore((s) => s.settings.clipboardMode);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const linksInput = useAppStore((s) => s.linksInput);
  const setLinksInput = useAppStore((s) => s.setLinksInput);
  const customNameInput = useAppStore((s) => s.customNameInput);
  const setCustomNameInput = useAppStore((s) => s.setCustomNameInput);
  const clipStartInput = useAppStore((s) => s.clipStartInput);
  const setClipStartInput = useAppStore((s) => s.setClipStartInput);
  const clipEndInput = useAppStore((s) => s.clipEndInput);
  const setClipEndInput = useAppStore((s) => s.setClipEndInput);
  const clearClipRange = useAppStore((s) => s.clearClipRange);
  const stagedFiles = useAppStore((s) => s.stagedFiles);
  const addStagedFiles = useAppStore((s) => s.addStagedFiles);
  const removeStagedFile = useAppStore((s) => s.removeStagedFile);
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
  const queueListRef = useRef<HTMLDivElement | null>(null);
  const dropDragDepthRef = useRef(0);

  useEffect(() => {
    const resetDragState = () => {
      dropDragDepthRef.current = 0;
      setDropHover(false);
      setLinksHover(false);
    };
    window.addEventListener('dragend', resetDragState);
    window.addEventListener('drop', resetDragState);
    return () => {
      window.removeEventListener('dragend', resetDragState);
      window.removeEventListener('drop', resetDragState);
    };
  }, []);

  const activeCount = jobs.filter(
    (j) => j.status === 'running' || j.status === 'queued' || j.status === 'transcoding'
  ).length;
  const hasStaged = Boolean(linksInput.trim() || stagedFiles.length > 0);
  const hasClipInputs = Boolean(clipStartInput.trim() || clipEndInput.trim());
  const parsedClipRange = useMemo(
    () => parseClipRange(clipStartInput, clipEndInput),
    [clipStartInput, clipEndInput]
  );
  const totalStagedSize = useMemo(
    () => stagedFiles.reduce((acc, f) => acc + (f.size || 0), 0),
    [stagedFiles]
  );

  useEffect(() => {
    if (dockTab === 'output' && logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logLines, dockTab, isDockOpen]);

  useEffect(() => {
    if (dockTab === 'queue' && queueListRef.current) {
      queueListRef.current.scrollTop = 0;
    }
  }, [dockTab, jobs.length, isDockOpen]);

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

  const handleBrowseLocalFiles = async () => {
    const picked = await window.api.selectLocalFiles();
    if (picked.length > 0) {
      addStagedFiles(picked);
    }
  };

  const handleFileDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dropDragDepthRef.current = 0;
    setDropHover(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;

    const paths = files
      .map((file) => window.api.getPathForFile(file))
      .filter((p): p is string => Boolean(p));

    if (paths.length === 0) {
      pushLog('Could not resolve paths for dropped files.', 'error');
      return;
    }

    const inspected = await window.api.inspectFiles(paths);
    if (inspected.length > 0) {
      addStagedFiles(inspected);
    } else {
      pushToast('Drop local files or ZIP archives (not folders)', 'warn');
    }
  };

  const handleToggleMp3 = () => {
    const nextAudio = !audioOnly;
    updateSettings({
      audioOnly: nextAudio,
      videoOnly: nextAudio ? false : videoOnly,
    });
  };

  const handleToggleClipboard = () => {
    const next = !clipboardListener;
    updateSettings({ clipboardListener: next });
    pushToast(
      next
        ? `Clipboard listener on (${clipboardMode === 'autofill' ? 'auto-fill' : 'notify'})`
        : 'Clipboard listener off',
      'info'
    );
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
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={toggleDock}
              className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#eceef2] hover:text-[#aec6cf] transition-colors bg-transparent border-none p-0 cursor-pointer shrink-0"
              title={isDockOpen ? 'Collapse media dock' : 'Expand media dock'}
            >
              {isDockOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
              Media input
            </button>

            {hasStaged && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#aec6cf]/15 text-[#aec6cf] border border-[#aec6cf]/30 truncate max-w-[180px] tabular-nums">
                {stagedFiles.length > 0
                  ? `${stagedFiles.length} ${stagedFiles.length === 1 ? 'file' : 'files'} · ${formatBytes(totalStagedSize)}`
                  : 'Link ready'}
              </span>
            )}

            {hasClipInputs && (
              <span
                title={
                  parsedClipRange.ok
                    ? `Clip range: ${parsedClipRange.range?.label ?? ''}`
                    : parsedClipRange.error
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border truncate max-w-[140px] tabular-nums ${
                  parsedClipRange.ok
                    ? 'bg-[#aec6cf]/12 text-[#aec6cf] border-[#aec6cf]/30'
                    : 'bg-[#e06c75]/15 text-[#f3a1a7] border-[#e06c75]/40'
                }`}
              >
                <Scissors size={10} className="shrink-0" />
                {parsedClipRange.ok && parsedClipRange.range
                  ? parsedClipRange.range.label
                  : 'Invalid range'}
              </span>
            )}

            <div className="h-3.5 w-px bg-[#242830] mx-1 shrink-0" />

            {/* Quick Isolate Pill */}
            <button
              type="button"
              onClick={() => updateSettings({ isolate: !isolate })}
              title="Isolate media (single photo/video — mirrors Settings)"
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] font-medium border transition-colors cursor-pointer shrink-0 ${
                isolate
                  ? 'bg-[#aec6cf]/18 text-[#aec6cf] border-[#aec6cf]/45'
                  : 'bg-transparent text-[#9aa3af] border-[#242830] hover:border-[#343a46] hover:text-[#eceef2]'
              }`}
            >
              <Focus size={12} />
              Isolate
            </button>

            {/* Quick MP3 Pill (synced with Settings Audio Only) */}
            <button
              type="button"
              onClick={handleToggleMp3}
              title="Audio only (MP3, best quality — mirrors Settings)"
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] font-medium border transition-colors cursor-pointer shrink-0 ${
                audioOnly
                  ? 'bg-[#aec6cf]/18 text-[#aec6cf] border-[#aec6cf]/45'
                  : 'bg-transparent text-[#9aa3af] border-[#242830] hover:border-[#343a46] hover:text-[#eceef2]'
              }`}
            >
              <Music size={12} />
              MP3
            </button>

            {/* Quick Clipboard Listener Pill */}
            <button
              type="button"
              onClick={handleToggleClipboard}
              title={`Clipboard URL listener (${
                clipboardMode === 'autofill' ? 'Auto-fill input' : 'Notify & stage'
              } — configure in Settings)`}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] font-medium border transition-colors cursor-pointer shrink-0 ${
                clipboardListener
                  ? 'bg-[#aec6cf]/18 text-[#aec6cf] border-[#aec6cf]/45'
                  : 'bg-transparent text-[#9aa3af] border-[#242830] hover:border-[#343a46] hover:text-[#eceef2]'
              }`}
            >
              <Clipboard size={12} />
              Listen
            </button>

            {/* Quick Clear Pill */}
            <button
              type="button"
              onClick={clearMediaInput}
              disabled={!hasStaged && !customNameInput && !hasClipInputs}
              title="Clear link, custom name, clip range, and staged files"
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11.5px] font-medium border border-[#242830] bg-transparent text-[#9aa3af] hover:border-[#343a46] hover:text-[#eceef2] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
            >
              <Eraser size={12} />
              Clear
            </button>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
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

            {activeCount > 0 && (
              <button
                type="button"
                onClick={() => cancelAllDownloads()}
                title="Stop all active downloads and transfers"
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
                {activeCount > 0 && (
                  <span className="px-1.5 rounded-full text-[10px] tabular-nums bg-[#aec6cf]/20 text-[#aec6cf]">
                    {activeCount}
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
            {/* Left: Media Input & Multi-File / ZIP Dropzone */}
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
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    id="customNameInput"
                    type="text"
                    value={customNameInput}
                    onChange={(e) => setCustomNameInput(e.target.value)}
                    placeholder="Override filename (optional)"
                    className="mm-input flex-1 min-w-0 text-[12px] py-1.5"
                  />

                  {/* Optional Clip Start / End Range */}
                  <div
                    title="Optional video clip range (ss, mm:ss, or hh:mm:ss). Leave either blank for open-ended."
                    className={`flex items-center gap-1 px-1.5 py-0.5 rounded-[7px] bg-[#101215] border shrink-0 transition-colors ${
                      hasClipInputs && !parsedClipRange.ok
                        ? 'border-[#e06c75]/60'
                        : hasClipInputs
                          ? 'border-[#aec6cf]/45'
                          : 'border-[#242830]'
                    }`}
                  >
                    <Scissors
                      size={12}
                      className={
                        hasClipInputs && !parsedClipRange.ok
                          ? 'text-[#e06c75] shrink-0'
                          : hasClipInputs
                            ? 'text-[#aec6cf] shrink-0'
                            : 'text-[#656e7c] shrink-0'
                      }
                    />
                    <input
                      id="clipStartInput"
                      type="text"
                      maxLength={8}
                      value={clipStartInput}
                      onChange={(e) => setClipStartInput(formatClipTimeInput(e.target.value))}
                      onBlur={() => {
                        const sec = parseFlexibleTimeToSeconds(clipStartInput);
                        if (sec !== null) setClipStartInput(formatSecondsCanonical(sec));
                      }}
                      placeholder="0:00"
                      aria-label="Clip start time"
                      className="w-[54px] bg-transparent border-none text-[12px] text-[#eceef2] placeholder:text-[#656e7c] tabular-nums text-center outline-none py-1"
                    />
                    <span className="text-[11px] text-[#4f5663]">–</span>
                    <input
                      id="clipEndInput"
                      type="text"
                      maxLength={8}
                      value={clipEndInput}
                      onChange={(e) => setClipEndInput(formatClipTimeInput(e.target.value))}
                      onBlur={() => {
                        const sec = parseFlexibleTimeToSeconds(clipEndInput);
                        if (sec !== null) setClipEndInput(formatSecondsCanonical(sec));
                      }}
                      placeholder="0:00"
                      aria-label="Clip end time"
                      className="w-[54px] bg-transparent border-none text-[12px] text-[#eceef2] placeholder:text-[#656e7c] tabular-nums text-center outline-none py-1"
                    />
                    {hasClipInputs && (
                      <button
                        type="button"
                        onClick={clearClipRange}
                        className="mm-icon-btn w-5 h-5"
                        title="Clear clip range"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Multi-File Dropzone & Staged Chips */}
              <div
                id="dropZone"
                onClick={stagedFiles.length === 0 ? handleBrowseLocalFiles : undefined}
                onDragEnter={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  dropDragDepthRef.current += 1;
                  setDropHover(true);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'copy';
                  if (!dropHover) setDropHover(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  dropDragDepthRef.current = Math.max(0, dropDragDepthRef.current - 1);
                  const related = e.relatedTarget as Node | null;
                  if (dropDragDepthRef.current === 0 || (related && !e.currentTarget.contains(related))) {
                    dropDragDepthRef.current = 0;
                    setDropHover(false);
                  }
                }}
                onDrop={handleFileDrop}
                title={
                  stagedFiles.length === 0
                    ? 'Click to browse, or drop local files / ZIPs'
                    : 'Drop more files or click a destination folder'
                }
                className={`w-[250px] shrink-0 rounded-lg border border-dashed flex flex-col min-h-0 transition-colors overflow-hidden ${
                  stagedFiles.length === 0
                    ? 'items-center justify-center text-center px-3 py-2 cursor-pointer'
                    : ''
                } ${
                  dropHover
                    ? 'border-[#aec6cf] bg-[#aec6cf]/10 text-[#eceef2]'
                    : stagedFiles.length > 0
                      ? 'border-[#aec6cf]/45 bg-[#101215] text-[#eceef2]'
                      : 'border-[#343a46] bg-[#101215] text-[#9aa3af] hover:border-[#4b5463] hover:text-[#eceef2]'
                }`}
              >
                {stagedFiles.length === 0 ? (
                  <div className="pointer-events-none flex flex-col items-center justify-center text-center">
                    <Upload size={18} className="text-[#656e7c] mb-1.5" />
                    <div className="text-[12px] font-medium">Local files or ZIPs</div>
                    <div className="text-[11px] text-[#656e7c] mt-0.5">
                      Click to browse or drop multiple files
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="px-2.5 py-1.5 border-b border-[#242830] flex items-center justify-between gap-2 bg-[#16191e] shrink-0">
                      <span className="text-[11px] font-medium text-[#aec6cf] tabular-nums truncate">
                        {stagedFiles.length} {stagedFiles.length === 1 ? 'file' : 'files'} ·{' '}
                        {formatBytes(totalStagedSize)}
                      </span>
                      <button
                        type="button"
                        onClick={handleBrowseLocalFiles}
                        className="inline-flex items-center gap-0.5 text-[11px] text-[#9aa3af] hover:text-[#eceef2] bg-transparent border-none p-0 cursor-pointer shrink-0"
                        title="Add more files"
                      >
                        <Plus size={11} />
                        Add
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto p-1.5 flex flex-col gap-1">
                      {stagedFiles.map((file) => (
                        <div
                          key={file.path}
                          className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#1a1d21] border border-[#242830]"
                        >
                          {file.isZip ? (
                            <FileArchive size={12} className="text-[#e5c07b] shrink-0" />
                          ) : (
                            <File size={12} className="text-[#aec6cf] shrink-0" />
                          )}
                          <span
                            className="text-[11.5px] text-[#eceef2] truncate flex-1 min-w-0"
                            title={file.path}
                          >
                            {file.name}
                          </span>
                          <span className="text-[10px] text-[#656e7c] tabular-nums shrink-0">
                            {formatBytes(file.size)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeStagedFile(file.path)}
                            className="mm-icon-btn w-4 h-4"
                            title="Remove file"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Right: Queue / Output Console */}
            <div className="col-span-5 flex flex-col min-h-0 bg-[#101215]">
              {dockTab === 'queue' ? (
                <div key="dock-queue" className="flex-1 min-h-0 flex flex-col">
                  <div className="px-3 py-1.5 border-b border-[#242830]/70 flex items-center justify-between">
                    <span className="text-[11px] text-[#656e7c]">
                      {jobs.length === 0
                        ? 'No recent transfers'
                        : `${jobs.length} recent ${jobs.length === 1 ? 'item' : 'items'}`}
                    </span>
                    {jobs.some((j) => j.status === 'done' || j.status === 'error') && (
                      <button
                        type="button"
                        onClick={clearCompletedJobs}
                        className="text-[11px] text-[#9aa3af] hover:text-[#eceef2] bg-transparent border-none cursor-pointer p-0"
                      >
                        Clear finished
                      </button>
                    )}
                  </div>

                  <div
                    ref={queueListRef}
                    className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1.5"
                  >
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
                              {job.status === 'queued' ? (
                                <Clock size={13} className="text-[#656e7c]" />
                              ) : job.status === 'running' ? (
                                <Loader2 size={13} className="text-[#aec6cf] animate-spin" />
                              ) : job.status === 'transcoding' ? (
                                <Loader2 size={13} className="text-[#e5c07b] animate-spin" />
                              ) : job.status === 'done' ? (
                                <CheckCircle2 size={13} className="text-[#6ec498]" />
                              ) : (
                                <AlertCircle size={13} className="text-[#e06c75]" />
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-[#656e7c] gap-2">
                            <span className="truncate">→ {job.targetName}</span>
                            {job.status === 'queued' && (
                              <span className="text-[#656e7c] shrink-0">Queued</span>
                            )}
                            {job.status === 'running' && (
                              <span className="tabular-nums text-[#aec6cf] shrink-0">
                                {job.detail ? `${job.detail} ` : 'Downloading... '}
                                {Math.round(job.progress)}%
                              </span>
                            )}
                            {job.status === 'transcoding' && (
                              <span className="tabular-nums text-[#e5c07b] shrink-0">
                                {job.detail ? `${job.detail} ` : 'Transcoding... '}
                                {Math.round(job.progress)}%
                              </span>
                            )}
                            {job.status === 'error' && job.detail && (
                              <span className="text-[#e06c75] truncate">{job.detail}</span>
                            )}
                          </div>

                          {(job.status === 'running' || job.status === 'transcoding') && (
                            <div className="w-full h-1 rounded-full bg-[#22262c] overflow-hidden mt-0.5">
                              <div
                                className={`h-full transition-all duration-150 ${
                                  job.status === 'transcoding' ? 'bg-[#e5c07b]' : 'bg-[#aec6cf]'
                                }`}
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
                <div key="dock-output" className="flex-1 min-h-0 flex flex-col">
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
