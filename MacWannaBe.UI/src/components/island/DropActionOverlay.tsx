import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { CloseIcon, ShelfIcon, TextScanIcon } from '../Icons';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|gif|tiff?|jfif|heic)$/i;

export function isImageFileObject(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXT_RE.test(file.name);
}

interface DropChoiceViewProps {
  onSelectZoneHover?: (zone: 'shelf' | 'ocr') => void;
  onWebDropTarget?: (target: 'shelf' | 'ocr', files: FileList) => void;
}

export const DropChoiceView: React.FC<DropChoiceViewProps> = ({
  onSelectZoneHover,
  onWebDropTarget,
}) => {
  const { fileDragOverlay } = useApp();
  const { isImage, hoverZone, fileName, fileCount } = fileDragOverlay;

  const extraLabel = fileCount > 1 ? ` +${fileCount - 1} more` : '';
  const shelfActive = hoverZone === 'shelf' || !isImage;
  const ocrActive = isImage && hoverZone === 'ocr';

  return (
    <div className="h-full flex flex-col gap-3 px-0.5 text-white select-none">
      <div className="flex items-center justify-between gap-3 px-1 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[12.5px] font-semibold text-white truncate">
            {fileName || 'Dragged file'}
          </span>
          {extraLabel && (
            <span className="text-[11px] font-medium text-[#A8A8B3] shrink-0">{extraLabel}</span>
          )}
        </div>
        <span className="text-[11.5px] text-[#A8A8B3] shrink-0">
          {isImage ? 'Release on Shelf or Pict to Text' : 'Release to store in Shelf'}
        </span>
      </div>

      <div className={`flex-1 grid gap-3.5 min-h-0 ${isImage ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {/* Left Option: Shelf */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            onSelectZoneHover?.('shelf');
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.dataTransfer.files?.length) {
              onWebDropTarget?.('shelf', e.dataTransfer.files);
            }
          }}
          className={`rounded-[16px] border border-dashed px-4 py-4 flex flex-col items-center justify-center text-center transition-all duration-150 ${
            shelfActive
              ? 'bg-[#1F1F26] border-[#5AC8FA] ring-1 ring-[#5AC8FA]/35 scale-[1.01]'
              : 'bg-[#141418] border-white/15'
          }`}
        >
          <span
            className={`w-11 h-11 rounded-[12px] flex items-center justify-center transition-colors ${
              shelfActive ? 'bg-[#0066D6] text-white' : 'bg-[#22222C] text-[#D2D2DC]'
            }`}
          >
            <ShelfIcon size={22} />
          </span>
          <p className="text-[14px] font-semibold text-white mt-2.5">Shelf</p>
          <p className="text-[11.5px] text-[#A8A8B3] mt-0.5">
            Save file to Shelf and collapse
          </p>
        </div>

        {/* Right Option: Pict to Text (images only) */}
        {isImage && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              onSelectZoneHover?.('ocr');
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (e.dataTransfer.files?.length) {
                onWebDropTarget?.('ocr', e.dataTransfer.files);
              }
            }}
            className={`rounded-[16px] border border-dashed px-4 py-4 flex flex-col items-center justify-center text-center transition-all duration-150 ${
              ocrActive
                ? 'bg-[#1F1F26] border-[#5AC8FA] ring-1 ring-[#5AC8FA]/35 scale-[1.01]'
                : 'bg-[#141418] border-white/15'
            }`}
          >
            <span
              className={`w-11 h-11 rounded-[12px] flex items-center justify-center transition-colors ${
                ocrActive ? 'bg-[#0066D6] text-white' : 'bg-[#22222C] text-[#D2D2DC]'
              }`}
            >
              <TextScanIcon size={22} />
            </span>
            <p className="text-[14px] font-semibold text-white mt-2.5">Pict to Text</p>
            <p className="text-[11.5px] text-[#A8A8B3] mt-0.5">
              Extract text into a dark note box
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export const DropOcrResultView: React.FC = () => {
  const { dropOcr, setDropOcr, clearDropOcr, createNoteWithContent, setActiveTab } = useApp();
  const [copied, setCopied] = useState(false);

  if (!dropOcr) return null;

  const handleCopy = async () => {
    if (!dropOcr.text) return;
    try {
      await navigator.clipboard.writeText(dropOcr.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard lock
    }
  };

  const handleSaveToNotes = () => {
    if (!dropOcr.text.trim()) return;
    const firstLine = dropOcr.text.split('\n')[0]?.trim().slice(0, 36) || dropOcr.fileName || 'Scanned Text';
    createNoteWithContent(firstLine, dropOcr.text);
    clearDropOcr();
    setActiveTab('notes');
  };

  return (
    <section
      aria-label="Pict to Text Result"
      className="h-full flex flex-col rounded-[16px] bg-[#141418] border border-white/10 p-3.5 text-white min-h-0"
    >
      {/* Solid dark-gray Notes-style header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/8 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <TextScanIcon size={16} className="text-[#5AC8FA] shrink-0" />
          <h2 className="text-[14px] font-semibold text-white truncate">
            {dropOcr.fileName || 'Pict to Text'}
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {dropOcr.status === 'ready' && (
            <>
              <button
                type="button"
                onClick={handleSaveToNotes}
                className="px-2.5 py-1 rounded-[8px] bg-[#1F1F26] hover:bg-[#2B2B35] text-white text-[11.5px] font-medium transition-colors"
              >
                Save to Notes
              </button>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="px-3 py-1 rounded-[8px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[11.5px] font-semibold transition-colors"
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={clearDropOcr}
            aria-label="Close Pict to Text result"
            title="Close"
            className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[#A8A8B3] hover:text-white hover:bg-white/10 transition-colors"
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 pt-2 flex flex-col">
        {dropOcr.status === 'loading' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
            <p className="text-[13px] font-semibold text-white">
              Extracting text{dropOcr.progress > 0 ? `... ${dropOcr.progress}%` : '...'}
            </p>
            <div className="w-[220px] h-[5px] rounded-full bg-white/14 mt-3 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#5AC8FA] transition-[width] duration-150"
                style={{ width: `${Math.max(18, dropOcr.progress)}%` }}
              />
            </div>
            <p className="text-[11.5px] text-[#A8A8B3] mt-2">
              Reading text from {dropOcr.fileName || 'image'}
            </p>
          </div>
        )}

        {dropOcr.status === 'error' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
            <p className="text-[13px] font-medium text-[#FF6961]">
              {dropOcr.errorMessage || 'No readable text detected in this image.'}
            </p>
            <button
              type="button"
              onClick={clearDropOcr}
              className="mt-3 px-3.5 py-1.5 rounded-[9px] bg-[#1F1F26] hover:bg-[#2B2B35] text-white text-[12px] font-medium transition-colors"
            >
              Done
            </button>
          </div>
        )}

        {dropOcr.status === 'ready' && (
          <>
            <label htmlFor="mw-drop-ocr-text" className="sr-only">
              Extracted text
            </label>
            <textarea
              id="mw-drop-ocr-text"
              value={dropOcr.text}
              onChange={(e) =>
                setDropOcr((prev) => (prev ? { ...prev, text: e.target.value } : prev))
              }
              className="flex-1 w-full bg-transparent text-[13px] leading-relaxed text-[#E5E5EA] resize-none px-1.5 py-1 rounded-[8px] mw-no-scrollbar outline-none focus:outline-none focus-visible:outline-none focus:bg-white/[0.04] transition-colors"
            />
          </>
        )}
      </div>
    </section>
  );
};
