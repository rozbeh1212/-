'use client';

import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, HelpCircle, Link2, X } from 'lucide-react';
import { useBankerGlossary } from '@/components/BankerGlossaryProvider';
import { GlossaryTermId } from '@/lib/quant/glossaryData';

export interface ConceptHintProps {
  titleFa: string;
  plainFa: string;
  iranContextFa: string;
  connectedToFa?: string;
  glossaryTermId?: GlossaryTermId;
  compactLabel?: string;
  testId?: string;
}

/**
 * Unobtrusive inline educational popover.
 * Stays quiet as a subtle '?' / 'توضیح ساده' trigger until clicked, and opens as a crisp
 * floating card so it NEVER squishes card headers or stretches sibling KPI tiles.
 */
export default function ConceptHint({
  titleFa,
  plainFa,
  iranContextFa,
  connectedToFa,
  glossaryTermId,
  compactLabel = 'توضیح ساده',
  testId,
}: ConceptHintProps) {
  const [open, setOpen] = useState(false);
  const { openTerm } = useBankerGlossary();
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block shrink-0 text-right">
      <button
        type="button"
        aria-expanded={open}
        data-testid={testId}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-teal-800 bg-teal-50/80 hover:bg-teal-100/90 border border-teal-200/80 rounded-md transition-colors whitespace-nowrap"
      >
        <HelpCircle className="w-3 h-3 shrink-0" />
        <span>{compactLabel}</span>
        {open ? (
          <ChevronUp className="w-3 h-3 shrink-0 opacity-75" />
        ) : (
          <ChevronDown className="w-3 h-3 shrink-0 opacity-75" />
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label={`توضیح ساده ${titleFa}`}
          onClick={(e) => e.stopPropagation()}
          className="absolute z-40 top-full left-0 mt-2 w-72 sm:w-80 max-w-[calc(100vw-2rem)] p-3.5 rounded-xl bg-white border border-teal-200 shadow-lg text-xs leading-relaxed space-y-2 text-slate-700"
        >
          <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-slate-100">
            <div className="font-bold text-slate-900 leading-snug">{titleFa}</div>
            <button
              type="button"
              aria-label="بستن توضیح"
              onClick={() => setOpen(false)}
              className="p-0.5 text-slate-400 hover:text-slate-800 rounded shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div>
            <span className="font-semibold text-slate-800">به زبان ساده: </span>
            <span>{plainFa}</span>
          </div>

          <div>
            <span className="font-semibold text-teal-900">چرا برای بورس ایران مهم است؟ </span>
            <span>{iranContextFa}</span>
          </div>

          {connectedToFa && (
            <div className="flex items-start gap-1.5 pt-1.5 border-t border-slate-100 text-[11px] text-slate-600">
              <Link2 className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-slate-800">ارتباط با سایر بخش‌ها: </span>
                <span>{connectedToFa}</span>
              </div>
            </div>
          )}

          {glossaryTermId && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openTerm(glossaryTermId);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 hover:text-teal-950 underline decoration-dotted underline-offset-4"
              >
                <BookOpen className="w-3 h-3" />
                <span>باز کردن جزئیات کامل در واژه‌نامه</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
