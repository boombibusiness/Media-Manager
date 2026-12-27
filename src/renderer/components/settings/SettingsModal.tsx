import React from 'react';
import type { BrowserOption, VideoQualityOption } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';

export const SettingsModal: React.FC = () => {
  const showSettings = useAppStore((s) => s.showSettings);
  const setShowSettings = useAppStore((s) => s.setShowSettings);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const helpModal = useAppStore((s) => s.helpModal);
  const setHelpModal = useAppStore((s) => s.setHelpModal);
  const pushLog = useAppStore((s) => s.pushLog);

  const isCookieOverridden = Boolean((settings.manualCookiePath || '').trim());
  const cookieFileName = isCookieOverridden
    ? settings.manualCookiePath.split(/[\\/]/).pop() || settings.manualCookiePath
    : 'No file selected';

  const handleBrowseCookie = async () => {
    const selected = await window.api.selectCookieFile();
    if (!selected) return;
    await updateSettings({ manualCookiePath: selected });
    pushLog(`Using manual cookie file: ${selected.split(/[\\/]/).pop()}`, 'success');
  };

  const handleOpenExternal = async (url: string) => {
    const res = await window.api.openExternal(url);
    if (!res.ok && res.error) pushLog(res.error, 'warn');
  };

  return (
    <>
      {showSettings && (
        <div id="settingsModal" className="settings-modal">
          <div
            className="settings-content"
            style={{ width: '780px', maxWidth: '90vw', padding: '40px' }}
          >
            <div style={{ display: 'flex', gap: '40px' }}>
              {/* LEFT COLUMN: SETTINGS */}
              <div
                style={{
                  flex: 1,
                  borderRight: '1px dashed #333',
                  paddingRight: '40px',
                }}
              >
                <h3>Settings</h3>

                <div className="setting-row">
                  <span style={{ fontSize: '13px', color: '#ccc' }}>
                    Keep Window Always on Top
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.alwaysOnTop}
                    onChange={(e) => updateSettings({ alwaysOnTop: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <span style={{ fontSize: '13px', color: '#ccc' }}>
                    Isolate Media (Single Photo/Vid)
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.isolate}
                    onChange={(e) => updateSettings({ isolate: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <span style={{ fontSize: '13px', color: '#ccc' }}>
                    Bring Opened Folders to Front
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.focusExp}
                    onChange={(e) => updateSettings({ focusExp: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <span style={{ fontSize: '13px', color: '#ccc' }}>Auto-open Output Panel</span>
                  <input
                    type="checkbox"
                    checked={settings.autoOutput}
                    onChange={(e) => updateSettings({ autoOutput: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <span style={{ fontSize: '13px', color: '#ccc' }}>
                    Copy Local Files instead of Moving
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.copyFiles}
                    onChange={(e) => updateSettings({ copyFiles: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <span style={{ fontSize: '13px', color: '#ccc' }}>
                    Auto-Delete Extracted ZIPs
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.autoDelZip}
                    onChange={(e) => updateSettings({ autoDelZip: e.target.checked })}
                  />
                </div>

                <div className="setting-row">
                  <span style={{ fontSize: '13px', color: '#ccc' }}>
                    Auto-Sync Limits (Global Bins)
                  </span>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: '5px' }}
                      title="Max files to auto-sync"
                    >
                      <span style={{ fontSize: '10px', color: '#888' }}>FILES</span>
                      <input
                        type="number"
                        style={{ width: '60px', padding: '6px', fontSize: '11px' }}
                        value={settings.syncLimitFiles}
                        onChange={(e) =>
                          updateSettings({ syncLimitFiles: Number(e.target.value) || 2000 })
                        }
                      />
                    </div>
                    <div
                      style={{ display: 'flex', alignItems: 'center', gap: '5px' }}
                      title="Max size in MB to auto-sync"
                    >
                      <span style={{ fontSize: '10px', color: '#888' }}>MB</span>
                      <input
                        type="number"
                        style={{ width: '60px', padding: '6px', fontSize: '11px' }}
                        value={settings.syncLimitMB}
                        onChange={(e) =>
                          updateSettings({ syncLimitMB: Number(e.target.value) || 5000 })
                        }
                      />
                    </div>
                  </div>
                </div>

                <div className="setting-row">
                  <span style={{ fontSize: '13px', color: '#ccc' }}>
                    Primary Browser (For Logins)
                    <button
                      type="button"
                      className="icon-btn"
                      style={{
                        padding: '2px 6px',
                        fontSize: '11px',
                        background: 'transparent',
                        border: '1px solid #444',
                        color: '#888',
                        marginLeft: '6px',
                        borderRadius: '50%',
                      }}
                      onClick={() => setHelpModal('browser')}
                      title="Which browser should I pick?"
                    >
                      ?
                    </button>
                  </span>
                  <select
                    className="browser-dropdown"
                    disabled={isCookieOverridden}
                    value={isCookieOverridden ? '__overridden__' : settings.browser}
                    onChange={(e) =>
                      updateSettings({ browser: e.target.value as BrowserOption })
                    }
                  >
                    {isCookieOverridden && (
                      <option value="__overridden__" disabled>
                        (Overridden by Cookie File)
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

                <div className="setting-row" style={{ alignItems: 'flex-start' }}>
                  <span style={{ fontSize: '13px', color: '#ccc', paddingTop: '7px' }}>
                    Manual Cookie File
                    <button
                      type="button"
                      className="icon-btn"
                      style={{
                        padding: '2px 6px',
                        fontSize: '11px',
                        background: 'transparent',
                        border: '1px solid #444',
                        color: '#888',
                        marginLeft: '6px',
                        borderRadius: '50%',
                      }}
                      onClick={() => setHelpModal('cookie')}
                      title="How do I get a cookies.txt file?"
                    >
                      ?
                    </button>
                  </span>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-end',
                      gap: '6px',
                    }}
                  >
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="btn-outline"
                        style={{ padding: '6px 12px', fontSize: '10px' }}
                        onClick={handleBrowseCookie}
                      >
                        Browse...
                      </button>
                      <button
                        type="button"
                        className="btn-outline danger"
                        style={{ padding: '6px 12px', fontSize: '10px' }}
                        onClick={() => updateSettings({ manualCookiePath: '' })}
                      >
                        Clear
                      </button>
                    </div>
                    <span
                      title={settings.manualCookiePath}
                      style={{
                        fontSize: '10px',
                        color: '#666',
                        maxWidth: '180px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {cookieFileName}
                    </span>
                  </div>
                </div>

                <div
                  className="setting-row"
                  style={{
                    borderBottom: 'none',
                    marginBottom: 0,
                    paddingBottom: 0,
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: '8px',
                  }}
                >
                  <span style={{ fontSize: '13px', color: '#ccc' }}>Downloads</span>
                  <select
                    className="browser-dropdown"
                    style={{ width: '100%' }}
                    title="Applies to video downloads (not Audio Only)"
                    value={settings.videoQuality}
                    onChange={(e) =>
                      updateSettings({ videoQuality: e.target.value as VideoQualityOption })
                    }
                  >
                    <option value="best">Best Available - H.264 preferred (Default)</option>
                    <option value="highest">Highest Quality (any codec)</option>
                    <option value="4k">4K</option>
                    <option value="2k">2K</option>
                    <option value="1080p">1080p</option>
                    <option value="720p">720p</option>
                    <option value="480p">480p</option>
                    <option value="360p">360p</option>
                    <option value="240p">240p</option>
                    <option value="144p">144p</option>
                    <option value="worst">Worst Quality</option>
                  </select>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      fontSize: '12px',
                      color: '#ccc',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={settings.audioOnly}
                      onChange={(e) =>
                        updateSettings({
                          audioOnly: e.target.checked,
                          videoOnly: e.target.checked ? false : settings.videoOnly,
                        })
                      }
                    />
                    Audio Only (MP3, best quality)
                  </label>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      fontSize: '12px',
                      color: '#ccc',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={settings.videoOnly}
                      onChange={(e) =>
                        updateSettings({
                          videoOnly: e.target.checked,
                          audioOnly: e.target.checked ? false : settings.audioOnly,
                        })
                      }
                    />
                    Video Only (No Audio)
                  </label>
                </div>
              </div>

              {/* RIGHT COLUMN: HELP & INFO */}
              <div style={{ flex: 1 }}>
                <h3>Help &amp; Info</h3>
                <div
                  style={{
                    fontSize: '12px',
                    color: '#aaa',
                    lineHeight: 1.8,
                    textAlign: 'left',
                    background: '#0a0a0a',
                    padding: '25px',
                    borderRadius: '8px',
                    border: '1px solid #222',
                  }}
                >
                  <span style={{ color: '#fff', fontWeight: 'bold' }}>Video Tutorial:</span>
                  <br />
                  Watch this guide for all the available functions:
                  <br />
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      handleOpenExternal('https://youtu.be/oisci5gtDCU');
                    }}
                    style={{ color: '#aec6cf', textDecoration: 'none', wordBreak: 'break-all' }}
                  >
                    https://youtu.be/oisci5gtDCU
                  </a>
                  <br />
                  <br />
                  <span style={{ color: '#fff', fontWeight: 'bold' }}>Supported Platforms:</span>
                  <br />
                  YouTube, X / Twitter, Instagram, Weverse, Pinterest, TikTok, Reddit
                  <br />
                  <br />
                  <span style={{ color: '#fff', fontWeight: 'bold' }}>
                    Contact / Bugs / Requests:
                  </span>
                  <br />
                  IG: @boomb.i_
                  <br />
                  Email: boomb.ibusiness@gmail.com
                  <br />
                  <br />
                  <button
                    type="button"
                    onClick={() => setHelpModal('appNotes')}
                    style={{
                      background: 'transparent',
                      border: '1px solid #e5c07b',
                      color: '#e5c07b',
                      padding: '6px 16px',
                      borderRadius: '6px',
                      fontSize: '11px',
                      fontWeight: 'bold',
                      cursor: 'pointer',
                      textTransform: 'uppercase',
                      letterSpacing: '1px',
                    }}
                  >
                    📌 Notes
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="btn-primary"
              onClick={() => setShowSettings(false)}
              style={{ width: '100%', marginTop: '35px' }}
            >
              Close Settings
            </button>
          </div>
        </div>
      )}

      {/* APP NOTES MODAL */}
      {helpModal === 'appNotes' && (
        <div className="settings-modal" style={{ zIndex: 400 }}>
          <div className="settings-content">
            <h3>Notes</h3>
            <div style={{ fontSize: '12px', color: '#aaa', lineHeight: 1.8, textAlign: 'left' }}>
              <span style={{ color: '#e5c07b', fontWeight: 'bold' }}>Note:</span> TikTok downloads
              can occasionally be inconsistent due to anti-scraping systems. If a link fails, simply
              retry it. If it fails consistently, the best fix is to clear your browser&apos;s TikTok
              cookies and log back in (and re-export a fresh cookies.txt file if you use the manual
              import option).
              <br />
              <br />
              <span style={{ color: '#e5c07b', fontWeight: 'bold' }}>Note:</span> MediaManager
              auto-updates its yt-dlp and gallery-dl engines every time it opens. If YouTube
              downloads suddenly start failing app-wide (e.g. an HTTP 403 error), it&apos;s almost
              always a temporary break on YouTube&apos;s end, not this app - this happens
              periodically to every yt-dlp-based tool. Relaunching in a day or two, once a fix ships
              upstream, usually resolves it.
              <br />
              <br />
              <span style={{ color: '#e5c07b', fontWeight: 'bold' }}>Note:</span> H.264 isn&apos;t
              capped at 1080p as a codec - but YouTube itself typically only serves native H.264 up
              to 1080p, reserving VP9/AV1 for 1440p/4K. Picking 4K or 2K still tries H.264 first,
              but will most likely fall back to VP9/AV1 for that video, since that&apos;s usually
              all YouTube offers at those resolutions. If AE compatibility matters more than
              resolution, 1080p or below is the safer pick.
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setHelpModal(null)}
              style={{ width: '100%', marginTop: '25px' }}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* MANUAL COOKIE HELP MODAL */}
      {helpModal === 'cookie' && (
        <div className="settings-modal" style={{ zIndex: 400 }}>
          <div className="settings-content">
            <h3>Manual Cookie File</h3>
            <div style={{ fontSize: '12px', color: '#aaa', lineHeight: 1.8, textAlign: 'left' }}>
              If your browser keeps failing to supply cookies automatically (common on newer Chrome
              versions), export them by hand instead:
              <ol style={{ paddingLeft: '18px', margin: '14px 0' }}>
                <li style={{ marginBottom: '10px' }}>
                  Install the{' '}
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      handleOpenExternal(
                        'https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc'
                      );
                    }}
                    style={{ color: '#aec6cf', textDecoration: 'none' }}
                  >
                    &quot;Get cookies.txt LOCALLY&quot;
                  </a>{' '}
                  Chrome extension.
                </li>
                <li style={{ marginBottom: '10px' }}>
                  While logged in to the site, click the extension icon and export your active
                  session to a <code>cookies.txt</code> file.
                </li>
                <li>
                  Come back here, click <strong>Browse...</strong>, and select that{' '}
                  <code>.txt</code> file.
                </li>
              </ol>
              <span style={{ color: '#e5c07b', fontWeight: 'bold' }}>Note:</span> this file is a
              one-time snapshot, not a live connection — if the site logs you out or the session
              expires, you&apos;ll need to re-export it.
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setHelpModal(null)}
              style={{ width: '100%', marginTop: '25px' }}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* BROWSER HELP MODAL */}
      {helpModal === 'browser' && (
        <div className="settings-modal" style={{ zIndex: 400 }}>
          <div className="settings-content">
            <h3>Which Browser?</h3>
            <div style={{ fontSize: '12px', color: '#aaa', lineHeight: 1.8, textAlign: 'left' }}>
              <strong style={{ color: '#fff' }}>Firefox is the most reliable pick here.</strong>{' '}
              Since mid-2024, Chrome has used an extra layer of cookie encryption (&quot;App-Bound
              Encryption&quot;) specifically built to stop outside programs — this app included,
              along with every other yt-dlp-based downloader — from reading its saved cookies.
              It&apos;s an ongoing fight that breaks again periodically even after being patched.
              Firefox has never added this restriction, so pulling cookies from it stays consistent.
              <br />
              <br />
              This isn&apos;t advice specific to this app — it&apos;s the standard recommendation
              across the yt-dlp community and other tools built on it, for exactly the same reason.
              <br />
              <br />
              Prefer to stick with Chrome or another Chromium browser anyway? The{' '}
              <span style={{ color: '#e5c07b', fontWeight: 'bold' }}>Manual Cookie File</span>{' '}
              option above is the reliable workaround for when it stops cooperating.
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setHelpModal(null)}
              style={{ width: '100%', marginTop: '25px' }}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* GLOBAL BINS SYNC LIMITS HELP MODAL */}
      {helpModal === 'globalBins' && (
        <div className="settings-modal" style={{ zIndex: 400 }}>
          <div className="settings-content">
            <h3>Sync Limits</h3>
            <div style={{ fontSize: '12px', color: '#aaa', lineHeight: 1.8, textAlign: 'left' }}>
              Large bins pause auto-sync to prevent lag. Adjust limits in Settings.
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setHelpModal(null)}
              style={{ width: '100%', marginTop: '25px' }}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
};
