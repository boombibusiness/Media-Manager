import React, { useEffect, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';

export const MediaInputPanel: React.FC = () => {
  const isInputOpen = useAppStore((s) => s.isInputOpen);
  const toggleInput = useAppStore((s) => s.toggleInput);
  const isolate = useAppStore((s) => s.settings.isolate);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const linksInput = useAppStore((s) => s.linksInput);
  const setLinksInput = useAppStore((s) => s.setLinksInput);
  const customNameInput = useAppStore((s) => s.customNameInput);
  const setCustomNameInput = useAppStore((s) => s.setCustomNameInput);
  const stagedFile = useAppStore((s) => s.stagedFile);
  const setStagedFile = useAppStore((s) => s.setStagedFile);
  const clearMediaInput = useAppStore((s) => s.clearMediaInput);
  const pushLog = useAppStore((s) => s.pushLog);

  const [linksHover, setLinksHover] = useState(false);
  const [dropHover, setDropHover] = useState(false);
  const [clearFlash, setClearFlash] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const hide = () => setContextMenu(null);
    window.addEventListener('click', hide);
    return () => window.removeEventListener('click', hide);
  }, [contextMenu]);

  const handlePasteFromMenu = async () => {
    setContextMenu(null);
    try {
      const text = await window.api.readClipboardText();
      if (text) {
        setLinksInput(text);
        pushLog('Pasted link from clipboard.');
      }
    } catch {
      pushLog('Clipboard read failed.', 'warn');
    }
  };

  const handleClear = () => {
    clearMediaInput();
    setClearFlash(true);
    window.setTimeout(() => setClearFlash(false), 200);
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
          id="textContextMenu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" onClick={handlePasteFromMenu}>
            Paste
          </button>
        </div>
      )}

      <div id="inputPanel" className={isInputOpen ? 'open' : ''}>
        <div id="inputTab" onClick={() => toggleInput()} title="Toggle Media Injector">
          MEDIA INPUT
        </div>

        <div className="input-container">
          <div style={{ display: 'flex', gap: '8px', flex: 1, alignItems: 'stretch' }}>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '5px',
                justifyContent: 'flex-start',
                paddingTop: '1px',
              }}
            >
              <button
                type="button"
                id="isolateQuickToggle"
                className="icon-btn"
                style={{
                  width: '22px',
                  height: '22px',
                  padding: 0,
                  fontSize: '11px',
                  fontWeight: 'bold',
                  background: isolate ? '#aec6cf' : 'transparent',
                  border: `1px solid ${isolate ? '#aec6cf' : '#444'}`,
                  color: isolate ? '#000' : '#888',
                  borderRadius: '4px',
                  boxShadow: isolate ? '0 0 8px rgba(174, 198, 207, 0.4)' : 'none',
                  transition: 'all 0.2s',
                }}
                onClick={() => updateSettings({ isolate: !isolate })}
                title="Isolate Media (quick toggle - mirrors the Settings option)"
              >
                I
              </button>

              <button
                type="button"
                id="clearInputBtn"
                className="icon-btn"
                style={{
                  width: '22px',
                  height: '22px',
                  padding: 0,
                  fontSize: '11px',
                  fontWeight: 'bold',
                  background: clearFlash ? '#ff5555' : 'transparent',
                  border: `1px solid ${clearFlash ? '#ff5555' : '#444'}`,
                  color: clearFlash ? '#fff' : '#888',
                  borderRadius: '4px',
                  boxShadow: clearFlash ? '0 0 8px rgba(255, 85, 85, 0.6)' : 'none',
                  transform: clearFlash ? 'scale(0.9)' : 'none',
                  transition: 'all 0.15s',
                }}
                onClick={handleClear}
                title="Clear Media Input (link, name, and staged file)"
              >
                C
              </button>
            </div>

            <div className="input-column">
              <textarea
                id="links"
                className={linksHover ? 'hover' : ''}
                placeholder="Paste link here (Ctrl+V or Right-Click)..."
                value={linksInput}
                onChange={(e) => setLinksInput(e.target.value)}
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
              />
              <input
                type="text"
                id="customNameInput"
                placeholder="Override Name (Optional)..."
                value={customNameInput}
                onChange={(e) => setCustomNameInput(e.target.value)}
              />
            </div>
          </div>

          <div
            id="dropZone"
            className={dropHover ? 'hover' : ''}
            title="Click to open file explorer"
            onClick={handleBrowseLocalFile}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDropHover(true);
            }}
            onDragLeave={() => setDropHover(false)}
            onDrop={handleFileDrop}
          >
            {stagedFile ? (
              `📦 ${stagedFile.name}`
            ) : (
              <>
                Click to browse, or
                <br />
                Drag &amp; Drop Local Files or ZIPs here
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
