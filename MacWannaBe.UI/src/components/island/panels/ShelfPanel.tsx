import React, { useRef, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import { formatBytes } from '../../../lib/priority';
import { FileDocIcon, PlusIcon, TrashIcon } from '../../Icons';

export const ShelfPanel: React.FC = () => {
  const {
    settings,
    shelfItems,
    addShelfFiles,
    removeShelfItem,
    clearShelf,
    dragOverTopActive,
  } = useApp();

  const [isDragHover, setIsDragHover] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isLiquid = settings.islandTheme === 'liquid';
  const cardSurface = isLiquid ? 'liquid-frosted-btn' : 'bg-[#141418] hover:bg-[#1F1F26]';

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragHover(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addShelfFiles(e.dataTransfer.files);
    }
  };

  const activeDrop = isDragHover || dragOverTopActive;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragHover(true);
      }}
      onDragLeave={() => setIsDragHover(false)}
      onDrop={handleDrop}
      className="h-full flex items-stretch gap-3"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="sr-only"
        aria-label="Add files to shelf"
        onChange={(e) => {
          if (e.target.files) addShelfFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Left: Containerless main drop zone / held files grid */}
      <div className="flex-1 min-w-0 h-full overflow-y-auto mw-no-scrollbar">
        {shelfItems.length === 0 ? (
          <div
            className={`h-full flex flex-col items-center justify-center text-center px-6 rounded-[16px] border border-dashed transition-colors ${
              activeDrop
                ? 'border-[#5AC8FA] bg-[#0066D6]/15'
                : 'border-[var(--mw-island-track)] bg-transparent'
            }`}
          >
            <FileDocIcon size={24} className="text-[var(--mw-island-fg)] opacity-85" />
            <p className="text-[14px] font-semibold text-[var(--mw-island-fg)] mt-2">
              {activeDrop ? 'Release to drop' : 'File Shelf'}
            </p>
            <p className="text-[12px] text-[var(--mw-island-fg-muted)] mt-1 max-w-[300px]">
              Drop any file and drag it out whenever you need
            </p>
          </div>
        ) : (
          <div
            className={`grid grid-cols-3 gap-2.5 h-full content-start rounded-[14px] transition-colors ${
              activeDrop ? 'ring-1 ring-[#5AC8FA] p-1' : ''
            }`}
          >
            {shelfItems.map((item) => (
              <div
                key={item.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', item.path ?? item.name);
                }}
                className={`group flex flex-col justify-between p-2.5 rounded-[13px] transition-colors ${cardSurface}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="px-1.5 py-0.5 rounded-[6px] bg-white/12 text-[10px] font-semibold text-white">
                    {item.extension}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeShelfItem(item.id)}
                    aria-label={`Remove ${item.name} from shelf`}
                    className="p-1 rounded-[6px] text-[#D2D2DC] hover:text-[#FF6961] hover:bg-white/10 transition-colors"
                  >
                    <TrashIcon size={13} />
                  </button>
                </div>
                <div className="mt-2.5">
                  <p className="text-[12px] font-medium text-white truncate" title={item.name}>
                    {item.name}
                  </p>
                  <p className="text-[10.5px] text-[#D2D2DC] tabular-nums mt-0.5">
                    {formatBytes(item.sizeBytes)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Right: Slim action column (Add Files full height when empty; split Add Files / Clear All when populated) */}
      <div className="w-[106px] shrink-0 flex flex-col gap-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className={`flex-1 flex flex-col items-center justify-center gap-1.5 rounded-[15px] text-white transition-colors px-2 ${cardSurface}`}
        >
          <PlusIcon size={18} />
          <span className="text-[12px] font-semibold">Add Files</span>
        </button>

        {shelfItems.length > 0 && (
          <button
            type="button"
            onClick={clearShelf}
            className={`flex-1 flex flex-col items-center justify-center gap-1.5 rounded-[15px] text-white transition-colors px-2 ${
              isLiquid
                ? 'liquid-frosted-btn liquid-frosted-btn-danger'
                : 'bg-[#141418] hover:bg-[#E0281E]'
            }`}
          >
            <TrashIcon size={17} />
            <span className="text-[12px] font-semibold">Clear All</span>
          </button>
        )}
      </div>
    </div>
  );
};
