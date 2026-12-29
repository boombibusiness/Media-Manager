import React, { useEffect, useRef } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore, type ToastItem } from '../../store/useAppStore';

interface ToastCardProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

const ToastCard: React.FC<ToastCardProps> = ({ toast, onDismiss }) => {
  const remainingRef = useRef<number>(toast.durationMs);
  const startedAtRef = useRef<number>(Date.now());
  const timerRef = useRef<number | null>(null);

  const scheduleDismiss = (delayMs: number) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      onDismiss(toast.id);
    }, Math.max(400, delayMs));
  };

  useEffect(() => {
    remainingRef.current = toast.durationMs;
    scheduleDismiss(toast.durationMs);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [toast.id, toast.durationMs]);

  const handleMouseEnter = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(1200, remainingRef.current - elapsed);
    }
  };

  const handleMouseLeave = () => {
    scheduleDismiss(remainingRef.current);
  };

  return (
    <div
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg bg-[#1a1d21] border border-[#343a46] shadow-xl text-[12.5px] text-[#eceef2] max-w-[440px]"
    >
      {toast.type === 'success' && <CheckCircle2 size={15} className="text-[#6ec498] shrink-0" />}
      {toast.type === 'warn' && <AlertTriangle size={15} className="text-[#e5c07b] shrink-0" />}
      {toast.type === 'error' && <AlertCircle size={15} className="text-[#e06c75] shrink-0" />}
      {toast.type === 'info' && <Info size={15} className="text-[#aec6cf] shrink-0" />}
      <span className="flex-1 leading-snug break-words min-w-0">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            onDismiss(toast.id);
          }}
          className="px-2 py-0.5 rounded bg-[#aec6cf]/18 hover:bg-[#aec6cf]/28 border border-[#aec6cf]/35 text-[11.5px] font-medium text-[#aec6cf] cursor-pointer shrink-0 transition-colors"
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        className="mm-icon-btn w-5 h-5 shrink-0"
      >
        <X size={12} />
      </button>
    </div>
  );
};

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
        <ToastCard key={t.id} toast={t} onDismiss={dismissToast} />
      ))}
    </div>
  );
};
