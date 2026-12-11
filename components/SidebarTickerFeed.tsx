'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Database,
  Minus,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  WifiOff,
} from 'lucide-react';
import {
  TsetmcFeedStatus,
  TsetmcTickerQuote,
} from '@/lib/quant/tsetmcService';

function formatInt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('en-US');
}

function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1)}K`;
  return Math.round(vol).toLocaleString('en-US');
}

type TickerFilterTab = 'all' | 'gold' | 'equity';

interface SidebarTickerFeedProps {
  quotes: TsetmcTickerQuote[];
  upstreamStatus: TsetmcFeedStatus;
  sourceLabelFa: string;
  errorMessageFa?: string;
  isLoading: boolean;
  isRefreshing: boolean;
  usingLocalFallback: boolean;
  onRefresh: () => void;
}

function getCategoryShortLabel(category?: TsetmcTickerQuote['category']): string {
  switch (category) {
    case 'GOLD_BENCHMARK':
      return 'طلا';
    case 'FIXED_INCOME_ETF':
      return 'ثابت';
    case 'LEVERAGED_ETF':
      return 'اهرمی';
    case 'SECTOR_ETF':
      return 'بخشی';
    case 'COMMODITY_ETF':
      return 'کالایی';
    case 'STOCK':
      return 'سهام';
    default:
      return 'نماد';
  }
}

function formatTehranWallTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tehran',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return '--:--';
  }
}

export default function SidebarTickerFeed({
  quotes,
  upstreamStatus,
  sourceLabelFa,
  errorMessageFa,
  isLoading,
  isRefreshing,
  usingLocalFallback,
  onRefresh,
}: SidebarTickerFeedProps) {
  const [filterTab, setFilterTab] = useState<TickerFilterTab>('all');
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);

  const filteredQuotes = useMemo(() => {
    if (filterTab === 'gold') {
      return quotes.filter(
        (q) =>
          q.category === 'GOLD_BENCHMARK' ||
          q.category === 'FIXED_INCOME_ETF' ||
          q.category === 'COMMODITY_ETF'
      );
    }
    if (filterTab === 'equity') {
      return quotes.filter(
        (q) =>
          q.category === 'LEVERAGED_ETF' ||
          q.category === 'SECTOR_ETF' ||
          q.category === 'STOCK'
      );
    }
    return quotes;
  }, [quotes, filterTab]);

  const isLive = upstreamStatus === 'LIVE' || upstreamStatus === 'PARTIAL';
  const latestUpdateClock = quotes[0]?.fetchedAt
    ? formatTehranWallTime(quotes[0].fetchedAt)
    : null;

  return (
    <section
      aria-label="تابلو لحظه‌ای TSETMC"
      data-testid="sidebar-tsetmc-ticker"
      className="mx-3 mb-3 rounded-lg border border-slate-200 bg-slate-50/70 overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-3 py-2.5 border-b border-slate-200/80 bg-white flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            {isLive ? (
              <Activity className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            ) : usingLocalFallback ? (
              <Database className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            <span className="truncate">تابلو لحظه‌ای TSETMC</span>
          </div>
          <div
            data-testid="sidebar-tsetmc-status"
            className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 truncate"
          >
            <span
              className={
                isLive
                  ? 'text-teal-700 font-medium'
                  : usingLocalFallback
                  ? 'text-amber-700 font-medium'
                  : 'text-slate-500'
              }
            >
              {isLive
                ? 'متصل به TSETMC'
                : usingLocalFallback
                ? 'فایل واقعی (آفلاین TSETMC)'
                : isLoading
                ? 'در حال اتصال...'
                : 'عدم دسترسی مستقیم'}
            </span>
            {latestUpdateClock && (
              <>
                <span aria-hidden="true">·</span>
                <span className="ltr-isolate font-mono" dir="ltr">
                  {latestUpdateClock}
                </span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          data-testid="sidebar-tsetmc-refresh-btn"
          aria-label="به‌روزرسانی مظنه TSETMC"
          onClick={onRefresh}
          disabled={isRefreshing}
          className="p-1.5 rounded-md text-slate-600 hover:text-teal-800 hover:bg-slate-100 disabled:opacity-50 transition-colors shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-teal-700' : ''}`}
          />
        </button>
      </div>

      {/* Category Filter Tabs */}
      <div
        role="group"
        aria-label="فیلتر تابلو TSETMC"
        className="px-2 py-1.5 border-b border-slate-200/70 bg-slate-50 grid grid-cols-3 gap-1 text-[11px]"
      >
        {(
          [
            { id: 'all', label: 'همه' },
            { id: 'gold', label: 'طلا/ثابت' },
            { id: 'equity', label: 'سهام/اهرم' },
          ] as const
        ).map((tab) => {
          const active = filterTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => setFilterTab(tab.id)}
              className={`py-1 px-1.5 rounded font-medium transition-colors whitespace-nowrap truncate ${
                active
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Body States: Loading / Populated / Empty + Unreachable Notice */}
      {isLoading && quotes.length === 0 ? (
        <div className="p-2.5 space-y-2" aria-busy="true">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-9 rounded bg-slate-200/60 animate-pulse"
            />
          ))}
        </div>
      ) : filteredQuotes.length === 0 ? (
        <div className="p-3 space-y-2 text-[11px] leading-relaxed text-slate-600">
          <div className="font-medium text-slate-800">{sourceLabelFa}</div>
          <p>
            {errorMessageFa ??
              'برای دیدن مظنه‌ها، اتصال TSETMC_API_BASE را تنظیم کنید یا فایل ZIP/CSV بازار را وارد نمایید.'}
          </p>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="w-full py-1.5 px-2.5 text-[11px] font-medium text-teal-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
          >
            {isRefreshing ? 'در حال تلاش مجدد...' : 'تلاش مجدد برای دریافت'}
          </button>
        </div>
      ) : (
        <div
          data-testid="sidebar-tsetmc-list"
          className="divide-y divide-slate-200/70 max-h-64 overflow-y-auto"
        >
          {filteredQuotes.map((quote) => {
            const isExpanded = expandedSymbol === quote.symbol;
            const isPos = quote.changePct > 0.005;
            const isNeg = quote.changePct < -0.005;
            const changeColorClass = isPos
              ? 'text-emerald-700'
              : isNeg
              ? 'text-rose-700'
              : 'text-slate-600';

            return (
              <div key={quote.symbol} className="bg-white/80">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() =>
                    setExpandedSymbol((prev) =>
                      prev === quote.symbol ? null : quote.symbol
                    )
                  }
                  className="w-full px-3 py-2 text-right hover:bg-slate-50 transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {quote.symbol}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {getCategoryShortLabel(quote.category)}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 truncate max-w-[104px]">
                      {quote.source === 'LOCAL_MARKET_FILE'
                        ? `فایل واقعی · ${quote.hEvenStr}`
                        : `آخرین ${quote.hEvenStr}`}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-0.5 shrink-0">
                    <div
                      dir="ltr"
                      className="flex items-center gap-1 font-mono text-xs font-semibold text-slate-900 tabular-nums"
                    >
                      <span>{formatInt(quote.lastPriceToman)} T</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3 h-3 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                      )}
                    </div>
                    <div
                      dir="ltr"
                      className={`flex items-center justify-end gap-1 font-mono text-[11px] font-medium tabular-nums ${changeColorClass}`}
                    >
                      {isPos ? (
                        <TrendingUp className="w-3 h-3 shrink-0" />
                      ) : isNeg ? (
                        <TrendingDown className="w-3 h-3 shrink-0" />
                      ) : (
                        <Minus className="w-3 h-3 shrink-0" />
                      )}
                      <span>
                        {quote.changePct >= 0 ? '+' : ''}
                        {quote.changePct.toFixed(2)}%
                      </span>
                    </div>
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-3 py-2 bg-slate-50/90 border-t border-slate-100 text-[11px] text-slate-600 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span>قیمت پایانی:</span>
                      <span className="ltr-isolate font-mono text-slate-800" dir="ltr">
                        {formatInt(quote.finalPriceToman)} T
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>مظنه ریالی تابلو:</span>
                      <span className="ltr-isolate font-mono text-slate-800" dir="ltr">
                        {formatInt(quote.lastPriceRial)} R
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>حجم معاملات:</span>
                      <span className="ltr-isolate font-mono text-slate-800" dir="ltr">
                        {formatCompactVolume(quote.volume)}
                      </span>
                    </div>
                    {quote.navRial && quote.navRial > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span>NAV ابطال:</span>
                        <span className="ltr-isolate font-mono text-teal-800 font-medium" dir="ltr">
                          {formatInt(quote.navRial)} R
                        </span>
                      </div>
                    )}
                    <div className="pt-0.5 text-[10px] text-slate-500 flex items-center justify-between">
                      <span>منبع:</span>
                      <span>
                        {quote.source === 'TSETMC_LIVE'
                          ? 'بورس تهران (TSETMC)'
                          : quote.source === 'TSETMC_SCRAPE'
                            ? 'اسکرپینگ زنده TSETMC'
                            : quote.source === 'GOOGLE_SEARCH_LIVE'
                              ? 'جستجوی زنده گوگل (وب)'
                              : quote.source === 'CACHED_LIVE_SNAPSHOT'
                                ? 'آخرین تابلوی زنده کش‌شده'
                                : 'دیتای فایل واقعی بارگذاری‌شده'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Subtle footer note when showing local real file fallback while TSETMC is blocked */}
      {usingLocalFallback && errorMessageFa && filteredQuotes.length > 0 && (
        <div className="px-3 py-1.5 border-t border-slate-200/80 bg-amber-50/60 text-[10px] text-amber-900 leading-snug">
          اتصال زنده TSETMC برقرار نشد؛ آخرین قیمت از فایل‌های واقعی بارگذاری‌شده نمایش داده می‌شود.
        </div>
      )}
    </section>
  );
}
