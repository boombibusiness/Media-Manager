import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StickyNote, X } from 'lucide-react';
import type { ProjectNotesData } from '../../../shared/types';
import { useAppStore } from '../../store/useAppStore';
import { useBackdropDismiss } from '../../utils/useBackdropDismiss';

const SAVE_DEBOUNCE_MS = 350;

export const ProjectNotesModal: React.FC = () => {
  const showNotesModal = useAppStore((s) => s.showNotesModal);
  const setShowNotesModal = useAppStore((s) => s.setShowNotesModal);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveProjectNotesMeta = useAppStore((s) => s.setActiveProjectNotesMeta);

  const [data, setData] = useState<ProjectNotesData | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ projectPath: string; payload: ProjectNotesData } | null>(null);

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (pending) {
      pendingSaveRef.current = null;
      window.api.saveProjectNotes(pending.projectPath, pending.payload);
    }
  }, []);

  const handleClose = useCallback(() => {
    flushPendingSave();
    setShowNotesModal(false);
  }, [flushPendingSave, setShowNotesModal]);

  const backdropDismiss = useBackdropDismiss(handleClose);

  useEffect(() => {
    if (!showNotesModal || !activeProject) return;
    let cancelled = false;
    window.api.getProjectNotes(activeProject.path).then((loaded) => {
      if (!cancelled) {
        setData(loaded);
        setActiveProjectNotesMeta({
          hasText: Boolean(loaded.text?.trim()),
          timestampCount: 0,
        });
      }
    });
    return () => {
      cancelled = true;
      flushPendingSave();
    };
  }, [showNotesModal, activeProject, setActiveProjectNotesMeta, flushPendingSave]);

  useEffect(() => {
    if (!showNotesModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showNotesModal, handleClose]);

  if (!showNotesModal || !activeProject || !data) return null;

  const handleTextChange = (nextText: string) => {
    const next: ProjectNotesData = {
      ...data,
      text: nextText,
    };
    setData(next);
    setActiveProjectNotesMeta({
      hasText: Boolean(nextText.trim()),
      timestampCount: 0,
    });
    pendingSaveRef.current = { projectPath: activeProject.path, payload: next };
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const pending = pendingSaveRef.current;
      if (pending) {
        pendingSaveRef.current = null;
        window.api.saveProjectNotes(pending.projectPath, pending.payload);
      }
    }, SAVE_DEBOUNCE_MS);
  };

  return (
    <div id="notesModal" className="mm-backdrop z-40" {...backdropDismiss}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[560px] max-w-[92vw] max-h-[86vh] rounded-xl bg-[#131518] border border-[#242830] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#242830] flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <StickyNote size={15} className="text-[#aec6cf] shrink-0" />
            <h3 className="text-[14px] font-semibold text-[#eceef2] m-0 truncate">
              Project notes — {activeProject.name}
            </h3>
          </div>
          <button type="button" className="mm-icon-btn" onClick={handleClose} title="Close notes">
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex-1 min-h-0 flex flex-col gap-2">
          <label htmlFor="projectNotesText" className="text-[12px] font-medium text-[#9aa3af]">
            General notes
          </label>
          <textarea
            id="projectNotesText"
            autoFocus
            placeholder="Jot down song BPM, fonts, color grade notes, script ideas, or links for this project..."
            value={data.text}
            onChange={(e) => handleTextChange(e.target.value)}
            className="mm-input flex-1 min-h-[260px] resize-y text-[13px] leading-relaxed"
          />
          <div className="text-[11px] text-[#656e7c]">
            Saved automatically to this project. Use the Clipper tab to mark and export video clips.
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#242830] flex justify-end">
          <button type="button" className="mm-btn mm-btn-accent px-5" onClick={handleClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
