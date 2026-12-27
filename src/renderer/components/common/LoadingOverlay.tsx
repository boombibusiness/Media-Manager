import React from 'react';
import { useAppStore } from '../../store/useAppStore';

export const LoadingOverlay: React.FC = () => {
  const loadingMessage = useAppStore((s) => s.loadingMessage);
  if (!loadingMessage) return null;

  return (
    <div id="loadingOverlay">
      <div className="loading-box">
        <div className="spinner" />
        <h3 style={{ color: '#aec6cf', letterSpacing: '2px', margin: 0, fontSize: '13px' }}>
          {loadingMessage}
        </h3>
      </div>
    </div>
  );
};
