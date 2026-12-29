import React, { useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  FolderTree as FolderTreeIcon,
  HelpCircle,
  Info,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AETranscodeCodec,
  AETranscodeOriginalMode,
  AETranscodeScope,
  BrowserOption,
  ClipboardListenerMode,
  DuplicateMode,
  DuplicateScope,
  EngineVersionsPayload,
  ProjectTemplate,
  VideoQualityOption,
} from '../../../shared/types';
import { useAppStore, type SettingsSection } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

export const SettingsModal: React.FC = () => {
  const showSettings = useAppStore((s) => s.showSettings);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const section = useAppStore((s) => s.settingsSection);
  const setSection = useAppStore((s) => s.setSettingsSection);
  const appVersion = useAppStore((s) => s.appVersion);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const templates = useAppStore((s) => s.templates);
  const defaultTemplateId = useAppStore((s) => s.defaultTemplateId);
  const saveTemplates = useAppStore((s) => s.saveTemplates);
  const updateInfo = useAppStore((s) => s.updateInfo);
  const checkingUpdates = useAppStore((s) => s.checkingUpdates);
  const checkForUpdates = useAppStore((s) => s.checkForUpdates);
  const setShowUpdateModal = useAppStore((s) => s.setShowUpdateModal);
  const helpModal = useAppStore((s) => s.helpModal);
  const setHelpModal = useAppStore((s) => s.setHelpModal);
  const pushLog = useAppStore((s) => s.pushLog);
  const pushToast = useAppStore((s) => s.pushToast);

  // Template editor state
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState('');
  const [templateFoldersText, setTemplateFoldersText] = useState('');
  const [templateError, setTemplateError] = useState('');

  // Download engine versions & manual updater state (fetched on demand on Help & updates tab)
  const [engineVersions, setEngineVersions] = useState<EngineVersionsPayload | null>(null);
  const [loadingEngines, setLoadingEngines] = useState(false);
  const [updatingEngines, setUpdatingEngines] = useState(false);
  const [clipperTempInfo, setClipperTempInfo] = useState<{
    activeDir: string;
    defaultDir: string;
  } | null>(null);
  const settingsBackdrop = useBackdropDismiss(() => setShowSettings(false));

  useEffect(() => {
    if (!showSettings || section !== 'general') return;
    let cancelled = false;
    window.api
      .getClipperTempDir()
      .then((info) => {
        if (!cancelled) setClipperTempInfo(info);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showSettings, section, settings.clipperTempDir]);

  useEffect(() => {
    if (!showSettings || section !== 'about') return;
    let cancelled = false;
    setLoadingEngines(true);
    window.api
      .getEngineVersions()
      .then((res) => {
        if (!cancelled) setEngineVersions(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingEngines(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showSettings, section]);

  const handleUpdateEngines = async () => {
    if (updatingEngines) return;
    setUpdatingEngines(true);
    try {
      const res = await window.api.updateEngines();
      setEngineVersions(res);
      const anyError = res.ytdlp.status === 'error' || res.gallerydl.status === 'error';
      const anyUpdated = res.ytdlp.status === 'updated' || res.gallerydl.status === 'updated';
      if (anyError) {
        pushToast('Engine update finished with warnings — check Output log', 'warn');
      } else if (anyUpdated) {
        pushToast('Download engines updated', 'success');
      } else {
        pushToast('yt-dlp and gallery-dl are up to date', 'info');
      }
    } catch (err) {
      pushToast((err as Error).message || 'Engine update failed', 'error');
    } finally {
      setUpdatingEngines(false);
    }
  };

  useEffect(() => {
    if (!showSettings && !helpModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (helpModal) setHelpModal(null);
      else if (editingTemplateId) setEditingTemplateId(null);
      else if (showSettings) setShowSettings(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSettings, helpModal, editingTemplateId, setHelpModal, setShowSettings]);

  const isCookieOverridden = Boolean((settings.manualCookiePath || '').trim());
  const cookieFileName = isCookieOverridden
    ? settings.manualCookiePath.split(/[\\/]/).pop() || settings.manualCookiePath
    : 'No file selected';

  const handleBrowseCookie = async () => {
    const selected = await window.api.selectCookieFile();
    if (!selected) return;
    await updateSettings({ manualCookiePath: selected });
    const name = selected.split(/[\\/]/).pop() || selected;
    pushLog(`Using manual cookie file: ${name}`, 'success');
    pushToast(`Loaded cookie file: ${name}`, 'success');
  };

  const handleOpenExternal = async (url: string) => {
    const res = await window.api.openExternal(url);
    if (!res.ok && res.error) pushLog(res.error, 'warn');
  };

  const startNewTemplate = () => {
    setEditingTemplateId('__new__');
    setTemplateName('');
    setTemplateFoldersText('');
    setTemplateError('');
  };

  const startEditTemplate = (tpl: ProjectTemplate) => {
    setEditingTemplateId(tpl.id);
    setTemplateName(tpl.name);
    setTemplateFoldersText(tpl.folders.join('\n'));
    setTemplateError('');
  };

  const handleDuplicateTemplate = async (tpl: ProjectTemplate) => {
    const copy: ProjectTemplate = {
      id: `tpl_${Date.now().toString(36)}`,
      name: `${tpl.name} (Copy)`,
      folders: [...tpl.folders],
      builtIn: false,
    };
    await saveTemplates([...templates, copy], defaultTemplateId);
    pushToast(`Duplicated "${tpl.name}"`, 'success');
  };

  const handleDeleteTemplate = async (id: string) => {
    const remaining = templates.filter((t) => t.id !== id);
    const nextDefault = defaultTemplateId === id ? remaining[0]?.id || 'empty' : defaultTemplateId;
    await saveTemplates(remaining, nextDefault);
  };

  const handleSaveTemplateForm = async () => {
    const name = templateName.trim();
    if (!name) {
      setTemplateError('Template name is required.');
      return;
    }
    const folders = templateFoldersText
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\\/g, '/'))
      .filter(Boolean);

    if (editingTemplateId === '__new__') {
      const created: ProjectTemplate = {
        id: `tpl_${Date.now().toString(36)}`,
        name,
        folders,
        builtIn: false,
      };
      await saveTemplates([...templates, created], defaultTemplateId);
      pushToast(`Created template "${name}"`, 'success');
    } else if (editingTemplateId) {
      const next = templates.map((t) =>
        t.id === editingTemplateId ? { ...t, name, folders } : t
      );
      await saveTemplates(next, defaultTemplateId);
      pushToast(`Updated template "${name}"`, 'success');
    }
    setEditingTemplateId(null);
    setTemplateError('');
  };

  const navItems: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: 'General', icon: <SlidersHorizontal size={14} /> },
    { id: 'downloads', label: 'Downloads', icon: <Download size={14} /> },
    { id: 'auth', label: 'Authentication', icon: <KeyRound size={14} /> },
    { id: 'templates', label: 'Templates', icon: <FolderTreeIcon size={14} /> },
    { id: 'about', label: 'Help & updates', icon: <Info size={14} /> },
  ];

  return (
    <>
      {showSettings && (
        <div
          id="settingsModal"
          className="mm-backdrop z-30"
          {...settingsBackdrop}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[750px] max-w-[92vw] h-[570px] max-h-[88vh] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl flex overflow-hidden"
          >
            {/* Left Settings Navigation */}
            <aside className="w-[192px] shrink-0 bg-[#101215] border-r border-[#242830] p-3 flex flex-col">
              <div className="px-2.5 pt-1 pb-3 text-[13.5px] font-semibold text-[#eceef2]">
                Settings
              </div>
              <nav className="flex flex-col gap-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setEditingTemplateId(null);
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12.5px] font-medium border transition-colors cursor-pointer text-left ${
                      section === item.id
                        ? 'bg-[#aec6cf]/12 text-[#eceef2] border-[#aec6cf]/25'
                        : 'bg-transparent text-[#9aa3af] border-transparent hover:bg-[#1a1d21] hover:text-[#eceef2]'
                    }`}
                  >
                    <span className={section === item.id ? 'text-[#aec6cf]' : 'text-[#656e7c]'}>
                      {item.icon}
                    </span>
                    {item.label}
                  </button>
                ))}
              </nav>
            </aside>

            {/* Right Settings Content */}
            <div className="flex-1 min-w-0 flex flex-col">
              <div className="h-[50px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between">
                <h3 className="text-[14px] font-semibold text-[#eceef2] m-0">
                  {navItems.find((i) => i.id === section)?.label}
                </h3>
                <button
                  type="button"
                  className="mm-icon-btn"
                  onClick={() => setShowSettings(false)}
                  title="Close settings"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 flex flex-col divide-y divide-[#242830]/80">
                {section === 'general' && (
                  <div className="py-2 flex flex-col gap-5 !border-t-0">
                    {/* Subcategory 1: Window & interface */}
                    <div>
                      <div className="text-[11.5px] font-semibold text-[#aec6cf] mb-1">
                        Window &amp; interface
                      </div>
                      <div className="divide-y divide-[#242830]/80">
                        <SettingToggleRow
                          label="Keep window always on top"
                          description="Pin Media Manager above editing apps like After Effects or Premiere."
                          checked={settings.alwaysOnTop}
                          onChange={(checked) => updateSettings({ alwaysOnTop: checked })}
                        />
                        <SettingToggleRow
                          label="Bring opened folders to front"
                          description="Launch File Explorer in foreground when opening a project or bin."
                          checked={settings.focusExp}
                          onChange={(checked) => updateSettings({ focusExp: checked })}
                        />
                        <SettingToggleRow
                          label="Auto-switch dock to output log"
                          description="Focus the Output log tab automatically whenever a URL download starts."
                          checked={settings.autoOutput}
                          onChange={(checked) => updateSettings({ autoOutput: checked })}
                        />
                        <SettingToggleRow
                          label="Show Media logs tab"
                          description="Display the visual screenshot archive and platform log slots tab in the sidebar."
                          checked={settings.showMediaLogsTab}
                          onChange={(checked) => updateSettings({ showMediaLogsTab: checked })}
                        />
                        <SettingToggleRow
                          label="Show Hotlinks tab"
                          description="Display the saved bookmarks and reference links tab in the sidebar."
                          checked={settings.showHotlinksTab}
                          onChange={(checked) => updateSettings({ showHotlinksTab: checked })}
                        />
                        <SettingToggleRow
                          label="Show Clipper tab"
                          description="Display the dedicated local video trimmer and multi-clip exporter tab in the sidebar."
                          checked={settings.showClipperTab}
                          onChange={(checked) => updateSettings({ showClipperTab: checked })}
                        />
                        <SettingToggleRow
                          label="Show Remove BG tab"
                          description="Display the optional local image background removal tab in the sidebar."
                          checked={settings.showRemoveBgTab}
                          onChange={(checked) => updateSettings({ showRemoveBgTab: checked })}
                        />
                      </div>
                    </div>

                    {/* Subcategory 2: Capture & input */}
                    <div className="pt-4 border-t border-[#242830]">
                      <div className="text-[11.5px] font-semibold text-[#aec6cf] mb-1">
                        Capture &amp; input
                      </div>
                      <div className="divide-y divide-[#242830]/80">
                        <SettingToggleRow
                          label="Clipboard URL listener"
                          description="Watch your clipboard for supported media links (YouTube, X, Instagram, TikTok, Reddit, Pinterest, Weverse)."
                          checked={settings.clipboardListener}
                          onChange={(checked) => updateSettings({ clipboardListener: checked })}
                        />
                        <div
                          className={`py-3 flex items-center justify-between gap-4 ${
                            !settings.clipboardListener ? 'opacity-45' : ''
                          }`}
                        >
                          <div>
                            <div className="text-[13px] font-medium text-[#eceef2]">
                              Clipboard listener behavior
                            </div>
                            <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                              {settings.clipboardListener
                                ? 'Show a quick toast prompt or populate the link input automatically.'
                                : 'Enable Clipboard URL listener above to configure behavior.'}
                            </div>
                          </div>
                          <select
                            className="mm-select w-[190px] shrink-0"
                            disabled={!settings.clipboardListener}
                            value={settings.clipboardMode}
                            onChange={(e) =>
                              updateSettings({
                                clipboardMode: e.target.value as ClipboardListenerMode,
                              })
                            }
                          >
                            <option value="notify">Notify &amp; one-click stage</option>
                            <option value="autofill">Auto-fill media input</option>
                          </select>
                        </div>
                        <SettingToggleRow
                          label="Auto-fill clip start from URL timestamps"
                          description="Automatically populate the dock's Start field when pasting or staging a link containing a timestamp (e.g., ?t=1m25s)."
                          checked={settings.autoFillClipStartFromUrl}
                          onChange={(checked) =>
                            updateSettings({ autoFillClipStartFromUrl: checked })
                          }
                        />
                        <SettingToggleRow
                          label="Isolate media (single photo or video)"
                          description="Download only the referenced item from multi-media X/Twitter or Instagram posts."
                          checked={settings.isolate}
                          onChange={(checked) => updateSettings({ isolate: checked })}
                        />
                      </div>
                    </div>

                    {/* Subcategory 3: File management */}
                    <div className="pt-4 border-t border-[#242830]">
                      <div className="text-[11.5px] font-semibold text-[#aec6cf] mb-1">
                        File management
                      </div>
                      <div className="divide-y divide-[#242830]/80">
                        <SettingToggleRow
                          label="Copy local files instead of moving"
                          description="Keep original local files in place when sending them to a folder."
                          checked={settings.copyFiles}
                          onChange={(checked) => updateSettings({ copyFiles: checked })}
                        />
                        <SettingToggleRow
                          label="Skip ZIP extraction (move/copy ZIPs as-is)"
                          description="Transfer .zip files like normal files instead of extracting their contents."
                          checked={settings.skipZipExtraction}
                          onChange={(checked) => updateSettings({ skipZipExtraction: checked })}
                        />
                        <SettingToggleRow
                          label="Auto-delete extracted ZIPs"
                          description={
                            settings.skipZipExtraction
                              ? 'Ignored while Skip ZIP extraction is enabled.'
                              : 'Remove source .zip archives only after streaming extraction finishes with zero errors.'
                          }
                          checked={settings.autoDelZip}
                          disabled={settings.skipZipExtraction}
                          onChange={(checked) => updateSettings({ autoDelZip: checked })}
                        />
                        <div className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <div className="text-[13px] font-medium text-[#eceef2]">
                              Global bin auto-sync limits
                            </div>
                            <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                              Bins above these thresholds switch to manual refresh to prevent lag.
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <label className="flex items-center gap-1.5 text-[11.5px] text-[#9aa3af]">
                              <span>Files</span>
                              <input
                                type="number"
                                className="mm-input w-[72px] py-1 px-2 text-[12px] tabular-nums"
                                value={settings.syncLimitFiles}
                                onChange={(e) =>
                                  updateSettings({ syncLimitFiles: Number(e.target.value) || 2000 })
                                }
                              />
                            </label>
                            <label className="flex items-center gap-1.5 text-[11.5px] text-[#9aa3af]">
                              <span>MB</span>
                              <input
                                type="number"
                                className="mm-input w-[76px] py-1 px-2 text-[12px] tabular-nums"
                                value={settings.syncLimitMB}
                                onChange={(e) =>
                                  updateSettings({ syncLimitMB: Number(e.target.value) || 5000 })
                                }
                              />
                            </label>
                          </div>
                        </div>

                        <div className="py-3 flex flex-col gap-2">
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-[#eceef2]">
                                Clipper cache &amp; proxy folder
                              </div>
                              <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                                Temporary preview proxies and Clipper URL downloads are stored here
                                and auto-cleaned on Clear or app restart.
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                className="mm-btn mm-btn-secondary py-1 px-2.5 text-[11.5px]"
                                onClick={async () => {
                                  const picked = await window.api.selectFolder(
                                    'Select Clipper cache & proxy folder'
                                  );
                                  if (!picked) return;
                                  await updateSettings({ clipperTempDir: picked });
                                  pushToast('Updated Clipper cache folder', 'success');
                                }}
                              >
                                <FolderOpen size={12} />
                                Browse
                              </button>
                              <button
                                type="button"
                                className="mm-btn mm-btn-secondary py-1 px-2.5 text-[11.5px]"
                                disabled={!clipperTempInfo?.activeDir}
                                onClick={async () => {
                                  if (!clipperTempInfo?.activeDir) return;
                                  const res = await window.api.openExplorer(
                                    clipperTempInfo.activeDir
                                  );
                                  if (!res.ok && res.error) pushToast(res.error, 'warn');
                                }}
                              >
                                Open folder
                              </button>
                              <button
                                type="button"
                                className="mm-btn mm-btn-ghost py-1 px-2 text-[11.5px]"
                                disabled={!settings.clipperTempDir}
                                onClick={async () => {
                                  await updateSettings({ clipperTempDir: '' });
                                  pushToast('Reset Clipper cache folder to default', 'info');
                                }}
                              >
                                Reset to default
                              </button>
                            </div>
                          </div>
                          <div
                            title={clipperTempInfo?.activeDir || settings.clipperTempDir || ''}
                            className="px-2.5 py-1.5 rounded-md bg-[#101215] border border-[#242830] font-mono text-[11px] text-[#9aa3af] truncate"
                          >
                            {settings.clipperTempDir ||
                              clipperTempInfo?.activeDir ||
                              '%APPDATA%\\Media Manager\\temp\\clipper'}
                          </div>
                        </div>

                        <div className="py-3 flex flex-col gap-2">
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-[#eceef2]">
                                Clipper &ldquo;Save full source&rdquo; folder
                              </div>
                              <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                                Default destination when saving a full URL video from Clipper. Leave
                                blank to use the active output folder or prompt each time.
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                className="mm-btn mm-btn-secondary py-1 px-2.5 text-[11.5px]"
                                onClick={async () => {
                                  const picked = await window.api.selectFolder(
                                    'Select default folder for Save full source'
                                  );
                                  if (!picked) return;
                                  await updateSettings({ clipperSaveSourceDir: picked });
                                  pushToast('Updated Save full source folder', 'success');
                                }}
                              >
                                <FolderOpen size={12} />
                                Browse
                              </button>
                              <button
                                type="button"
                                className="mm-btn mm-btn-secondary py-1 px-2.5 text-[11.5px]"
                                disabled={!settings.clipperSaveSourceDir}
                                onClick={async () => {
                                  if (!settings.clipperSaveSourceDir) return;
                                  const res = await window.api.openExplorer(
                                    settings.clipperSaveSourceDir
                                  );
                                  if (!res.ok && res.error) pushToast(res.error, 'warn');
                                }}
                              >
                                Open folder
                              </button>
                              <button
                                type="button"
                                className="mm-btn mm-btn-ghost py-1 px-2 text-[11.5px]"
                                disabled={!settings.clipperSaveSourceDir}
                                onClick={async () => {
                                  await updateSettings({ clipperSaveSourceDir: '' });
                                  pushToast('Reset Save full source folder to default', 'info');
                                }}
                              >
                                Reset to default
                              </button>
                            </div>
                          </div>
                          <div
                            title={settings.clipperSaveSourceDir || 'Default (active output folder or prompt)'}
                            className="px-2.5 py-1.5 rounded-md bg-[#101215] border border-[#242830] font-mono text-[11px] text-[#9aa3af] truncate"
                          >
                            {settings.clipperSaveSourceDir ||
                              'Default (use active output folder or prompt)'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {section === 'downloads' && (
                  <div className="py-2 flex flex-col gap-5 !border-t-0">
                    {/* Subcategory 1: Quality & format */}
                    <div>
                      <div className="text-[11.5px] font-semibold text-[#aec6cf] mb-1">
                        Quality &amp; format
                      </div>
                      <div className="divide-y divide-[#242830]/80">
                        <div className="py-3 flex flex-col gap-2">
                          <label className="text-[13px] font-medium text-[#eceef2]">
                            Video quality preset
                          </label>
                          <p className="text-[11.5px] text-[#656e7c] m-0">
                            Applies to video downloads when Audio only is unchecked. YouTube serves
                            1440p/4K in VP9/AV1 — enable Auto-convert AV1 / VP9 below to grab full
                            1440p/4K and convert it cleanly for After Effects.
                          </p>
                          <select
                            className="mm-select w-full py-2 mt-1"
                            value={settings.videoQuality}
                            onChange={(e) =>
                              updateSettings({ videoQuality: e.target.value as VideoQualityOption })
                            }
                          >
                            <option value="best">Best available — H.264 preferred (default)</option>
                            <option value="highest">Highest quality (any codec)</option>
                            <option value="4k">4K (2160p)</option>
                            <option value="2k">2K (1440p)</option>
                            <option value="1080p">1080p</option>
                            <option value="720p">720p</option>
                            <option value="480p">480p</option>
                            <option value="360p">360p</option>
                            <option value="240p">240p</option>
                            <option value="144p">144p</option>
                            <option value="worst">Worst quality</option>
                          </select>
                        </div>

                        <SettingToggleRow
                          label="Audio only (MP3, best quality)"
                          description="Extract audio stream as MP3 instead of downloading video. Mirrors the MP3 toggle in the bottom dock."
                          checked={settings.audioOnly}
                          onChange={(checked) =>
                            updateSettings({
                              audioOnly: checked,
                              videoOnly: checked ? false : settings.videoOnly,
                            })
                          }
                        />

                        <SettingToggleRow
                          label="Video only (no audio)"
                          description="Download video stream without an audio track."
                          checked={settings.videoOnly}
                          onChange={(checked) =>
                            updateSettings({
                              videoOnly: checked,
                              audioOnly: checked ? false : settings.audioOnly,
                            })
                          }
                        />

                        <SettingToggleRow
                          label="Also download TikTok slideshow audio (MP3)"
                          description="When saving TikTok photo slideshows via gallery-dl, also extract the accompanying background track as MP3."
                          checked={settings.tiktokSlideshowAudio}
                          onChange={(checked) =>
                            updateSettings({ tiktokSlideshowAudio: checked })
                          }
                        />
                      </div>
                    </div>

                    {/* Subcategory 2: Duplicate detection */}
                    <div className="pt-4 border-t border-[#242830]">
                      <div className="text-[11.5px] font-semibold text-[#aec6cf] mb-1">
                        Duplicate detection
                      </div>
                      <div className="divide-y divide-[#242830]/80">
                        <div className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <div className="text-[13px] font-medium text-[#eceef2]">
                              When a duplicate is detected
                            </div>
                            <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                              Checks both the download archive and existing files in the target
                              folder before downloading.
                            </div>
                          </div>
                          <select
                            className="mm-select w-[190px] shrink-0"
                            value={settings.duplicateMode}
                            onChange={(e) =>
                              updateSettings({ duplicateMode: e.target.value as DuplicateMode })
                            }
                          >
                            <option value="off">Off</option>
                            <option value="ask">Ask before downloading</option>
                            <option value="autoskip">Auto-skip</option>
                          </select>
                        </div>

                        <div
                          className={`py-3 flex items-center justify-between gap-4 ${
                            settings.duplicateMode === 'off' ? 'opacity-45' : ''
                          }`}
                        >
                          <div>
                            <div className="text-[13px] font-medium text-[#eceef2]">
                              Duplicate check scope
                            </div>
                            <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                              Choose whether to detect duplicates per folder, per project, or across
                              all downloads.
                            </div>
                          </div>
                          <select
                            className="mm-select w-[190px] shrink-0"
                            disabled={settings.duplicateMode === 'off'}
                            value={settings.duplicateScope}
                            onChange={(e) =>
                              updateSettings({ duplicateScope: e.target.value as DuplicateScope })
                            }
                          >
                            <option value="folder">Current folder</option>
                            <option value="project">Current project</option>
                            <option value="global">Global</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    {/* Subcategory 3: After Effects compatibility */}
                    <div className="pt-4 border-t border-[#242830]">
                      <div className="flex items-center gap-1.5 mb-1">
                        <span className="text-[11.5px] font-semibold text-[#aec6cf]">
                          After Effects compatibility
                        </span>
                        <button
                          type="button"
                          className="mm-icon-btn w-5 h-5"
                          onClick={() => setHelpModal('aeCompat')}
                          title="About transcode speed & ProRes playback"
                        >
                          <HelpCircle size={13} />
                        </button>
                      </div>
                      <div className="divide-y divide-[#242830]/80">
                        <SettingToggleRow
                          label="Auto-convert AV1 / VP9 downloads"
                          description="Inspect downloaded videos with ffprobe and automatically transcode AV1 or VP9 streams with ffmpeg."
                          checked={settings.aeTranscodeEnabled}
                          onChange={(checked) => updateSettings({ aeTranscodeEnabled: checked })}
                        />

                        <div
                          className={`py-3 flex items-center justify-between gap-4 ${
                            !settings.aeTranscodeEnabled ? 'opacity-45' : ''
                          }`}
                        >
                          <div>
                            <div className="text-[13px] font-medium text-[#eceef2]">
                              Resolution threshold
                            </div>
                            <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                              Only convert AV1/VP9 downloads meeting this resolution threshold.
                            </div>
                          </div>
                          <select
                            className="mm-select w-[195px] shrink-0"
                            disabled={!settings.aeTranscodeEnabled}
                            value={settings.aeTranscodeScope}
                            onChange={(e) =>
                              updateSettings({
                                aeTranscodeScope: e.target.value as AETranscodeScope,
                              })
                            }
                          >
                            <option value="4k">Only 4K (2160p+)</option>
                            <option value="2k_4k">2K &amp; 4K (&gt;1080p)</option>
                            <option value="all">All resolutions</option>
                          </select>
                        </div>

                        <div
                          className={`py-3 flex items-center justify-between gap-4 ${
                            !settings.aeTranscodeEnabled ? 'opacity-45' : ''
                          }`}
                        >
                          <div>
                            <div className="text-[13px] font-medium text-[#eceef2]">
                              Target format preset
                            </div>
                            <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                              {settings.aeTranscodeCodec === 'prores_422_lt'
                                ? 'ProRes 422 LT (.mov) scrubs smoothly in AE but creates significantly larger files.'
                                : 'H.264 High (.mp4, CRF 16) balances compact size with universal AE compatibility.'}
                            </div>
                          </div>
                          <select
                            className="mm-select w-[195px] shrink-0"
                            disabled={!settings.aeTranscodeEnabled}
                            value={settings.aeTranscodeCodec}
                            onChange={(e) =>
                              updateSettings({
                                aeTranscodeCodec: e.target.value as AETranscodeCodec,
                              })
                            }
                          >
                            <option value="h264_high">H.264 High (.mp4)</option>
                            <option value="prores_422_lt">ProRes 422 LT (.mov)</option>
                          </select>
                        </div>

                        {settings.aeTranscodeCodec === 'h264_high' && (
                          <SettingToggleRow
                            label="Use NVIDIA NVENC (faster)"
                            description="Hardware-accelerate H.264 transcoding on NVIDIA GPUs; automatically falls back to libx264 if unavailable."
                            checked={settings.aeTranscodeNvenc}
                            disabled={!settings.aeTranscodeEnabled}
                            onChange={(checked) => updateSettings({ aeTranscodeNvenc: checked })}
                          />
                        )}

                        <div
                          className={`py-3 flex items-center justify-between gap-4 ${
                            !settings.aeTranscodeEnabled ? 'opacity-45' : ''
                          }`}
                        >
                          <div>
                            <div className="text-[13px] font-medium text-[#eceef2]">
                              Original file handling
                            </div>
                            <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                              Choose whether to replace the original after verified transcoding or
                              keep both files.
                            </div>
                          </div>
                          <select
                            className="mm-select w-[195px] shrink-0"
                            disabled={!settings.aeTranscodeEnabled}
                            value={settings.aeTranscodeOriginal}
                            onChange={(e) =>
                              updateSettings({
                                aeTranscodeOriginal: e.target.value as AETranscodeOriginalMode,
                              })
                            }
                          >
                            <option value="replace">Replace original</option>
                            <option value="keep">Keep both</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {section === 'auth' && (
                  <>
                    <div className="py-3.5 flex items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#eceef2]">
                          Primary browser (for logins)
                          <button
                            type="button"
                            className="mm-icon-btn w-5 h-5"
                            onClick={() => setHelpModal('browser')}
                            title="Which browser should I pick?"
                          >
                            <HelpCircle size={13} />
                          </button>
                        </div>
                        <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                          Used locally by yt-dlp and gallery-dl to authenticate private or
                          age-restricted posts.
                        </div>
                      </div>
                      <select
                        className="mm-select w-[170px] shrink-0"
                        disabled={isCookieOverridden}
                        value={isCookieOverridden ? '__overridden__' : settings.browser}
                        onChange={(e) =>
                          updateSettings({ browser: e.target.value as BrowserOption })
                        }
                      >
                        {isCookieOverridden && (
                          <option value="__overridden__" disabled>
                            Overridden by cookie file
                          </option>
                        )}
                        <option value="chrome">Chrome</option>
                        <option value="firefox">Firefox</option>
                        <option value="edge">Edge</option>
                        <option value="brave">Brave</option>
                        <option value="opera">Opera</option>
                        <option value="opera-gx">Opera GX</option>
                        <option value="safari">Safari</option>
                      </select>
                    </div>

                    <div className="py-3.5 flex items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#eceef2]">
                          Manual cookie file (.txt)
                          <button
                            type="button"
                            className="mm-icon-btn w-5 h-5"
                            onClick={() => setHelpModal('cookie')}
                            title="How do I export a cookies.txt file?"
                          >
                            <HelpCircle size={13} />
                          </button>
                        </div>
                        <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                          Overrides automatic browser cookie extraction. Always copied to a temp
                          file before use.
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            className="mm-btn mm-btn-secondary py-1 px-2.5 text-[11.5px]"
                            onClick={handleBrowseCookie}
                          >
                            <FolderOpen size={12} />
                            Browse...
                          </button>
                          <button
                            type="button"
                            className="mm-btn mm-btn-danger py-1 px-2.5 text-[11.5px]"
                            disabled={!isCookieOverridden}
                            onClick={() => updateSettings({ manualCookiePath: '' })}
                          >
                            Clear
                          </button>
                        </div>
                        <span
                          title={settings.manualCookiePath}
                          className="text-[11px] text-[#656e7c] max-w-[180px] truncate"
                        >
                          {cookieFileName}
                        </span>
                      </div>
                    </div>
                  </>
                )}

                {section === 'templates' && (
                  <div className="py-3 flex flex-col gap-3 !border-t-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[12px] text-[#9aa3af] m-0">
                        Automatically scaffold folders (including nested paths like{' '}
                        <code>Raw/Fancams</code>) when creating a new project.
                      </p>
                      {!editingTemplateId && (
                        <button
                          type="button"
                          className="mm-btn mm-btn-accent py-1.5 px-3 text-[12px] shrink-0"
                          onClick={startNewTemplate}
                        >
                          <Plus size={13} />
                          New template
                        </button>
                      )}
                    </div>

                    {editingTemplateId ? (
                      <div className="rounded-lg bg-[#101215] border border-[#343a46] p-4 flex flex-col gap-3">
                        <div className="text-[13px] font-semibold text-[#eceef2]">
                          {editingTemplateId === '__new__' ? 'Create template' : 'Edit template'}
                        </div>
                        <div>
                          <label className="block text-[11.5px] text-[#9aa3af] mb-1">
                            Template name
                          </label>
                          <input
                            type="text"
                            autoFocus
                            placeholder="e.g., MV Breakdown"
                            value={templateName}
                            onChange={(e) => {
                              setTemplateName(e.target.value);
                              setTemplateError('');
                            }}
                            className="mm-input text-[12.5px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11.5px] text-[#9aa3af] mb-1">
                            Folders (one path per line; use / for subfolders)
                          </label>
                          <textarea
                            value={templateFoldersText}
                            onChange={(e) => setTemplateFoldersText(e.target.value)}
                            placeholder={'Raw/Fancams\nRaw/MV\nAudio\nOverlays\nExports'}
                            className="mm-input h-[130px] resize-y font-mono text-[12px]"
                          />
                        </div>
                        {templateError && (
                          <div className="text-[12px] text-[#e06c75]">{templateError}</div>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px]"
                            onClick={() => setEditingTemplateId(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="mm-btn mm-btn-accent py-1.5 px-3.5 text-[12px]"
                            onClick={handleSaveTemplateForm}
                          >
                            <Check size={13} />
                            Save template
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {templates.map((tpl) => {
                          const isDefault = tpl.id === defaultTemplateId;
                          return (
                            <div
                              key={tpl.id}
                              className="rounded-lg bg-[#1a1d21] border border-[#242830] p-3 flex items-start justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-[13px] font-medium text-[#eceef2] truncate">
                                    {tpl.name}
                                  </span>
                                  {tpl.builtIn && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-[#242830] text-[#9aa3af]">
                                      Built-in
                                    </span>
                                  )}
                                  {isDefault && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-[#aec6cf]/18 text-[#aec6cf] border border-[#aec6cf]/35">
                                      Default
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11.5px] text-[#656e7c] mt-1 break-words">
                                  {tpl.folders.length > 0
                                    ? tpl.folders.join(' · ')
                                    : 'No folders created'}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {!isDefault && (
                                  <button
                                    type="button"
                                    className="mm-icon-btn"
                                    title="Set as default template"
                                    onClick={() => saveTemplates(templates, tpl.id)}
                                  >
                                    <Star size={13} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="mm-icon-btn"
                                  title="Duplicate template"
                                  onClick={() => handleDuplicateTemplate(tpl)}
                                >
                                  <Copy size={13} />
                                </button>
                                {!tpl.builtIn && (
                                  <>
                                    <button
                                      type="button"
                                      className="mm-icon-btn"
                                      title="Edit template"
                                      onClick={() => startEditTemplate(tpl)}
                                    >
                                      <Pencil size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      className="mm-icon-btn danger"
                                      title="Delete template"
                                      onClick={() => handleDeleteTemplate(tpl.id)}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {section === 'about' && (
                  <div className="py-3 flex flex-col gap-4 !border-t-0">
                    {/* GitHub Releases Update Checker Card */}
                    <div className="rounded-lg bg-[#101215] border border-[#242830] p-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[#eceef2]">
                          Media Manager v{appVersion}
                        </div>
                        <div className="text-[11.5px] text-[#656e7c] mt-0.5">
                          {updateInfo?.hasUpdate
                            ? `Version v${updateInfo.latestVersion} is available on GitHub.`
                            : updateInfo?.checkedAt
                              ? `Up to date · Last checked ${new Date(
                                  updateInfo.checkedAt
                                ).toLocaleDateString()}`
                              : 'Checks boombibusiness/Media-Manager releases automatically.'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {updateInfo?.hasUpdate && (
                          <button
                            type="button"
                            className="mm-btn mm-btn-accent py-1.5 px-3 text-[12px]"
                            onClick={() => setShowUpdateModal(true)}
                          >
                            <ArrowUpCircle size={13} />
                            View update
                          </button>
                        )}
                        <button
                          type="button"
                          className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px]"
                          disabled={checkingUpdates}
                          onClick={() => checkForUpdates(true)}
                        >
                          <RefreshCw
                            size={13}
                            className={checkingUpdates ? 'animate-spin' : ''}
                          />
                          {checkingUpdates ? 'Checking...' : 'Check for updates'}
                        </button>
                      </div>
                    </div>

                    {/* Download Engines (yt-dlp & gallery-dl) Manual Updater Card */}
                    <div className="rounded-lg bg-[#101215] border border-[#242830] p-4 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex flex-col gap-1">
                        <div className="text-[13px] font-semibold text-[#eceef2]">
                          Download engines
                        </div>
                        {loadingEngines && !engineVersions ? (
                          <div className="text-[11.5px] text-[#656e7c]">
                            Checking installed engine versions...
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#9aa3af]">
                            {[engineVersions?.ytdlp, engineVersions?.gallerydl].map(
                              (eng, idx) => {
                                const label = idx === 0 ? 'yt-dlp' : 'gallery-dl';
                                return (
                                  <span
                                    key={label}
                                    className="inline-flex items-center gap-1.5"
                                    title={eng?.message || eng?.path || ''}
                                  >
                                    <span className="text-[#eceef2] font-medium">{label}</span>
                                    <span className="font-mono text-[11px] text-[#9aa3af]">
                                      {eng?.version || 'not found'}
                                    </span>
                                    {eng?.status === 'updated' && (
                                      <span className="px-1.5 py-0.2 rounded bg-[#6ec498]/15 text-[#6ec498] text-[10px] font-medium">
                                        Updated
                                      </span>
                                    )}
                                    {eng?.status === 'up-to-date' && (
                                      <span className="px-1.5 py-0.2 rounded bg-[#aec6cf]/12 text-[#aec6cf] text-[10px]">
                                        Up to date
                                      </span>
                                    )}
                                    {eng?.status === 'error' && (
                                      <span className="px-1.5 py-0.2 rounded bg-[#e06c75]/15 text-[#e06c75] text-[10px]">
                                        Error
                                      </span>
                                    )}
                                  </span>
                                );
                              }
                            )}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px] shrink-0"
                        disabled={updatingEngines}
                        onClick={handleUpdateEngines}
                      >
                        <RefreshCw
                          size={13}
                          className={updatingEngines ? 'animate-spin' : ''}
                        />
                        {updatingEngines ? 'Updating...' : 'Update engines'}
                      </button>
                    </div>

                    <div className="rounded-lg bg-[#101215] border border-[#242830] p-4 flex flex-col gap-3 text-[12.5px] text-[#9aa3af] leading-relaxed">
                      <div>
                        <div className="text-[#eceef2] font-medium mb-1">Video tutorial</div>
                        <p className="m-0 mb-1.5">
                          Watch the full guide covering all Media Manager workflows:
                        </p>
                        <a
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            handleOpenExternal('https://youtu.be/oisci5gtDCU');
                          }}
                          className="inline-flex items-center gap-1.5 text-[#aec6cf] hover:text-[#eceef2] no-underline"
                        >
                          <ExternalLink size={13} />
                          https://youtu.be/oisci5gtDCU
                        </a>
                      </div>

                      <div className="border-t border-[#242830] pt-3">
                        <div className="text-[#eceef2] font-medium mb-1.5">
                          Supported platforms
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            'YouTube',
                            'X / Twitter',
                            'Instagram',
                            'Weverse',
                            'Pinterest',
                            'TikTok',
                            'Reddit',
                          ].map((p) => (
                            <span
                              key={p}
                              className="px-2 py-0.5 rounded-md bg-[#1a1d21] border border-[#242830] text-[11.5px] text-[#d4d8e0]"
                            >
                              {p}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="border-t border-[#242830] pt-3">
                        <div className="text-[#eceef2] font-medium mb-1">
                          Contact, bugs &amp; requests
                        </div>
                        <div>IG: @boomb.i_</div>
                        <div>Email: boomb.ibusiness@gmail.com</div>
                      </div>
                    </div>

                    <div>
                      <button
                        type="button"
                        className="mm-btn mm-btn-secondary text-[#e5c07b] border-[#e5c07b]/35 hover:border-[#e5c07b]/60"
                        onClick={() => setHelpModal('appNotes')}
                      >
                        <BookOpen size={14} />
                        Important notes &amp; troubleshooting
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-6 py-3 border-t border-[#242830] flex justify-end">
                <button
                  type="button"
                  className="mm-btn mm-btn-accent px-5"
                  onClick={() => setShowSettings(false)}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Help & Notes Sub-Modals */}
      {helpModal === 'appNotes' && (
        <InfoDialog title="Important notes" onClose={() => setHelpModal(null)}>
          <p className="mt-0">
            <strong className="text-[#e5c07b]">TikTok:</strong> Downloads can occasionally be
            inconsistent due to anti-scraping systems. If a link fails, retry it. If it fails
            consistently, clear your browser&apos;s TikTok cookies, log back in, and re-export a
            fresh <code>cookies.txt</code> file if using manual cookies.
          </p>
          <p>
            <strong className="text-[#e5c07b]">Engine updates:</strong> Media Manager auto-updates
            yt-dlp and gallery-dl on launch. If YouTube downloads suddenly fail app-wide (for
            example HTTP 403), it is usually a temporary upstream change on YouTube&apos;s side;
            relaunching once a fix ships resolves it.
          </p>
          <p>
            <strong className="text-[#e5c07b]">YouTube HTTP 403 (Forbidden):</strong> If a YouTube
            download fails with <code>HTTP Error 403</code>, open or refresh the video in your
            primary browser, then click <strong>Update engines</strong> under{' '}
            <strong>Settings → Help &amp; updates</strong> to pull the latest <code>yt-dlp</code>{' '}
            fix. Clipped downloads automatically fall back to downloading and trimming locally if
            YouTube blocks remote seeking. If you have the latest updated engines, then simply
            refreshing the video in your primary browser then using the link will usually work.
            Otherwise, contact me!
          </p>
          <p className="mb-0">
            <strong className="text-[#e5c07b]">H.264 &amp; After Effects:</strong> YouTube
            typically serves native H.264 up to 1080p and uses VP9/AV1 for 1440p/4K. Choosing 4K or
            2K tries H.264 first and falls back to VP9/AV1. For smooth editing with 4K/2K downloads,
            enable <strong>Auto-convert AV1 / VP9 downloads</strong> under{' '}
            <strong>Settings → Downloads → After Effects compatibility</strong> to automatically
            transcode them to H.264 High or ProRes 422 LT.
          </p>
        </InfoDialog>
      )}

      {helpModal === 'cookie' && (
        <InfoDialog title="Manual cookie file" onClose={() => setHelpModal(null)}>
          <p className="mt-0">
            If your browser fails to supply cookies automatically (common on newer Chrome versions),
            export them manually:
          </p>
          <ol className="pl-5 my-3 flex flex-col gap-2">
            <li>
              Install the{' '}
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  handleOpenExternal(
                    'https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc'
                  );
                }}
                className="text-[#aec6cf] hover:text-[#eceef2] no-underline"
              >
                &quot;Get cookies.txt LOCALLY&quot;
              </a>{' '}
              Chrome extension.
            </li>
            <li>
              While logged into the site, click the extension icon and export your session to a{' '}
              <code>cookies.txt</code> file.
            </li>
            <li>
              Return here, click <strong>Browse...</strong>, and select that <code>.txt</code> file.
            </li>
          </ol>
          <p className="mb-0">
            <strong className="text-[#e5c07b]">Note:</strong> This file is a one-time snapshot. If
            the session expires, export a fresh copy.
          </p>
        </InfoDialog>
      )}

      {helpModal === 'browser' && (
        <InfoDialog title="Which browser should I pick?" onClose={() => setHelpModal(null)}>
          <p className="mt-0">
            <strong className="text-[#eceef2]">Firefox is the most reliable choice.</strong> Since
            mid-2024, Chrome has used App-Bound Encryption specifically designed to prevent external
            programs — including yt-dlp — from reading saved cookies. Firefox does not impose this
            restriction, so cookie extraction stays consistent.
          </p>
          <p className="mb-0">
            Prefer to stick with Chrome or another Chromium browser? Use the{' '}
            <strong className="text-[#e5c07b]">Manual cookie file</strong> option below as a
            reliable alternative.
          </p>
        </InfoDialog>
      )}

      {helpModal === 'globalBins' && (
        <InfoDialog title="Global bin sync limits" onClose={() => setHelpModal(null)}>
          <p className="m-0">
            Large bins pause automatic filesystem watching to avoid lag or hitting Windows handle
            limits. You can always refresh them manually with the refresh icon, or adjust the file
            count and MB thresholds under <strong>Settings → General</strong>.
          </p>
        </InfoDialog>
      )}

      {helpModal === 'aeCompat' && (
        <InfoDialog title="After Effects compatibility notes" onClose={() => setHelpModal(null)}>
          <p className="mt-0">
            <strong className="text-[#e5c07b]">Transcode time &amp; CPU usage:</strong> Converting
            4K 60fps AV1 or VP9 footage is compute-heavy — sustained 80–100% CPU usage and several
            minutes per clip are completely normal depending on your hardware. H.264 High can
            offload encoding to an NVIDIA GPU via NVENC, while ProRes 422 LT is always CPU-encoded
            on Windows.
          </p>
          <p className="mb-0">
            <strong className="text-[#e5c07b]">ProRes playback in media players:</strong> ProRes
            422 LT <code>.mov</code> files are large 10-bit 4:2:2 editing intermediates and often
            appear choppy or drop frames in VLC or Windows Media Player. This is normal — import
            them directly into After Effects, Premiere Pro, or DaVinci Resolve for smooth timeline
            scrubbing and playback.
          </p>
        </InfoDialog>
      )}
    </>
  );
};

interface SettingToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

const SettingToggleRow: React.FC<SettingToggleRowProps> = ({
  label,
  description,
  checked,
  disabled = false,
  onChange,
}) => (
  <label
    className={`py-3 flex items-center justify-between gap-4 ${
      disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
    }`}
  >
    <div>
      <div className="text-[13px] font-medium text-[#eceef2]">{label}</div>
      <div className="text-[11.5px] text-[#656e7c] mt-0.5">{description}</div>
    </div>
    <input
      type="checkbox"
      className="mm-checkbox shrink-0"
      checked={checked}
      disabled={disabled}
      onChange={(e) => {
        if (!disabled) onChange(e.target.checked);
      }}
    />
  </label>
);

interface InfoDialogProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

const InfoDialog: React.FC<InfoDialogProps> = ({ title, onClose, children }) => {
  const backdrop = useBackdropDismiss(onClose);
  return (
    <div className="mm-backdrop z-50" {...backdrop}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[460px] max-w-[90vw] rounded-xl bg-[#131518] border border-[#242830] p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[15px] font-semibold text-[#eceef2] m-0">{title}</h3>
          <button type="button" className="mm-icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="text-[12.5px] text-[#9aa3af] leading-relaxed">{children}</div>
        <div className="mt-5 flex justify-end">
          <button type="button" className="mm-btn mm-btn-accent px-5" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
