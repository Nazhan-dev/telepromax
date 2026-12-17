import React, { useEffect, useMemo, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { readTextFile } from '@tauri-apps/plugin-fs';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderOutput,
  FolderPlus,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useTeleprompterStore } from '../../store/useTeleprompterStore';
import { estimateDurationSeconds, formatDuration, parseScript } from '../../engine/scriptParser';
import type { ScriptItem } from '../../types/teleprompter';

interface DragState {
  script: ScriptItem;
  x: number;
  y: number;
}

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
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [moveMenuScriptId, setMoveMenuScriptId] = useState<string | null>(null);

  // Pointer-based drag-and-drop state (works reliably in Windows WebView2)
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [hoverDropTarget, setHoverDropTarget] = useState<string | null>(null);
  const pendingDragRef = useRef<{
    script: ScriptItem;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const hoverTargetRef = useRef<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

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

  // Close "+ New" dropdown on outside click or Escape
  useEffect(() => {
    if (!newMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setNewMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNewMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [newMenuOpen]);

  // Global pointer tracking for smooth drag-and-drop into & out of folders
  useEffect(() => {
    const findDropTargetAtPoint = (x: number, y: number): string | null => {
      const elements = document.elementsFromPoint(x, y);
      for (const el of elements) {
        const dropEl = (el as HTMLElement).closest?.('[data-drop-folder]') as HTMLElement | null;
        if (dropEl?.dataset.dropFolder) {
          return dropEl.dataset.dropFolder;
        }
      }
      return null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending) return;

      const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
      if (!pending.active && dist >= 6) {
        pending.active = true;
        setMoveMenuScriptId(null);
      }

      if (pending.active) {
        setDragState({
          script: pending.script,
          x: e.clientX,
          y: e.clientY,
        });
        const target = findDropTargetAtPoint(e.clientX, e.clientY);
        hoverTargetRef.current = target;
        setHoverDropTarget(target);
      }
    };

    const onPointerUp = () => {
      const pending = pendingDragRef.current;
      if (!pending) return;

      const wasActive = pending.active;
      const draggedScript = pending.script;
      const target = hoverTargetRef.current;

      pendingDragRef.current = null;
      hoverTargetRef.current = null;
      setDragState(null);
      setHoverDropTarget(null);

      if (wasActive) {
        if (target === '__unfiled__') {
          moveScriptToFolder(draggedScript.id, null);
        } else if (target) {
          moveScriptToFolder(draggedScript.id, target);
        }
      } else {
        setMoveMenuScriptId(null);
        selectScript(draggedScript.id);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [moveScriptToFolder, selectScript]);

  const handleImport = async () => {
    setNewMenuOpen(false);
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

  const handleCardPointerDown = (e: React.PointerEvent, script: ScriptItem) => {
    if (e.button !== 0) return;
    // Ignore pointer starts on buttons, selects, or inputs inside the card
    const target = e.target as HTMLElement;
    if (target.closest('button, select, input')) return;

    pendingDragRef.current = {
      script,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
  };

  const renderScriptCard = (script: ScriptItem) => {
    const isActive = script.id === activeScriptId;
    const isBeingDragged = dragState?.script.id === script.id;
    const parsed = parseScript(script.content);
    const dur = formatDuration(estimateDurationSeconds(parsed.spokenWordCount, playback.wpm));
    const isMoveOpen = moveMenuScriptId === script.id;

    return (
      <div
        key={script.id}
        onPointerDown={(e) => handleCardPointerDown(e, script)}
        className={`card-tactile relative group rounded-xl p-2.5 cursor-grab active:cursor-grabbing border overflow-hidden touch-none ${
          isBeingDragged
            ? 'opacity-35 border-dashed border-[#c25934]/60 bg-[#faeae2]/50'
            : isActive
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
            <GripVertical className="w-3 h-3 text-[#b8a592] opacity-0 group-hover:opacity-100 transition-opacity shrink-0 -ml-1" />
            <FileText
              className={`w-3.5 h-3.5 shrink-0 ${
                isActive ? 'text-[#c25934]' : 'text-[#8a7868]'
              }`}
            />
            <span className="text-xs font-semibold truncate">{script.title || 'Untitled'}</span>
          </div>

          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
            {(folders.length > 0 || script.folderId) && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setMoveMenuScriptId(isMoveOpen ? null : script.id);
                }}
                className="p-1 rounded-md hover:bg-[#f4ece0] text-[#8a7868] hover:text-[#c25934] cursor-pointer"
                title="Move to / out of folder"
                aria-label={`Move ${script.title || 'script'} folder`}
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

        {isMoveOpen && (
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
              <option value="">Unfiled (Outside Folders)</option>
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

  const isDraggingFromFolder = Boolean(dragState?.script.folderId);

  return (
    <aside className="w-68 shrink-0 flex flex-col bg-[#f4ece0]/85 border-r border-[#e4d6c4]">
      <div className="p-3.5 border-b border-[#e4d6c4] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#5e4d40]">
            Scripts ({scripts.length})
          </span>

          {/* Dynamic "+ New ▾" Dropdown */}
          <div ref={menuContainerRef} className="relative">
            <button
              onClick={() => setNewMenuOpen((o) => !o)}
              aria-expanded={newMenuOpen}
              aria-haspopup="menu"
              className="btn-tactile flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#c25934] hover:bg-[#a94a28] text-[#fffdf9] font-semibold text-xs shadow-[var(--shadow-accent)] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  newMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {newMenuOpen && (
              <div
                role="menu"
                className="anim-dropdown absolute right-0 top-full mt-2 w-56 p-1.5 rounded-2xl bg-[#fffdf9] border border-[#d9c4ad] shadow-[var(--shadow-lift)] z-40 space-y-0.5"
              >
                <button
                  role="menuitem"
                  onClick={() => {
                    setNewMenuOpen(false);
                    createScript();
                  }}
                  className="btn-tactile w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[#faeae2]/75 text-left cursor-pointer group"
                >
                  <span className="w-7 h-7 rounded-lg bg-[#faeae2] text-[#c25934] flex items-center justify-center shrink-0">
                    <FilePlus2 className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#231a14] group-hover:text-[#c25934]">
                      New Script
                    </div>
                    <div className="text-[10px] text-[#8a7868]">Blank teleprompter draft</div>
                  </div>
                </button>

                <button
                  role="menuitem"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setCreatingFolder(true);
                    setNewFolderName('');
                  }}
                  className="btn-tactile w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[#fdf2dc]/80 text-left cursor-pointer group"
                >
                  <span className="w-7 h-7 rounded-lg bg-[#fdf2dc] text-[#c47e17] flex items-center justify-center shrink-0">
                    <FolderPlus className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#231a14] group-hover:text-[#9c610b]">
                      New Folder
                    </div>
                    <div className="text-[10px] text-[#8a7868]">Group related scripts</div>
                  </div>
                </button>

                <div className="my-1 border-t border-[#eee3d4]" />

                <button
                  role="menuitem"
                  onClick={() => void handleImport()}
                  className="btn-tactile w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-[#e3f2eb]/75 text-left cursor-pointer group"
                >
                  <span className="w-7 h-7 rounded-lg bg-[#e3f2eb] text-[#2e7d5b] flex items-center justify-center shrink-0">
                    <FolderOpen className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#231a14] group-hover:text-[#25684b]">
                      Import from Computer
                    </div>
                    <div className="text-[10px] text-[#8a7868]">Choose .txt or .md file</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>

        {creatingFolder && (
          <div className="anim-dropdown flex items-center gap-1.5 p-1.5 rounded-xl bg-[#fffdf9] border border-[#c25934]/45 shadow-xs">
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
          const isDragOver = Boolean(dragState) && hoverDropTarget === folder.id;
          const isRenaming = renamingFolderId === folder.id;

          return (
            <div
              key={folder.id}
              data-drop-folder={folder.id}
              className={`rounded-xl transition-all ${
                isDragOver
                  ? 'ring-2 ring-dashed ring-[#c25934] bg-[#faeae2]/75 p-1'
                  : dragState
                  ? 'ring-1 ring-[#e4d6c4] bg-[#fffdf9]/35 p-0.5'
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
                    onClick={() =>
                      createScript(
                        'Untitled Script',
                        '# Opening\nWrite your script here...\n',
                        folder.id
                      )
                    }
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
                      {isDragOver ? 'Release to place in folder' : 'Drag a script here'}
                    </div>
                  ) : (
                    folderScripts.map(renderScriptCard)
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Unfiled Drop Zone (lets users drag scripts OUT of folders effortlessly) */}
        <div
          data-drop-folder="__unfiled__"
          className={`space-y-1 rounded-xl transition-all ${
            dragState && hoverDropTarget === '__unfiled__'
              ? 'ring-2 ring-dashed ring-[#2e7d5b] bg-[#e3f2eb]/80 p-1.5'
              : isDraggingFromFolder
              ? 'ring-1 ring-dashed ring-[#8a7868]/60 bg-[#fffdf9]/55 p-1.5'
              : ''
          }`}
        >
          {(folders.length > 0 || isDraggingFromFolder) && (
            <div className="flex items-center justify-between px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#8a7868]">
              <span>Unfiled ({unfiledScripts.length})</span>
              {isDraggingFromFolder && (
                <span className="inline-flex items-center gap-1 text-[#2e7d5b] normal-case font-semibold">
                  <FolderOutput className="w-3 h-3" />
                  Drop to take out
                </span>
              )}
            </div>
          )}

          {unfiledScripts.length === 0 && isDraggingFromFolder && (
            <div className="px-2.5 py-2.5 rounded-lg border border-dashed border-[#2e7d5b]/45 text-center text-[11px] font-medium text-[#25684b]">
              Drop here to move out of folder
            </div>
          )}

          {unfiledScripts.map(renderScriptCard)}
        </div>
      </div>

      {/* Floating Lifted Ghost Card While Dragging */}
      {dragState && (
        <div
          className="fixed pointer-events-none z-50 w-56 px-3 py-2 rounded-xl bg-[#fffdf9] border-2 border-[#c25934]/65 shadow-[var(--shadow-lift)] rotate-[1.5deg] opacity-95"
          style={{
            left: dragState.x + 12,
            top: dragState.y - 16,
          }}
        >
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#231a14] truncate">
            <FileText className="w-3.5 h-3.5 text-[#c25934] shrink-0" />
            <span className="truncate">{dragState.script.title || 'Untitled'}</span>
          </div>
          <div className="text-[10px] text-[#8a7868] mt-0.5">
            {hoverDropTarget === '__unfiled__'
              ? 'Move out to Unfiled'
              : hoverDropTarget
              ? `Move into "${folders.find((f) => f.id === hoverDropTarget)?.name ?? 'Folder'}"`
              : 'Drag onto a folder or Unfiled'}
          </div>
        </div>
      )}
    </aside>
  );
};
