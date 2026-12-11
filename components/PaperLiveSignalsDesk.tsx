'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  PaperSignalTrancheState,
  ResolvedSignalTrancheView,
  resolveSignalTrancheView,
  UnifiedPaperSignal,
} from '@/lib/quant/paperSignalTrancheEngine';
import type { PaperPosition } from '@/lib/quant/paperTradingEngine';

interface PaperLiveSignalsDeskProps {
  signals: UnifiedPaperSignal[];
  positions: Record<string, PaperPosition>;
  signalTrancheStates: Record<string, PaperSignalTrancheState>;
  currentIsoDate: string;
  spendableCashToman: number;
  activeLoadedSignalId?: string;
  justExecutedFlash?: {
    symbol: string;
    trancheNumber?: 1 | 2 | 3;
    side: 'BUY' | 'SELL';
    shares: number;
    priceToman: number;
    at: number;
  } | null;
  onQuickExecuteSignal: (req: {
    signal: UnifiedPaperSignal;
    view: ResolvedSignalTrancheView;
  }) => void;
  onLoadSignalToForm: (req: {
    signal: UnifiedPaperSignal;
    view: ResolvedSignalTrancheView;
  }) => void;
  onResetSymbolCycle: (symbol: string) => void;
  liveFeedLabelFa?: string;
  liveFeedSyncing?: boolean;
  onRefreshLiveFeed?: () => void;
}

type SignalFilterTab = 'ALL' | 'READY' | 'EXECUTED_OR_LOCKED';

function fmtNum(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Math.round(val).toLocaleString('en-US');
}

function fmtTomanCompact(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) {
    return `${(val / 1_000_000_000).toFixed(2)} میلیارد`;
  }
  if (abs >= 1_000_000) {
    return `${(val / 1_000_000).toFixed(1)} میلیون`;
  }
  return `${fmtNum(val)} تومان`;
}

function priorityBadgeStyle(rank: number | null): string {
  if (rank === 1) {
    return 'bg-teal-700 text-white border-teal-700';
  }
  if (rank === 2) {
    return 'bg-sky-700 text-white border-sky-700';
  }
  if (rank === 3) {
    return 'bg-indigo-700 text-white border-indigo-700';
  }
  return 'bg-slate-700 text-white border-slate-700';
}

export default function PaperLiveSignalsDesk({
  signals,
  positions,
  signalTrancheStates,
  currentIsoDate,
  spendableCashToman,
  activeLoadedSignalId,
  justExecutedFlash,
  onQuickExecuteSignal,
  onLoadSignalToForm,
  onResetSymbolCycle,
  liveFeedLabelFa,
  liveFeedSyncing = false,
  onRefreshLiveFeed,
}: PaperLiveSignalsDeskProps) {
  const [filterTab, setFilterTab] = useState<SignalFilterTab>('ALL');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const enriched = useMemo(() => {
    return signals.map((signal) => {
      const pos = positions[signal.symbol];
      const paperHeldShares = Math.max(0, Math.floor(pos?.shares ?? 0));
      const paperLotsCount = pos?.lots?.length ?? (paperHeldShares > 0 ? 1 : 0);
      const trancheState = signalTrancheStates[signal.symbol];
      const view = resolveSignalTrancheView({
        signal,
        trancheState,
        paperHeldShares,
        paperLotsCount,
        currentIsoDate,
        spendableCashToman,
      });
      return { signal, view, trancheState };
    });
  }, [signals, positions, signalTrancheStates, currentIsoDate, spendableCashToman]);

  const counts = useMemo(() => {
    let ready = 0;
    let executedOrLocked = 0;
    for (const item of enriched) {
      if (item.view.canExecuteNow) ready++;
      if (
        item.view.isAlreadyExecuted ||
        item.view.cycleStatus === 'POST_PARTIAL_SELL_LOCKED' ||
        item.view.cycleStatus === 'POST_FULL_EXIT_COOLDOWN'
      ) {
        executedOrLocked++;
      }
    }
    return { all: enriched.length, ready, executedOrLocked };
  }, [enriched]);

  const visibleItems = useMemo(() => {
    if (filterTab === 'READY') {
      return enriched.filter((item) => item.view.canExecuteNow);
    }
    if (filterTab === 'EXECUTED_OR_LOCKED') {
      return enriched.filter(
        (item) =>
          item.view.isAlreadyExecuted ||
          item.view.cycleStatus === 'POST_PARTIAL_SELL_LOCKED' ||
          item.view.cycleStatus === 'POST_FULL_EXIT_COOLDOWN'
      );
    }
    return enriched;
  }, [enriched, filterTab]);

  const handleQuickClick = (
    signal: UnifiedPaperSignal,
    view: ResolvedSignalTrancheView
  ) => {
    const key = `${signal.id}-t${view.nextTrancheNumber ?? 0}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      onQuickExecuteSignal({ signal, view });
    } finally {
      window.setTimeout(() => {
        setBusyKey((prev) => (prev === key ? null : prev));
      }, 350);
    }
  };

  return (
    <section
      data-testid="paper-live-signals-desk"
      className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="w-4 h-4 text-teal-600 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              سیگنال‌های زنده اولویت‌بندی‌شده (همگام کامل با تابلوی اصلی — پله ۱ تا ۳)
            </h2>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-teal-50 text-teal-800 border border-teal-200 font-mono">
              {counts.all} سیگنال فعال
            </span>
          </div>
          <p className="text-xs text-slate-500">
            تمامی سیگنال‌های اولویت اول، دوم، سوم و سایر اولویت‌ها به‌صورت خودکار وارد پیپر تریدینگ می‌شوند. پس از ثبت هر پله، دکمه همان پله حذف و تیک سبز ثبت می‌شود تا خرید تکراری رخ ندهد.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {liveFeedLabelFa && (
            <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700">
              {liveFeedLabelFa}
            </span>
          )}
          {onRefreshLiveFeed && (
            <button
              type="button"
              onClick={onRefreshLiveFeed}
              disabled={liveFeedSyncing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${liveFeedSyncing ? 'animate-spin' : ''}`}
              />
              <span>بروزرسانی تابلو</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: `همه سیگنال‌ها (${counts.all})` },
              { id: 'READY', label: `آماده اجرا (${counts.ready})` },
              {
                id: 'EXECUTED_OR_LOCKED',
                label: `خریداری‌شده / قفل فروش (${counts.executedOrLocked})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`paper-signals-filter-${tab.id.toLowerCase()}`}
              onClick={() => setFilterTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                filterTab === tab.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="text-[11px] text-slate-500">
          قانون پس از فروش: <strong className="text-slate-700">فروش جزئی</strong> = قفل خرید مجدد ·{' '}
          <strong className="text-slate-700">خروج کامل</strong> = ریست به پله ۱ + کول‌داون ۱۵ روز معاملاتی
        </div>
      </div>

      {/* Empty State */}
      {visibleItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center space-y-1.5">
          <div className="text-sm font-semibold text-slate-700">
            {counts.all === 0
              ? 'در حال حاضر هیچ سیگنال خرید یا فروش فعالی از موتورهای زنده صادر نشده است.'
              : 'در این فیلتر سیگنالی وجود ندارد.'}
          </div>
          <p className="text-xs text-slate-500">
            {counts.all === 0
              ? 'با بارگذاری فایل‌های قیمت واقعی یا بروزرسانی تابلوی زنده، سیگنال‌های اولویت اول، دوم و سوم خودکار در اینجا ظاهر می‌شوند.'
              : 'برای دیدن همه سیگنال‌های زنده روی تب «همه سیگنال‌ها» کلیک کنید.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {visibleItems.map(({ signal, view }) => {
            const isBuy = signal.action === 'BUY';
            const isFlashing = Boolean(
              justExecutedFlash && justExecutedFlash.symbol === signal.symbol
            );
            const isLoadedInForm = activeLoadedSignalId === signal.id;
            const busy = busyKey === `${signal.id}-t${view.nextTrancheNumber ?? 0}`;

            const cardBorder = isFlashing
              ? 'border-emerald-500 ring-2 ring-emerald-200 bg-emerald-50/30'
              : isLoadedInForm
                ? 'border-teal-500 ring-2 ring-teal-100 bg-teal-50/20'
                : view.cycleStatus === 'ALL_3_COMPLETED'
                  ? 'border-emerald-200 bg-emerald-50/20'
                  : view.cycleStatus === 'POST_PARTIAL_SELL_LOCKED' ||
                      view.cycleStatus === 'POST_FULL_EXIT_COOLDOWN'
                    ? 'border-amber-200 bg-amber-50/20'
                    : 'border-slate-200 bg-white hover:border-slate-300';

            return (
              <div
                key={signal.id}
                data-testid={`paper-signal-card-${signal.symbol}`}
                data-priority-rank={signal.priorityRank ?? 0}
                data-cycle-status={view.cycleStatus}
                data-tranches-completed={view.tranchesCompleted}
                className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-all ${cardBorder}`}
              >
                {/* Top Row: Priority + Symbol + Side + Price */}
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${priorityBadgeStyle(
                          signal.priorityRank
                        )}`}
                      >
                        {signal.priorityLabelFa}
                      </span>
                      <span className="text-sm font-extrabold text-slate-900">
                        {signal.symbol}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                          isBuy
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}
                      >
                        {isBuy ? 'خرید' : 'فروش'}
                      </span>
                    </div>

                    <div className="text-left shrink-0" dir="ltr">
                      <div className="text-xs font-mono font-bold text-slate-900">
                        {signal.priceToman > 0 ? `${fmtNum(signal.priceToman)} T` : '—'}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {signal.isLiveQuotePrice ? 'تابلوی زنده' : 'آخرین کلوز'}
                      </div>
                    </div>
                  </div>

                  {/* Engine Layer + Score + Metric */}
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-700">
                      {signal.layerLabelFa} · {signal.moduleNameFa}
                    </span>
                    <span className="font-mono text-slate-500">
                      امتیاز {signal.score}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-600 leading-relaxed line-clamp-2">
                    {signal.commandFa}
                  </p>

                  {/* 3-Tranche Stepper for BUY signals */}
                  {isBuy && (
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      {([1, 2, 3] as const).map((step) => {
                        const receipt = view.executedTranches.find(
                          (r) => r.trancheNumber === step
                        );
                        const isDone =
                          Boolean(receipt) || view.tranchesCompleted >= step;
                        const isNext =
                          !isDone &&
                          view.canExecuteNow &&
                          view.nextTrancheNumber === step;
                        const isLocked =
                          !isDone &&
                          (view.cycleStatus === 'POST_PARTIAL_SELL_LOCKED' ||
                            view.cycleStatus === 'POST_FULL_EXIT_COOLDOWN');
                        const pct = signal.trancheSplitsPct[step - 1];

                        return (
                          <div
                            key={step}
                            data-testid={`tranche-step-${signal.symbol}-${step}`}
                            data-tranche-done={isDone ? 'true' : 'false'}
                            className={`rounded-lg border px-2 py-1.5 text-center transition-colors ${
                              isDone
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : isNext
                                  ? 'bg-teal-50 text-teal-900 border-teal-400 border-dashed'
                                  : isLocked
                                    ? 'bg-amber-50/70 text-amber-800 border-amber-200'
                                    : 'bg-slate-50 text-slate-400 border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-center gap-1 text-[11px] font-bold">
                              {isDone ? (
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                              ) : isLocked ? (
                                <Lock className="w-3 h-3 shrink-0" />
                              ) : null}
                              <span>پله {step}</span>
                            </div>
                            <div className="text-[10px] font-mono mt-0.5 opacity-90">
                              {isDone
                                ? receipt
                                  ? `${fmtNum(receipt.shares)} سهم`
                                  : 'خرید شد ✓'
                                : `${pct}%`}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Status Banner */}
                  <div
                    data-testid={`paper-signal-status-${signal.symbol}`}
                    className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold flex items-center gap-1.5 border ${
                      view.statusTone === 'emerald'
                        ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                        : view.statusTone === 'amber'
                          ? 'bg-amber-50 text-amber-900 border-amber-200'
                          : view.statusTone === 'rose'
                            ? 'bg-rose-50 text-rose-900 border-rose-200'
                            : view.statusTone === 'teal'
                              ? 'bg-teal-50 text-teal-900 border-teal-200'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    {view.statusTone === 'emerald' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                    ) : view.cycleStatus === 'POST_FULL_EXIT_COOLDOWN' ? (
                      <Clock className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    ) : view.cycleStatus === 'POST_PARTIAL_SELL_LOCKED' ? (
                      <Lock className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    ) : isBuy ? (
                      <ArrowDownLeft className="w-3.5 h-3.5 shrink-0 text-teal-600" />
                    ) : (
                      <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                    )}
                    <span className="truncate">{view.statusBadgeFa}</span>
                  </div>

                  {/* Just Executed Unmistakable Confirmation */}
                  {isFlashing && justExecutedFlash && (
                    <div
                      data-testid={`paper-signal-flash-${signal.symbol}`}
                      className="rounded-lg bg-emerald-700 text-white px-2.5 py-1.5 text-[11px] font-bold flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {justExecutedFlash.side === 'BUY'
                          ? `خرید پله ${justExecutedFlash.trancheNumber ?? 1} (${fmtNum(
                              justExecutedFlash.shares
                            )} سهم) با موفقیت ثبت شد!`
                          : `فروش ${fmtNum(justExecutedFlash.shares)} سهم با موفقیت ثبت شد!`}
                      </span>
                    </div>
                  )}

                  {/* Held Shares + Helper Note */}
                  <div className="text-[11px] text-slate-500 leading-relaxed">
                    {view.paperHeldShares > 0 && (
                      <span className="font-semibold text-slate-700 ml-1.5">
                        دارایی فعلی پیپر: {fmtNum(view.paperHeldShares)} سهم ·
                      </span>
                    )}
                    <span>{view.helperNoteFa}</span>
                  </div>
                </div>

                {/* Action Footer — Hides bought button cleanly! */}
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                  {view.canExecuteNow ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        data-testid={`paper-quick-exec-${signal.symbol}`}
                        onClick={() => handleQuickClick(signal, view)}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-white transition-colors disabled:opacity-50 ${
                          isBuy
                            ? 'bg-emerald-700 hover:bg-emerald-800'
                            : 'bg-rose-700 hover:bg-rose-800'
                        }`}
                      >
                        <Zap className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isBuy
                            ? `خرید سریع پله ${view.nextTrancheNumber} (${fmtTomanCompact(
                                view.nextActionToman
                              )})`
                            : `فروش سریع (${fmtNum(view.nextActionShares)} سهم)`}
                        </span>
                      </button>

                      <button
                        type="button"
                        data-testid={`paper-load-form-${signal.symbol}`}
                        onClick={() => onLoadSignalToForm({ signal, view })}
                        title="بارگذاری در فرم سفارش برای ویرایش قیمت یا ثبت سفارش محدود"
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-[11px] font-semibold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>فرم</span>
                      </button>
                    </>
                  ) : view.canManualReset ? (
                    <button
                      type="button"
                      data-testid={`paper-reset-cycle-${signal.symbol}`}
                      onClick={() => onResetSymbolCycle(signal.symbol)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        {view.cycleStatus === 'POST_FULL_EXIT_COOLDOWN'
                          ? 'بازگشایی دستی چرخه از پله ۱'
                          : 'ریست قفل فروش و شروع مجدد از پله ۱'}
                      </span>
                    </button>
                  ) : (
                    <div
                      data-testid={`paper-signal-completed-${signal.symbol}`}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>
                        {view.cycleStatus === 'ALL_3_COMPLETED'
                          ? 'تکمیل هر ۳ پله — دکمه خرید بسته شد'
                          : view.isAlreadyExecuted
                            ? 'اجرا و ثبت شد ✓'
                            : 'در انتظار نقدینگی یا موجودی سهم'}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
