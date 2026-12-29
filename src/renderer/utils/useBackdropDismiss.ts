import { useRef } from 'react';
import type React from 'react';

/**
 * Prevents backdrop-dismissed modals from closing when a user starts a text selection
 * or drag inside the modal and releases the mouse button outside over the backdrop.
 */
export function useBackdropDismiss(onClose: () => void): {
  onMouseDown: (e: React.MouseEvent) => void;
  onClick: (e: React.MouseEvent) => void;
} {
  const startedOnBackdropRef = useRef(false);

  return {
    onMouseDown: (e: React.MouseEvent) => {
      startedOnBackdropRef.current = e.target === e.currentTarget;
    },
    onClick: (e: React.MouseEvent) => {
      const shouldClose = startedOnBackdropRef.current && e.target === e.currentTarget;
      startedOnBackdropRef.current = false;
      if (shouldClose) onClose();
    },
  };
}
