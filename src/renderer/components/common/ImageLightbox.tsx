import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export const ImageLightbox: React.FC = () => {
  const lightboxImage = useAppStore((s) => s.lightboxImage);
  const setLightboxImage = useAppStore((s) => s.setLightboxImage);

  useEffect(() => {
    if (!lightboxImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxImage, setLightboxImage]);

  if (!lightboxImage) return null;

  return (
    <div
      className="mm-backdrop z-50 cursor-pointer p-8"
      onClick={() => setLightboxImage(null)}
    >
      <button
        type="button"
        onClick={() => setLightboxImage(null)}
        title="Close preview"
        className="mm-icon-btn fixed top-5 right-5 w-9 h-9 bg-[#1a1d21] border border-[#343a46] text-[#eceef2]"
      >
        <X size={18} />
      </button>
      <img
        src={lightboxImage}
        alt="Expanded log preview"
        onClick={(e) => e.stopPropagation()}
        className="max-w-[90vw] max-h-[88vh] object-contain rounded-lg border border-[#242830] shadow-2xl cursor-default"
      />
    </div>
  );
};
