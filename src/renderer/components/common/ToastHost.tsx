import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export const ToastHost: React.FC = () => {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);
  const isDockOpen = useAppStore((s) => s.isDockOpen);
  const dockHeight = useAppStore((s) => s.dockHeight);

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed right-4 z-50 flex flex-col gap-2 pointer-events-none"
      style={{ bottom: `${(isDockOpen ? dockHeight : 40) + 14}px` }}
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg bg-[#1a1d21] border border-[#343a46] shadow-xl text-[12.5px] text-[#eceef2] max-w-[400px]"
        >
          {t.type === 'success' && <CheckCircle2 size={15} className="text-[#6ec498] shrink-0" />}
          {t.type === 'warn' && <AlertTriangle size={15} className="text-[#e5c07b] shrink-0" />}
          {t.type === 'error' && <AlertCircle size={15} className="text-[#e06c75] shrink-0" />}
          {t.type === 'info' && <Info size={15} className="text-[#aec6cf] shrink-0" />}
          <span className="flex-1 leading-snug">{t.message}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action?.onClick();
                dismissToast(t.id);
              }}
              className="px-2 py-0.5 rounded bg-[#aec6cf]/18 hover:bg-[#aec6cf]/28 border border-[#aec6cf]/35 text-[11.5px] font-medium text-[#aec6cf] cursor-pointer shrink-0 transition-colors"
            >
              {t.action.label}
            </button>
          )}
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="mm-icon-btn w-5 h-5"
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
};
