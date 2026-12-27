import React from 'react';
import { useAppStore } from '../../store/useAppStore';

export const WorkspaceSetup: React.FC = () => {
  const workspacePath = useAppStore((s) => s.workspacePath);
  const selectWorkspace = useAppStore((s) => s.selectWorkspace);

  return (
    <div id="setupSection" className="section">
      <h3>1. Select Workspace</h3>
      <p style={{ fontSize: '13px', color: '#aaa' }}>
        Select the master parent folder where all projects are stored.
      </p>
      <button
        type="button"
        className="btn-outline"
        onClick={() => selectWorkspace()}
        style={{ width: '100%' }}
      >
        Browse Parent Folder
      </button>
      <div id="parentPathDisplay" className="path-display">
        {workspacePath ? `Workspace: ${workspacePath}` : 'No folder selected.'}
      </div>
    </div>
  );
};
