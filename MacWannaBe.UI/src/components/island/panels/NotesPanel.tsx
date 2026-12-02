import React from 'react';
import { useApp } from '../../../context/AppContext';
import { PlusIcon, TrashIcon } from '../../Icons';

export const NotesPanel: React.FC = () => {
  const {
    settings,
    notes,
    selectedNoteId,
    setSelectedNoteId,
    createNote,
    updateNote,
    deleteNote,
  } = useApp();

  const isLiquid = settings.islandTheme === 'liquid';
  const selectedNote = notes.find((n) => n.id === selectedNoteId) ?? null;

  return (
    <div className="h-full grid grid-cols-12 gap-3.5">
      {/* Left: Containerless Notes List (selected note wears smoked frosted glass, never harsh white) */}
      <aside aria-label="Notes list" className="col-span-4 flex flex-col min-h-0">
        <div className="flex items-center justify-between px-0.5 pb-2 shrink-0">
          <h2 className="text-[12.5px] font-semibold text-[var(--mw-island-fg)]">All Notes</h2>
          <button
            type="button"
            onClick={createNote}
            aria-label="Create new note"
            title="New note"
            className="w-7 h-7 rounded-[9px] bg-[#0066D6] hover:bg-[#0052AD] text-white flex items-center justify-center transition-colors"
          >
            <PlusIcon size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto mw-no-scrollbar space-y-1.5">
          {notes.length === 0 ? (
            <p className="text-[12px] text-[var(--mw-island-fg-muted)] pt-4 text-center">
              No notes yet. Click + to create one.
            </p>
          ) : (
            notes.map((note) => {
              const active = note.id === selectedNoteId;
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => setSelectedNoteId(note.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-[12px] transition-colors ${
                    active
                      ? isLiquid
                        ? 'liquid-frosted-surface text-white'
                        : 'bg-[#22222C] text-white'
                      : isLiquid
                        ? 'bg-transparent text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-bg)]'
                        : 'bg-[#141418] text-white hover:bg-[#1F1F26]'
                  }`}
                >
                  <p className="text-[12.5px] font-semibold truncate">
                    {note.title.trim() || 'Untitled note'}
                  </p>
                  <p
                    className={`text-[11px] truncate mt-0.5 ${
                      active
                        ? 'text-[#D2D2DC]'
                        : isLiquid
                          ? 'text-[var(--mw-island-fg-muted)]'
                          : 'text-[#A8A8B3]'
                    }`}
                  >
                    {note.content.trim() || 'Empty note'}
                  </p>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right: Borderless Full Note Editor (no blue focus outline when typing) */}
      <section
        aria-label="Full note editor"
        className={`col-span-8 flex flex-col rounded-[16px] p-3.5 min-h-0 ${
          isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418]'
        }`}
      >
        {!selectedNote ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <p className="text-[13.5px] font-semibold text-white">No note selected</p>
            <p className="text-[12px] text-[#D2D2DC] mt-1">
              Create a note to jot down quick ideas, meeting snippets, or links.
            </p>
            <button
              type="button"
              onClick={createNote}
              className="mt-3 px-3.5 py-1.5 rounded-[10px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[12px] font-medium"
            >
              Create first note
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 pb-1.5 shrink-0">
              <label htmlFor="mw-note-title" className="sr-only">
                Note title
              </label>
              <input
                id="mw-note-title"
                type="text"
                value={selectedNote.title}
                onChange={(e) => updateNote(selectedNote.id, { title: e.target.value })}
                placeholder="Note title"
                className="flex-1 bg-transparent text-[15px] font-semibold text-white placeholder:text-[#D2D2DC] px-1.5 py-1 rounded-[8px] outline-none focus:outline-none focus-visible:outline-none focus:bg-white/[0.05] transition-colors"
              />
              <button
                type="button"
                onClick={() => deleteNote(selectedNote.id)}
                aria-label="Delete selected note"
                className="p-1.5 rounded-[8px] text-[#D2D2DC] hover:text-[#FF6961] hover:bg-white/10 transition-colors"
              >
                <TrashIcon size={14} />
              </button>
            </div>

            <label htmlFor="mw-note-body" className="sr-only">
              Note body
            </label>
            <textarea
              id="mw-note-body"
              value={selectedNote.content}
              onChange={(e) => updateNote(selectedNote.id, { content: e.target.value })}
              placeholder="Write your note here... Changes save automatically."
              className="flex-1 w-full bg-transparent text-[13px] leading-relaxed text-[#E5E5EA] placeholder:text-[#D2D2DC] resize-none px-1.5 py-1.5 rounded-[8px] mw-no-scrollbar outline-none focus:outline-none focus-visible:outline-none focus:bg-white/[0.04] transition-colors"
            />
          </>
        )}
      </section>
    </div>
  );
};
