import React, { useMemo, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useTeleprompterStore } from '../../store/useTeleprompterStore';
import { estimateDurationSeconds, formatDuration, parseScript } from '../../engine/scriptParser';
import type { ScriptItem } from '../../types/teleprompter';

export const ScriptSidebar: React.FC = () => {
  const {
    scripts,
    folders,
    activeScriptId,
    playback,
    selectScript,
    createScript,
    duplicateScript,
    deleteScript,
    createFolder,
    renameFolder,
    toggleFolderCollapsed,
    deleteFolder,
    moveScriptToFolder,
  } = useTeleprompterStore();

  const [query, setQuery] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [moveMenuScriptId, setMoveMenuScriptId] = useState<string | null>(null);

  const q = query.trim().toLowerCase();

  const filteredScripts = useMemo(() => {
    if (!q) return scripts;
    return scripts.filter(
      (s) => s.title.toLowerCase().includes(q) || s.content.toLowerCase().includes(q)
    );
  }, [q, scripts]);

  const folderIdsSet = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);

  const unfiledScripts = useMemo(
    () =>
      filteredScripts.filter(
        (s) => !s.folderId || !folderIdsSet.has(s.folderId)
      ),
    [filteredScripts, folderIdsSet]
  );

  const handleImport = async () => {
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Scripts', extensions: ['txt', 'md'] }],
      });
      if (!selected || Array.isArray(selected)) return;
      const text = await readTextFile(selected);
      const fileName =
        selected.split(/[\\/]/).pop()?.replace(/\.(txt|md)$/i, '') || 'Imported Script';
      createScript(fileName, text);
    } catch {
      // User cancelled or dialog unavailable
    }
  };

  const commitNewFolder = () => {
    const trimmed = newFolderName.trim();
    if (trimmed) {
      createFolder(trimmed);
    }
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const commitRenameFolder = () => {
    if (renamingFolderId && renameDraft.trim()) {
      renameFolder(renamingFolderId, renameDraft.trim());
    }
    setRenamingFolderId(null);
    setRenameDraft('');
  };

  const handleDragStart = (e: React.DragEvent, scriptId: string) => {
    e.dataTransfer.setData('text/telepromax-script', scriptId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnTarget = (e: React.DragEvent, folderId: string | null) => {
    e.preventDefault();
    setDragOverTarget(null);
    const scriptId = e.dataTransfer.getData('text/telepromax-script');
    if (scriptId) {
      moveScriptToFolder(scriptId, folderId);
    }
  };

  const renderScriptCard = (script: ScriptItem) => {
    const isActive = script.id === activeScriptId;
    const parsed = parseScript(script.content);
    const dur = formatDuration(estimateDurationSeconds(parsed.spokenWordCount, playback.wpm));
    const isMoveOpen = moveMenuScriptId === script.id;

    return (
      <div
        key={script.id}
        draggable
        onDragStart={(e) => handleDragStart(e, script.id)}
        onClick={() => {
          setMoveMenuScriptId(null);
          selectScript(script.id);
        }}
        className={`card-tactile relative group rounded-xl p-2.5 cursor-pointer border overflow-hidden ${
          isActive
            ? 'bg-[#fffdf9] border-[#d9c4ad] text-[#231a14] shadow-[var(--shadow-paper)]'
            : 'bg-transparent border-transparent hover:bg-[#fffdf9]/65 hover:border-[#e4d6c4] text-[#5e4d40]'
        }`}
      >
        {isActive && (
          <span
            className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-[#c25934]"
            aria-hidden="true"
          />
        )}

        <div className="flex items-start justify-between gap-1.5 pl-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <FileText
              className={`w-3.5 h-3.5 shrink-0 ${
                isActive ? 'text-[#c25934]' : 'text-[#8a7868]'
              }`}
            />
            <span className="text-xs font-semibold truncate">{script.title || 'Untitled'}</span>
          </div>

          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
            {folders.length > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setMoveMenuScriptId(isMoveOpen ? null : script.id);
                }}
                className="p-1 rounded-md hover:bg-[#f4ece0] text-[#8a7868] hover:text-[#c25934] cursor-pointer"
                title="Move to folder"
                aria-label={`Move ${script.title || 'script'} to folder`}
              >
                <FolderInput className="w-3 h-3" />
              </button>
            )}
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

        <div className="mt-1 pl-1 flex items-center justify-between text-[11px] text-[#8a7868]">
          <span>{parsed.spokenWordCount} words</span>
          <span className="font-mono-num">~{dur}</span>
        </div>

        {isMoveOpen && folders.length > 0 && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mt-2 pt-2 border-t border-[#eee3d4]"
          >
            <select
              value={script.folderId ?? ''}
              onChange={(e) => {
                const val = e.target.value;
                moveScriptToFolder(script.id, val ? val : null);
                setMoveMenuScriptId(null);
              }}
              aria-label="Choose destination folder"
              className="w-full px-2 py-1 rounded-lg bg-[#fbf6ee] border border-[#e4d6c4] text-[11px] font-medium text-[#231a14]"
            >
              <option value="">Unfiled (No Folder)</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  📁 {f.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="w-68 shrink-0 flex flex-col bg-[#f4ece0]/85 border-r border-[#e4d6c4]">
      <div className="p-3.5 border-b border-[#e4d6c4] space-y-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
            Scripts ({scripts.length})
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => {
                setCreatingFolder(true);
                setNewFolderName('');
              }}
              className="btn-tactile p-1.5 rounded-lg bg-[#fffdf9] hover:bg-[#ebe0d0] text-[#5e4d40] border border-[#e4d6c4] cursor-pointer"
              title="New folder"
              aria-label="Create new script folder"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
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

        {creatingFolder && (
          <div className="flex items-center gap-1.5 p-1.5 rounded-xl bg-[#fffdf9] border border-[#c25934]/45 shadow-xs">
            <Folder className="w-3.5 h-3.5 text-[#c25934] shrink-0 ml-1" />
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitNewFolder();
                if (e.key === 'Escape') {
                  setCreatingFolder(false);
                  setNewFolderName('');
                }
              }}
              placeholder="Folder name..."
              aria-label="New folder name"
              className="flex-1 min-w-0 bg-transparent text-xs text-[#231a14] placeholder-[#9c8b7a] focus:outline-none"
            />
            <button
              onClick={commitNewFolder}
              className="px-2 py-1 rounded-lg bg-[#c25934] text-[#fffdf9] text-[10px] font-semibold cursor-pointer"
            >
              Add
            </button>
          </div>
        )}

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

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {/* Script Folders */}
        {folders.map((folder) => {
          const folderScripts = filteredScripts.filter((s) => s.folderId === folder.id);
          const isExpanded = q ? folderScripts.length > 0 : !folder.collapsed;
          const isDragOver = dragOverTarget === folder.id;
          const isRenaming = renamingFolderId === folder.id;

          return (
            <div
              key={folder.id}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverTarget(folder.id);
              }}
              onDragLeave={() => {
                if (dragOverTarget === folder.id) setDragOverTarget(null);
              }}
              onDrop={(e) => handleDropOnTarget(e, folder.id)}
              className={`rounded-xl transition-all ${
                isDragOver
                  ? 'ring-2 ring-dashed ring-[#c25934]/65 bg-[#faeae2]/65 p-1'
                  : ''
              }`}
            >
              <div className="group flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg hover:bg-[#ebe0d0]/75 transition">
                <div
                  onClick={() => toggleFolderCollapsed(folder.id)}
                  className="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[#8a7868] shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[#8a7868] shrink-0" />
                  )}
                  {isExpanded ? (
                    <FolderOpen className="w-3.5 h-3.5 text-[#c25934] shrink-0" />
                  ) : (
                    <Folder className="w-3.5 h-3.5 text-[#c25934] shrink-0" />
                  )}

                  {isRenaming ? (
                    <input
                      type="text"
                      autoFocus
                      value={renameDraft}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={commitRenameFolder}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRenameFolder();
                        if (e.key === 'Escape') {
                          setRenamingFolderId(null);
                          setRenameDraft('');
                        }
                      }}
                      className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-[#fffdf9] border border-[#c25934] text-xs font-semibold text-[#231a14] focus:outline-none"
                    />
                  ) : (
                    <span className="text-xs font-bold text-[#231a14] truncate">
                      {folder.name}
                    </span>
                  )}

                  <span className="text-[10px] font-mono-num px-1.5 py-0.2 rounded-full bg-[#e4d6c4]/70 text-[#5e4d40] shrink-0">
                    {folderScripts.length}
                  </span>
                </div>

                <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                  <button
                    onClick={() => createScript('Untitled Script', '# Opening\nWrite your script here...\n', folder.id)}
                    className="p-1 rounded hover:bg-[#fffdf9] text-[#8a7868] hover:text-[#c25934] cursor-pointer"
                    title="New script in this folder"
                    aria-label={`New script in ${folder.name}`}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => {
                      setRenamingFolderId(folder.id);
                      setRenameDraft(folder.name);
                    }}
                    className="p-1 rounded hover:bg-[#fffdf9] text-[#8a7868] hover:text-[#231a14] cursor-pointer"
                    title="Rename folder"
                    aria-label={`Rename ${folder.name}`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => deleteFolder(folder.id)}
                    className="p-1 rounded hover:bg-[#fbe8e8] text-[#8a7868] hover:text-[#ba3b3b] cursor-pointer"
                    title="Delete folder (scripts move to Unfiled)"
                    aria-label={`Delete ${folder.name}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="mt-1 pl-2.5 ml-2 border-l border-[#dfcfb9] space-y-1">
                  {folderScripts.length === 0 ? (
                    <div className="px-2.5 py-2 text-[11px] italic text-[#9c8b7a]">
                      Drag a script here
                    </div>
                  ) : (
                    folderScripts.map(renderScriptCard)
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Unfiled Scripts */}
        <div
          onDragOver={(e) => {
            if (folders.length === 0) return;
            e.preventDefault();
            setDragOverTarget('__unfiled__');
          }}
          onDragLeave={() => {
            if (dragOverTarget === '__unfiled__') setDragOverTarget(null);
          }}
          onDrop={(e) => handleDropOnTarget(e, null)}
          className={`space-y-1 rounded-xl transition-all ${
            dragOverTarget === '__unfiled__'
              ? 'ring-2 ring-dashed ring-[#c25934]/65 bg-[#faeae2]/65 p-1'
              : ''
          }`}
        >
          {folders.length > 0 && (
            <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#8a7868]">
              Unfiled ({unfiledScripts.length})
            </div>
          )}
          {unfiledScripts.map(renderScriptCard)}
        </div>
      </div>
    </aside>
  );
};
