import React, { useEffect } from 'react';
import { useAppStore } from './store/useAppStore';
import { LoadingOverlay } from './components/common/LoadingOverlay';
import { ConfirmModal } from './components/common/ConfirmModal';
import { ImageLightbox } from './components/common/ImageLightbox';
import { ToastHost } from './components/common/ToastHost';
import { ClipboardBanner } from './components/common/ClipboardBanner';
import { UpdateModal } from './components/common/UpdateModal';
import { DuplicateModal } from './components/common/DuplicateModal';
import { CloseGuardModal } from './components/common/CloseGuardModal';
import { computeClipperUnsavedState } from '../shared/clipper-utils';
import { Sidebar } from './components/layout/Sidebar';
import { BottomDock } from './components/layout/BottomDock';
import { WorkspaceSetup } from './components/projects/WorkspaceSetup';
import { ProjectList } from './components/projects/ProjectList';
import { FolderTree } from './components/projects/FolderTree';
import { MediaLogsView } from './components/logs/MediaLogsView';
import { HotlinksView } from './components/hotlinks/HotlinksView';
import { ClipperView } from './components/clipper/ClipperView';
import { RemoveBgView } from './components/removebg/RemoveBgView';
import { ProjectNotesModal } from './components/notes/ProjectNotesModal';
import { SettingsModal } from './components/settings/SettingsModal';

export const App: React.FC = () => {
  const initialize = useAppStore((s) => s.initialize);
  const appendLogEvent = useAppStore((s) => s.appendLogEvent);
  const setProgress = useAppStore((s) => s.setProgress);
  const applyJobUpdate = useAppStore((s) => s.applyJobUpdate);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const refreshSubfolders = useAppStore((s) => s.refreshSubfolders);
  const setBinsDirect = useAppStore((s) => s.setBinsDirect);
  const handleClipboardUrl = useAppStore((s) => s.handleClipboardUrl);
  const setUpdateInfo = useAppStore((s) => s.setUpdateInfo);
  const applyRemoveBgModelProgress = useAppStore((s) => s.applyRemoveBgModelProgress);
  const applyRemoveBgJobUpdate = useAppStore((s) => s.applyRemoveBgJobUpdate);
  const applyRemoveBgBatchDone = useAppStore((s) => s.applyRemoveBgBatchDone);
  const applyClipperLoadProgress = useAppStore((s) => s.applyClipperLoadProgress);
  const applyClipperExportUpdate = useAppStore((s) => s.applyClipperExportUpdate);
  const applyClipperBatchDone = useAppStore((s) => s.applyClipperBatchDone);
  const setShowCloseGuard = useAppStore((s) => s.setShowCloseGuard);

  const activeTab = useAppStore((s) => s.activeTab);
  const workspaceReady = useAppStore((s) => s.workspaceReady);
  const activeProject = useAppStore((s) => s.activeProject);
  const clipperSource = useAppStore((s) => s.clipperSource);
  const clipperSourceSaved = useAppStore((s) => s.clipperSourceSaved);
  const clipperClips = useAppStore((s) => s.clipperClips);

  // Keep main process close-guard synced with Clipper's unsaved work state
  useEffect(() => {
    const unsaved = computeClipperUnsavedState({
      source: clipperSource,
      sourceSaved: clipperSourceSaved,
      clips: clipperClips,
    });
    window.api.setClipperUnsavedState(unsaved).catch(() => {});
  }, [clipperSource, clipperSourceSaved, clipperClips]);

  useEffect(() => {
    initialize();

    const unsubLog = window.api.onLog((ev) => appendLogEvent(ev));
    const unsubProgress = window.api.onProgress((ev) => setProgress(ev.percent, ev.jobId));
    const unsubJob = window.api.onJobUpdate((ev) => applyJobUpdate(ev));
    const unsubWorkspace = window.api.onWorkspaceChanged(() => {
      if (!useAppStore.getState().activeProject) {
        loadProjects(true, false);
      }
    });
    const unsubProject = window.api.onProjectChanged(() => {
      if (useAppStore.getState().activeProject) {
        refreshSubfolders(true, false);
      }
    });
    const unsubBins = window.api.onBinsChanged((bins) => setBinsDirect(bins));
    const unsubClip = window.api.onClipboardUrl((ev) => handleClipboardUrl(ev));
    const unsubUpdate = window.api.onUpdateAvailable((info) => setUpdateInfo(info));
    const unsubRemoveBgModel = window.api.onRemoveBgModelProgress((ev) =>
      applyRemoveBgModelProgress(ev)
    );
    const unsubRemoveBgJob = window.api.onRemoveBgJobUpdate((ev) =>
      applyRemoveBgJobUpdate(ev)
    );
    const unsubRemoveBgBatchDone = window.api.onRemoveBgBatchDone((ev) =>
      applyRemoveBgBatchDone(ev)
    );
    const unsubClipperLoad = window.api.onClipperLoadProgress((ev) =>
      applyClipperLoadProgress(ev)
    );
    const unsubClipperExport = window.api.onClipperExportUpdate((ev) =>
      applyClipperExportUpdate(ev)
    );
    const unsubClipperBatchDone = window.api.onClipperBatchDone((ev) =>
      applyClipperBatchDone(ev)
    );
    const unsubCloseRequested = window.api.onCloseRequested(() => {
      setShowCloseGuard(true);
    });

    // Prevent Electron from navigating when files/links are dropped outside target zones
    const onDocDragOver = (e: DragEvent) => {
      const types = e.dataTransfer?.types;
      if (!types) return;
      const isRealLocalFile =
        types.includes('Files') &&
        !types.includes('text/uri-list') &&
        !types.includes('text/html');
      if (isRealLocalFile) e.preventDefault();
    };
    const onDocDrop = (e: DragEvent) => {
      const types = e.dataTransfer?.types;
      if (!types) return;
      const isFileOrLink =
        types.includes('Files') ||
        types.includes('text/uri-list') ||
        types.includes('text/html');
      const target = e.target as HTMLElement | null;
      const insideDropZone = Boolean(
        target?.closest('#dropZone') ||
          target?.closest('#removeBgDropZone') ||
          target?.closest('#clipperDropZone')
      );
      if (isFileOrLink && !insideDropZone && target?.id !== 'links') {
        e.preventDefault();
      }
    };

    document.addEventListener('dragover', onDocDragOver);
    document.addEventListener('drop', onDocDrop);

    return () => {
      unsubLog();
      unsubProgress();
      unsubJob();
      unsubWorkspace();
      unsubProject();
      unsubBins();
      unsubClip();
      unsubUpdate();
      unsubRemoveBgModel();
      unsubRemoveBgJob();
      unsubRemoveBgBatchDone();
      unsubClipperLoad();
      unsubClipperExport();
      unsubClipperBatchDone();
      unsubCloseRequested();
      document.removeEventListener('dragover', onDocDragOver);
      document.removeEventListener('drop', onDocDrop);
    };
  }, [
    initialize,
    appendLogEvent,
    setProgress,
    applyJobUpdate,
    loadProjects,
    refreshSubfolders,
    setBinsDirect,
    handleClipboardUrl,
    setUpdateInfo,
    applyRemoveBgModelProgress,
    applyRemoveBgJobUpdate,
    applyRemoveBgBatchDone,
    applyClipperLoadProgress,
    applyClipperExportUpdate,
    applyClipperBatchDone,
    setShowCloseGuard,
  ]);

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-[#0d0e10] text-[#eceef2]">
      {/* Fixed Left Sidebar */}
      <Sidebar />

      {/* Right Column: Main Workspace + Collapsible Bottom Dock */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {activeTab === 'logs' ? (
            <MediaLogsView />
          ) : activeTab === 'hotlinks' ? (
            <HotlinksView />
          ) : activeTab === 'clipper' ? (
            <ClipperView />
          ) : activeTab === 'removebg' ? (
            <RemoveBgView />
          ) : !workspaceReady ? (
            <WorkspaceSetup />
          ) : activeProject ? (
            <FolderTree />
          ) : (
            <ProjectList />
          )}
        </main>

        <BottomDock />
      </div>

      {/* Overlays & Modals */}
      <ClipboardBanner />
      <ToastHost />
      <LoadingOverlay />
      <ImageLightbox />
      <ConfirmModal />
      <SettingsModal />
      <ProjectNotesModal />
      <UpdateModal />
      <DuplicateModal />
      <CloseGuardModal />
    </div>
  );
};
