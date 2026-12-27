import React from 'react';
import { useAppStore } from '../../store/useAppStore';

export const LoadingOverlay: React.FC = () => {
  const loadingMessage = useAppStore((s) => s.loadingMessage);
  if (!loadingMessage) return null;

  return (
    <div className="mm-backdrop z-50">
      <div className="rounded-xl bg-[#131518] border border-[#242830] px-8 py-6 shadow-2xl flex flex-col items-center gap-3.5">
        <div className="mm-spinner" />
        <div className="text-[12.5px] font-medium text-[#aec6cf]">{loadingMessage}</div>
      </div>
    </div>
  );
};
