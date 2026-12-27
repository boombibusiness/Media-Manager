import React, { useState } from 'react';
import { ExternalLink, Link2, Plus, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export const HotlinksView: React.FC = () => {
  const hotlinks = useAppStore((s) => s.hotlinks);
  const saveHotlinks = useAppStore((s) => s.saveHotlinks);
  const pushLog = useAppStore((s) => s.pushLog);
  const pushToast = useAppStore((s) => s.pushToast);

  const [label, setLabel] = useState('');
  const [urlInput, setUrlInput] = useState('');

  const handleAddHotlink = async () => {
    let url = urlInput.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const displayLabel = label.trim() || url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    const next = [{ id: Date.now().toString(36), label: displayLabel, url }, ...hotlinks];
    await saveHotlinks(next);
    setLabel('');
    setUrlInput('');
  };

  const handleOpenExternal = async (url: string) => {
    const res = await window.api.openExternal(url);
    if (!res.ok && res.error) {
      pushLog(res.error, 'warn');
      pushToast(res.error, 'warn');
    }
  };

  return (
    <div id="hotlinksView" className="flex-1 flex flex-col min-h-0">
      {/* Top Header */}
      <header className="h-[52px] shrink-0 px-6 border-b border-[#242830] flex items-center justify-between gap-4 bg-[#0d0e10]">
        <div className="flex items-center gap-2">
          <h2 className="text-[14px] font-semibold text-[#eceef2] m-0">Hotlinks</h2>
          <span className="text-[12px] text-[#656e7c] tabular-nums">({hotlinks.length})</span>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        <div className="max-w-[920px] mx-auto flex flex-col gap-4 pb-6">
          {/* Add Hotlink Form — cleanly constrained with min-w-0 and zero overflow */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 p-3 rounded-xl bg-[#131518] border border-[#242830]">
            <input
              type="text"
              id="hotlinkLabelInput"
              placeholder="Label (optional)"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddHotlink();
              }}
              className="mm-input w-full sm:w-[210px] sm:shrink-0"
            />
            <input
              type="text"
              id="hotlinkUrlInput"
              placeholder="Paste a URL (e.g., https://youtube.com/@channel)"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddHotlink();
              }}
              className="mm-input flex-1 min-w-0"
            />
            <button
              type="button"
              className="mm-btn mm-btn-accent px-4 shrink-0"
              onClick={handleAddHotlink}
            >
              <Plus size={14} />
              Add
            </button>
          </div>

          {/* Saved Hotlinks List */}
          <div id="hotlinksList" className="flex flex-col gap-1.5">
            {hotlinks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#242830] py-12 px-6 text-center">
                <div className="w-10 h-10 rounded-lg bg-[#1a1d21] border border-[#242830] text-[#656e7c] flex items-center justify-center mx-auto mb-3">
                  <Link2 size={18} />
                </div>
                <div className="text-[13px] font-medium text-[#9aa3af]">No hotlinks saved yet</div>
                <div className="text-[12px] text-[#656e7c] mt-1">
                  Save frequently visited channels, accounts, or reference pages for one-click
                  access.
                </div>
              </div>
            ) : (
              hotlinks.map((h) => (
                <div
                  key={h.id}
                  className="group flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#1a1d21] border border-[#242830] hover:border-[#343a46] hover:bg-[#20242a] transition-colors"
                >
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      handleOpenExternal(h.url);
                    }}
                    title={h.url}
                    className="flex items-center gap-3 min-w-0 flex-1 no-underline"
                  >
                    <ExternalLink size={14} className="text-[#aec6cf] shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[#eceef2] group-hover:text-[#aec6cf] truncate transition-colors">
                        {h.label}
                      </div>
                      <div className="text-[11.5px] text-[#656e7c] truncate">{h.url}</div>
                    </div>
                  </a>

                  <button
                    type="button"
                    className="mm-icon-btn danger"
                    title="Remove hotlink"
                    onClick={() => saveHotlinks(hotlinks.filter((x) => x.id !== h.id))}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
