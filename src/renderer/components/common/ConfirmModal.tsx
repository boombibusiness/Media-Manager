import React, { useEffect } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

export const ConfirmModal: React.FC = () => {
  const confirmModal = useAppStore((s) => s.confirmModal);
  const closeConfirm = useAppStore((s) => s.closeConfirm);
  const backdropDismiss = useBackdropDismiss(closeConfirm);

  useEffect(() => {
    if (!confirmModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeConfirm();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmModal, closeConfirm]);

  if (!confirmModal) return null;

  const handleConfirm = async () => {
    const action = confirmModal.onConfirm;
    closeConfirm();
    await action();
  };

  return (
    <div className="mm-backdrop z-50" {...backdropDismiss}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[380px] max-w-[90vw] rounded-xl bg-[#131518] border border-[#242830] p-6 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              confirmModal.isDanger
                ? 'bg-[#e06c75]/15 text-[#e06c75] border border-[#e06c75]/30'
                : 'bg-[#aec6cf]/15 text-[#aec6cf] border border-[#aec6cf]/30'
            }`}
          >
            {confirmModal.isDanger ? <AlertTriangle size={18} /> : <HelpCircle size={18} />}
          </div>
          <div className="min-w-0">
            <h3 className="text-[14.5px] font-semibold text-[#eceef2] m-0 mb-1.5">
              {confirmModal.title}
            </h3>
            <p className="text-[12.5px] text-[#9aa3af] m-0 leading-relaxed">{confirmModal.text}</p>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="mm-btn mm-btn-secondary" onClick={closeConfirm}>
            Cancel
          </button>
          <button
            type="button"
            className={`mm-btn ${confirmModal.isDanger ? 'mm-btn-danger' : 'mm-btn-accent'}`}
            onClick={handleConfirm}
          >
            {confirmModal.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
