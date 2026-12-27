import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  FolderOpen,
  HelpCircle,
  Info,
  KeyRound,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { BrowserOption, VideoQualityOption } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';

type SettingsSection = 'general' | 'downloads' | 'auth' | 'about';

export const SettingsModal: React.FC = () => {
  const showSettings = useAppStore((s) => s.showSettings);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const helpModal = useAppStore((s) => s.helpModal);
  const setHelpModal = useAppStore((s) => s.setHelpModal);
  const pushLog = useAppStore((s) => s.pushLog);
  const pushToast = useAppStore((s) => s.pushToast);

  const [section, setSection] = useState<SettingsSection>('general');

  useEffect(() => {
    if (!showSettings && !helpModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (helpModal) setHelpModal(null);
      else if (showSettings) setShowSettings(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSettings, helpModal, setHelpModal, setShowSettings]);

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

  const navItems: Array<{ id: SettingsSection; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: 'General', icon: <SlidersHorizontal size={14} /> },
    { id: 'downloads', label: 'Downloads', icon: <Download size={14} /> },
    { id: 'auth', label: 'Authentication', icon: <KeyRound size={14} /> },
    { id: 'about', label: 'Help & info', icon: <Info size={14} /> },
  ];

  return (
    <>
      {showSettings && (
        <div
          id="settingsModal"
          className="mm-backdrop z-30"
          onClick={() => setShowSettings(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[720px] max-w-[92vw] h-[540px] max-h-[88vh] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl flex overflow-hidden"
          >
            {/* Left Settings Navigation */}
            <aside className="w-[188px] shrink-0 bg-[#101215] border-r border-[#242830] p-3 flex flex-col">
              <div className="px-2.5 pt-1 pb-3 text-[13.5px] font-semibold text-[#eceef2]">
                Settings
              </div>
              <nav className="flex flex-col gap-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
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
                  <>
                    <SettingToggleRow
                      label="Keep window always on top"
                      description="Pin Media Manager above editing apps like After Effects or Premiere."
                      checked={settings.alwaysOnTop}
                      onChange={(checked) => updateSettings({ alwaysOnTop: checked })}
                    />
                    <SettingToggleRow
                      label="Isolate media (single photo or video)"
                      description="Download only the referenced item from multi-media X/Twitter or Instagram posts."
                      checked={settings.isolate}
                      onChange={(checked) => updateSettings({ isolate: checked })}
                    />
                    <SettingToggleRow
                      label="Bring opened folders to front"
                      description="Launch File Explorer in foreground when opening a project or bin."
                      checked={settings.focusExp}
                      onChange={(checked) => updateSettings({ focusExp: checked })}
                    />
                    <SettingToggleRow
                      label="Auto-switch dock to output log"
                      description="Focus the Output log tab automatically whenever a download starts."
                      checked={settings.autoOutput}
                      onChange={(checked) => updateSettings({ autoOutput: checked })}
                    />
                    <SettingToggleRow
                      label="Copy local files instead of moving"
                      description="Keep original local files in place when sending them to a folder."
                      checked={settings.copyFiles}
                      onChange={(checked) => updateSettings({ copyFiles: checked })}
                    />
                    <SettingToggleRow
                      label="Auto-delete extracted ZIPs"
                      description="Remove source .zip archives after extraction completes cleanly."
                      checked={settings.autoDelZip}
                      onChange={(checked) => updateSettings({ autoDelZip: checked })}
                    />
                    <div className="py-3.5 flex items-center justify-between gap-4">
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
                  </>
                )}

                {section === 'downloads' && (
                  <>
                    <div className="py-3.5 flex flex-col gap-2">
                      <label className="text-[13px] font-medium text-[#eceef2]">
                        Video quality preset
                      </label>
                      <p className="text-[11.5px] text-[#656e7c] m-0">
                        Applies to video downloads when Audio only is unchecked.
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
                      description="Extract audio stream as MP3 instead of downloading video."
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
                  </>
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

                {section === 'about' && (
                  <div className="py-3 flex flex-col gap-4">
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
          <p className="mb-0">
            <strong className="text-[#e5c07b]">H.264 &amp; After Effects:</strong> YouTube
            typically serves native H.264 up to 1080p and uses VP9/AV1 for 1440p/4K. Choosing 4K or
            2K tries H.264 first and falls back to VP9/AV1. If native AE compatibility matters more
            than resolution, 1080p or below is the safer choice.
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
    </>
  );
};

interface SettingToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const SettingToggleRow: React.FC<SettingToggleRowProps> = ({
  label,
  description,
  checked,
  onChange,
}) => (
  <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
    <div>
      <div className="text-[13px] font-medium text-[#eceef2]">{label}</div>
      <div className="text-[11.5px] text-[#656e7c] mt-0.5">{description}</div>
    </div>
    <input
      type="checkbox"
      className="mm-checkbox shrink-0"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  </label>
);

interface InfoDialogProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

const InfoDialog: React.FC<InfoDialogProps> = ({ title, onClose, children }) => (
  <div className="mm-backdrop z-50" onClick={onClose}>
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
