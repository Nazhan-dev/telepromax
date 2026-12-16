import React, { useMemo, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { Copy, FileText, FolderOpen, Plus, Search, Trash2 } from 'lucide-react';
import { useTeleprompterStore } from '../../store/useTeleprompterStore';
import { estimateDurationSeconds, formatDuration, parseScript } from '../../engine/scriptParser';

export const ScriptSidebar: React.FC = () => {
  const {
    scripts,
    activeScriptId,
    playback,
    selectScript,
    createScript,
    duplicateScript,
    deleteScript,
  } = useTeleprompterStore();

  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scripts;
    return scripts.filter(
      (s) => s.title.toLowerCase().includes(q) || s.content.toLowerCase().includes(q)
    );
  }, [query, scripts]);

  const handleImport = async () => {
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Scripts', extensions: ['txt', 'md'] }],
      });
      if (!selected || Array.isArray(selected)) return;
      const text = await readTextFile(selected);
      const fileName = selected.split(/[\\/]/).pop()?.replace(/\.(txt|md)$/i, '') || 'Imported Script';
      createScript(fileName, text);
    } catch {
      // User cancelled or dialog unavailable
    }
  };

  return (
    <aside className="w-64 shrink-0 flex flex-col bg-[#f4ece0]/85 border-r border-[#e4d6c4]">
      <div className="p-3.5 border-b border-[#e4d6c4] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
            Scripts ({scripts.length})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => void handleImport()}
              className="btn-tactile p-1.5 rounded-lg bg-[#fffdf9] hover:bg-[#ebe0d0] text-[#5e4d40] border border-[#e4d6c4] cursor-pointer"
              title="Import .txt or .md script"
              aria-label="Import script file"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => createScript()}
              className="btn-tactile flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#c25934] hover:bg-[#a94a28] text-[#fffdf9] font-semibold text-xs shadow-xs cursor-pointer"
              aria-label="Create new script"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#8a7868] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search scripts..."
            aria-label="Search scripts"
            className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-[#fffdf9] border border-[#e4d6c4] text-xs text-[#231a14] placeholder-[#9c8b7a] focus:outline-none focus:border-[#c25934]"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
        {filtered.map((script) => {
          const isActive = script.id === activeScriptId;
          const parsed = parseScript(script.content);
          const dur = formatDuration(estimateDurationSeconds(parsed.spokenWordCount, playback.wpm));

          return (
            <div
              key={script.id}
              onClick={() => selectScript(script.id)}
              className={`card-tactile relative group rounded-xl p-3 cursor-pointer border overflow-hidden ${
                isActive
                  ? 'bg-[#fffdf9] border-[#d9c4ad] text-[#231a14] shadow-[var(--shadow-paper)]'
                  : 'bg-transparent border-transparent hover:bg-[#fffdf9]/60 hover:border-[#e4d6c4] text-[#5e4d40]'
              }`}
            >
              {isActive && (
                <span
                  className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-[#c25934]"
                  aria-hidden="true"
                />
              )}

              <div className="flex items-start justify-between gap-2 pl-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <FileText
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'text-[#c25934]' : 'text-[#8a7868]'
                    }`}
                  />
                  <span className="text-xs font-semibold truncate">{script.title || 'Untitled'}</span>
                </div>
                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      duplicateScript(script.id);
                    }}
                    className="p-1 rounded-md hover:bg-[#f4ece0] text-[#8a7868] hover:text-[#231a14] cursor-pointer"
                    title="Duplicate script"
                    aria-label={`Duplicate ${script.title || 'script'}`}
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                  {scripts.length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteScript(script.id);
                      }}
                      className="p-1 rounded-md hover:bg-[#fbe8e8] text-[#8a7868] hover:text-[#ba3b3b] cursor-pointer"
                      title="Delete script"
                      aria-label={`Delete ${script.title || 'script'}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-1.5 pl-1 flex items-center justify-between text-[11px] text-[#8a7868]">
                <span>{parsed.spokenWordCount} words</span>
                <span className="font-mono-num">~{dur}</span>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
