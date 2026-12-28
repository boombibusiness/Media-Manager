import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  FolderOpen,
  ImagePlus,
  Loader2,
  Play,
  RefreshCw,
  Scissors,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { REMOVEBG_SUPPORTED_EXTENSIONS } from '../../../shared/constants';
import { useAppStore, type RemoveBgJobItem } from '../../store/useAppStore';
import { formatBytes } from '../../utils/format';
import { BeforeAfterModal } from './BeforeAfterModal';

function hasSupportedImageExt(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return REMOVEBG_SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export const RemoveBgView: React.FC = () => {
  const models = useAppStore((s) => s.removeBgModels);
  const modelsLoaded = useAppStore((s) => s.removeBgModelsLoaded);
  const modelProgress = useAppStore((s) => s.removeBgModelProgress);
  const jobs = useAppStore((s) => s.removeBgJobs);
  const outputMode = useAppStore((s) => s.removeBgOutputMode);
  const outputDir = useAppStore((s) => s.removeBgOutputDir);
  const batchRunning = useAppStore((s) => s.removeBgBatchRunning);

  const selectedModelId = useAppStore((s) => s.settings.removeBgModelId);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const activeProject = useAppStore((s) => s.activeProject);
  const subfolders = useAppStore((s) => s.subfolders);
  const bins = useAppStore((s) => s.bins);

  const loadRemoveBgModels = useAppStore((s) => s.loadRemoveBgModels);
  const downloadRemoveBgModel = useAppStore((s) => s.downloadRemoveBgModel);
  const cancelRemoveBgModelDownload = useAppStore((s) => s.cancelRemoveBgModelDownload);
  const deleteRemoveBgModel = useAppStore((s) => s.deleteRemoveBgModel);
  const addRemoveBgImages = useAppStore((s) => s.addRemoveBgImages);
  const removeRemoveBgJob = useAppStore((s) => s.removeRemoveBgJob);
  const clearRemoveBgJobs = useAppStore((s) => s.clearRemoveBgJobs);
  const setRemoveBgOutputMode = useAppStore((s) => s.setRemoveBgOutputMode);
  const setRemoveBgOutputDir = useAppStore((s) => s.setRemoveBgOutputDir);
  const runRemoveBgBatch = useAppStore((s) => s.runRemoveBgBatch);
  const cancelRemoveBgBatch = useAppStore((s) => s.cancelRemoveBgBatch);
  const openConfirm = useAppStore((s) => s.openConfirm);
  const pushToast = useAppStore((s) => s.pushToast);
  const pushLog = useAppStore((s) => s.pushLog);

  const [dropHover, setDropHover] = useState(false);
  const dragDepthRef = useRef(0);
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);

  useEffect(() => {
    if (!modelsLoaded) {
      loadRemoveBgModels();
    }
  }, [modelsLoaded, loadRemoveBgModels]);

  // If the currently selected model isn't installed, auto-select another installed model if present
  const activeModel = useMemo(() => {
    const exact = models.find((m) => m.id === selectedModelId);
    if (exact) return exact;
    return models[0] ?? null;
  }, [models, selectedModelId]);

  const installedModels = useMemo(() => models.filter((m) => m.installed), [models]);
  const isAnyDownloading = Object.keys(modelProgress).length > 0;

  const runnableCount = useMemo(
    () =>
      jobs.filter(
        (j) => j.status === 'staged' || j.status === 'error' || j.status === 'cancelled'
      ).length,
    [jobs]
  );

  const doneCount = useMemo(() => jobs.filter((j) => j.status === 'done').length, [jobs]);

  const previewJob = useMemo(
    () => jobs.find((j) => j.id === previewJobId && j.status === 'done' && j.outputPath) ?? null,
    [jobs, previewJobId]
  );

  // Build quick-pick folder presets (active project subfolders + Global bins)
  const quickPickOptions = useMemo(() => {
    const projectOpts: Array<{ label: string; path: string }> = [];
    if (activeProject) {
      projectOpts.push({ label: `${activeProject.name} (project root)`, path: activeProject.path });
      for (const sf of subfolders) {
        const sep = activeProject.path.includes('\\') ? '\\' : '/';
        const full = `${activeProject.path}${sep}${sf.name.replace(/\//g, sep)}`;
        projectOpts.push({ label: `${activeProject.name} / ${sf.name}`, path: full });
      }
    }
    const binOpts = bins.map((b) => ({ label: b.name, path: b.path }));
    const knownPaths = new Set([
      ...projectOpts.map((o) => o.path.toLowerCase()),
      ...binOpts.map((o) => o.path.toLowerCase()),
    ]);
    const hasCustom = Boolean(outputDir && !knownPaths.has(outputDir.toLowerCase()));
    return { projectOpts, binOpts, hasCustom };
  }, [activeProject, subfolders, bins, outputDir]);

  const handleBrowseImages = async () => {
    const picked = await window.api.selectRemoveBgImages();
    if (picked.length > 0) {
      addRemoveBgImages(picked);
    }
  };

  const handleBrowseOutputDir = async () => {
    const chosen = await window.api.selectFolder('Select Remove BG output folder');
    if (chosen) {
      setRemoveBgOutputMode('folder');
      setRemoveBgOutputDir(chosen);
    }
  };

  const handleOpenOutputDir = async () => {
    if (!outputDir) return;
    const res = await window.api.openExplorer(outputDir);
    if (!res.ok && res.error) pushLog(res.error, 'error');
  };

  const handleDropZoneDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setDropHover(true);
  };

  const handleDropZoneDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!dropHover) setDropHover(true);
  };

  const handleDropZoneDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (
      dragDepthRef.current === 0 ||
      !e.currentTarget.contains(e.relatedTarget as Node | null)
    ) {
      dragDepthRef.current = 0;
      setDropHover(false);
    }
  };

  const handleDropZoneDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDropHover(false);

    const droppedFiles = Array.from(e.dataTransfer.files || []);
    if (droppedFiles.length === 0) return;

    const rawPaths: string[] = [];
    for (const file of droppedFiles) {
      const p = window.api.getPathForFile(file);
      if (p) rawPaths.push(p);
    }
    if (rawPaths.length === 0) return;

    const validPaths = rawPaths.filter(hasSupportedImageExt);
    const skipped = rawPaths.length - validPaths.length;

    if (validPaths.length > 0) {
      const inspected = await window.api.inspectFiles(validPaths);
      addRemoveBgImages(inspected);
    }
    if (skipped > 0) {
      pushToast(
        `Skipped ${skipped} unsupported file${skipped === 1 ? '' : 's'} (PNG, JPG, WEBP only)`,
        'warn'
      );
    }
  };

  const canStartBatch =
    !batchRunning &&
    runnableCount > 0 &&
    Boolean(activeModel?.installed) &&
    (outputMode === 'alongside' || Boolean(outputDir.trim()));

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Top Bar */}
      <header className="h-[52px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Scissors size={16} className="text-[#aec6cf] shrink-0" />
          <h2 className="text-[15px] font-semibold text-[#eceef2] m-0">Remove BG</h2>
          {activeModel?.installed ? (
            <span className="px-2 py-0.5 rounded-md bg-[#aec6cf]/12 border border-[#aec6cf]/30 text-[11px] font-medium text-[#aec6cf] truncate">
              {activeModel.name}
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-[#e5c07b]/12 border border-[#e5c07b]/30 text-[11px] font-medium text-[#e5c07b]">
              Model required
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            className="mm-btn mm-btn-secondary py-1.5 px-2.5 text-[12px]"
            onClick={() => loadRemoveBgModels()}
            disabled={isAnyDownloading}
            title="Refresh installed models"
          >
            <RefreshCw size={13} />
            Refresh
          </button>
        </div>
      </header>

      {/* Scrollable Workspace Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 flex flex-col gap-5">
        {/* Section 1: On-Demand Model Manager */}
        <section className="rounded-xl bg-[#131518] border border-[#242830] p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="text-[13px] font-semibold text-[#eceef2] flex items-center gap-2">
                <Cpu size={14} className="text-[#aec6cf]" />
                Local ONNX models
              </div>
              <div className="text-[11.5px] text-[#9aa3af] mt-0.5 leading-relaxed">
                Download <strong className="text-[#eceef2]">either</strong> model below to get
                started — you only need one.{' '}
                <strong className="text-[#eceef2]">InSPyReNet Ultra</strong> is recommended for
                most cutouts; <strong className="text-[#eceef2]">BiRefNet General</strong> is
                larger (~928 MB) for maximum hair &amp; edge detail. Runs 100% offline.
              </div>
            </div>
            {installedModels.length > 0 && (
              <span className="text-[11.5px] text-[#9aa3af]">
                {installedModels.length} of {models.length} installed
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {models.map((model) => {
              const prog = modelProgress[model.id];
              const isDownloading = Boolean(
                prog && (prog.status === 'downloading' || prog.status === 'verifying')
              );
              const isSelected = activeModel?.id === model.id && model.installed;

              return (
                <div
                  key={model.id}
                  onClick={() => {
                    if (model.installed && !isSelected) {
                      updateSettings({ removeBgModelId: model.id });
                    }
                  }}
                  className={`rounded-lg border p-3.5 flex flex-col gap-2.5 transition-colors ${
                    isSelected
                      ? 'bg-[#aec6cf]/8 border-[#aec6cf]/45'
                      : model.installed
                        ? 'bg-[#1a1d21] border-[#242830] hover:border-[#343a46] cursor-pointer'
                        : 'bg-[#101215] border-[#242830]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13px] font-semibold text-[#eceef2]">
                          {model.name}
                        </span>
                        {model.badge && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium border ${
                              model.badge === 'Recommended'
                                ? 'bg-[#aec6cf]/14 text-[#aec6cf] border-[#aec6cf]/35'
                                : 'bg-[#22262c] text-[#d4d8e0] border-[#343a46]'
                            }`}
                          >
                            {model.badge}
                          </span>
                        )}
                        {isSelected && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#6ec498]/18 text-[#6ec498] text-[10.5px] font-medium">
                            <Check size={10} />
                            Active
                          </span>
                        )}
                      </div>
                      <div className="text-[11.5px] text-[#9aa3af] mt-0.5">{model.subtitle}</div>
                    </div>

                    <span className="text-[11px] tabular-nums text-[#656e7c] shrink-0">
                      {model.installed
                        ? formatBytes(model.sizeBytes)
                        : `~${model.approxSizeMB} MB`}
                    </span>
                  </div>

                  {isDownloading && prog ? (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between text-[11px] text-[#9aa3af]">
                        <span>
                          {prog.status === 'verifying'
                            ? 'Verifying SHA-256 checksum...'
                            : prog.totalBytes > 0
                              ? `Downloading ${formatBytes(prog.downloadedBytes)} / ${formatBytes(
                                  prog.totalBytes
                                )}`
                              : `Downloading ${formatBytes(prog.downloadedBytes)}...`}
                        </span>
                        <span className="tabular-nums text-[#aec6cf]">{prog.percent}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#242830] overflow-hidden">
                        <div
                          className="h-full bg-[#aec6cf] transition-all duration-150"
                          style={{ width: `${Math.max(4, prog.percent)}%` }}
                        />
                      </div>
                      <div className="flex justify-end mt-0.5">
                        <button
                          type="button"
                          className="mm-btn mm-btn-danger py-1 px-2.5 text-[11.5px]"
                          onClick={(e) => {
                            e.stopPropagation();
                            cancelRemoveBgModelDownload(model.id);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : model.installed ? (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-[#6ec498] flex items-center gap-1">
                        <CheckCircle2 size={12} />
                        Ready locally
                      </span>
                      <div className="flex items-center gap-1.5">
                        {!isSelected && (
                          <button
                            type="button"
                            className="mm-btn mm-btn-secondary py-1 px-2.5 text-[11.5px]"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateSettings({ removeBgModelId: model.id });
                            }}
                          >
                            Use model
                          </button>
                        )}
                        <button
                          type="button"
                          className="mm-icon-btn danger w-7 h-7"
                          title={`Delete ${model.name} (${formatBytes(model.sizeBytes)})`}
                          disabled={batchRunning}
                          onClick={(e) => {
                            e.stopPropagation();
                            openConfirm({
                              title: 'Delete ONNX model',
                              text: `Delete "${model.name}" (${formatBytes(
                                model.sizeBytes
                              )}) from disk? You can re-download it anytime.`,
                              confirmLabel: 'Delete model',
                              isDanger: true,
                              onConfirm: () => deleteRemoveBgModel(model.id),
                            });
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-[#656e7c]">Not downloaded</span>
                      <button
                        type="button"
                        className="mm-btn mm-btn-accent py-1 px-3 text-[11.5px]"
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadRemoveBgModel(model.id);
                        }}
                      >
                        <Download size={12} />
                        Download (~{model.approxSizeMB} MB)
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 2: Output Destination Picker */}
        <section className="rounded-xl bg-[#131518] border border-[#242830] p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="text-[13px] font-semibold text-[#eceef2]">Output destination</div>
              <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                Outputs are saved as lossless transparent <code>.png</code> files using collision-safe
                naming so originals are never overwritten.
              </div>
            </div>

            <div className="inline-flex rounded-lg bg-[#101215] border border-[#242830] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setRemoveBgOutputMode('alongside')}
                className={`px-3 py-1.5 rounded-md text-[12px] font-medium border-none cursor-pointer transition-colors ${
                  outputMode === 'alongside'
                    ? 'bg-[#aec6cf]/18 text-[#eceef2]'
                    : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
                }`}
              >
                Alongside source (_nobg.png)
              </button>
              <button
                type="button"
                onClick={() => setRemoveBgOutputMode('folder')}
                className={`px-3 py-1.5 rounded-md text-[12px] font-medium border-none cursor-pointer transition-colors ${
                  outputMode === 'folder'
                    ? 'bg-[#aec6cf]/18 text-[#eceef2]'
                    : 'bg-transparent text-[#9aa3af] hover:text-[#eceef2]'
                }`}
              >
                Choose folder
              </button>
            </div>
          </div>

          {outputMode === 'folder' && (
            <div className="flex flex-col gap-2 pt-1">
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  className="mm-select flex-1 min-w-[220px] py-1.5 text-[12px]"
                  value={outputDir}
                  onChange={(e) => setRemoveBgOutputDir(e.target.value)}
                  aria-label="Quick pick output folder"
                >
                  <option value="">Select a project folder, Global bin, or browse...</option>
                  {quickPickOptions.hasCustom && (
                    <option value={outputDir}>Custom: {outputDir}</option>
                  )}
                  {quickPickOptions.projectOpts.length > 0 && (
                    <optgroup label="Active project">
                      {quickPickOptions.projectOpts.map((opt) => (
                        <option key={opt.path} value={opt.path}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {quickPickOptions.binOpts.length > 0 && (
                    <optgroup label="Global bins">
                      {quickPickOptions.binOpts.map((opt) => (
                        <option key={opt.path} value={opt.path}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>

                <button
                  type="button"
                  className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px] shrink-0"
                  onClick={handleBrowseOutputDir}
                >
                  <FolderOpen size={13} />
                  Browse...
                </button>

                <button
                  type="button"
                  className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px] shrink-0"
                  disabled={!outputDir}
                  onClick={handleOpenOutputDir}
                  title="Open output folder in File Explorer"
                >
                  Open folder
                </button>
              </div>

              {outputDir && (
                <div className="text-[11px] font-mono text-[#656e7c] truncate">{outputDir}</div>
              )}
            </div>
          )}
        </section>

        {/* Section 3: Batch Dropzone & Queue */}
        <section className="rounded-xl bg-[#131518] border border-[#242830] p-4 flex flex-col gap-3">
          {/* Flicker-free Dropzone */}
          <div
            id="removeBgDropZone"
            role="button"
            tabIndex={0}
            onClick={handleBrowseImages}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleBrowseImages();
              }
            }}
            onDragEnter={handleDropZoneDragEnter}
            onDragOver={handleDropZoneDragOver}
            onDragLeave={handleDropZoneDragLeave}
            onDrop={handleDropZoneDrop}
            className={`min-h-[120px] rounded-xl border border-dashed px-4 py-6 flex flex-col items-center justify-center text-center gap-2 transition-colors cursor-pointer select-none ${
              dropHover
                ? 'border-[#aec6cf] bg-[#aec6cf]/10'
                : 'border-[#343a46] bg-[#101215] hover:border-[#4b5362] hover:bg-[#14171c]'
            }`}
          >
            <div className="pointer-events-none flex flex-col items-center justify-center gap-1.5">
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  dropHover
                    ? 'bg-[#aec6cf]/20 text-[#aec6cf]'
                    : 'bg-[#1a1d21] text-[#9aa3af]'
                }`}
              >
                <ImagePlus size={18} />
              </div>
              <div className="text-[13px] font-medium text-[#eceef2]">
                {dropHover ? 'Drop images to add to batch' : 'Drop images here or click to browse'}
              </div>
              <div className="text-[11.5px] text-[#656e7c]">
                Supports single or multiple PNG, JPG, JPEG, and WEBP images
              </div>
            </div>
          </div>

          {/* Queue Action Bar */}
          <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
            <div className="flex items-center gap-2 text-[12px] text-[#9aa3af]">
              <span className="font-medium text-[#eceef2]">Batch queue</span>
              <span className="tabular-nums text-[#656e7c]">
                {jobs.length} total
                {doneCount > 0 ? ` · ${doneCount} done` : ''}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {doneCount > 0 && (
                <button
                  type="button"
                  className="mm-btn mm-btn-ghost py-1.5 px-2.5 text-[12px]"
                  onClick={() => clearRemoveBgJobs(true)}
                >
                  Clear completed
                </button>
              )}
              {jobs.length > 0 && !batchRunning && (
                <button
                  type="button"
                  className="mm-btn mm-btn-ghost py-1.5 px-2.5 text-[12px]"
                  onClick={() => clearRemoveBgJobs(false)}
                >
                  Clear all
                </button>
              )}
              {batchRunning ? (
                <button
                  type="button"
                  className="mm-btn mm-btn-danger py-1.5 px-3.5 text-[12px]"
                  onClick={() => cancelRemoveBgBatch()}
                >
                  <Square size={12} />
                  Cancel batch
                </button>
              ) : (
                <button
                  type="button"
                  className="mm-btn mm-btn-accent py-1.5 px-4 text-[12.5px] disabled:opacity-45 disabled:cursor-not-allowed"
                  disabled={!canStartBatch}
                  onClick={() => runRemoveBgBatch()}
                >
                  <Play size={13} />
                  {runnableCount > 1
                    ? `Remove backgrounds (${runnableCount})`
                    : 'Remove background'}
                </button>
              )}
            </div>
          </div>

          {/* Queue Items */}
          {jobs.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-[#656e7c]">
              No images queued yet. Add images above to start a batch.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {jobs.map((job) => (
                <RemoveBgJobRow
                  key={job.id}
                  job={job}
                  onPreview={() => setPreviewJobId(job.id)}
                  onReveal={() => job.outputPath && window.api.revealFile(job.outputPath)}
                  onRemove={() => removeRemoveBgJob(job.id)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Interactive Before / After Preview Modal */}
      <BeforeAfterModal job={previewJob} onClose={() => setPreviewJobId(null)} />
    </div>
  );
};

interface RemoveBgJobRowProps {
  job: RemoveBgJobItem;
  onPreview: () => void;
  onReveal: () => void;
  onRemove: () => void;
}

const RemoveBgJobRow: React.FC<RemoveBgJobRowProps> = ({
  job,
  onPreview,
  onReveal,
  onRemove,
}) => {
  const isDone = job.status === 'done' && Boolean(job.outputPath);
  const thumbUrl = window.api.toMediaUrl(
    isDone && job.outputPath ? job.outputPath : job.inputPath,
    job.completedAt
  );

  return (
    <div
      onClick={isDone ? onPreview : undefined}
      className={`rounded-lg border px-3 py-2.5 flex items-center gap-3 transition-colors ${
        isDone
          ? 'bg-[#1a1d21] border-[#242830] hover:border-[#aec6cf]/45 cursor-pointer'
          : 'bg-[#101215] border-[#242830]'
      }`}
    >
      {/* Thumbnail */}
      <div
        className={`w-11 h-11 rounded-md overflow-hidden border border-[#242830] shrink-0 flex items-center justify-center ${
          isDone ? 'mm-checkerboard' : 'bg-[#16191e]'
        }`}
      >
        <img
          src={thumbUrl}
          alt={job.fileName}
          className="w-full h-full object-contain"
          loading="lazy"
        />
      </div>

      {/* Info & Progress */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12.5px] font-medium text-[#eceef2] truncate">
            {job.fileName}
          </span>
          {job.size > 0 && (
            <span className="text-[11px] text-[#656e7c] tabular-nums shrink-0">
              {formatBytes(job.size)}
            </span>
          )}
        </div>

        {job.status === 'processing' ? (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="flex-1 h-1.5 rounded-full bg-[#242830] overflow-hidden">
              <div
                className="h-full bg-[#aec6cf] transition-all duration-200"
                style={{ width: `${Math.max(8, job.progress)}%` }}
              />
            </div>
            <span className="text-[11px] text-[#aec6cf] tabular-nums shrink-0">
              {job.progress}%
            </span>
          </div>
        ) : job.status === 'error' ? (
          <div className="text-[11px] text-[#e06c75] truncate mt-0.5 flex items-center gap-1">
            <AlertCircle size={12} className="shrink-0" />
            <span className="truncate">{job.error || 'Failed'}</span>
          </div>
        ) : job.outputPath ? (
          <div className="text-[11px] text-[#656e7c] font-mono truncate mt-0.5">
            {job.outputPath}
          </div>
        ) : (
          <div className="text-[11px] text-[#656e7c] truncate mt-0.5">{job.inputPath}</div>
        )}
      </div>

      {/* Status Badge */}
      <div className="shrink-0 flex items-center gap-2">
        {job.status === 'staged' && (
          <span className="px-2 py-0.5 rounded bg-[#1a1d21] border border-[#242830] text-[11px] text-[#9aa3af]">
            Ready
          </span>
        )}
        {job.status === 'queued' && (
          <span className="px-2 py-0.5 rounded bg-[#1a1d21] border border-[#242830] text-[11px] text-[#9aa3af]">
            Queued
          </span>
        )}
        {job.status === 'processing' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#aec6cf]/15 border border-[#aec6cf]/35 text-[11px] text-[#aec6cf]">
            <Loader2 size={11} className="animate-spin" />
            Running
          </span>
        )}
        {job.status === 'done' && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#6ec498]/12 border border-[#6ec498]/35 text-[11px] text-[#6ec498] tabular-nums">
            <CheckCircle2 size={11} />
            Done
            {typeof job.elapsedMs === 'number'
              ? ` · ${(job.elapsedMs / 1000).toFixed(1)}s`
              : ''}
          </span>
        )}
        {job.status === 'cancelled' && (
          <span className="px-2 py-0.5 rounded bg-[#e5c07b]/12 border border-[#e5c07b]/35 text-[11px] text-[#e5c07b]">
            Cancelled
          </span>
        )}
        {job.status === 'error' && (
          <span className="px-2 py-0.5 rounded bg-[#e06c75]/15 border border-[#e06c75]/35 text-[11px] text-[#e06c75]">
            Failed
          </span>
        )}

        {/* Row Actions */}
        {isDone && (
          <>
            <button
              type="button"
              className="mm-icon-btn text-[#aec6cf]"
              title="Compare before & after"
              onClick={(e) => {
                e.stopPropagation();
                onPreview();
              }}
            >
              <Eye size={14} />
            </button>
            <button
              type="button"
              className="mm-icon-btn"
              title="Reveal cutout in File Explorer"
              onClick={(e) => {
                e.stopPropagation();
                onReveal();
              }}
            >
              <FolderOpen size={14} />
            </button>
          </>
        )}

        {job.status !== 'processing' && (
          <button
            type="button"
            className="mm-icon-btn danger"
            title="Remove from queue"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  );
};
