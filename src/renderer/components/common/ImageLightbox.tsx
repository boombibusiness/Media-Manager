import React from 'react';
import { useAppStore } from '../../store/useAppStore';

export const ImageLightbox: React.FC = () => {
  const lightboxImage = useAppStore((s) => s.lightboxImage);
  const setLightboxImage = useAppStore((s) => s.setLightboxImage);

  if (!lightboxImage) return null;

  return (
    <div
      className="settings-modal"
      style={{ zIndex: 500, cursor: 'pointer' }}
      onClick={() => setLightboxImage(null)}
    >
      <img
        src={lightboxImage}
        alt="Expanded log preview"
        style={{
          maxWidth: '90vw',
          maxHeight: '90vh',
          objectFit: 'contain',
          borderRadius: '8px',
          boxShadow: '0 10px 40px rgba(0,0,0,0.8)',
        }}
      />
    </div>
  );
};
