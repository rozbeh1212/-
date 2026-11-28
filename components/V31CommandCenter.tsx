'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Database,
  Download,
  Filter,
  Lock,
  RefreshCw,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  computeV313Gates,
  evaluateBankerV31Signals,
  PrecomputedMarket,
  runV31Backtest,
  runV31BlindOosValidation,
  V31SignalRecord,
} from '@/lib/quant/backtestEngine';
import { DEFAULT_GOLD_PRICE_TOMAN, getTehranMarketStatus } from '@/lib/quant/persianFormat';
import { recordPmsTrade } from '@/lib/quant/pmsEngine';
import { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import {
  BacktestResult,
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_V31_CHECKBOXES,
  FeatureFlags,
  V31Checkboxes,
  VaultState,
} from '@/lib/quant/types';

export interface V31CommandCenterProps {
  ctx: PrecomputedMarket;
  vault: VaultState;
  practiceMode: boolean;
  liveQuotes: TsetmcTickerQuote[];
  activeCheckboxes: V31Checkboxes;
  onChangeCheckboxes: (next: V31Checkboxes) => void;
  onRerunWithCheckboxes: (next: V31Checkboxes) => void;
  backtestResult: BacktestResult;
  onUpdateVault: (next: VaultState, pushUndo?: boolean) => void;
  onNotifyAction: (messageFa: string) => void;
  onGoToDataTab: () => void;
  onGoToScenariosTab: () => void;
}

type SignalFilterMode = 'ALL' | 'ENTRIES' | 'EXITS' | 'LEVERAGED';

interface QuickTradeModalState {
  side: 'BUY' | 'SELL';
  symbol: string;
  tranche: number;
  priceToman: number;
  amountToman: number;
  shares: number;
  noteFa: string;
}

function fmtTomanShort(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toLocaleString('en-US', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} M`;
  }
  return `${sign}${Math.round(abs).toLocaleString('en-US')} T`;
}

function fmtSignedPct(val: number, decimals = 1): string {
  if (!Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}%`;
}

function thermometerBarColor(t: number): string {
  if (t <= 32) return 'bg-emerald-600';
  if (t >= 76) return 'bg-rose-600';
  return 'bg-amber-500';
}

function alarmToneClass(tone: 'positive' | 'warning' | 'danger' | 'info'): string {
  switch (tone) {
    case 'positive':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'danger':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'warning':
      return 'bg-amber-50 text-amber-900 border-amber-200';
    default:
      return 'bg-sky-50 text-sky-800 border-sky-200';
  }
}

export default function V31CommandCenter({
  ctx,
  vault,
  practiceMode,
  liveQuotes,
  activeCheckboxes,
  onChangeCheckboxes,
  onRerunWithCheckboxes,
  backtestResult,
  onUpdateVault,
  onNotifyAction,
  onGoToDataTab,
  onGoToScenariosTab,
}: V31CommandCenterProps) {
  const [filterMode, setFilterMode] = useState<SignalFilterMode>('ALL');
  const [oosExpanded, setOosExpanded] = useState<boolean>(true);
  const [gatesExpanded, setGatesExpanded] = useState<boolean>(true);
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);
  const [tradeModal, setTradeModal] = useState<QuickTradeModalState | null>(null);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [rerunCounter, setRerunCounter] = useState<number>(0);
  const oosSectionRef = useRef<HTMLElement | null>(null);

  const lastIdx = Math.max(0, ctx.calendar.length - 1);

  // Single Source of Truth Live Signal Evaluation at `dateIdx = lastAvailableIdx`
  const liveEval = useMemo(() => {
    return evaluateBankerV31Signals(ctx, lastIdx, activeCheckboxes, {
      vault,
      liveQuotes,
    });
  }, [ctx, lastIdx, activeCheckboxes, vault, liveQuotes]);

  // Concrete T+1 actionable orders for the 10-minute after-market execution card
  const tomorrowActionOrders = useMemo(() => {
    if (liveEval.blocked) return [];
    return liveEval.signals.filter((s) => {
      const isAction =
        s.actionType === 'BUY_TRANCHE' ||
        s.actionType === 'SNIPER_BUY' ||
        s.actionType === 'SELL_TRANCHE' ||
        s.actionType === 'SNIPER_BUBBLE_EXIT' ||
        s.actionType === 'TRIM_BUBBLE';
      return isAction && (s.enabledByCheckbox || s.heldShares > 0);
    });
  }, [liveEval]);

  // Synchronous V31.3 Core + 5% Stress + Blind OOS 1404-1405 strictly reflecting current checkboxes
  const auditBundle = useMemo(() => {
    if (ctx.blockedReason || ctx.calendar.length < 10 || !ctx.goldBenchmarkSymbol) {
      return null;
    }
    const baseFlags: FeatureFlags = {
      ...DEFAULT_FEATURE_FLAGS,
      USE_V31_MECHANICAL_ENGINE: true,
      USE_V30_ZONE_THERMOMETER: false,
      USE_V28_1_HYBRID_KISS: false,
      USE_RELATIVE_GOLD_ROTATION: false,
      KISS_CORE_ONLY: false,
      PARAM_SENSITIVITY_10PCT: true,
      v31Checkboxes: activeCheckboxes,
    };
    const core =
      backtestResult &&
      !backtestResult.blocked &&
      backtestResult.v31Audit &&
      rerunCounter === 0
        ? backtestResult
        : runV31Backtest(ctx, baseFlags, { checkboxes: activeCheckboxes });
    const stress5 = runV31Backtest(
      ctx,
      {
        ...baseFlags,
        STRESS_BRUTAL_5PCT_RT: true,
        PARAM_SENSITIVITY_10PCT: false,
      },
      { checkboxes: activeCheckboxes, skipSensitivity: true, skipBlindOos: true, skipV313GateProbes: true }
    );
    const oos =
      core.v31Audit?.oosValidation ??
      runV31BlindOosValidation(ctx, activeCheckboxes);

    // Resolve live V31.3 5-gate evaluation, enriching with local stress5/sensitivity when needed
    const existingGates = core.v31Audit?.v313Gates;
    const computedGates = computeV313Gates(core, {
      stress5Result: stress5,
      sensitivity: core.sensitivity,
    });
    const gates = existingGates
      ? {
          ...computedGates,
          gate3AblationDistinct:
            existingGates.details.distinctAblationEquities > computedGates.details.distinctAblationEquities
              ? existingGates.gate3AblationDistinct
              : computedGates.gate3AblationDistinct,
          details: {
            ...computedGates.details,
            distinctAblationEquities: Math.max(
              existingGates.details.distinctAblationEquities,
              computedGates.details.distinctAblationEquities
            ),
          },
        }
      : computedGates;
    const finalPassedCount = [
      gates.gate1BenchmarkIntegrity,
      gates.gate2BucketsUnfrozen,
      gates.gate3AblationDistinct,
      gates.gate4RealisticRealCagr,
      gates.gate5SensitivityStable,
    ].filter(Boolean).length;

    return {
      core,
      stress5,
      oos,
      v313Gates: {
        ...gates,
        passedCount: finalPassedCount,
      },
    };
  }, [ctx, activeCheckboxes, backtestResult, rerunCounter]);

  const handleCopyTomorrowOrders = async () => {
    const header = `📋 چک‌لیست اجرای ۱۰ دقیقه‌ای فردا T+1 — بنکدار آنلاین V31.3 (${liveEval.jDate})`;
    const body =
      tomorrowActionOrders.length === 0
        ? '✅ امروز هیچ اقدام معاملاتی لازم نیست — حفظ ترکیب فعلی و استراحت'
        : tomorrowActionOrders
            .map((sig, idx) => {
              const sideLabel =
                sig.actionType === 'BUY_TRANCHE' || sig.actionType === 'SNIPER_BUY'
                  ? 'خرید'
                  : 'فروش';
              const amountText =
                sig.recommendedToman > 0
                  ? `${Math.round(sig.recommendedToman).toLocaleString('en-US')} تومان (${fmtTomanShort(sig.recommendedToman)})`
                  : `${sig.recommendedPctOfTarget}% هدف`;
              const warnText =
                sig.queueStatus !== 'NORMAL' || sig.eodPumpTrap
                  ? `⚠️ ${sig.queueLabelFa}`
                  : sig.majmaStatus !== 'CLEAR'
                  ? `🔒 ${sig.majmaLabelFa}`
                  : 'عادی';
              return `${idx + 1}. ${sig.symbol} (${sig.bucketLabelFa}) | ${sideLabel}: ${sig.commandFa} | مبلغ: ${amountText} | اطمینان: ${sig.confidencePct.toFixed(0)}% | هشدار: ${warnText}`;
            })
            .join('\n');
    const summaryText = `${header}\n${body}`;

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summaryText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = summaryText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedSummary(true);
      onNotifyAction('خلاصه دستورات معاملاتی فردا (T+1) در حافظه کپی شد.');
      window.setTimeout(() => setCopiedSummary(false), 2500);
    } catch {
      onNotifyAction('کپی خودکار توسط مرورگر مسدود شد؛ متن را به صورت دستی انتخاب کنید.');
    }
  };

  const filteredSignals = useMemo(() => {
    const all = liveEval.signals;
    if (filterMode === 'ENTRIES') {
      return all.filter(
        (s) => s.actionType === 'BUY_TRANCHE' || s.actionType === 'SNIPER_BUY'
      );
    }
    if (filterMode === 'EXITS') {
      return all.filter(
        (s) =>
          s.actionType === 'SELL_TRANCHE' ||
          s.actionType === 'SNIPER_BUBBLE_EXIT' ||
          s.actionType === 'TRIM_BUBBLE'
      );
    }
    if (filterMode === 'LEVERAGED') {
      return all.filter((s) => s.bucket === 'LEVERAGED_SNIPER');
    }
    return all;
  }, [liveEval.signals, filterMode]);

  const toggleCheckbox = (key: keyof V31Checkboxes) => {
    const next: V31Checkboxes = {
      ...activeCheckboxes,
      [key]: !activeCheckboxes[key],
    };
    onChangeCheckboxes(next);
  };

  const handleRerunClick = () => {
    setRerunCounter((c) => c + 1);
    onRerunWithCheckboxes(activeCheckboxes);
    onNotifyAction('بکتست V31 و رادار سیگنال‌ها با ترکیب تیک‌های فعلی بروزرسانی شد.');
  };

  const openQuickModal = (side: 'BUY' | 'SELL', rec?: V31SignalRecord) => {
    setTradeError(null);
    const candidate =
      rec ??
      (side === 'BUY'
        ? liveEval.entrySignals[0] ?? liveEval.signals[0]
        : liveEval.exitSignals[0] ??
          liveEval.signals.find((s) => s.heldShares > 0) ??
          liveEval.signals[0]);

    const symbol = candidate?.symbol ?? (Object.keys(vault.positions)[0] || 'عیار');
    const priceToman = Math.max(
      1,
      Math.round(candidate?.priceToman ?? DEFAULT_GOLD_PRICE_TOMAN)
    );
    const heldPos = vault.positions[symbol];
    const defaultShares =
      side === 'SELL'
        ? Math.max(1, Math.round((heldPos?.shares ?? 1000) * 0.5))
        : Math.max(
            1,
            Math.floor(
              (candidate?.recommendedToman && candidate.recommendedToman > 0
                ? candidate.recommendedToman
                : practiceMode
                ? 5_000_000
                : 3_000_000_000) / priceToman
            )
          );

    setTradeModal({
      side,
      symbol,
      tranche:
        side === 'BUY'
          ? Math.max(1, Math.min(2, (candidate?.heldTranches ?? 0) + 1))
          : 1,
      priceToman,
      amountToman: defaultShares * priceToman,
      shares: defaultShares,
      noteFa:
        side === 'BUY'
          ? `ثبت ورود پله‌ای V31.3 (${candidate?.tranche1BoostApplied ? 'پله ۱ تقویت‌شده ۶۰٪' : 'پله ۵۰٪ با فاصله ۵ روز کاری'})`
          : 'خروج پله‌ای V31.3 و انتقال وجه به اتاق انتظار اخزا',
    });
  };

  const handleCommitModalTrade = () => {
    if (!tradeModal) return;
    if (!tradeModal.symbol.trim() || tradeModal.shares <= 0 || tradeModal.priceToman <= 0) {
      setTradeError('نام نماد، تعداد سهم و قیمت معتبر وارد کنید.');
      return;
    }

    const clock = getTehranMarketStatus(new Date());
    const goldSym = ctx.goldBenchmarkSymbol ?? 'عیار';
    const goldBars = ctx.datasets[goldSym] ?? ctx.datasets['عیار'] ?? ctx.datasets['کهربا'];
    const liveGoldPrice =
      goldBars && goldBars.length > 0 && goldBars[goldBars.length - 1].adjFinal > 0
        ? goldBars[goldBars.length - 1].adjFinal
        : DEFAULT_GOLD_PRICE_TOMAN;

    const res = recordPmsTrade(vault, {
      symbol: tradeModal.symbol.trim(),
      side: tradeModal.side,
      shares: Math.round(tradeModal.shares),
      price: tradeModal.priceToman,
      date: clock.tehranIsoDate,
      jDate: clock.tehranJDate,
      safeSkimEnabled: true,
      currentBarIdx: lastIdx,
      twoStepSettlement: true,
      executionSource: 'MANUAL_REAL_PRICE',
      strategyId: 'v31_core',
      allowGoldParkDraw: tradeModal.side === 'BUY',
      goldRefPrice: liveGoldPrice,
    });

    if (res.error) {
      setTradeError(res.error);
      return;
    }

    onUpdateVault(res.vault, true);
    const sideFa = tradeModal.side === 'BUY' ? 'ورود پله‌ای' : 'خروج پله‌ای';
    onNotifyAction(
      `${sideFa} ${Math.round(tradeModal.shares).toLocaleString('en-US')} واحد «${tradeModal.symbol}» در دفتر حساب V31 ثبت شد.`
    );
    setTradeModal(null);
  };

  const handleFocusOos = () => {
    setOosExpanded(true);
    window.setTimeout(() => {
      oosSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleDownloadAuditJson = () => {
    if (!auditBundle?.core.v31Audit) return;
    const va = auditBundle.core.v31Audit;
    const payload = {
      engine: 'Banker Online V31.3 Round & Locked',
      engineVersion: va.engineVersion ?? 'V31.3_ROUND_LOCKED',
      onlyRealUploadedData: true,
      date: liveEval.date || null,
      jDate: liveEval.jDate,
      activeCheckboxes,
      v313Gates: auditBundle.v313Gates,
      campaignMetrics: {
        medianCampaignHoldDays: va.medianCampaignHoldDays,
        annualizedCampaignReturnPct: va.annualizedCampaignReturnPct,
        totalClosedCampaigns: va.totalClosedCampaigns,
        leveragedBucketStandalonePnlToman: va.leveragedBucketStandalonePnlToman,
        leveragedTimeStopExitsCount: va.leveragedTimeStopExitsCount,
        dustOrdersEliminatedCount: va.dustOrdersEliminatedCount,
        duplicateSpilloverPreventedCount: va.duplicateSpilloverPreventedCount,
        smartStockFallbackTradesCount: va.smartStockFallbackTradesCount,
      },
      fullPeriodSummary: {
        cagrPct: auditBundle.core.cagrPct,
        realCagrPct: auditBundle.core.realCagrPct,
        stress5CagrPct: auditBundle.stress5.cagrPct,
        maxDdPct: auditBundle.core.maxDdPct,
        trueAkhzaSharpeRatio: va.trueAkhzaSharpeRatio,
        passive6634CagrPct: va.passive6634CagrPct,
        goldCagrPct: auditBundle.core.goldCagrPct,
      },
      blindOos14041405VsPassive6634: auditBundle.oos,
      v31Audit: {
        ...va,
        v313Gates: auditBundle.v313Gates,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'banker_online_v31_3_round_locked_audit.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotifyAction('فایل JSON ممیزی کامل بنکدار آنلاین V31.3 دانلود شد.');
  };

  const activeCheckboxCount = Object.values(activeCheckboxes).filter(Boolean).length;

  return (
    <div className="space-y-5" data-testid="v31-command-center">
      {/* 1. Header Strip + 6 Operational Action Buttons */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-teal-800">موتور واحد بنکدار آنلاین V31.3 (اعداد رُند و قفل‌شده)</span>
              <span>·</span>
              <span>هم‌ارزی ۱۰۰٪ بکتست و سیگنال زنده (T+1 بدون خرده‌فروش و بدون تکرار ADTV)</span>
              <span>·</span>
              {liveEval.jDate !== '—' ? (
                <span className="font-mono tabular-nums" dir="ltr">
                  {liveEval.jDate}
                </span>
              ) : (
                <span>در انتظار فایل واقعی</span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              مرکز فرمان V31.3 — هسته طلای شمش ۳۵٪ با کف سخت ۲۵٪، چرخش بخشی، اهرمی ۱۰٪ و ۵ آلارم مکانیکی
            </h1>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">تیک‌های فعال:</span>
            <span className="font-mono tabular-nums font-bold text-teal-800" dir="ltr">
              {activeCheckboxCount} / 10
            </span>
            <button
              type="button"
              onClick={() => onChangeCheckboxes({ ...DEFAULT_V31_CHECKBOXES })}
              className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors"
            >
              بازنشانی پیش‌فرض V31.3
            </button>
          </div>
        </div>

        {/* 6 Mandatory Clickable Persian Operational Buttons */}
        <div
          aria-label="دکمه‌های عملیاتی بنکدار آنلاین V31"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
        >
          <button
            type="button"
            data-testid="v31-btn-rerun"
            onClick={handleRerunClick}
            className="px-3.5 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span>اجرای مجدد بکتست و بروزرسانی سیگنال‌ها با تیک‌های فعلی</span>
          </button>

          <button
            type="button"
            data-testid="v31-btn-filter-entry"
            onClick={() => setFilterMode((m) => (m === 'ENTRIES' ? 'ALL' : 'ENTRIES'))}
            aria-pressed={filterMode === 'ENTRIES'}
            className={`px-3.5 py-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 transition-colors ${
              filterMode === 'ENTRIES'
                ? 'bg-emerald-700 border-emerald-700 text-white'
                : 'bg-emerald-50/70 border-emerald-200 text-emerald-900 hover:bg-emerald-100/70'
            }`}
          >
            <ArrowDownLeft className="w-3.5 h-3.5 shrink-0" />
            <span>
              فیلتر سیگنال‌های ورود فردا T+1 ({liveEval.entrySignals.length} مورد)
            </span>
          </button>

          <button
            type="button"
            data-testid="v31-btn-filter-exit"
            onClick={() => setFilterMode((m) => (m === 'EXITS' ? 'ALL' : 'EXITS'))}
            aria-pressed={filterMode === 'EXITS'}
            className={`px-3.5 py-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 transition-colors ${
              filterMode === 'EXITS'
                ? 'bg-rose-700 border-rose-700 text-white'
                : 'bg-rose-50/70 border-rose-200 text-rose-900 hover:bg-rose-100/70'
            }`}
          >
            <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
            <span>
              فیلتر سیگنال‌های خروج و سیو سود حباب ({liveEval.exitSignals.length} مورد)
            </span>
          </button>

          <button
            type="button"
            data-testid="v31-btn-log-buy"
            onClick={() => openQuickModal('BUY')}
            className="px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <TrendingUp className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>ثبت ورود پله ۱ / ۲ (شروع تایمر ۵ روزه)</span>
          </button>

          <button
            type="button"
            data-testid="v31-btn-log-sell"
            onClick={() => openQuickModal('SELL')}
            className="px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <ArrowUpRight className="w-3.5 h-3.5 text-rose-700 shrink-0" />
            <span>ثبت خروج پله‌ای و انتقال به اتاق انتظار اخزا</span>
          </button>

          <button
            type="button"
            data-testid="v31-btn-oos-toggle"
            onClick={handleFocusOos}
            className="px-3.5 py-2.5 rounded-lg border border-slate-300 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <Shield className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>نمایش آزمون کور ۱۴۰۴–۱۴۰۵ و استرس‌تست ۵٪</span>
          </button>
        </div>
      </section>

      {/* 1.5 Ten-Minute After-Market Execution Summary Card (T+1 Action Checklist) */}
      <section
        aria-label="چک‌لیست اجرای ۱۰ دقیقه‌ای فردا T+1"
        data-testid="v31-tomorrow-action-card"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              📋 چک‌لیست اجرای ۱۰ دقیقه‌ای فردا T+1
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>خروجی مستقیم evaluateBankerV31Signals برای آخرین روز واقعی بازار</span>
              <span>·</span>
              <span className="font-mono tabular-nums text-slate-700" dir="ltr">
                {liveEval.jDate}
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums font-semibold text-teal-800">
                {tomorrowActionOrders.length.toLocaleString('fa-IR')} دستور فعال
              </span>
            </div>
          </div>

          <button
            type="button"
            data-testid="v31-btn-copy-tomorrow-summary"
            onClick={handleCopyTomorrowOrders}
            disabled={liveEval.blocked}
            className="px-3.5 py-2 rounded-lg border border-teal-200 bg-teal-50/80 hover:bg-teal-100 disabled:opacity-50 text-teal-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            {copiedSummary ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>کپی شد</span>
              </>
            ) : (
              <span>📋 کپی خلاصه دستورات فردا</span>
            )}
          </button>
        </div>

        <div className="p-5">
          {liveEval.blocked ? (
            <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
              پس از بارگذاری فایل‌های واقعی بازار، چک‌لیست دستورات دقیق فردا (T+1) به‌صورت خودکار اینجا آماده می‌شود.
            </div>
          ) : tomorrowActionOrders.length === 0 ? (
            <div
              data-testid="v31-calm-no-action-banner"
              className="flex items-center justify-between gap-3 px-4 py-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs sm:text-sm font-semibold"
            >
              <span>✅ امروز هیچ اقدام معاملاتی لازم نیست — حفظ ترکیب فعلی و استراحت</span>
              <span className="text-[11px] font-normal text-emerald-800 whitespace-nowrap shrink-0">
                انضباط بدون معامله اضافی
              </span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">نماد و باکت</th>
                    <th className="py-2.5 px-3 font-semibold">دستور خرید/فروش پله‌ای</th>
                    <th className="py-2.5 px-3 font-semibold">مبلغ دقیق به تومان</th>
                    <th className="py-2.5 px-3 font-semibold text-center">درجه اطمینان (٪)</th>
                    <th className="py-2.5 px-3 font-semibold">هشدار صف / تله آخر وقت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tomorrowActionOrders.map((sig) => {
                    const isBuy =
                      sig.actionType === 'BUY_TRANCHE' || sig.actionType === 'SNIPER_BUY';
                    const hasQueueOrTrapWarn =
                      sig.queueStatus !== 'NORMAL' ||
                      sig.eodPumpTrap ||
                      sig.majmaStatus !== 'CLEAR';
                    return (
                      <tr key={sig.symbol} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900">{sig.symbol}</div>
                          <div className="text-[11px] text-slate-500">{sig.bucketLabelFa}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div
                            className={`font-bold ${
                              isBuy ? 'text-emerald-800' : 'text-rose-800'
                            }`}
                          >
                            {sig.commandFa}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isBuy ? 'ورود پله‌ای' : 'خروج پله‌ای'} ·{' '}
                            <span className="font-mono tabular-nums" dir="ltr">
                              {sig.recommendedPctOfTarget}%
                            </span>{' '}
                            هدف
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div
                            className="font-mono tabular-nums font-bold text-slate-900"
                            dir="ltr"
                          >
                            {sig.recommendedToman > 0
                              ? `${Math.round(sig.recommendedToman).toLocaleString('en-US')} T`
                              : 'بر اساس وزن هدف'}
                          </div>
                          {sig.recommendedToman > 0 && (
                            <div
                              className="text-[11px] font-mono tabular-nums text-slate-500"
                              dir="ltr"
                            >
                              {fmtTomanShort(sig.recommendedToman)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`font-mono tabular-nums font-bold ${
                              sig.confidencePct >= 80
                                ? 'text-emerald-700'
                                : sig.confidencePct >= 60
                                ? 'text-teal-800'
                                : 'text-slate-700'
                            }`}
                            dir="ltr"
                          >
                            {sig.confidencePct.toFixed(0)}%
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          {hasQueueOrTrapWarn ? (
                            <div className="text-rose-800 font-semibold space-y-0.5">
                              {sig.queueStatus !== 'NORMAL' && <div>{sig.queueLabelFa}</div>}
                              {sig.eodPumpTrap && <div>تله پامپ آخر وقت (تاخیر T+2)</div>}
                              {sig.majmaStatus !== 'CLEAR' && (
                                <div className="text-amber-800">{sig.majmaLabelFa}</div>
                              )}
                            </div>
                          ) : (
                            <span className="text-emerald-800">
                              عادی · بدون قفل صف و تله آخر وقت
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 1.75 Granular Persian 5-Gate Evaluation Card (ارزیابی واقع‌بینانه V31.3) */}
      <section
        aria-label="ارزیابی واقع‌بینانه V31.3"
        data-testid="v313-gates-card"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                ارزیابی واقع‌بینانه V31.3
              </h2>
              {auditBundle && (
                <span
                  data-testid="v313-gates-score"
                  className={`text-xs font-bold font-mono tabular-nums ${
                    auditBundle.v313Gates.passedCount === auditBundle.v313Gates.totalGates
                      ? 'text-emerald-700'
                      : auditBundle.v313Gates.passedCount >= 3
                      ? 'text-amber-700'
                      : 'text-rose-700'
                  }`}
                >
                  · {auditBundle.v313Gates.passedCount} از {auditBundle.v313Gates.totalGates} گیت قبول
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              ممیزی ۵ گیت سخت‌گیرانه اعداد رُند و ضدبرازش (سلامت بنچمارک، رفع کمای باکت‌ها، اثر تیک‌ها، بازده واقعی بالای تورم و پایداری ±۱۰٪)
            </p>
          </div>

          <button
            type="button"
            data-testid="v313-gates-toggle"
            onClick={() => setGatesExpanded((v) => !v)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <span>{gatesExpanded ? 'جمع‌کردن ۵ گیت' : 'نمایش جزئیات ۵ گیت'}</span>
            {gatesExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {gatesExpanded && (
          <div className="divide-y divide-slate-100 text-xs">
            {!auditBundle ? (
              <div className="p-5 text-slate-500">
                برای نمایش وضعیت ۵ گیت ارزیابی واقع‌بینانه V31.3، ابتدا فایل‌های واقعی بازار را بارگذاری کنید.
              </div>
            ) : (
              (() => {
                const g = auditBundle.v313Gates;
                const d = g.details;
                const gateRows: Array<{
                  id: string;
                  title: string;
                  metricLine: string;
                  condition: string;
                  passed: boolean;
                }> = [
                  {
                    id: 'gate1',
                    title: 'گیت ۱ — سلامت بنچمارک طلا و سبد تنبل',
                    metricLine: `CAGR طلا: ${d.goldCagrPct.toFixed(1)}% · سبد تنبل ۶۶/۳۴: ${d.passive6634CagrPct.toFixed(1)}%`,
                    condition: 'شرط: هر دو > ۴۵٪',
                    passed: g.gate1BenchmarkIntegrity,
                  },
                  {
                    id: 'gate2',
                    title: 'گیت ۲ — رفع کمای معاملاتی باکت‌ها',
                    metricLine: `صندوق بخشی: ${d.sectorEtfTrades} معامله · پشتیبان تک‌سهم: ${d.stockFallbackTrades} معامله · باکت اهرمی: ${d.leveragedTrades} معامله · سفارش زیر ۱۰۰ میلیون: ${d.dustOrdersCount}`,
                    condition: 'شرط: > ۰ در باکت‌ها و ۰ سفارش خرد',
                    passed: g.gate2BucketsUnfrozen,
                  },
                  {
                    id: 'gate3',
                    title: 'گیت ۳ — اثر واقعی تیک‌های کنترلی',
                    metricLine: `تعداد سرمایه نهایی متمایز در سناریوهای حذفی (بدون اهرمی، بدون تک‌سهم، بدون آلارم): ${d.distinctAblationEquities} نتیجه متفاوت`,
                    condition: 'شرط: اثر غیرصفر تیک‌های حذفی',
                    passed: g.gate3AblationDistinct,
                  },
                  {
                    id: 'gate4',
                    title: 'گیت ۴ — بازه واقع‌بینانه بالای تورم',
                    metricLine: `Real CAGR پایه: ${fmtSignedPct(d.realCagrPct)} · CAGR استرس ۵٪: ${
                      d.stress5CagrPct !== null ? fmtSignedPct(d.stress5CagrPct) : '—'
                    } · سبد تنبل ۶۶/۳۴: ${d.passive6634CagrPct.toFixed(1)}%`,
                    condition: 'مقایسه با هدف +۱۰٪ تا +۱۵٪ بالای تورم و حفظ برتری در استرس ۵٪',
                    passed: g.gate4RealisticRealCagr,
                  },
                  {
                    id: 'gate5',
                    title: 'گیت ۵ — پایداری ضدبرازش ±۱۰٪',
                    metricLine: `دامنه تغییر CAGR در جدول حساسیت ±۱۰٪: ${
                      d.sensitivitySpreadPct !== null
                        ? `${d.sensitivitySpreadPct.toFixed(2)}%`
                        : 'محاسبه نشده'
                    }`,
                    condition: 'شرط: اختلاف ≤ ۴٪',
                    passed: g.gate5SensitivityStable,
                  },
                ];

                return gateRows.map((row) => (
                  <div
                    key={row.id}
                    data-testid={`v313-${row.id}`}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/60"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold text-slate-900">{row.title}</div>
                      <div className="text-slate-700 font-mono tabular-nums text-[11px] sm:text-xs">
                        {row.metricLine}
                      </div>
                      <div className="text-[11px] text-slate-500">{row.condition}</div>
                    </div>

                    <div
                      className={`px-2.5 py-1 rounded-md border text-xs font-bold whitespace-nowrap shrink-0 ${
                        row.passed
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {row.passed ? '✅ قبول' : '❌ رد'}
                    </div>
                  </div>
                ));
              })()
            )}
          </div>
        )}
      </section>

      {/* 2. Interactive Persian Checkbox Control Matrix (10 Checkboxes in 3 Clean Columns) */}
      <section
        aria-label="پنل تیک‌های کنترلی V31.3"
        data-testid="v31-checkbox-matrix"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">
              پنل تیک‌های کنترلی دارایی‌ها و آلارم‌های مکانیکی V31.3 (قواعد رُند قفل‌شده)
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            تغییر هر تیک همزمان روی بکتست تاریخی و سیگنال‌های زنده امروز اعمال می‌شود
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 text-xs">
          {/* Group A: Active Asset Clusters */}
          <div className="space-y-2.5">
            <div className="font-bold text-slate-800 pb-1 border-b border-slate-100">
              گروه الف — خوشه‌های دارایی مجاز
            </div>
            <label
              title="هسته طلای شمش ۳۵٪ با کف سخت ۲۵٪ (حداکثر ۱ اصلاح ۲۰٪ در هر ۶۰ جلسه فقط در حباب ≥ +۱۰٪؛ بازتکمیل خودکار در دماسنج ≤ ۵۰ و حباب ≤ +۵٪) + لایه تاکتیکی جداگانه (ورود ≤ ۴۰ و حباب ≤ +۵٪، خروج ۲پله‌ای ≥ ۸۰)"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-bullion-gold"
                checked={activeCheckboxes.enableCoreBullionGold}
                onChange={() => toggleCheckbox('enableCoreBullionGold')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">هسته طلای شمش ۳۵٪ با کف سخت ۲۵٪</strong> (عیار، کهربا — لایه هسته جدا از تاکتیکی · ورود تاکتیکی ≤ ۴۰ و حباب ≤ +۵٪ · خروج ≥ ۸۰)
              </span>
            </label>

            <label
              title="صندوق‌های بخشی ورود ≤ ۳۵/۲۵ و خروج ≥ ۷۵ (پله ۱: ۵۰٪ یا ۶۰٪ در اطمینان ≥ ۸۰٪، پله ۲ پس از ۵ جلسه؛ خروج ۲مرحله‌ای ۵۰٪/۱۰۰٪ از اوج اولیه؛ بدون مسدودسازی سخت BPR)"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-sector-etfs"
                checked={activeCheckboxes.enableSectorEtfs}
                onChange={() => toggleCheckbox('enableSectorEtfs')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">صندوق‌های بخشی ورود ≤ ۳۵/۲۵ و خروج ≥ ۷۵</strong> (پالایش، پتروآگاه، استیل، متال، فلزفارابی، آذرین — ۲پله‌ای + سرریز ADTV 10%)
              </span>
            </label>

            <label
              title="زعفران فصلی مهر تا بهمن ≤ ۴۰ / ≥ ۷۰ (سقف ۵٪؛ خرید ۲پله‌ای ۵۰/۵۰ فقط در ماه‌های ۷ تا ۱۱ شمسی با دماسنج ≤ ۴۰ و خروج ۲مرحله‌ای ۵۰٪/۱۰۰٪ در ≥ ۷۰)"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-saffron"
                checked={activeCheckboxes.enableSaffronEtf}
                onChange={() => toggleCheckbox('enableSaffronEtf')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">زعفران فصلی مهر تا بهمن ≤ ۴۰ / ≥ ۷۰</strong> (نهال / سافرون — سقف ۵٪، خرید ۲پله‌ای ۵۰/۵۰ فقط مهر تا بهمن)
              </span>
            </label>

            <label
              title="باکت اهرمی ۱۰٪ + حد زمان ۳۰ روز کاری (ورود در دماسنج ≤ ۳۰ و BPR لاپلاس ≥ ۱.۰ + رژیم دلاری یا دماسنج ≤ ۲۰؛ خروج ۵۰٪ در ≥ ۷۵ و ۱۰۰٪ در ≥ ۸۰، استاپ سخت ۱۰٪ یا حد زمان ۳۰ روز کاری در سود < +۱۰٪)"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-leveraged-sniper"
                checked={activeCheckboxes.enableLeveragedSniper}
                onChange={() => toggleCheckbox('enableLeveragedSniper')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">باکت اهرمی ۱۰٪ + حد زمان ۳۰ روز کاری</strong> (اهرم، شتاب، موج، توان، جهش، بیدار — دماسنج ≤ ۳۰، BPR لاپلاس ≥ ۱.۰، استاپ ۱۰٪)
              </span>
            </label>

            <label
              title="پشتیبان هوشمند تک‌سهم‌ها (فعال پیش‌فرض: در نبود صندوق بخشی در خوشه یا پر شدن سقف ADTV 10%، ۲ لیدر پرنقدشونده خوشه مانند فملی/فولاد و شپنا/شبندر/نوری با قفل ۵ روز پیش و ۴ روز پس از مجمع فعال می‌شوند)"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-single-stocks"
                checked={activeCheckboxes.enableIndividualStocks}
                onChange={() => toggleCheckbox('enableIndividualStocks')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">پشتیبان هوشمند تک‌سهم‌ها</strong> (فعال در نبود صندوق بخشی یا سرریز ADTV 10% — با قفل ۵ روز پیش / ۴ روز پس از مجمع)
              </span>
            </label>
          </div>

          {/* Group B: 5 Non-Blocking Mechanical Alarms */}
          <div className="space-y-2.5">
            <div className="font-bold text-slate-800 pb-1 border-b border-slate-100">
              گروه ب — ۵ آلارم مکانیکی غیرمسدودکننده (تقویت پله ۱: ۵۰٪→۶۰٪)
            </div>
            <label
              title="تقویت‌کننده غیرمسدودکننده: تخفیف NAV برای صندوق‌های بخشی و اهرمی بدون مسدودسازی ورود"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-nav-alarm"
                checked={activeCheckboxes.enableNavDiscountAlarm}
                onChange={() => toggleCheckbox('enableNavDiscountAlarm')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">آلارم تخفیف/حباب NAV</strong> (تقویت‌کننده غیرمسدودکننده: افزایش وزن پله ۱ از ۵۰٪ به ۶۰٪ در اطمینان ≥ ۸۰٪)
              </span>
            </label>

            <label
              title="شکاف میان نرخ دلار آزاد و ارز توافقی/نیما بالای ۳۵٪ به‌عنوان آلارم فشار تجدیدارزیابی"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-dual-fx"
                checked={activeCheckboxes.enableDualFxSpreadAlarm}
                onChange={() => toggleCheckbox('enableDualFxSpreadAlarm')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">آلارم شکاف دوگانه ارز ≥ ۳۵٪</strong> (فاصله دلار آزاد و ارز توافقی/نیما برای فشار تجدیدارزیابی)
              </span>
            </label>

            <label
              title="روزهای پایانی فصل‌های تسویه اعتبار کارگزاری‌ها (۲۰ تا ۳۰ خرداد، شهریور، آذر و اسفند)"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-margin-window"
                checked={activeCheckboxes.enableMarginSettlementAlarm}
                onChange={() => toggleCheckbox('enableMarginSettlementAlarm')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">آلارم پنجره تسویه اعتبار فصلی</strong> (۲۰ تا ۳۰ خرداد، شهریور، آذر و اسفند — کف فروش اجباری)
              </span>
            </label>

            <label
              title="قدرت خریدار لاپلاس ۳ روزه [0.2..5.0]، تخلیه فروشنده، پهنای خوشه ≥ ۶۰٪ و مقاومت روز قرمز"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-own-micro"
                checked={activeCheckboxes.enableOwnMicrostructureAlarms}
                onChange={() => toggleCheckbox('enableOwnMicrostructureAlarms')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">آلارم‌های ریزساختار OWN</strong> (لاپلاس BPR [0.2–5.0]، تخلیه فروشنده، پهنای خوشه ≥ ۶۰٪ و مقاومت روز قرمز)
              </span>
            </label>
          </div>

          {/* Group C: Hard Protections + Real-Time Macro */}
          <div className="space-y-3">
            <div className="font-bold text-slate-800 pb-1 border-b border-slate-100">
              گروه ج — حفاظ‌های ایمنی و ترمز دوسطحی -۱۲٪ / -۱۶٪
            </div>
            <label
              title="ترمز دوسطحی -۱۲٪ / -۱۶٪ با TWR مقاوم به برداشت حقوق Safe Skim و بازیابی پله‌ای روی NAV SMA-20 + قفل ۵ روز پیش و ۴ روز پس از مجمع + کف سفارش ۱۰۰ میلیون تومان"
              className="flex items-start gap-2.5 cursor-pointer text-slate-700 hover:text-slate-950"
            >
              <input
                type="checkbox"
                data-testid="v31-chk-guards"
                checked={activeCheckboxes.enableProtectionsAndBrake}
                onChange={() => toggleCheckbox('enableProtectionsAndBrake')}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
              />
              <span>
                <strong className="text-slate-900">ترمز دوسطحی -۱۲٪ / -۱۶٪ و حفاظ‌های V31.3</strong>: خروج ۵ روز پیش / قفل ۴ روز پس از مجمع + ۴ اثرانگشت صف/تله پایانی (T+2) + کف سفارش ۱۰۰ میلیون تومان + بازیابی پله‌ای روی NAV SMA-20
              </span>
            </label>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-[11px] text-slate-600">
              <div className="flex items-center justify-between">
                <span>رژیم لحظه‌ای ماکرو:</span>
                <span className="font-semibold text-slate-900">
                  {liveEval.macro.macroRegimeLabelFa}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>مومنتوم سالانه دلار / اخزا:</span>
                <span className="font-mono tabular-nums text-slate-900" dir="ltr">
                  {fmtSignedPct(liveEval.macro.usdAnnualizedMomPct)} /{' '}
                  {liveEval.macro.akhzaAnnualPct.toFixed(1)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>شکاف دلار آزاد و توافقی:</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    liveEval.macro.dualFxAlarmActive ? 'text-emerald-700' : 'text-slate-800'
                  }`}
                  dir="ltr"
                >
                  {liveEval.macro.dualFxSpreadPct.toFixed(1)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>وضعیت ترمز افت سرمایه:</span>
                <span className="font-semibold text-teal-800">
                  {liveEval.macro.drawdownBrakeLabelFa}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Strict Real-Data Gate Diagnostic Alert (Zero Mock Data) */}
      {liveEval.blocked && (
        <section
          role="alert"
          data-testid="v31-missing-data-alert"
          className="bg-amber-50 border border-amber-300 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3 max-w-2xl">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-amber-950">
                توقف ایمن V31 — دروازه سخت داده واقعی (ONLY_REAL_UPLOADED_DATA = True)
              </h3>
              <p className="text-xs text-amber-900 leading-relaxed">
                {liveEval.blockReasonFa ??
                  'برای محاسبه دقیق سیگنال‌ها، تخفیف NAV و بکتست V31، لطفاً فایل‌های واقعی PRICE_*.csv و OWN_*.csv (شامل حداقل یک صندوق طلا مانند عیار یا کهربا) را بارگذاری کنید.'}
              </p>
              {liveEval.missingSeriesFa.length > 0 && (
                <div className="text-[11px] text-amber-800">
                  سری‌های مفقود: {liveEval.missingSeriesFa.join(' · ')}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToDataTab}
            className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Database className="w-4 h-4" />
            <span>بارگذاری فایل‌های CSV / ZIP یا دریافت از تلگرام</span>
          </button>
        </section>
      )}

      {/* 4. 4-Bucket Capital Architecture Strip */}
      <section
        aria-label="معماری ۴ باکت ایزوله سرمایه V31"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
      >
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="text-xs font-semibold text-slate-600">
            باکت ۱ — هسته طلای شمش (کف سخت ۲۵٪)
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-bold font-mono tabular-nums text-amber-700" dir="ltr">
              {liveEval.macro.coreGoldAnchorPct.toFixed(0)}%
            </span>
            <span className="text-[11px] text-slate-500">عیار / کهربا (هدف ۳۵٪)</span>
          </div>
          <div className="text-[11px] text-slate-600">
            حباب فعلی طلا:{' '}
            <span className="font-mono tabular-nums font-semibold" dir="ltr">
              {fmtSignedPct(liveEval.macro.goldNavBubblePct)}
            </span>{' '}
            (حداکثر ۱ اصلاح ۲۰٪ در ۶۰ جلسه بالای +۱۰٪)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="text-xs font-semibold text-slate-600">
            باکت ۲ — اتاق انتظار اخزا (نقدینگی)
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-bold font-mono tabular-nums text-teal-800" dir="ltr">
              {liveEval.macro.akhzaHubPct.toFixed(0)}%
            </span>
            <span className="text-[11px] text-slate-500">حداقل ۲۰٪ آماده شکار</span>
          </div>
          <div className="text-[11px] text-slate-600">
            نرخ موثر اخزا:{' '}
            <span className="font-mono tabular-nums font-semibold" dir="ltr">
              {liveEval.macro.akhzaAnnualPct.toFixed(1)}%
            </span>{' '}
            · نقد فعلی:{' '}
            <span className="font-mono tabular-nums" dir="ltr">
              {fmtTomanShort(vault.freeCash)}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="text-xs font-semibold text-slate-600">
            باکت ۳ — موتور چرخش تاکتیکی
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 shrink-0" dir="ltr">
              {liveEval.macro.tacticalSectorPct.toFixed(0)}%
            </span>
            <span className="text-[11px] text-slate-500 text-left">بخشی + طلای تاکتیکی + زعفران ۵٪</span>
          </div>
          <div className="text-[11px] text-slate-600">
            بخشی ≤۳۵/۲۵ · خروج ≥۷۵ · تسویه:{' '}
            <span className="font-semibold text-slate-800">
              {liveEval.macro.isMarginSettlementWindow ? 'فعال (کف فصلی)' : 'عادی'}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
          <div className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
            <Crosshair className="w-3.5 h-3.5 text-teal-700" />
            <span>باکت ۴ — اهرمی ۱۰٪ + حد زمان ۳۰ روزه</span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-bold font-mono tabular-nums text-indigo-700" dir="ltr">
              {liveEval.macro.leveragedSniperCapPct.toFixed(0)}%
            </span>
            <span className="text-[11px] text-slate-500">سقف ایزوله ۱۰٪</span>
          </div>
          <div className="text-[11px] text-slate-600">
            ورود: دماسنج ≤ ۳۰ · BPR لاپلاس ≥ ۱.۰ · استاپ سخت ۱۰٪ · حد زمان ۳۰ روز کاری
          </div>
        </div>
      </section>

      {/* 5. Out-of-Sample Blind Validation Card (1404–1405) & Honest Audit Bar */}
      <section
        ref={oosSectionRef}
        data-testid="v31-oos-validation-card"
        aria-label="آزمون کور خارج از نمونه ۱۴۰۴–۱۴۰۵ و نوار ممیزی صادقانه V31.3"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                آزمون کور ۱۴۰۴–۱۴۰۵ و کارت ممیزی کمپین‌های V31.3 (اعداد رُند و قفل‌شده)
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              مقایسه مستقیم V31.3 و استرس ۵٪ در برابر سبد غیرفعال ۶۶/۳۴ طلا-اخزا + میانه نگهداری و بازده سالانه کمپین‌ها (بدون خرده‌فروش)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {auditBundle?.core.v31Audit && (
              <button
                type="button"
                data-testid="v31-btn-export-audit-json"
                onClick={handleDownloadAuditJson}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-teal-200 bg-teal-50/70 text-teal-900 hover:bg-teal-100 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>خروجی JSON ممیزی</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setOosExpanded((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              {oosExpanded ? 'جمع‌کردن جزئیات' : 'بازکردن جزئیات'}
            </button>
            <button
              type="button"
              onClick={onGoToScenariosTab}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800"
            >
              ماتریس کامل سناریوها
            </button>
          </div>
        </div>

        {oosExpanded && (
          <div className="p-5 space-y-4">
            {!auditBundle ? (
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-3">
                <span>
                  آزمون کور خارج از نمونه ۱۴۰۴–۱۴۰۵ و جدول استرس ۵٪ بلافاصله پس از بارگذاری فایل‌های واقعی طلا و صندوق‌های بورس تهران محاسبه می‌شود (داده مصنوعی کاملاً غیرفعال است).
                </span>
                <button
                  type="button"
                  onClick={onGoToDataTab}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
                >
                  آپلود دیتای واقعی
                </button>
              </div>
            ) : (
              <>
                {/* 4 Side-by-Side Blind Out-of-Sample Cards */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-800">
                      نتایج آزمون کور ({auditBundle.oos.windowStartJDate} تا{' '}
                      {auditBundle.oos.windowEndJDate} ·{' '}
                      {auditBundle.oos.tradingDays.toLocaleString('fa-IR')} روز معاملاتی)
                    </span>
                    <span className="text-[11px] text-slate-500">{auditBundle.oos.noteFa}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="border border-teal-200 bg-teal-50/40 rounded-lg p-3.5 space-y-1">
                      <div className="text-xs font-bold text-teal-900">
                        بنکدار آنلاین V31 (آزمون کور)
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span
                          className="text-lg font-bold font-mono tabular-nums text-teal-800"
                          dir="ltr"
                        >
                          {fmtSignedPct(auditBundle.oos.v31CagrPct)}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-slate-700" dir="ltr">
                          {fmtTomanShort(auditBundle.oos.v31FinalEquity)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono tabular-nums" dir="ltr">
                        MaxDD -{auditBundle.oos.v31MaxDdPct.toFixed(1)}% · Sharpe{' '}
                        {auditBundle.oos.v31TrueSharpe.toFixed(2)}
                      </div>
                    </div>

                    <div className="border border-rose-200 bg-rose-50/40 rounded-lg p-3.5 space-y-1">
                      <div className="text-xs font-bold text-rose-900">
                        V31 استرس خشن ۵٪ (آزمون کور)
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span
                          className="text-lg font-bold font-mono tabular-nums text-rose-800"
                          dir="ltr"
                        >
                          {fmtSignedPct(auditBundle.oos.v31Stress5CagrPct)}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-slate-700" dir="ltr">
                          {fmtTomanShort(auditBundle.oos.v31Stress5FinalEquity)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono tabular-nums" dir="ltr">
                        MaxDD -{auditBundle.oos.v31Stress5MaxDdPct.toFixed(1)}% · 2.5% هر سر
                      </div>
                    </div>

                    <div className="border border-slate-200 bg-slate-50/60 rounded-lg p-3.5 space-y-1">
                      <div className="text-xs font-bold text-slate-800">
                        سبد غیرفعال ۶۶/۳۴ طلا-اخزا
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span
                          className="text-lg font-bold font-mono tabular-nums text-slate-900"
                          dir="ltr"
                        >
                          {fmtSignedPct(auditBundle.oos.passive6634CagrPct)}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-slate-700" dir="ltr">
                          {fmtTomanShort(auditBundle.oos.passive6634FinalEquity)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        بازده کل:{' '}
                        <span className="font-mono tabular-nums" dir="ltr">
                          {fmtSignedPct(auditBundle.oos.passive6634TotalReturnPct)}
                        </span>
                      </div>
                    </div>

                    <div className="border border-amber-200 bg-amber-50/40 rounded-lg p-3.5 space-y-1">
                      <div className="text-xs font-bold text-amber-900">
                        بنچمارک ۱۰۰٪ طلا ({ctx.goldBenchmarkSymbol ?? 'طلا'})
                      </div>
                      <div className="flex items-baseline justify-between">
                        <span
                          className="text-lg font-bold font-mono tabular-nums text-amber-800"
                          dir="ltr"
                        >
                          {fmtSignedPct(auditBundle.oos.gold100CagrPct)}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-slate-700" dir="ltr">
                          {fmtTomanShort(auditBundle.oos.gold100FinalEquity)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 font-mono tabular-nums" dir="ltr">
                        MaxDD -{auditBundle.oos.gold100MaxDdPct.toFixed(1)}%
                      </div>
                    </div>
                  </div>
                </div>

                {/* Honest Audit Diagnostics Bar (Full Period + V31.2 Campaign Metrics) */}
                {auditBundle.core.v31Audit && (
                  <div className="space-y-2.5 pt-3 border-t border-slate-100 text-xs">
                    {/* V31.2 Balanced Campaign & Standalone Leveraged Audit Row */}
                    <div
                      data-testid="v31-campaign-audit-row"
                      className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5"
                    >
                      <div className="p-2.5 rounded-lg bg-teal-50/50 border border-teal-200">
                        <div className="text-[11px] text-teal-900">میانه نگهداری کمپین‌ها</div>
                        <div className="font-mono tabular-nums font-bold text-teal-900 mt-0.5" dir="ltr">
                          {auditBundle.core.v31Audit.medianCampaignHoldDays.toFixed(1)} d
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-teal-50/50 border border-teal-200">
                        <div className="text-[11px] text-teal-900">بازده سالانه کمپین‌ها</div>
                        <div className="font-mono tabular-nums font-bold text-teal-900 mt-0.5" dir="ltr">
                          {fmtSignedPct(auditBundle.core.v31Audit.annualizedCampaignReturnPct)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-600">کمپین بسته‌شده (بدون خرده‌فروش)</div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5" dir="ltr">
                          {auditBundle.core.v31Audit.totalClosedCampaigns} (dust fixed:{' '}
                          {auditBundle.core.v31Audit.dustOrdersEliminatedCount})
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-indigo-50/50 border border-indigo-200">
                        <div className="text-[11px] text-indigo-900">سود/زیان مستقل باکت اهرمی</div>
                        <div
                          className={`font-mono tabular-nums font-bold mt-0.5 ${
                            auditBundle.core.v31Audit.leveragedBucketStandalonePnlToman >= 0
                              ? 'text-emerald-800'
                              : 'text-rose-700'
                          }`}
                          dir="ltr"
                        >
                          {fmtTomanShort(auditBundle.core.v31Audit.leveragedBucketStandalonePnlToman)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-600">فالبک تک‌سهم / حد زمان اهرمی</div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5" dir="ltr">
                          {auditBundle.core.v31Audit.smartStockFallbackTradesCount} /{' '}
                          {auditBundle.core.v31Audit.leveragedTimeStopExitsCount}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">CAGR کل دوره / استرس ۵٪</div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5" dir="ltr">
                          {fmtSignedPct(auditBundle.core.cagrPct)} /{' '}
                          {fmtSignedPct(auditBundle.stress5.cagrPct)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">شارپ واقعی (منهای اخزا)</div>
                        <div className="font-mono tabular-nums font-bold text-teal-800 mt-0.5" dir="ltr">
                          {auditBundle.core.v31Audit.trueAkhzaSharpeRatio.toFixed(2)}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Fixed MAE (بدترین نماد)</div>
                        <div className="font-mono tabular-nums font-bold text-rose-700 mt-0.5" dir="ltr">
                          -{auditBundle.core.v31Audit.maxOpenDrawdownMaePct.toFixed(1)}%{' '}
                          {auditBundle.core.v31Audit.maeWorstTicker
                            ? `(${auditBundle.core.v31Audit.maeWorstTicker})`
                            : ''}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">شکار اهرمی / تقویت پله ۱</div>
                        <div className="font-mono tabular-nums font-bold text-indigo-800 mt-0.5" dir="ltr">
                          {auditBundle.core.v31Audit.leveragedSniperTradesCount} /{' '}
                          {auditBundle.core.v31Audit.tranche1BoostCount}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">سرریز یکتای ADTV / تله پایانی</div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5" dir="ltr">
                          {auditBundle.core.v31Audit.adtv10SpilloverOrders} /{' '}
                          {auditBundle.core.v31Audit.eodPumpTrapsBlocked}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">جمع PnL / پیوستگی نوروز</div>
                        <div className="font-mono tabular-nums font-bold text-emerald-800 mt-0.5" dir="ltr">
                          {auditBundle.core.v31Audit.pnlAttributionSumPct.toFixed(1)}% ·{' '}
                          {auditBundle.core.v31Audit.nowruzContinuityVerified ? 'OK' : 'CHECK'}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {/* 6. Live Signal Radar Table (Today -> T+1 Execution) */}
      <section
        aria-label="رادار سیگنال‌های دقیق امروز برای اجرای فردا T+1"
        data-testid="v31-signal-radar"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              رادار سیگنال‌های دقیق امروز (موتور واحد V31 برای اجرای فردا T+1)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              نمایش دماسنج ۰–۱۰۰، امتیاز اطمینان مکانیکی، تخفیف/حباب NAV، اثرانگشت صف، تله پایانی و حجم دقیق تومانی
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            {(
              [
                ['ALL', `همه (${liveEval.signals.length})`],
                ['ENTRIES', `ورودها (${liveEval.entrySignals.length})`],
                ['EXITS', `خروج و حباب (${liveEval.exitSignals.length})`],
                [
                  'LEVERAGED',
                  `تک‌تیرانداز اهرمی (${liveEval.signals.filter((s) => s.bucket === 'LEVERAGED_SNIPER').length})`,
                ],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilterMode(id)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                  filterMode === id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          {filteredSignals.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <Filter className="w-5 h-5 text-slate-400 mx-auto" />
              <div>
                {liveEval.blocked
                  ? 'هیچ سیگنالی بدون داده واقعی صادر نمی‌شود. فایل‌های واقعی CSV/ZIP را بارگذاری کنید.'
                  : 'در فیلتر انتخاب‌شده سیگنال فعالی وجود ندارد — فیلتر را روی «همه» بگذارید.'}
              </div>
            </div>
          ) : (
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-medium">نماد و باکت</th>
                  <th className="py-2.5 px-3 font-medium">دماسنج ۰–۱۰۰</th>
                  <th className="py-2.5 px-3 font-medium">اطمینان و آلارم‌های مکانیکی</th>
                  <th className="py-2.5 px-3 font-medium">تخفیف/حباب NAV</th>
                  <th className="py-2.5 px-3 font-medium">OWN / صف / مجمع</th>
                  <th className="py-2.5 px-3 font-medium">فرمان و حجم دقیق تومانی</th>
                  <th className="py-2.5 px-3 font-medium text-center">ثبت معامله</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSignals.map((sig) => {
                  const isEntry =
                    sig.actionType === 'BUY_TRANCHE' || sig.actionType === 'SNIPER_BUY';
                  const isExit =
                    sig.actionType === 'SELL_TRANCHE' ||
                    sig.actionType === 'SNIPER_BUBBLE_EXIT' ||
                    sig.actionType === 'TRIM_BUBBLE';
                  const isBlocked = sig.actionType === 'BLOCKED';
                  return (
                    <tr key={sig.symbol} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-900 flex items-center gap-1.5">
                          <span>{sig.symbol}</span>
                          {!sig.enabledByCheckbox && (
                            <span className="text-[10px] font-medium text-slate-400">(خاموش)</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {sig.bucketLabelFa}
                        </div>
                        <div
                          className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5"
                          dir="ltr"
                        >
                          {Math.round(sig.priceToman).toLocaleString('en-US')} T
                        </div>
                      </td>

                      <td className="py-3 px-3 min-w-[115px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono tabular-nums font-bold text-slate-900" dir="ltr">
                            {sig.thermometer.toFixed(0)}
                          </span>
                          <span className="text-[11px] text-slate-600">{sig.zoneLabelFa}</span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden mt-1.5">
                          <div
                            className={`h-full ${thermometerBarColor(sig.thermometer)}`}
                            style={{ width: `${Math.max(4, Math.min(100, sig.thermometer))}%` }}
                          />
                        </div>
                        {sig.heldShares > 0 && (
                          <div className="text-[10px] text-teal-800 mt-1">
                            دارایی: {Math.round(sig.heldShares).toLocaleString('en-US')} سهم (پله{' '}
                            {sig.heldTranches})
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 min-w-[180px]">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono tabular-nums font-bold ${
                              sig.confidencePct >= 80
                                ? 'text-emerald-700'
                                : sig.confidencePct >= 60
                                ? 'text-teal-800'
                                : 'text-slate-700'
                            }`}
                            dir="ltr"
                          >
                            {sig.confidencePct.toFixed(0)}%
                          </span>
                          {sig.tranche1BoostApplied && (
                            <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                              تقویت پله ۱ (۶۰٪)
                            </span>
                          )}
                        </div>
                        {sig.activeAlarms.length > 0 ? (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {sig.activeAlarms.slice(0, 3).map((al) => (
                              <span
                                key={al.id}
                                className={`text-[10px] border rounded px-1.5 py-0.5 ${alarmToneClass(
                                  al.tone
                                )}`}
                              >
                                {al.labelFa}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 mt-1">آلارم ویژه غیرفعال</div>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div
                          dir="ltr"
                          className={`font-mono tabular-nums font-semibold ${
                            sig.navDiscountPct <= -3
                              ? 'text-emerald-700'
                              : sig.navDiscountPct >= 6
                              ? 'text-rose-700'
                              : 'text-slate-800'
                          }`}
                        >
                          {fmtSignedPct(sig.navDiscountPct)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {sig.navSource === 'LIVE_NAV'
                            ? 'NAV زنده'
                            : sig.navSource === 'INTRINSIC_GOLD'
                            ? 'ذاتی طلا'
                            : 'سبد مصنوعی'}
                        </div>
                        {sig.bucket === 'LEVERAGED_SNIPER' && (
                          <div className="text-[10px] text-indigo-700 mt-0.5">
                            گیت ۳گانه:{' '}
                            {sig.leveragedGate1DiscountOk ? '✓' : '×'} تخفیف ·{' '}
                            {sig.leveragedGate2AbsorptionOk ? '✓' : '×'} جذب ·{' '}
                            {sig.leveragedGate3MacroOk ? '✓' : '×'} دلار
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        <div className="text-[11px] text-slate-700 font-mono tabular-nums" dir="ltr">
                          {sig.hasValidOwn ? `BPR ${sig.bpr3d.toFixed(2)}` : 'بدون OWN'}
                        </div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            sig.queueStatus !== 'NORMAL'
                              ? 'text-rose-700 font-semibold'
                              : 'text-slate-600'
                          }`}
                        >
                          {sig.queueLabelFa}
                        </div>
                        {sig.majmaStatus !== 'CLEAR' && (
                          <div className="text-[10px] text-amber-800 flex items-center gap-1 mt-0.5">
                            <Lock className="w-3 h-3 shrink-0" />
                            <span>{sig.majmaLabelFa}</span>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 max-w-[260px]">
                        <div
                          className={`font-bold ${
                            isEntry
                              ? 'text-emerald-800'
                              : isExit
                              ? 'text-rose-800'
                              : isBlocked
                              ? 'text-amber-800'
                              : 'text-slate-700'
                          }`}
                        >
                          {sig.commandFa}
                        </div>
                        {sig.recommendedToman > 0 && (isEntry || isExit) && (
                          <div
                            className="text-[11px] font-mono tabular-nums font-semibold text-slate-900 mt-0.5"
                            dir="ltr"
                          >
                            {fmtTomanShort(sig.recommendedToman)} ({sig.recommendedPctOfTarget}%)
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {sig.blockReasonFa ?? sig.rationaleFa}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <div className="flex flex-col gap-1.5 items-center">
                          <button
                            type="button"
                            onClick={() => openQuickModal('BUY', sig)}
                            className="px-2.5 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-[11px] font-semibold w-full"
                          >
                            ثبت خرید
                          </button>
                          {sig.heldShares > 0 && (
                            <button
                              type="button"
                              onClick={() => openQuickModal('SELL', sig)}
                              className="px-2.5 py-1 rounded-md bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-900 text-[11px] font-semibold w-full"
                            >
                              ثبت فروش
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* 7. Quick Staggered Buy/Sell Modal wired to real PMS Vault */}
      {tradeModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ثبت معامله پله‌ای در دفتر حساب V31"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-700" />
                <span>
                  {tradeModal.side === 'BUY'
                    ? `ثبت ورود پله ${tradeModal.tranche} (شروع تایمر ۳–۵ روزه)`
                    : 'ثبت خروج پله‌ای و انتقال به اتاق انتظار اخزا'}
                </span>
              </h3>
              <button
                type="button"
                aria-label="بستن"
                onClick={() => setTradeModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-slate-600 font-medium">نماد</span>
                  <input
                    type="text"
                    value={tradeModal.symbol}
                    onChange={(e) =>
                      setTradeModal({ ...tradeModal, symbol: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900 font-semibold"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-slate-600 font-medium">شماره پله</span>
                  <select
                    value={tradeModal.tranche}
                    onChange={(e) =>
                      setTradeModal({ ...tradeModal, tranche: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-slate-900"
                  >
                    <option value={1}>پله ۱ (۵۰٪ یا ۶۰٪ تقویت‌شده)</option>
                    <option value={2}>پله ۲ (۵۰٪ باقی‌مانده)</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-slate-600 font-medium">قیمت اجرا (تومان)</span>
                  <input
                    type="number"
                    dir="ltr"
                    value={tradeModal.priceToman}
                    onChange={(e) => {
                      const p = Math.max(1, Number(e.target.value) || 0);
                      setTradeModal({
                        ...tradeModal,
                        priceToman: p,
                        amountToman: Math.round(tradeModal.shares * p),
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums text-slate-900"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="text-slate-600 font-medium">تعداد سهم / واحد</span>
                  <input
                    type="number"
                    dir="ltr"
                    value={tradeModal.shares}
                    onChange={(e) => {
                      const s = Math.max(0, Number(e.target.value) || 0);
                      setTradeModal({
                        ...tradeModal,
                        shares: s,
                        amountToman: Math.round(s * tradeModal.priceToman),
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono tabular-nums text-slate-900"
                  />
                </label>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-slate-600">ارزش کل سفارش:</span>
                <span className="font-mono tabular-nums font-bold text-slate-900" dir="ltr">
                  {fmtTomanShort(tradeModal.shares * tradeModal.priceToman)}
                </span>
              </div>

              {tradeError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800">
                  {tradeError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setTradeModal(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleCommitModalTrade}
                className={`px-4 py-2 rounded-lg text-xs font-semibold text-white ${
                  tradeModal.side === 'BUY'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                {tradeModal.side === 'BUY' ? 'ثبت نهایی خرید در دفتر حساب' : 'ثبت نهایی فروش'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
