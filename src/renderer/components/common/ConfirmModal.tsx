import React from 'react';
import { useAppStore } from '../../store/useAppStore';

export const ConfirmModal: React.FC = () => {
  const confirmModal = useAppStore((s) => s.confirmModal);
  const closeConfirm = useAppStore((s) => s.closeConfirm);

  if (!confirmModal) return null;

  const handleConfirm = async () => {
    const action = confirmModal.onConfirm;
    closeConfirm();
    await action();
  };

  return (
    <div className="settings-modal" style={{ zIndex: 600 }}>
      <div className="settings-content" style={{ width: '350px', textAlign: 'center' }}>
        <h3
          style={{
            border: 'none',
            marginBottom: '10px',
            fontSize: '18px',
            color: confirmModal.isDanger ? '#ff5555' : '#aec6cf',
          }}
        >
          {confirmModal.title}
        </h3>
        <p style={{ fontSize: '13px', color: '#ccc', marginBottom: '25px' }}>{confirmModal.text}</p>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            type="button"
            className="btn-primary"
            onClick={handleConfirm}
            style={{
              flex: 1,
              background: confirmModal.isDanger ? '#4a1515' : '#aec6cf',
              color: confirmModal.isDanger ? '#ff9999' : '#000',
              border: `1px solid ${confirmModal.isDanger ? '#ff5555' : '#aec6cf'}`,
            }}
          >
            {confirmModal.confirmLabel}
          </button>
          <button
            type="button"
            className="btn-outline"
            onClick={closeConfirm}
            style={{ flex: 1 }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
