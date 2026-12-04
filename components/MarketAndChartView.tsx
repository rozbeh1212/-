'use client';

import React, { useMemo, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import { resolveAssetSpec } from '@/lib/quant/registry';
import { TsetmcFeedStatus, TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import TsetmcPriceChart from './TsetmcPriceChart';
import IranMarketIntelligencePanel from './IranMarketIntelligencePanel';
import SymbolBubbleMathLab from './SymbolBubbleMathLab';
import {
  ArrowUpLeft,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

interface MarketAndChartViewProps {
  marketCtx: PrecomputedMarket;
  quotes: TsetmcTickerQuote[];
  upstreamStatus: TsetmcFeedStatus;
  sourceLabelFa: string;
  isLoading: boolean;
  isRefreshing: boolean;
  onRefresh: () => void;
  onGoToDataTab: () => void;
  onOpenExecutionForSymbol: (symbol: string, side: 'BUY' | 'SELL') => void;
}

type MarketFilter = 'all' | 'gold_fixed' | 'equity_lev';

function formatPriceToman(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '—';
  return Number.isInteger(val)
    ? val.toLocaleString('en-US')
    : val.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

export default function MarketAndChartView({
  marketCtx,
  quotes,
  upstreamStatus,
  sourceLabelFa,
  isLoading,
  isRefreshing,
  onRefresh,
  onGoToDataTab,
  onOpenExecutionForSymbol,
}: MarketAndChartViewProps) {
  const [filter, setFilter] = useState<MarketFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSymbol, setSelectedSymbol] = useState<string>(
    quotes[0]?.symbol ?? 'عیار'
  );

  const filteredQuotes = useMemo(() => {
    const q = searchQuery.trim();
    return quotes.filter((item) => {
      if (q && !item.symbol.includes(q) && !item.nameFa.includes(q)) return false;
      if (filter === 'all') return true;
      const spec = resolveAssetSpec(item.symbol);
      const isGoldOrFixed =
        spec?.category === 'GOLD_BENCHMARK' || spec?.category === 'FIXED_INCOME_ETF';
      return filter === 'gold_fixed' ? isGoldOrFixed : !isGoldOrFixed;
    });
  }, [quotes, filter, searchQuery]);

  const activeQuote = useMemo(
    () => quotes.find((q) => q.symbol === selectedSymbol) ?? null,
    [quotes, selectedSymbol]
  );

  return (
    <div data-testid="market-and-chart-view" className="space-y-5">
      {/* Clean Header Strip (unboxed metadata + refresh) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            تابلوی زنده TSETMC و نمودار قیمت
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
            <span>
              وضعیت ارتباط:{' '}
              <strong
                className={
                  upstreamStatus === 'LIVE'
                    ? 'text-teal-800'
                    : upstreamStatus === 'PARTIAL'
                    ? 'text-amber-800'
                    : 'text-slate-700'
                }
              >
                {sourceLabelFa}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>روی هر نماد کلیک کنید تا نمودار شمعی و گزینه‌های اجرایش باز شود</span>
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>بروزرسانی تابلو</span>
        </button>
      </div>

      {/* Master-Detail Split: Watchlist (Right in RTL) + Chart (Left in RTL) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Watchlist Panel */}
        <section
          aria-label="فهرست زنده نمادهای TSETMC"
          className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden"
        >
          <div className="p-3.5 border-b border-slate-100 space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجوی نماد (عیار، فملی، اهرم...)"
                className="w-full pr-8 pl-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div
              role="group"
              aria-label="فیلتر گروه دارایی"
              className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]"
            >
              {(
                [
                  { id: 'all', label: 'همه' },
                  { id: 'gold_fixed', label: 'طلا / ثابت' },
                  { id: 'equity_lev', label: 'سهام / اهرم' },
                ] as { id: MarketFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={filter === tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    filter === tab.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {isLoading && filteredQuotes.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                در حال دریافت مظنه زنده از TSETMC...
              </div>
            ) : filteredQuotes.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                نمادی با این فیلتر یافت نشد.
              </div>
            ) : (
              filteredQuotes.map((q) => {
                const isSelected = q.symbol === selectedSymbol;
                const isUp = q.changePct > 0;
                const isDown = q.changePct < 0;
                return (
                  <div
                    key={q.symbol}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                      isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSymbol(q.symbol)}
                      className="flex-1 min-w-0 text-right"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {q.symbol}
                        </span>
                        <span className="text-[11px] text-slate-500 truncate">
                          {q.nameFa}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span className="font-mono tabular-nums" dir="ltr">
                          {q.hEvenStr || q.dEvenStr || '—'}
                        </span>
                        {q.navBubblePct !== undefined && (
                          <span
                            dir="ltr"
                            className={`font-mono tabular-nums font-semibold ${
                              q.navBubblePct > 4
                                ? 'text-rose-700'
                                : q.navBubblePct > 1.5
                                ? 'text-amber-700'
                                : 'text-teal-700'
                            }`}
                          >
                            حباب {q.navBubblePct > 0 ? '+' : ''}
                            {q.navBubblePct.toFixed(1)}%
                          </span>
                        )}
                        {q.isHalted && (
                          <span className="text-rose-700 font-semibold">متوقف</span>
                        )}
                        {!q.isHalted && q.queueStatus === 'BUY_LOCKED' && (
                          <span className="text-emerald-700 font-semibold">صف خرید</span>
                        )}
                        {!q.isHalted && q.queueStatus === 'SELL_LOCKED' && (
                          <span className="text-rose-700 font-semibold">صف فروش</span>
                        )}
                      </div>
                    </button>

                    <div className="text-left shrink-0" dir="ltr">
                      <div className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                        {formatPriceToman(q.lastPriceToman)} T
                      </div>
                      <div
                        className={`text-[11px] font-mono tabular-nums flex items-center justify-end gap-0.5 ${
                          isUp
                            ? 'text-emerald-700'
                            : isDown
                            ? 'text-rose-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {isUp ? (
                          <TrendingUp className="w-3 h-3" />
                        ) : isDown ? (
                          <TrendingDown className="w-3 h-3" />
                        ) : null}
                        <span>
                          {q.changePct > 0 ? '+' : ''}
                          {q.changePct.toFixed(2)}%
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      title={`ارسال ${q.symbol} به میز اجرا`}
                      aria-label={`ارسال ${q.symbol} به میز اجرا`}
                      onClick={() => onOpenExecutionForSymbol(q.symbol, 'BUY')}
                      className="p-1.5 text-slate-500 hover:text-teal-800 hover:bg-teal-50 rounded-md transition-colors shrink-0"
                    >
                      <ArrowUpLeft className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Chart & Quick Execution Bridge */}
        <div className="lg:col-span-8 space-y-3 min-w-0">
          {activeQuote && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <strong className="text-sm text-slate-900">{activeQuote.symbol}</strong>
                <span className="text-slate-500">{activeQuote.nameFa}</span>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900" dir="ltr">
                  {formatPriceToman(activeQuote.lastPriceToman)} تومان
                </span>
                {activeQuote.navBubblePct !== undefined && (
                  <>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span
                      dir="ltr"
                      className={`font-mono tabular-nums font-semibold ${
                        activeQuote.navBubblePct > 4
                          ? 'text-rose-700'
                          : activeQuote.navBubblePct > 1.5
                          ? 'text-amber-700'
                          : 'text-teal-700'
                      }`}
                    >
                      NAV حباب {activeQuote.navBubblePct > 0 ? '+' : ''}
                      {activeQuote.navBubblePct.toFixed(2)}%
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenExecutionForSymbol(activeQuote.symbol, 'BUY')}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  برنامه خرید {activeQuote.symbol}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenExecutionForSymbol(activeQuote.symbol, 'SELL')}
                  className="px-3 py-1.5 text-xs font-semibold text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  برنامه فروش {activeQuote.symbol}
                </button>
              </div>
            </div>
          )}

          <TsetmcPriceChart
            key={selectedSymbol}
            marketCtx={marketCtx}
            defaultSymbol={selectedSymbol}
            onGoToDataTab={onGoToDataTab}
          />
        </div>
      </div>

      {/* Live Iran Market Intelligence Dashboard (All 6 Iran Pillars) */}
      <IranMarketIntelligencePanel
        marketCtx={marketCtx}
        quotes={quotes}
        onSelectSymbol={setSelectedSymbol}
        onOpenExecutionForSymbol={onOpenExecutionForSymbol}
      />

      {/* Symbol Bubble Mathematics & Daily vs Monthly Profitability Lab */}
      <SymbolBubbleMathLab liveQuotes={quotes} />
    </div>
  );
}
