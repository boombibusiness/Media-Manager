import React from 'react';
import { FolderOpen } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export const WorkspaceSetup: React.FC = () => {
  const workspacePath = useAppStore((s) => s.workspacePath);
  const selectWorkspace = useAppStore((s) => s.selectWorkspace);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <header className="h-[52px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between bg-[#0d0e10]">
        <h2 className="text-[14px] font-semibold text-[#eceef2] m-0">Workspace setup</h2>
      </header>

      <div className="flex-1 overflow-y-auto flex items-center justify-center p-6">
        <div className="w-full max-w-[440px] rounded-xl bg-[#131518] border border-[#242830] p-8 text-center">
          <div className="w-11 h-11 rounded-xl bg-[#aec6cf]/12 border border-[#aec6cf]/25 text-[#aec6cf] flex items-center justify-center mx-auto mb-4">
            <FolderOpen size={22} />
          </div>
          <h3 className="text-[16px] font-semibold text-[#eceef2] m-0 mb-2">
            Select a workspace folder
          </h3>
          <p className="text-[13px] text-[#9aa3af] m-0 mb-6 leading-relaxed">
            Choose the master parent folder where your projects are stored. Subfolders inside it
            appear automatically as projects.
          </p>
          <button
            type="button"
            className="mm-btn mm-btn-accent w-full py-2.5"
            onClick={() => selectWorkspace()}
          >
            <FolderOpen size={15} />
            Browse parent folder
          </button>
          {workspacePath && (
            <div className="mt-4 px-3 py-2 rounded-lg bg-[#0d0e10] border border-[#242830] font-mono text-[11px] text-[#656e7c] break-all">
              {workspacePath}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
