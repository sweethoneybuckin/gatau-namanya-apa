import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../../context/AppContext';
import { CheckIcon, PlusIcon, TrashIcon } from '../../Icons';

type TodoTab = 'task' | 'done';

export const TodoPanel: React.FC = () => {
  const { settings, todos, addTodo, toggleTodo, deleteTodo, clearDoneTodos } = useApp();
  const [draft, setDraft] = useState('');
  const [section, setSection] = useState<TodoTab>('task');

  const isLiquid = settings.islandTheme === 'liquid';
  const containerSurface = isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418]';

  const pendingTasks = todos.filter((t) => !t.done);
  const doneTasks = todos.filter((t) => t.done);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    addTodo(draft);
    setDraft('');
    setSection('task');
  };

  return (
    <div className="h-full flex flex-col gap-2.5">
      {/* Unified Top Row: Input Bar | + button | Task & Done buttons */}
      <div className="flex items-center gap-2 shrink-0">
        <form onSubmit={handleSubmit} className="flex items-center gap-2 flex-1 min-w-0">
          <label htmlFor="mw-todo-input" className="sr-only">
            Add a new task
          </label>
          <input
            id="mw-todo-input"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Type a task and press Enter..."
            className={`flex-1 min-w-0 h-9 px-3.5 rounded-[11px] text-[13px] text-white placeholder:text-[#D2D2DC] outline-none focus:outline-none focus-visible:outline-none transition-colors ${
              isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418] focus:bg-[#1A1A22]'
            }`}
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Add task"
            title="Add task"
            className="w-9 h-9 rounded-[11px] bg-[#0066D6] hover:bg-[#0052AD] text-white flex items-center justify-center shrink-0 transition-colors"
          >
            <PlusIcon size={16} />
          </button>
        </form>

        {/* Task / Done switcher right next to + button */}
        <div
          role="tablist"
          aria-label="To-Do sections"
          className={`inline-flex items-center gap-1 p-1 rounded-[11px] shrink-0 ${containerSurface}`}
        >
          <button
            type="button"
            role="tab"
            aria-selected={section === 'task'}
            onClick={() => setSection('task')}
            className={`px-3.5 h-7 rounded-[8px] text-[12px] font-semibold transition-colors flex items-center justify-center ${
              section === 'task'
                ? 'bg-white text-black'
                : 'text-[#D2D2DC] hover:text-white'
            }`}
          >
            Task
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={section === 'done'}
            onClick={() => setSection('done')}
            className={`px-3.5 h-7 rounded-[8px] text-[12px] font-semibold transition-colors flex items-center justify-center ${
              section === 'done'
                ? 'bg-[#30D158] text-black'
                : 'text-[#D2D2DC] hover:text-white'
            }`}
          >
            Done
          </button>
        </div>
      </div>

      {/* Full-height To-Do list container aligned with outer Dynamic Island margins */}
      <div
        className={`relative flex-1 min-h-0 rounded-[16px] p-2 overflow-y-auto mw-no-scrollbar ${containerSurface}`}
      >
        <AnimatePresence mode="wait">
          {section === 'task' ? (
            <motion.div
              key="task"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
              className="min-h-full flex flex-col"
            >
              {pendingTasks.length === 0 ? (
                <div className="flex-1 flex items-center justify-center">
                  <p className="text-[12.5px] text-[#D2D2DC] text-center">
                    No active tasks. Add one above to get started.
                  </p>
                </div>
              ) : (
                <div className="space-y-0.5">
                  {pendingTasks.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] hover:bg-white/[0.08] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => toggleTodo(item.id)}
                        aria-label={`Mark "${item.text}" as done`}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left"
                      >
                        <span className="w-[18px] h-[18px] rounded-[6px] border border-white/40 shrink-0 flex items-center justify-center" />
                        <span className="text-[13px] text-white truncate">{item.text}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteTodo(item.id)}
                        aria-label={`Delete task "${item.text}"`}
                        className="p-1 rounded-[6px] text-[#D2D2DC] hover:text-[#FF6961] transition-colors shrink-0"
                      >
                        <TrashIcon size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="done"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
              className="min-h-full flex flex-col"
            >
              {doneTasks.length === 0 ? (
                <div className="flex-1 flex items-center justify-center">
                  <p className="text-[12.5px] text-[#D2D2DC] text-center">
                    Checked tasks automatically move here.
                  </p>
                </div>
              ) : (
                <div className="flex-1 flex flex-col justify-between gap-1.5">
                  <div className="space-y-0.5">
                    {doneTasks.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] hover:bg-white/[0.08] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => toggleTodo(item.id)}
                          aria-label={`Move "${item.text}" back to tasks`}
                          className="flex items-center gap-3 flex-1 min-w-0 text-left"
                        >
                          <span className="w-[18px] h-[18px] rounded-[6px] bg-[#30D158] text-black shrink-0 flex items-center justify-center">
                            <CheckIcon size={12} />
                          </span>
                          <span className="text-[13px] text-[#E2E4EC] line-through truncate">
                            {item.text}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTodo(item.id)}
                          aria-label={`Delete completed task "${item.text}"`}
                          className="p-1 rounded-[6px] text-[#D2D2DC] hover:text-[#FF6961] transition-colors shrink-0"
                        >
                          <TrashIcon size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={clearDoneTodos}
                      className="text-[11.5px] font-medium text-[#D2D2DC] hover:text-white px-2.5 py-1 rounded-[8px] hover:bg-white/10 transition-colors"
                    >
                      Clear done
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
