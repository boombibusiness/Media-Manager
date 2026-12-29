import React, { useEffect, useState } from 'react';
import { AlertTriangle, Clapperboard, Loader2, Save, X } from 'lucide-react';
import { computeClipperUnsavedState, resolveSaveSourceDirectory } from '../../../shared/clipper-utils';
import { useAppStore } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

export const CloseGuardModal: React.FC = () => {
  const showCloseGuard = useAppStore((s) => s.showCloseGuard);
  const setShowCloseGuard = useAppStore((s) => s.setShowCloseGuard);
  const clipperSource = useAppStore((s) => s.clipperSource);
  const clipperSourceSaved = useAppStore((s) => s.clipperSourceSaved);
  const clipperClips = useAppStore((s) => s.clipperClips);
  const clipperOutputDir = useAppStore((s) => s.clipperOutputDir);
  const clipperSaveSourceDir = useAppStore((s) => s.settings.clipperSaveSourceDir);
  const showClipperTab = useAppStore((s) => s.settings.showClipperTab);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setClipperOutputDir = useAppStore((s) => s.setClipperOutputDir);
  const saveClipperFullSource = useAppStore((s) => s.saveClipperFullSource);

  const [saving, setSaving] = useState(false);

  const closeModal = () => {
    if (!saving) setShowCloseGuard(false);
  };
  const backdrop = useBackdropDismiss(closeModal);

  useEffect(() => {
    if (!showCloseGuard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        setShowCloseGuard(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showCloseGuard, saving, setShowCloseGuard]);

  if (!showCloseGuard) return null;

  const unsaved = computeClipperUnsavedState({
    source: clipperSource,
    sourceSaved: clipperSourceSaved,
    clips: clipperClips,
  });

  const handleStayAndViewClipper = async () => {
    if (saving) return;
    setShowCloseGuard(false);
    if (!showClipperTab) {
      await updateSettings({ showClipperTab: true });
    }
    setActiveTab('clipper');
  };

  const handleSaveSourceAndQuit = async () => {
    if (saving || !clipperSource) return;
    const resolved = resolveSaveSourceDirectory({
      configuredDir: clipperSaveSourceDir,
      clipperOutputDir,
    });
    let dest = resolved.dir;
    if (resolved.source === 'prompt') {
      const picked = await window.api.selectFolder('Choose folder to save full source video');
      if (!picked) return;
      dest = picked;
      setClipperOutputDir(picked);
    }

    setSaving(true);
    try {
      const ok = await saveClipperFullSource(dest);
      if (ok) {
        setShowCloseGuard(false);
        await window.api.confirmQuit();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleQuitAnyway = async () => {
    if (saving) return;
    setShowCloseGuard(false);
    await window.api.confirmQuit();
  };

  return (
    <div className="mm-backdrop z-50" {...backdrop}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[460px] max-w-[92vw] rounded-xl bg-[#131518] border border-[#242830] p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#e5c07b]/15 border border-[#e5c07b]/35 text-[#e5c07b] flex items-center justify-center shrink-0">
              <AlertTriangle size={16} />
            </div>
            <h3 className="text-[15px] font-semibold text-[#eceef2] m-0">
              Unsaved work in Clipper
            </h3>
          </div>
          <button
            type="button"
            className="mm-icon-btn"
            disabled={saving}
            onClick={closeModal}
            title="Cancel close"
          >
            <X size={15} />
          </button>
        </div>

        <p className="text-[12.5px] text-[#9aa3af] m-0 leading-relaxed">
          Closing Media Manager now will discard the following work in Clipper:
        </p>

        <ul className="my-3.5 pl-4 text-[12.5px] text-[#eceef2] flex flex-col gap-1.5">
          {unsaved.hasUnsavedTempSource && (
            <li>
              Unsaved cached URL video:{' '}
              <span className="font-mono text-[12px] text-[#aec6cf]">
                {unsaved.tempSourceName || 'Temporary download'}
              </span>{' '}
              <span className="text-[#9aa3af]">(temp cache is cleared on exit)</span>
            </li>
          )}
          {unsaved.unexportedClipCount > 0 && (
            <li>
              <strong>
                {unsaved.unexportedClipCount}{' '}
                {unsaved.unexportedClipCount === 1 ? 'unexported clip' : 'unexported clips'}
              </strong>{' '}
              <span className="text-[#9aa3af]">still waiting in the Clip queue</span>
            </li>
          )}
        </ul>

        <div className="mt-5 flex items-center justify-end gap-2 flex-wrap">
          <button
            type="button"
            className="mm-btn mm-btn-secondary py-1.5 px-3 text-[12px]"
            disabled={saving}
            onClick={handleStayAndViewClipper}
          >
            <Clapperboard size={13} />
            Stay &amp; view Clipper
          </button>

          {unsaved.hasUnsavedTempSource && (
            <button
              type="button"
              className="mm-btn mm-btn-accent py-1.5 px-3 text-[12px]"
              disabled={saving}
              onClick={handleSaveSourceAndQuit}
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
              {saving ? 'Saving...' : 'Save full source & quit'}
            </button>
          )}

          <button
            type="button"
            className="mm-btn mm-btn-danger py-1.5 px-3 text-[12px]"
            disabled={saving}
            onClick={handleQuitAnyway}
          >
            Quit anyway
          </button>
        </div>
      </div>
    </div>
  );
};
