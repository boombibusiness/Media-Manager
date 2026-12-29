import React, { useEffect } from 'react';
import { ArrowUpCircle, ExternalLink, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

export const UpdateModal: React.FC = () => {
  const showUpdateModal = useAppStore((s) => s.showUpdateModal);
  const setShowUpdateModal = useAppStore((s) => s.setShowUpdateModal);
  const updateInfo = useAppStore((s) => s.updateInfo);
  const pushLog = useAppStore((s) => s.pushLog);
  const backdropDismiss = useBackdropDismiss(() => setShowUpdateModal(false));

  useEffect(() => {
    if (!showUpdateModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowUpdateModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showUpdateModal, setShowUpdateModal]);

  if (!showUpdateModal || !updateInfo) return null;

  const handleOpenRelease = async () => {
    const res = await window.api.openExternal(updateInfo.htmlUrl);
    if (!res.ok && res.error) pushLog(res.error, 'warn');
  };

  return (
    <div className="mm-backdrop z-50" {...backdropDismiss}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[500px] max-w-[92vw] max-h-[82vh] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[#242830] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ArrowUpCircle size={16} className="text-[#aec6cf]" />
            <h3 className="text-[14px] font-semibold text-[#eceef2] m-0">
              Update available — v{updateInfo.latestVersion}
            </h3>
          </div>
          <button
            type="button"
            className="mm-icon-btn"
            onClick={() => setShowUpdateModal(false)}
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-3">
          <div className="flex items-center justify-between text-[12px] text-[#9aa3af]">
            <span>
              Installed: <strong className="text-[#eceef2]">v{updateInfo.currentVersion}</strong>
            </span>
            {updateInfo.publishedAt && (
              <span className="tabular-nums text-[#656e7c]">
                Published {new Date(updateInfo.publishedAt).toLocaleDateString()}
              </span>
            )}
          </div>

          {updateInfo.releaseName && (
            <div className="text-[13.5px] font-semibold text-[#aec6cf]">
              {updateInfo.releaseName}
            </div>
          )}

          <div className="rounded-lg bg-[#0d0e10] border border-[#242830] p-3.5 text-[12px] text-[#c5ccd6] whitespace-pre-wrap leading-relaxed max-h-[280px] overflow-y-auto">
            {updateInfo.releaseNotes?.trim() || 'No release notes provided for this version.'}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[#242830] flex justify-end gap-2">
          <button
            type="button"
            className="mm-btn mm-btn-secondary"
            onClick={() => setShowUpdateModal(false)}
          >
            Later
          </button>
          <button
            type="button"
            className="mm-btn mm-btn-accent"
            onClick={handleOpenRelease}
          >
            <ExternalLink size={14} />
            Download release
          </button>
        </div>
      </div>
    </div>
  );
};
