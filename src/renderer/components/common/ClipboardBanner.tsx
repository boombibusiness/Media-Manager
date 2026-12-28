import React from 'react';
import { ClipboardCheck, Link2, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export const ClipboardBanner: React.FC = () => {
  const candidate = useAppStore((s) => s.clipboardCandidate);
  const accept = useAppStore((s) => s.acceptClipboardCandidate);
  const dismiss = useAppStore((s) => s.dismissClipboardCandidate);
  const isDockOpen = useAppStore((s) => s.isDockOpen);
  const dockHeight = useAppStore((s) => s.dockHeight);

  if (!candidate) return null;

  return (
    <div
      className="fixed right-4 z-50 w-[370px] max-w-[90vw] rounded-xl bg-[#1a1d21] border border-[#aec6cf]/45 shadow-2xl p-3.5 flex flex-col gap-2.5"
      style={{ bottom: `${(isDockOpen ? dockHeight : 40) + 14}px` }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#aec6cf]/15 border border-[#aec6cf]/30 text-[#aec6cf] flex items-center justify-center shrink-0">
            <Link2 size={14} />
          </div>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#eceef2]">
              {candidate.platformLabel} link copied
            </div>
            <div className="text-[11px] text-[#9aa3af] truncate" title={candidate.url}>
              {candidate.url}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="mm-icon-btn w-6 h-6"
          onClick={dismiss}
          title="Dismiss"
        >
          <X size={13} />
        </button>
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          className="mm-btn mm-btn-ghost py-1 px-2.5 text-[11.5px]"
          onClick={dismiss}
        >
          Dismiss
        </button>
        <button
          type="button"
          className="mm-btn mm-btn-accent py-1 px-3 text-[11.5px]"
          onClick={accept}
        >
          <ClipboardCheck size={13} />
          Stage link
        </button>
      </div>
    </div>
  );
};
