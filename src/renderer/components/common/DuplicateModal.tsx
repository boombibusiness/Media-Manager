import React, { useEffect } from 'react';
import { AlertTriangle, CopyPlus, FolderOpen, RefreshCw, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

export const DuplicateModal: React.FC = () => {
  const pending = useAppStore((s) => s.pendingDuplicate);
  const resolveDuplicate = useAppStore((s) => s.resolveDuplicate);
  const pushToast = useAppStore((s) => s.pushToast);
  const backdropDismiss = useBackdropDismiss(() => resolveDuplicate('skip'));

  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') resolveDuplicate('skip');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending, resolveDuplicate]);

  if (!pending) return null;

  const { match, kind } = pending;
  const isLocalFile = kind === 'local-file';

  const handleReveal = async () => {
    const res = await window.api.revealFile(match.filePath);
    if (!res.ok && res.error) {
      pushToast(res.error, 'warn');
    }
  };

  return (
    <div className="mm-backdrop z-50" {...backdropDismiss}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[480px] max-w-[92vw] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[#242830] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#e5c07b]/15 border border-[#e5c07b]/35 text-[#e5c07b] flex items-center justify-center shrink-0">
              <AlertTriangle size={15} />
            </div>
            <h3 className="text-[14px] font-semibold text-[#eceef2] m-0">
              {isLocalFile ? 'Duplicate file detected' : 'Duplicate media detected'}
            </h3>
          </div>
          <button
            type="button"
            className="mm-icon-btn"
            onClick={() => resolveDuplicate('skip')}
            title="Skip"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-3.5">
          <p className="text-[12.5px] text-[#9aa3af] m-0 leading-relaxed">
            {isLocalFile
              ? 'A file with the same name already exists in the destination folder.'
              : match.source === 'archive'
                ? 'This media was already downloaded earlier.'
                : 'A matching file already exists in the destination folder.'}
          </p>

          <div className="rounded-lg bg-[#0d0e10] border border-[#242830] p-3 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-medium text-[#eceef2] truncate">
                {match.fileName}
              </span>
              {match.downloadedAt && (
                <span className="text-[11px] text-[#656e7c] tabular-nums shrink-0">
                  {new Date(match.downloadedAt).toLocaleDateString()}
                </span>
              )}
            </div>
            <div className="font-mono text-[11px] text-[#656e7c] break-all">
              {match.filePath}
            </div>
            <div className="pt-1.5">
              <button
                type="button"
                className="mm-btn mm-btn-secondary py-1 px-2.5 text-[11.5px]"
                onClick={handleReveal}
              >
                <FolderOpen size={12} />
                Reveal existing file
              </button>
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[#242830] flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            className="mm-btn mm-btn-ghost text-[12px]"
            onClick={() => resolveDuplicate('skip')}
          >
            Skip
          </button>
          <button
            type="button"
            className="mm-btn mm-btn-secondary text-[12px]"
            onClick={() => resolveDuplicate('keep')}
          >
            <CopyPlus size={13} />
            {isLocalFile ? 'Keep both (rename)' : 'Download anyway (keep both)'}
          </button>
          <button
            type="button"
            className="mm-btn mm-btn-danger text-[12px]"
            onClick={() => resolveDuplicate('overwrite')}
          >
            <RefreshCw size={13} />
            Overwrite
          </button>
        </div>
      </div>
    </div>
  );
};
