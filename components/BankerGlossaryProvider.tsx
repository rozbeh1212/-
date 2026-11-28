'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ArrowRight, BookOpen, HelpCircle, Search, X } from 'lucide-react';
import {
  BANKER_GLOSSARY_ENTRIES,
  BANKER_GLOSSARY_MAP,
  GlossaryEntry,
  GlossaryTermId,
  searchGlossaryEntries,
} from '@/lib/quant/glossaryData';

interface GlossaryContextValue {
  activeEntry: GlossaryEntry | null;
  browserOpen: boolean;
  openTerm: (termId: GlossaryTermId) => void;
  openGlossaryBrowser: () => void;
  closeGlossary: () => void;
}

const GlossaryContext = createContext<GlossaryContextValue>({
  activeEntry: null,
  browserOpen: false,
  openTerm: () => {},
  openGlossaryBrowser: () => {},
  closeGlossary: () => {},
});

export function useBankerGlossary() {
  return useContext(GlossaryContext);
}

export function BankerGlossaryProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [activeTermId, setActiveTermId] = useState<GlossaryTermId | null>(null);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browserQuery, setBrowserQuery] = useState('');

  const openTerm = useCallback((termId: GlossaryTermId) => {
    setActiveTermId(termId);
  }, []);

  const openGlossaryBrowser = useCallback(() => {
    setActiveTermId(null);
    setBrowserOpen(true);
  }, []);

  const closeGlossary = useCallback(() => {
    setActiveTermId(null);
    setBrowserOpen(false);
  }, []);

  const activeEntry = activeTermId ? BANKER_GLOSSARY_MAP[activeTermId] ?? null : null;

  const filteredBrowserItems = useMemo(
    () => searchGlossaryEntries(browserQuery),
    [browserQuery]
  );

  useEffect(() => {
    if (!activeEntry && !browserOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeEntry && browserOpen) {
          setActiveTermId(null);
        } else {
          setActiveTermId(null);
          setBrowserOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeEntry, browserOpen]);

  const value = useMemo(
    () => ({
      activeEntry,
      browserOpen,
      openTerm,
      openGlossaryBrowser,
      closeGlossary,
    }),
    [activeEntry, browserOpen, openTerm, openGlossaryBrowser, closeGlossary]
  );

  const modalVisible = Boolean(activeEntry || browserOpen);

  return (
    <GlossaryContext.Provider value={value}>
      {children}

      {modalVisible && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45"
          onClick={closeGlossary}
        >
          {activeEntry ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="glossary-popup-title"
              data-testid="glossary-popup"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden text-right"
            >
              <div className="px-4 py-3 bg-teal-50/70 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <BookOpen className="w-4 h-4 text-teal-700 shrink-0" />
                  <h4
                    id="glossary-popup-title"
                    className="text-sm font-bold text-slate-900 truncate"
                  >
                    {activeEntry.termFa}
                  </h4>
                </div>
                <button
                  type="button"
                  aria-label="بستن توضیح اصطلاح"
                  onClick={closeGlossary}
                  className="p-1 text-slate-500 hover:text-slate-900 rounded-md transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3 text-xs leading-relaxed text-slate-700">
                <div>
                  <div className="font-bold text-slate-900 mb-1">به زبان ساده یعنی چی؟</div>
                  <p>{activeEntry.plainSummaryFa}</p>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="font-bold text-teal-900 mb-1">کاربرد عملی الان:</div>
                  <p className="text-slate-700">{activeEntry.practicalTipFa}</p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                  <span>عدد کلیدی: {activeEntry.watchNumberFa}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTermId(null);
                        setBrowserOpen(true);
                      }}
                      className="px-2.5 py-1 font-medium text-teal-800 hover:bg-teal-50 rounded-md transition-colors flex items-center gap-1 whitespace-nowrap"
                    >
                      <ArrowRight className="w-3 h-3" />
                      همه اصطلاحات
                    </button>
                    <button
                      type="button"
                      onClick={closeGlossary}
                      className="px-3 py-1 font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors whitespace-nowrap"
                    >
                      متوجه شدم
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="glossary-browser-title"
              data-testid="glossary-browser-modal"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden text-right flex flex-col max-h-[82vh]"
            >
              <div className="px-4 py-3.5 bg-teal-50/60 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <BookOpen className="w-4 h-4 text-teal-700 shrink-0" />
                  <h4
                    id="glossary-browser-title"
                    className="text-sm font-bold text-slate-900 truncate"
                  >
                    واژه‌نامه اصطلاحات به زبان ساده ({BANKER_GLOSSARY_ENTRIES.length} اصطلاح)
                  </h4>
                </div>
                <button
                  type="button"
                  aria-label="بستن واژه‌نامه"
                  onClick={closeGlossary}
                  className="p-1 text-slate-500 hover:text-slate-900 rounded-md transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 border-b border-slate-100 bg-slate-50/50">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={browserQuery}
                    onChange={(e) => setBrowserQuery(e.target.value)}
                    placeholder="جستجوی اصطلاح (مثلاً حباب، NAV، صدک طلا، سفارش محدود)..."
                    aria-label="جستجو در واژه‌نامه"
                    className="w-full pr-9 pl-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="divide-y divide-slate-100 overflow-y-auto flex-1">
                {filteredBrowserItems.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    اصطلاحی با این عبارت پیدا نشد.
                  </div>
                ) : (
                  filteredBrowserItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`glossary-modal-item-${item.id}`}
                      onClick={() => setActiveTermId(item.id)}
                      className="w-full px-4 py-3 text-right hover:bg-slate-50 transition-colors flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-xs font-bold text-slate-900">{item.termFa}</div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          {item.plainSummaryFa}
                        </p>
                      </div>
                      <HelpCircle className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </GlossaryContext.Provider>
  );
}

/**
 * Compact header/toolbar button to open the searchable 12-term glossary on demand.
 */
export function GlossaryTriggerButton({ className = '' }: { className?: string }) {
  const { openGlossaryBrowser } = useBankerGlossary();
  return (
    <button
      type="button"
      data-testid="open-glossary-browser-btn"
      onClick={openGlossaryBrowser}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 ${className}`}
    >
      <BookOpen className="w-3.5 h-3.5 text-teal-700 shrink-0" />
      <span>واژه‌نامه ساده</span>
    </button>
  );
}

/**
 * Inline clickable trigger for any technical term across headers, tables, and tickets.
 */
export function GlossaryTerm({
  termId,
  children,
  className = '',
}: {
  termId: GlossaryTermId;
  children?: React.ReactNode;
  className?: string;
}) {
  const { openTerm } = useBankerGlossary();
  const entry = BANKER_GLOSSARY_MAP[termId];
  return (
    <button
      type="button"
      data-testid={`glossary-term-${termId}`}
      onClick={(e) => {
        e.stopPropagation();
        openTerm(termId);
      }}
      title={`کلیک برای توضیح ساده «${entry.shortTag}»`}
      className={`inline-flex items-center gap-0.5 font-semibold text-teal-800 hover:text-teal-950 underline decoration-dotted decoration-teal-600/75 underline-offset-4 cursor-pointer transition-colors ${className}`}
    >
      <span>{children ?? entry.shortTag}</span>
      <HelpCircle className="w-3 h-3 shrink-0 opacity-75" />
    </button>
  );
}

/**
 * Companion 'Banker Glossary' widget placed beside tables for instant interactive lookup.
 */
export function BankerGlossaryWidget({
  highlightedTerms,
  className = '',
}: {
  highlightedTerms?: GlossaryTermId[];
  className?: string;
}) {
  const { openTerm, activeEntry } = useBankerGlossary();
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const filtered = searchGlossaryEntries(query);
    if (!highlightedTerms || highlightedTerms.length === 0 || query.trim()) {
      return filtered;
    }
    const priority = new Set(highlightedTerms);
    return [...filtered].sort((a, b) => {
      const aPri = priority.has(a.id) ? 0 : 1;
      const bPri = priority.has(b.id) ? 0 : 1;
      return aPri - bPri;
    });
  }, [query, highlightedTerms]);

  return (
    <aside
      aria-label="واژه‌نامه کاربردی Banker Glossary"
      data-testid="banker-glossary-widget"
      className={`bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col ${className}`}
    >
      <div className="px-4 py-3.5 border-b border-slate-100 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-teal-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              واژه‌نامه زنده (Banker Glossary)
            </h3>
          </div>
          <span className="text-[11px] font-mono text-slate-500" dir="ltr">
            {BANKER_GLOSSARY_ENTRIES.length} اصطلاح
          </span>
        </div>
        <p className="text-[11px] text-slate-500 leading-relaxed">
          روی هر اصطلاح پایین یا کلمات نقطه‌چین داخل جدول‌ها بزنید تا معنی ساده‌اش را در لحظه ببینید.
        </p>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجو (مثلاً NAV، حباب، صدک)..."
            aria-label="جستجو در واژه‌نامه Banker Glossary"
            className="w-full pr-8 pl-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:border-teal-600"
          />
        </div>
      </div>

      <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
        {items.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">
            اصطلاحی با این عبارت پیدا نشد.
          </div>
        ) : (
          items.map((item) => {
            const isSelected = activeEntry?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`glossary-widget-item-${item.id}`}
                onClick={() => openTerm(item.id)}
                className={`w-full px-4 py-3 text-right transition-colors flex items-start justify-between gap-2 ${
                  isSelected
                    ? 'bg-teal-50/70'
                    : 'hover:bg-slate-50/80'
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-bold text-slate-900">
                    {item.termFa}
                  </div>
                  <div className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed">
                    {item.plainSummaryFa}
                  </div>
                </div>
                <HelpCircle className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
