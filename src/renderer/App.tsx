import React, { useEffect } from 'react';
import { useAppStore } from './store/useAppStore';
import { LoadingOverlay } from './components/common/LoadingOverlay';
import { ConfirmModal } from './components/common/ConfirmModal';
import { ImageLightbox } from './components/common/ImageLightbox';
import { GlobalBinsPanel } from './components/panels/GlobalBinsPanel';
import { OutputPanel } from './components/panels/OutputPanel';
import { MediaInputPanel } from './components/panels/MediaInputPanel';
import { WorkspaceSetup } from './components/projects/WorkspaceSetup';
import { ProjectList } from './components/projects/ProjectList';
import { FolderTree } from './components/projects/FolderTree';
import { MediaLogsView } from './components/logs/MediaLogsView';
import { ProjectNotesModal } from './components/notes/ProjectNotesModal';
import { SettingsModal } from './components/settings/SettingsModal';

export const App: React.FC = () => {
  const initialize = useAppStore((s) => s.initialize);
  const appendLogEvent = useAppStore((s) => s.appendLogEvent);
  const setProgress = useAppStore((s) => s.setProgress);
  const loadProjects = useAppStore((s) => s.loadProjects);
  const refreshSubfolders = useAppStore((s) => s.refreshSubfolders);
  const setBinsDirect = useAppStore((s) => s.setBinsDirect);

  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const workspaceReady = useAppStore((s) => s.workspaceReady);
  const activeProject = useAppStore((s) => s.activeProject);
  const setShowSettings = useAppStore((s) => s.setShowSettings);

  useEffect(() => {
    initialize();

    const unsubLog = window.api.onLog((ev) => appendLogEvent(ev));
    const unsubProgress = window.api.onProgress((ev) => setProgress(ev.percent));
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
      if (
        isFileOrLink &&
        target?.id !== 'dropZone' &&
        target?.id !== 'links'
      ) {
        e.preventDefault();
      }
    };

    document.addEventListener('dragover', onDocDragOver);
    document.addEventListener('drop', onDocDrop);

    return () => {
      unsubLog();
      unsubProgress();
      unsubWorkspace();
      unsubProject();
      unsubBins();
      document.removeEventListener('dragover', onDocDragOver);
      document.removeEventListener('drop', onDocDrop);
    };
  }, [initialize, appendLogEvent, setProgress, loadProjects, refreshSubfolders, setBinsDirect]);

  return (
    <>
      <div className="halftone-overlay" />
      <LoadingOverlay />
      <ImageLightbox />
      <ConfirmModal />
      <SettingsModal />
      <ProjectNotesModal />

      <button
        type="button"
        id="settingsBtn"
        onClick={() => setShowSettings(true)}
        title="Open App Settings"
      >
        ⚙️
      </button>

      <GlobalBinsPanel />
      <OutputPanel />
      <MediaInputPanel />

      <div className="app-container">
        <h1>MEDIA MANAGER</h1>

        <div className="main-tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'downloader' ? 'active' : ''}`}
            onClick={() => setActiveTab('downloader')}
          >
            MEDIA DOWNLOADER
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'logs' ? 'active' : ''}`}
            onClick={() => setActiveTab('logs')}
          >
            MEDIA LOGS
          </button>
        </div>

        {activeTab === 'logs' ? (
          <MediaLogsView />
        ) : (
          <div id="downloaderView">
            {!workspaceReady ? (
              <WorkspaceSetup />
            ) : activeProject ? (
              <FolderTree />
            ) : (
              <ProjectList />
            )}
          </div>
        )}
      </div>
    </>
  );
};
