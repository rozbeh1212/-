'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  Database,
  Download,
  Edit3,
  FlaskConical,
  LayoutDashboard,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  computeV314Gates,
  evaluateBankerV31Signals,
  exportBacktestTradesToSafeCsv,
  isSilverSymbol,
  PrecomputedMarket,
  runV31Backtest,
  runV31BlindOosValidation,
  V31SignalRecord,
} from '@/lib/quant/backtestEngine';
import { DEFAULT_GOLD_PRICE_TOMAN, getTehranMarketStatus } from '@/lib/quant/persianFormat';
import { getDetailedBullionStatArbReport } from '@/lib/quant/bullionStatArbReport';
import { buildFourPillarQuantSnapshot } from '@/lib/quant/fourPillarQuantEngine';
import { buildQuantLoopholeDiagnostics } from '@/lib/quant/iranQuantMath';
import { recordPmsTrade } from '@/lib/quant/pmsEngine';
import { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import {
  BacktestResult,
  DEFAULT_FEATURE_FLAGS,
  FeatureFlags,
  V31Checkboxes,
  VaultState,
} from '@/lib/quant/types';
import BucketFluctuationRechartsPanel from './BucketFluctuationRechartsPanel';
import BullionStatArbBacktestPanel from './BullionStatArbBacktestPanel';
import DrawdownRiskAttributionD3 from './DrawdownRiskAttributionD3';
import FourPillarQuantLabPanel from './FourPillarQuantLabPanel';
import IranQuantLoopholeLab from './IranQuantLoopholeLab';
import SymbolBubbleMathLab from './SymbolBubbleMathLab';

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

type SignalFilterMode = 'ALL' | 'ENTRIES' | 'EXITS' | 'SILVER_SAFFRON' | 'LEVERAGED';
type V32WorkspaceTab = 'desk' | 'audit' | 'loophole_lab';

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

function scoreBarColor(score: number, antiTrap?: boolean): string {
  if (antiTrap) return 'bg-rose-600';
  if (score >= 75) return 'bg-emerald-600';
  if (score >= 55) return 'bg-teal-600';
  if (score >= 35) return 'bg-amber-500';
  return 'bg-slate-400';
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
  // Default landing tab = Tab 1: Live Real Portfolio Desk & Unified Signal Leaderboard
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<V32WorkspaceTab>('desk');
  const [filterMode, setFilterMode] = useState<SignalFilterMode>('ALL');
  const [expandedSignalSym, setExpandedSignalSym] = useState<string | null>(null);
  const [showLegacyPanels, setShowLegacyPanels] = useState<boolean>(false);
  const [showBalanceEditor, setShowBalanceEditor] = useState<boolean>(false);
  const [editGoldB, setEditGoldB] = useState<string>('');
  const [editAkhzaB, setEditAkhzaB] = useState<string>('');
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);
  const [tradeModal, setTradeModal] = useState<QuickTradeModalState | null>(null);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [rerunCounter, setRerunCounter] = useState<number>(0);

  const lastIdx = Math.max(0, ctx.calendar.length - 1);
  const marketStatus = useMemo(() => getTehranMarketStatus(), []);

  // Strictly causal Quant Loophole diagnostics (SPT, Lévy Area, Silver GSR, OWN Radar)
  const quantLoopholeDiagnostics = useMemo(
    () => buildQuantLoopholeDiagnostics(ctx, vault, lastIdx),
    [ctx, vault, lastIdx]
  );

  // Single Source of Truth Live Signal Evaluation at `dateIdx = lastIdx`
  const liveEval = useMemo(() => {
    return evaluateBankerV31Signals(ctx, lastIdx, activeCheckboxes, {
      vault,
      liveQuotes,
    });
  }, [ctx, lastIdx, activeCheckboxes, vault, liveQuotes]);

  // Concrete ranked T+1 actionable orders for the Executive Command Banner
  const tomorrowActionOrders = useMemo(() => {
    if (liveEval.blocked) return [];
    const actions = liveEval.signals.filter((s) => {
      const isAction =
        s.actionType === 'BUY_TRANCHE' ||
        s.actionType === 'SNIPER_BUY' ||
        s.actionType === 'SELL_TRANCHE' ||
        s.actionType === 'SNIPER_BUBBLE_EXIT' ||
        s.actionType === 'TRIM_BUBBLE' ||
        Boolean(s.silverNavSwitchTarget);
      return isAction && (s.enabledByCheckbox || s.heldShares > 0);
    });
    return [...actions].sort((a, b) => {
      const aIsSell = a.actionType === 'SELL_TRANCHE' || a.actionType === 'SNIPER_BUBBLE_EXIT' || a.actionType === 'TRIM_BUBBLE' ? 0 : 1;
      const bIsSell = b.actionType === 'SELL_TRANCHE' || b.actionType === 'SNIPER_BUBBLE_EXIT' || b.actionType === 'TRIM_BUBBLE' ? 0 : 1;
      if (aIsSell !== bIsSell) return aIsSell - bIsSell;
      return (b.unifiedScore ?? 0) - (a.unifiedScore ?? 0);
    });
  }, [liveEval]);

  // Live portfolio allocation breakdown
  const portfolioSummary = useMemo(() => {
    const goldPx =
      liveQuotes.find((q) => q.symbol === 'عیار')?.lastPriceToman ||
      ctx.datasets['عیار']?.[ctx.datasets['عیار'].length - 1]?.adjFinal ||
      DEFAULT_GOLD_PRICE_TOMAN;
    const goldVal = Math.max(0, vault.goldShieldValue + (vault.goldParkValue ?? 0));
    const akhzaVal = Math.max(0, vault.freeCash + vault.lockedTrancheReserve + vault.safeSkimVault);

    let silverVal = 0;
    let bourseAndSaffronVal = 0;
    for (const pos of Object.values(vault.positions)) {
      if (pos.shares <= 0) continue;
      const livePx =
        liveQuotes.find((q) => q.symbol === pos.symbol)?.lastPriceToman ||
        ctx.datasets[pos.symbol]?.[ctx.datasets[pos.symbol].length - 1]?.adjFinal ||
        pos.avgCost;
      const val = pos.shares * livePx;
      if (isSilverSymbol(pos.symbol)) silverVal += val;
      else bourseAndSaffronVal += val;
    }

    const total = Math.max(1, goldVal + silverVal + akhzaVal + bourseAndSaffronVal);
    return {
      goldPx,
      goldVal,
      silverVal,
      akhzaVal,
      bourseAndSaffronVal,
      total,
      goldPct: (goldVal / total) * 100,
      silverPct: (silverVal / total) * 100,
      akhzaPct: (akhzaVal / total) * 100,
      boursePct: (bourseAndSaffronVal / total) * 100,
    };
  }, [vault, ctx.datasets, liveQuotes]);

  // V32.0 Core + 5% Stress + Blind OOS + 5/5 Reality-Check Gates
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

    const existingGates = core.v31Audit?.v320Gates ?? core.v31Audit?.v314Gates;
    const computedGates = computeV314Gates(core, {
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
      gates: {
        ...gates,
        passedCount: finalPassedCount,
      },
    };
  }, [ctx, activeCheckboxes, backtestResult, rerunCounter]);

  const filteredSignals = useMemo(() => {
    if (liveEval.blocked) return [];
    const list = liveEval.signals.filter((s) => s.bucket !== 'AKHZA_HUB');
    switch (filterMode) {
      case 'ENTRIES':
        return list.filter((s) => s.actionType === 'BUY_TRANCHE' || s.actionType === 'SNIPER_BUY');
      case 'EXITS':
        return list.filter(
          (s) =>
            s.actionType === 'SELL_TRANCHE' ||
            s.actionType === 'SNIPER_BUBBLE_EXIT' ||
            s.actionType === 'TRIM_BUBBLE' ||
            Boolean(s.silverNavSwitchTarget)
        );
      case 'SILVER_SAFFRON':
        return list.filter((s) => s.cluster === 'SILVER_ETF' || s.cluster === 'SAFFRON_ETF');
      case 'LEVERAGED':
        return list.filter((s) => s.bucket === 'LEVERAGED_SNIPER');
      default:
        return list;
    }
  }, [liveEval, filterMode]);

  const handleCopyTomorrowOrders = async () => {
    const header = `📋 دستورات قطعی فردا (T+1) — بنکدار آنلاین V32.0 داور سیگنال یکپارچه (${liveEval.jDate})`;
    const body =
      tomorrowActionOrders.length === 0
        ? '✅ امروز اقدامی لازم نیست — نگهداری آرام سبد در خانه طلا و سپر اخزا.'
        : tomorrowActionOrders
            .slice(0, 6)
            .map((o, idx) => {
              const sideLabel =
                o.actionType === 'BUY_TRANCHE' || o.actionType === 'SNIPER_BUY'
                  ? 'خرید'
                  : 'فروش / تبدیل';
              const funding =
                o.actionType === 'BUY_TRANCHE' || o.actionType === 'SNIPER_BUY'
                  ? o.isLaggingGoldSma90 || (o.silverGsrZScore ?? 0) >= 1.5
                    ? 'تامین: اخزا > ۱۰٪ سپس مازاد طلا > ۴۵٪'
                    : 'تامین: فقط از اخزا > ۱۰٪'
                  : 'مقصد: تکمیل اخزا ۱۵٪ ← بازگشت به خانه طلا';
              return `${idx + 1}. [${sideLabel}] ${o.symbol} | امتیاز یکپارچه: ${o.unifiedScore ?? 0}/100 | مبلغ: ${fmtTomanShort(o.recommendedToman)} | ${funding} | ${o.commandFa}`;
            })
            .join('\n');
    try {
      await navigator.clipboard.writeText(`${header}\n${body}`);
      setCopiedSummary(true);
      onNotifyAction('لیست دستورات فردا (T+1) در حافظه کپی شد.');
      window.setTimeout(() => setCopiedSummary(false), 2200);
    } catch {
      onNotifyAction('امکان کپی خودکار در این مرورگر فعال نبود.');
    }
  };

  const handleDownloadV32Json = () => {
    if (!auditBundle) return;
    const { core, stress5, oos, gates } = auditBundle;
    const payload = {
      engine: 'Banker Online V32.0 Unified Signal Arbiter (Strict Real-Data Mode)',
      engineVersion: 'V32.0_UNIFIED_ARBITER',
      onlyRealUploadedData: true,
      exportedAtIso: new Date().toISOString(),
      goldBenchmarkSymbol: core.goldBenchmarkSymbol,
      loadedSilverEtfs: ctx.loadedSilverEtfs,
      overlapRange: {
        startDate: core.overlapStartDate,
        startJDate: core.overlapStartJDate,
        endDate: core.overlapEndDate,
        endJDate: core.overlapEndJDate,
      },
      activeCheckboxes,
      v320Gates: gates,
      v314Gates: gates,
      coreMetrics: {
        cagrPct: core.cagrPct,
        realCagrPct: core.realCagrPct,
        goldCagrPct: core.goldCagrPct,
        maxDdPct: core.maxDdPct,
        trueAkhzaSharpe: core.v31Audit?.trueAkhzaSharpeRatio ?? core.sharpeRatio,
        finalEquityToman: core.finalEquity,
        totalTrades: core.totalTrades,
      },
      brutal5PctStress: {
        cagrPct: stress5.cagrPct,
        realCagrPct: stress5.realCagrPct,
        maxDdPct: stress5.maxDdPct,
        finalEquityToman: stress5.finalEquity,
      },
      blindOos14041405: oos,
      silverStats: core.v31Audit?.silverStats ?? null,
      unifiedArbiterSummary: core.v31Audit?.unifiedArbiterSummary ?? null,
      v31Audit: core.v31Audit ?? null,
      pnlAttribution: core.pnlAttribution,
      sensitivity10Pct: core.sensitivity,
      quantLoopholeDiagnostics,
      bullionStatArbBacktest: getDetailedBullionStatArbReport(),
      fourPillarQuantLab: buildFourPillarQuantSnapshot({
        observedSharpe: core.sharpeRatio,
        currentDrawdownPct: -Math.abs(core.maxDdPct),
      }),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'banker_online_v32_unified_arbiter_audit.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotifyAction('فایل JSON ممیزی یکپارچه V32.0 دانلود شد.');
  };

  const handleDownloadTradesCsv = () => {
    if (!auditBundle) return;
    const csvText = exportBacktestTradesToSafeCsv(auditBundle.core.trades);
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'banker_online_v32_trades.csv';
    a.click();
    URL.revokeObjectURL(url);
    onNotifyAction('فایل CSV معاملات V32.0 دانلود شد.');
  };

  const handleToggleCheckbox = (key: keyof V31Checkboxes) => {
    const next: V31Checkboxes = {
      ...activeCheckboxes,
      [key]: !activeCheckboxes[key],
    };
    onChangeCheckboxes(next);
  };

  const handleOpenBalanceEditor = () => {
    setEditGoldB((portfolioSummary.goldVal / 1_000_000_000).toFixed(2));
    setEditAkhzaB((vault.freeCash / 1_000_000_000).toFixed(2));
    setShowBalanceEditor((v) => !v);
  };

  const handleSaveBalanceEditor = () => {
    const gB = Number(editGoldB);
    const aB = Number(editAkhzaB);
    if (!Number.isFinite(gB) || gB < 0 || !Number.isFinite(aB) || aB < 0) return;
    const nextGoldVal = Math.round(gB * 1_000_000_000);
    const nextAkhzaVal = Math.round(aB * 1_000_000_000);
    const nextGoldUnits = Math.round(nextGoldVal / Math.max(1, portfolioSummary.goldPx));
    onUpdateVault(
      {
        ...vault,
        goldShieldValue: nextGoldVal,
        goldShieldUnits: nextGoldUnits,
        goldParkValue: 0,
        goldParkUnits: 0,
        freeCash: nextAkhzaVal,
      },
      true
    );
    setShowBalanceEditor(false);
    onNotifyAction('موجودی واقعی خانه طلا و سپر اخزا با موفقیت ذخیره شد.');
  };

  const openQuickTradeModal = (sig: V31SignalRecord, forcedSide?: 'BUY' | 'SELL') => {
    const isSell =
      forcedSide === 'SELL' ||
      sig.actionType === 'SELL_TRANCHE' ||
      sig.actionType === 'SNIPER_BUBBLE_EXIT' ||
      sig.actionType === 'TRIM_BUBBLE';
    const px = Math.max(1, Math.round(sig.priceToman));
    const amt = Math.max(100_000_000, Math.round(sig.recommendedToman || sig.heldValueToman || 500_000_000));
    const shares = Math.max(1, Math.floor(amt / px));
    setTradeError(null);
    setTradeModal({
      side: isSell ? 'SELL' : 'BUY',
      symbol: sig.symbol,
      tranche: sig.recommendedTranche || 1,
      priceToman: px,
      amountToman: shares * px,
      shares,
      noteFa: sig.commandFa,
    });
  };

  const handleSubmitQuickTrade = () => {
    if (!tradeModal) return;
    const res = recordPmsTrade(vault, {
      symbol: tradeModal.symbol,
      side: tradeModal.side,
      shares: tradeModal.shares,
      price: tradeModal.priceToman,
      date: liveEval.date,
      jDate: liveEval.jDate,
      safeSkimEnabled: true,
      currentBarIdx: lastIdx,
      reasonOverride: `اجرای V32.0: ${tradeModal.noteFa}`,
    });
    if (res.error) {
      setTradeError(res.error);
      return;
    }
    onUpdateVault(res.vault, true);
    setTradeModal(null);
    onNotifyAction(
      `معامله ${tradeModal.side === 'BUY' ? 'خرید' : 'فروش'} «${tradeModal.symbol}» در دفتر حساب ثبت شد.`
    );
  };

  const loadedSilvers = ctx.loadedSilverEtfs ?? [];
  const coreAudit = auditBundle?.core.v31Audit;
  const gates = auditBundle?.gates;

  return (
    <div className="space-y-5" data-testid="v32-command-center">
      {/* ===================================================================== */}
      {/* ALWAYS-VISIBLE TOP EXECUTIVE COMMAND BANNER (T+1 DECISIVE VERDICT)    */}
      {/* ===================================================================== */}
      <section
        data-testid="v32-executive-banner"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <ClipboardList className="w-4 h-4 text-teal-700 shrink-0" />
              <span className="font-bold text-slate-900 text-sm">
                وضعیت امروز و دستور قطعی فردا (T+1) — بنکدار آنلاین V32.0
              </span>
              <span className="text-slate-300">|</span>
              <span dir="ltr" className="font-mono tabular-nums text-slate-700">
                {liveEval.jDate || '—'}
              </span>
              <span className="text-slate-300">|</span>
              <span>{marketStatus.sectorAndFixedLabel}</span>
              {practiceMode && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="font-semibold text-amber-700">حالت تمرین</span>
                </>
              )}
            </div>
            <p className="text-xs text-slate-500">
              داور سیگنال یکپارچه (دماسنج ۵۰ + جاماندگی طلا/GSR ۲۰ + موج Lévy Area ۱۵ + ریزساختار OWN ۱۵ و وتوی ضدتله)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="v32-copy-orders-btn"
              onClick={handleCopyTomorrowOrders}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedSummary ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSummary ? 'کپی شد' : 'کپی دستورات فردا'}</span>
            </button>
          </div>
        </div>

        {/* Decisive Verdict Strip */}
        {liveEval.blocked ? (
          <div className="bg-amber-50/70 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {liveEval.blockReasonFa ??
                  'برای محاسبه دستورات واقعی فردا (T+1)، ابتدا فایل‌های CSV بازار (شامل حداقل یک صندوق طلا) را بارگذاری کنید.'}
              </span>
            </div>
            <button
              type="button"
              onClick={onGoToDataTab}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>آپلود فایل‌های واقعی</span>
            </button>
          </div>
        ) : tomorrowActionOrders.length === 0 ? (
          <div
            data-testid="v32-calm-hold-verdict"
            className="bg-emerald-50/60 rounded-lg px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 text-emerald-950">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
              <div>
                <div className="text-sm font-bold">
                  امروز اقدامی لازم نیست — نگهداری آرام سبد در خانه طلا و اخزا
                </div>
                <div className="text-xs text-emerald-800 mt-0.5">
                  هیچ نماد معتبری به آستانه خرید پله‌ای، خروج سقف یا آربیتراژ حباب نرسیده است.
                </div>
              </div>
            </div>
            <div className="text-xs text-slate-600 flex items-center gap-4">
              <span>
                رژیم کلان: <strong className="text-slate-900">{liveEval.macro.macroRegimeLabelFa}</strong>
              </span>
              <span>
                ترمز افت: <strong className="text-slate-900">{liveEval.macro.drawdownBrakeLabelFa}</strong>
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-700">
              {tomorrowActionOrders.length} دستور اولویت‌بندی‌شده برای اجرای فردا (T+1) بر اساس امتیاز یکپارچه (۰ تا ۱۰۰):
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {tomorrowActionOrders.slice(0, 3).map((ord, idx) => {
                const isBuy = ord.actionType === 'BUY_TRANCHE' || ord.actionType === 'SNIPER_BUY';
                const fundingNote = isBuy
                  ? ord.isLaggingGoldSma90 || (ord.silverGsrZScore ?? 0) >= 1.5
                    ? 'تامین: اخزا > ۱۰٪ ← مازاد طلا > ۴۵٪'
                    : 'تامین: فقط از سپر اخزا > ۱۰٪'
                  : 'مقصد: تکمیل اخزا ۱۵٪ ← بازگشت به طلا';
                return (
                  <div
                    key={`${ord.symbol}-${idx}`}
                    className="rounded-lg bg-slate-50/80 p-3.5 flex flex-col justify-between gap-2.5"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {isBuy ? (
                            <ArrowUpRight className="w-4 h-4 text-emerald-700 shrink-0" />
                          ) : (
                            <ArrowDownLeft className="w-4 h-4 text-rose-700 shrink-0" />
                          )}
                          <span className="text-sm font-bold text-slate-900">
                            #{idx + 1} {ord.symbol}
                          </span>
                        </div>
                        <span
                          dir="ltr"
                          className="font-mono tabular-nums text-xs font-bold text-teal-800"
                        >
                          {ord.unifiedScore ?? 0}/100
                        </span>
                      </div>
                      <div className="text-xs text-slate-700 font-medium leading-5">
                        {ord.silverNavSwitchTarget
                          ? `تبدیل همگن نقره به «${ord.silverNavSwitchTarget}» (+${(ord.silverNavSwitchSpreadPct ?? 0).toFixed(2)}٪)`
                          : ord.commandFa}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-[11px]">
                      <div className="space-y-0.5">
                        <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                          {fmtTomanShort(ord.recommendedToman || ord.heldValueToman)}
                        </div>
                        <div className="text-slate-500">{fundingNote}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openQuickTradeModal(ord)}
                        className="px-2.5 py-1 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        ثبت معامله
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* CLEAN 3-TAB EXECUTIVE NAVIGATION                                      */}
      {/* ===================================================================== */}
      <nav
        aria-label="تب‌های مرکز فرمان V32.0"
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2"
      >
        <button
          type="button"
          data-testid="v32-tab-desk"
          onClick={() => setActiveWorkspaceTab('desk')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            activeWorkspaceTab === 'desk'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <LayoutDashboard className="w-3.5 h-3.5" />
          <span>میز معاملات واقعی و صف سیگنال یکپارچه</span>
        </button>

        <button
          type="button"
          data-testid="v32-tab-audit"
          onClick={() => setActiveWorkspaceTab('audit')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            activeWorkspaceTab === 'audit'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>ممیزی و بکتست یکپارچه (V32.0)</span>
        </button>

        <button
          type="button"
          data-testid="v32-tab-loophole"
          onClick={() => setActiveWorkspaceTab('loophole_lab')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            activeWorkspaceTab === 'loophole_lab'
              ? 'bg-slate-900 text-white'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <FlaskConical className="w-3.5 h-3.5" />
          <span>ابزارهای آربیتراژ و آزمایشگاه پیشرفته</span>
        </button>
      </nav>

      {/* ===================================================================== */}
      {/* TAB 1 (DEFAULT): LIVE PORTFOLIO DESK & UNIFIED SIGNAL LEADERBOARD     */}
      {/* ===================================================================== */}
      {activeWorkspaceTab === 'desk' && (
        <div className="space-y-5" data-testid="v32-desk-view">
          {/* Compact Real Portfolio Summary & Inline Balance Editor */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">ترکیب واقعی سبد سرمایه و توازن باکت‌ها</h3>
                <p className="text-xs text-slate-500">
                  مقصد اصلی سرمایه: طلای شمش ۶۰٪ (کف ۴۵٪) · سپر اخزا ۱۵٪ (کف ۱۰٪) · فرصت‌های منتخب بورس، زعفران و نقره تا ۲۵٪
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenBalanceEditor}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{showBalanceEditor ? 'بستن ویرایشگر' : 'ویرایش سریع موجودی'}</span>
              </button>
            </div>

            {/* 4-Metric Horizontal KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-100 bg-slate-50/70 rounded-lg">
              <div className="p-3.5 space-y-0.5">
                <div className="text-[11px] text-slate-500">ارزش کل سبد</div>
                <div dir="ltr" className="font-mono tabular-nums text-lg font-bold text-slate-900">
                  {fmtTomanShort(portfolioSummary.total)}
                </div>
              </div>
              <div className="p-3.5 space-y-0.5">
                <div className="text-[11px] text-slate-500">خانه طلای شمش (هدف ۶۰٪ · کف ۴۵٪)</div>
                <div dir="ltr" className="font-mono tabular-nums text-lg font-bold text-amber-700">
                  {fmtTomanShort(portfolioSummary.goldVal)}{' '}
                  <span className="text-xs font-semibold text-slate-500">
                    ({portfolioSummary.goldPct.toFixed(1)}%)
                  </span>
                </div>
              </div>
              <div className="p-3.5 space-y-0.5">
                <div className="text-[11px] text-slate-500">سپر نقد اخزا و مستمری (هدف ۱۵٪)</div>
                <div dir="ltr" className="font-mono tabular-nums text-lg font-bold text-teal-800">
                  {fmtTomanShort(portfolioSummary.akhzaVal)}{' '}
                  <span className="text-xs font-semibold text-slate-500">
                    ({portfolioSummary.akhzaPct.toFixed(1)}%)
                  </span>
                </div>
              </div>
              <div className="p-3.5 space-y-0.5">
                <div className="text-[11px] text-slate-500">بورس، زعفران و اسلیو نقره</div>
                <div dir="ltr" className="font-mono tabular-nums text-lg font-bold text-slate-900">
                  {fmtTomanShort(portfolioSummary.bourseAndSaffronVal + portfolioSummary.silverVal)}{' '}
                  <span className="text-xs font-semibold text-slate-500">
                    ({(portfolioSummary.boursePct + portfolioSummary.silverPct).toFixed(1)}%)
                  </span>
                </div>
              </div>
            </div>

            {/* Horizontal Allocation Bar */}
            <div className="space-y-1.5">
              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                <div
                  className="bg-amber-500 h-full"
                  style={{ width: `${Math.min(100, portfolioSummary.goldPct)}%` }}
                  title={`طلا ${portfolioSummary.goldPct.toFixed(1)}%`}
                />
                {portfolioSummary.silverPct > 0 && (
                  <div
                    className="bg-sky-500 h-full"
                    style={{ width: `${Math.min(100, portfolioSummary.silverPct)}%` }}
                    title={`نقره ${portfolioSummary.silverPct.toFixed(1)}%`}
                  />
                )}
                <div
                  className="bg-teal-600 h-full"
                  style={{ width: `${Math.min(100, portfolioSummary.akhzaPct)}%` }}
                  title={`اخزا ${portfolioSummary.akhzaPct.toFixed(1)}%`}
                />
                <div
                  className="bg-slate-700 h-full"
                  style={{ width: `${Math.min(100, portfolioSummary.boursePct)}%` }}
                  title={`بورس و زعفران ${portfolioSummary.boursePct.toFixed(1)}%`}
                />
              </div>
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> طلا ({portfolioSummary.goldPct.toFixed(1)}٪)
                </span>
                {portfolioSummary.silverPct > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> نقره ({portfolioSummary.silverPct.toFixed(1)}٪)
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-teal-600 inline-block" /> اخزا ({portfolioSummary.akhzaPct.toFixed(1)}٪)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-700 inline-block" /> بورس و زعفران ({portfolioSummary.boursePct.toFixed(1)}٪)
                </span>
              </div>
            </div>

            {showBalanceEditor && (
              <div className="border-t border-slate-100 pt-3 flex flex-wrap items-end gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 font-semibold block">موجودی طلا (میلیارد تومان)</span>
                  <input
                    type="number"
                    dir="ltr"
                    step="0.1"
                    value={editGoldB}
                    onChange={(e) => setEditGoldB(e.target.value)}
                    className="w-40 rounded-md border border-slate-200 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-semibold block">موجودی نقد اخزا (میلیارد تومان)</span>
                  <input
                    type="number"
                    dir="ltr"
                    step="0.1"
                    value={editAkhzaB}
                    onChange={(e) => setEditAkhzaB(e.target.value)}
                    className="w-40 rounded-md border border-slate-200 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleSaveBalanceEditor}
                  className="px-3.5 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold cursor-pointer"
                >
                  ذخیره موجودی واقعی
                </button>
              </div>
            )}
          </section>

          {/* Clean Silver Status Strip (Zero synthetic fallback!) */}
          <section className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            {loadedSilvers.length > 0 ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-slate-700">
                  <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                  <span>
                    اسلیو نقره V32.0 فعال با داده‌های واقعی:{' '}
                    <strong className="text-slate-900">{loadedSilvers.join('، ')}</strong>
                  </span>
                  {quantLoopholeDiagnostics.silverGsr?.available && (
                    <>
                      <span className="text-slate-300">|</span>
                      <span>
                        نسبت GSR:{' '}
                        <strong dir="ltr" className="font-mono tabular-nums text-slate-900">
                          {quantLoopholeDiagnostics.silverGsr.currentRatio.toFixed(2)} (Z={fmtSignedPct(quantLoopholeDiagnostics.silverGsr.zScore, 2).replace('%', '')})
                        </strong>
                      </span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveWorkspaceTab('loophole_lab')}
                  className="text-teal-700 hover:text-teal-800 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  تحلیل آربیتراژ نقره ←
                </button>
              </>
            ) : (
              <>
                <div className="text-slate-600">
                  اسلیو نقره در حالت آماده: برای فعال‌سازی آربیتراژ GSR و حباب NAV نقره، فایل CSV واقعی یکی از نمادهای{' '}
                  <strong className="text-slate-900">نقران، سیلور، نقرآبی، سیمین یا SilverBar</strong> را بارگذاری کنید.
                </div>
                <button
                  type="button"
                  onClick={onGoToDataTab}
                  className="text-teal-700 hover:text-teal-800 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  بارگذاری CSV نقره ←
                </button>
              </>
            )}
          </section>

          {/* Unified Signal Leaderboard (0..100) */}
          <section
            data-testid="v32-unified-leaderboard"
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  جدول یکپارچه قدرت سیگنال‌ها (امتیاز ۰ تا ۱۰۰ — رقابت سرمایه)
                </h3>
                <p className="text-xs text-slate-500">
                  برای مشاهده تفکیک ۴ رکن امتیاز (دماسنج · جاماندگی طلا/GSR · موج Lévy Area · ریزساختار OWN) روی «جزئیات» هر ردیف کلیک کنید.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', label: 'همه نمادها' },
                    { id: 'ENTRIES', label: 'آماده خرید' },
                    { id: 'EXITS', label: 'آماده فروش' },
                    { id: 'SILVER_SAFFRON', label: 'نقره و زعفران' },
                    { id: 'LEVERAGED', label: 'اهرمی' },
                  ] as { id: SignalFilterMode; label: string }[]
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilterMode(f.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      filterMode === f.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredSignals.length === 0 ? (
              <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-6 text-center">
                در این فیلتر، سیگنال فعالی برای تاریخ جاری یافت نشد.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2.5 px-2 font-semibold">نماد و خوشه</th>
                      <th className="py-2.5 px-2 font-semibold">امتیاز یکپارچه</th>
                      <th className="py-2.5 px-2 font-semibold">وضعیت و فرمان</th>
                      <th className="py-2.5 px-2 font-semibold">دماسنج / جاماندگی</th>
                      <th className="py-2.5 px-2 font-semibold">پیشنهاد فردا T+1</th>
                      <th className="py-2.5 px-2 font-semibold">اقدام</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSignals.map((sig) => {
                      const score = sig.unifiedScore ?? sig.confidencePct;
                      const isExpanded = expandedSignalSym === sig.symbol;
                      const isBuy = sig.actionType === 'BUY_TRANCHE' || sig.actionType === 'SNIPER_BUY';
                      const isSell =
                        sig.actionType === 'SELL_TRANCHE' ||
                        sig.actionType === 'SNIPER_BUBBLE_EXIT' ||
                        sig.actionType === 'TRIM_BUBBLE';
                      return (
                        <React.Fragment key={sig.symbol}>
                          <tr className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-2.5 px-2">
                              <div className="flex items-center gap-1.5">
                                {sig.unifiedRank !== undefined && (
                                  <span dir="ltr" className="font-mono text-[11px] font-bold text-teal-700">
                                    #{sig.unifiedRank}
                                  </span>
                                )}
                                <span className="font-bold text-slate-900">{sig.symbol}</span>
                                {sig.heldShares > 0 && (
                                  <span className="text-[10px] font-semibold text-teal-700">
                                    (در سبد)
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500">{sig.clusterLabelFa}</div>
                            </td>

                            <td className="py-2.5 px-2 min-w-[110px]">
                              <div className="flex items-center gap-2">
                                <span
                                  dir="ltr"
                                  className={`font-mono tabular-nums font-bold w-8 ${
                                    sig.antiTrapVetoed
                                      ? 'text-rose-700'
                                      : score >= 75
                                        ? 'text-emerald-700'
                                        : 'text-slate-900'
                                  }`}
                                >
                                  {score}
                                </span>
                                <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden max-w-[72px]">
                                  <div
                                    className={`h-full ${scoreBarColor(score, sig.antiTrapVetoed)}`}
                                    style={{ width: `${Math.min(100, Math.max(4, score))}%` }}
                                  />
                                </div>
                              </div>
                            </td>

                            <td className="py-2.5 px-2">
                              <div
                                className={`font-bold ${
                                  sig.antiTrapVetoed
                                    ? 'text-rose-700'
                                    : isBuy
                                      ? 'text-emerald-700'
                                      : isSell
                                        ? 'text-amber-700'
                                        : 'text-slate-700'
                                }`}
                              >
                                {sig.verdictBadgeFa ?? 'نگهداری آرام'}
                              </div>
                              <div className="text-[11px] text-slate-500 max-w-xs truncate">
                                {sig.commandFa}
                              </div>
                            </td>

                            <td className="py-2.5 px-2">
                              <div dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800">
                                T={sig.thermometer.toFixed(0)}
                                {sig.silverGsrZScore !== null && sig.silverGsrZScore !== undefined
                                  ? ` · GSR Z=${sig.silverGsrZScore >= 0 ? '+' : ''}${sig.silverGsrZScore.toFixed(1)}`
                                  : sig.isLaggingGoldSma90
                                    ? ' · Lag Gold'
                                    : ''}
                              </div>
                              <div dir="ltr" className="text-[11px] font-mono tabular-nums text-slate-500">
                                {Math.round(sig.priceToman).toLocaleString('en-US')} T · BPR {sig.bpr3d.toFixed(2)}
                              </div>
                            </td>

                            <td className="py-2.5 px-2">
                              {sig.recommendedToman > 0 ? (
                                <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                                  {fmtTomanShort(sig.recommendedToman)}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>

                            <td className="py-2.5 px-2">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedSignalSym((prev) =>
                                      prev === sig.symbol ? null : sig.symbol
                                    )
                                  }
                                  className="px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  {isExpanded ? 'بستن' : 'جزئیات'}
                                </button>
                                {(isBuy || isSell) && (
                                  <button
                                    type="button"
                                    onClick={() => openQuickTradeModal(sig)}
                                    className="px-2 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    ثبت
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Expandable Score Breakdown Drawer */}
                          {isExpanded && (
                            <tr className="bg-slate-50/90">
                              <td colSpan={6} className="p-3.5 space-y-2.5">
                                {sig.unifiedBreakdown && (
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                                    <div className="bg-white rounded-md p-2.5">
                                      <div className="text-slate-500">عمق دماسنج (۰–۵۰)</div>
                                      <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                        {sig.unifiedBreakdown.thermometerDepthPts.toFixed(1)} / 50
                                      </div>
                                    </div>
                                    <div className="bg-white rounded-md p-2.5">
                                      <div className="text-slate-500">جاماندگی طلا / GSR (۰–۲۰)</div>
                                      <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                        {sig.unifiedBreakdown.goldRelativeLagPts.toFixed(1)} / 20
                                      </div>
                                    </div>
                                    <div className="bg-white rounded-md p-2.5">
                                      <div className="text-slate-500">تایید Lévy Area (۰–۱۵)</div>
                                      <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                        {sig.unifiedBreakdown.levyAreaConfirmPts.toFixed(1)} / 15
                                      </div>
                                    </div>
                                    <div className="bg-white rounded-md p-2.5">
                                      <div className="text-slate-500">ریزساختار OWN (۰–۱۵)</div>
                                      <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                        {sig.unifiedBreakdown.ownMicrostructurePts.toFixed(1)} / 15
                                      </div>
                                    </div>
                                  </div>
                                )}
                                {sig.antiTrapVetoed && sig.antiTrapReasonFa && (
                                  <div className="flex items-center gap-2 text-xs text-rose-800 font-semibold">
                                    <ShieldAlert className="w-4 h-4 shrink-0" />
                                    <span>{sig.antiTrapReasonFa}</span>
                                  </div>
                                )}
                                <div className="text-xs text-slate-600 leading-5">
                                  {sig.rationaleFa}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: UNIFIED V32.0 BACKTEST & REALITY-CHECK AUDIT                   */}
      {/* ===================================================================== */}
      {activeWorkspaceTab === 'audit' && (
        <div className="space-y-5" data-testid="v32-audit-view">
          {!auditBundle ? (
            <section className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
              <AlertTriangle className="w-7 h-7 text-amber-600 mx-auto" />
              <h3 className="text-sm font-bold text-slate-900">در انتظار بارگذاری فایل‌های واقعی بازار</h3>
              <p className="text-xs text-slate-500">
                برای اجرای بکتست یکپارچه V32.0 و بررسی ۵ دروازه واقع‌گرایی، ابتدا فایل‌های CSV قیمت (حداقل یک صندوق طلا) را آپلود کنید.
              </p>
              <button
                type="button"
                onClick={onGoToDataTab}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                <span>بارگذاری فایل‌های واقعی</span>
              </button>
            </section>
          ) : (
            <>
              {/* Key Performance Comparison Strip */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      ممیزی عملکرد واقعی بنکدار آنلاین V32.0 ({auditBundle.core.overlapStartJDate} تا {auditBundle.core.overlapEndJDate})
                    </h3>
                    <p className="text-xs text-slate-500">
                      شاخص مرجع طلا: {auditBundle.core.goldBenchmarkSymbol} · سرمایه پایه ۶۶ میلیارد تومان · اجرای قطعی T+1 با سقف ADTV 10%
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="v32-download-json"
                      onClick={handleDownloadV32Json}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>دانلود JSON ممیزی V32.0</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadTradesCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV معاملات</span>
                    </button>
                    <button
                      type="button"
                      onClick={onGoToScenariosTab}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      ماتریس کامل سناریوها ←
                    </button>
                  </div>
                </div>

                {/* Primary KPI Row */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-100 bg-slate-50/70 rounded-lg text-xs">
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">CAGR اسمی V32.0</div>
                    <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-teal-800">
                      {auditBundle.core.cagrPct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">بازده حقیقی (بالای CPI)</div>
                    <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-emerald-700">
                      {fmtSignedPct(auditBundle.core.realCagrPct, 1)}
                    </div>
                  </div>
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">حداکثر افت (Max DD)</div>
                    <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-900">
                      -{auditBundle.core.maxDdPct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">استرس خشن ۵٪ RT</div>
                    <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-900">
                      {auditBundle.stress5.cagrPct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">سبد غیرفعال ۶۶/۳۴</div>
                    <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-700">
                      {(coreAudit?.passive6634CagrPct ?? 0).toFixed(1)}%
                    </div>
                  </div>
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">بنچمارک ۱۰۰٪ طلا</div>
                    <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-amber-700">
                      {auditBundle.core.goldCagrPct.toFixed(1)}%
                    </div>
                  </div>
                </div>

                {/* 5/5 Reality-Check Gates */}
                {gates && (
                  <div className="space-y-2.5 pt-2 border-t border-slate-100">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-slate-900 flex items-center gap-1.5">
                        <Shield className="w-4 h-4 text-teal-700 shrink-0" />
                        دروازه‌های ممیزی واقع‌گرایی V32.0 ({gates.passedCount}/{gates.totalGates})
                      </span>
                      <span className="text-[11px] text-slate-500">
                        امتیاز میانگین سیگنال اجراشده:{' '}
                        <strong dir="ltr" className="font-mono text-slate-800">
                          {coreAudit?.unifiedArbiterSummary?.avgExecutedUnifiedScore ?? 0}/100
                        </strong>
                        {' · '}وتوی ضدتله صف خرید:{' '}
                        <strong dir="ltr" className="font-mono text-slate-800">
                          {coreAudit?.unifiedArbiterSummary?.antiTrapVetoesCount ?? 0}
                        </strong>
                        {' · '}خرده‌سفارش:{' '}
                        <strong dir="ltr" className="font-mono text-emerald-700">
                          {coreAudit?.dustOrdersCount ?? 0}
                        </strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
                      {[
                        {
                          label: '۱. سلامت بنچمارک طلا و ۶۶/۳۴',
                          ok: gates.gate1BenchmarkIntegrity,
                          detail: `طلا ${gates.details.goldCagrPct.toFixed(1)}% · ۶۶/۳۴ ${gates.details.passive6634CagrPct.toFixed(1)}%`,
                        },
                        {
                          label: '۲. فعالیت باکت‌ها و ۰ خرده‌سفارش',
                          ok: gates.gate2BucketsUnfrozen,
                          detail: `بخشی ${gates.details.sectorEtfTrades} · لیدر ${gates.details.curatedStockTrades} · زعفران ${gates.details.saffronTrades}`,
                        },
                        {
                          label: '۳. تفکیک ابلیشن تیک‌ها',
                          ok: gates.gate3AblationDistinct,
                          detail: `${gates.details.distinctAblationEquities} خروجی متمایز`,
                        },
                        {
                          label: '۴. بازده حقیقی یا شکست ۶۶/۳۴ در ۵٪',
                          ok: gates.gate4RealisticRealCagr,
                          detail: `حقیقی ${fmtSignedPct(gates.details.realCagrPct, 1)}`,
                        },
                        {
                          label: '۵. پایداری حساسیت ±۱۰٪ (≤ ۴٪)',
                          ok: gates.gate5SensitivityStable,
                          detail:
                            gates.details.sensitivitySpreadPct !== null
                              ? `پراکندگی ${gates.details.sensitivitySpreadPct.toFixed(2)}%`
                              : 'محاسبه‌نشده',
                        },
                      ].map((g) => (
                        <div
                          key={g.label}
                          className={`rounded-lg p-2.5 ${
                            g.ok ? 'bg-emerald-50/70 text-emerald-950' : 'bg-amber-50/70 text-amber-950'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 font-bold text-[11px]">
                            <span className="truncate">{g.label}</span>
                            {g.ok ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                            )}
                          </div>
                          <div className="text-[11px] opacity-80 mt-1">{g.detail}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Blind OOS 1404-1405 Strip */}
                {auditBundle.oos.available && (
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-teal-700 shrink-0" />
                      <span className="font-bold text-slate-900">
                        آزمون کور خارج از نمونه ({auditBundle.oos.windowStartJDate} تا {auditBundle.oos.windowEndJDate}):
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums" dir="ltr">
                      <span className="font-bold text-teal-800">
                        V32.0: {auditBundle.oos.v31CagrPct.toFixed(1)}%
                      </span>
                      <span className="text-slate-600">
                        5% Stress: {auditBundle.oos.v31Stress5CagrPct.toFixed(1)}%
                      </span>
                      <span className="text-slate-600">
                        Passive 66/34: {auditBundle.oos.passive6634CagrPct.toFixed(1)}%
                      </span>
                      <span className="text-amber-700">
                        100% Gold: {auditBundle.oos.gold100CagrPct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                )}
              </section>

              {/* Compact Control Checkboxes Panel */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <SlidersHorizontal className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>تنظیمات کنترلی باکت‌ها و حفاظ‌های V32.0</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRerunCounter((c) => c + 1);
                      onRerunWithCheckboxes(activeCheckboxes);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>بازمحاسبه بکتست V32.0</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {(
                    [
                      { key: 'enableCoreBullionGold', label: 'خانه طلای شمش ۶۰٪ (کف ۴۵٪)' },
                      { key: 'enableSectorEtfs', label: '۴ صندوق بخشی عمیق (پالایش، پتروآگاه، استیل، متال)' },
                      { key: 'enableIndividualStocks', label: '۵ لیدر صادراتی منتخب (فملی، فولاد، نوری، شپدیس، شپنا)' },
                      { key: 'enableSaffronEtf', label: 'زعفران فصلی مهر تا بهمن (سقف ۱۰٪)' },
                      { key: 'enableSilverArbitrage', label: 'اسلیو نقره V32.0 (GSR + آربیتراژ NAV · سقف ۱۵٪)' },
                      { key: 'enableLeveragedSniper', label: 'باکت اهرمی اختیاری ۵٪ (پیش‌فرض خاموش)' },
                      { key: 'enableNavDiscountAlarm', label: 'آلارم تخفیف و حباب NAV' },
                      { key: 'enableOwnMicrostructureAlarms', label: 'آلارم ریزساختار OWN و وتوی ضدتله' },
                      { key: 'enableProtectionsAndBrake', label: 'حفاظ صف/مجمع و ترمز افت (-۱۲٪ / -۱۶٪)' },
                    ] as { key: keyof V31Checkboxes; label: string }[]
                  ).map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2 rounded-lg bg-slate-50/70 px-3 py-2 cursor-pointer hover:bg-slate-100/80"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(activeCheckboxes[item.key])}
                        onChange={() => handleToggleCheckbox(item.key)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span className="text-slate-800">{item.label}</span>
                    </label>
                  ))}
                </div>
              </section>

              {/* Collapsed-by-default Secondary Legacy Charts Accordion */}
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <button
                  type="button"
                  data-testid="v32-legacy-charts-accordion"
                  onClick={() => setShowLegacyPanels((v) => !v)}
                  className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 cursor-pointer"
                >
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      نمودارها و تحلیل‌های تخصصی تکمیلی (ریسک D3، سقف نوسان باکت‌ها، حباب روزانه/ماهانه و ۴ رکن کوانت)
                    </div>
                    <div className="text-xs text-slate-500">
                      به‌صورت پیش‌فرض بسته است تا صفحه ممیزی خلوت و سریع بماند — برای مشاهده کامل کلیک کنید.
                    </div>
                  </div>
                  {showLegacyPanels ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {showLegacyPanels && (
                  <div className="p-5 border-t border-slate-100 space-y-6">
                    <BucketFluctuationRechartsPanel
                      liveQuotes={liveQuotes}
                      vault={vault}
                      activeCheckboxes={activeCheckboxes}
                    />
                    <DrawdownRiskAttributionD3 result={auditBundle.core} />
                    <SymbolBubbleMathLab liveQuotes={liveQuotes} />
                    <BullionStatArbBacktestPanel />
                    <FourPillarQuantLabPanel liveQuotes={liveQuotes} />
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: ARBITRAGE TOOLS & ADVANCED LAB                                 */}
      {/* ===================================================================== */}
      {activeWorkspaceTab === 'loophole_lab' && (
        <IranQuantLoopholeLab
          ctx={ctx}
          vault={vault}
          liveQuotes={liveQuotes}
          diagnostics={quantLoopholeDiagnostics}
          onGoToDataTab={onGoToDataTab}
        />
      )}

      {/* ===================================================================== */}
      {/* QUICK TRADE RECORDING MODAL                                           */}
      {/* ===================================================================== */}
      {tradeModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4 shadow-lg">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                ثبت {tradeModal.side === 'BUY' ? 'خرید' : 'فروش'} «{tradeModal.symbol}» در دفتر حساب
              </h4>
              <button
                type="button"
                aria-label="بستن"
                onClick={() => setTradeModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">قیمت اجرا (تومان)</span>
                <input
                  type="number"
                  dir="ltr"
                  value={tradeModal.priceToman}
                  onChange={(e) => {
                    const px = Math.max(1, Number(e.target.value) || 1);
                    setTradeModal((m) =>
                      m ? { ...m, priceToman: px, amountToman: m.shares * px } : null
                    );
                  }}
                  className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">تعداد سهم / واحد</span>
                <input
                  type="number"
                  dir="ltr"
                  value={tradeModal.shares}
                  onChange={(e) => {
                    const sh = Math.max(1, Math.floor(Number(e.target.value) || 1));
                    setTradeModal((m) =>
                      m ? { ...m, shares: sh, amountToman: sh * m.priceToman } : null
                    );
                  }}
                  className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 font-mono tabular-nums"
                />
              </label>
            </div>

            <div className="bg-slate-50 rounded-lg p-3 flex items-center justify-between text-xs">
              <span className="text-slate-600">ارزش کل معامله:</span>
              <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                {fmtTomanShort(tradeModal.amountToman)}
              </span>
            </div>

            {tradeError && (
              <div className="text-xs text-rose-700 bg-rose-50 rounded-lg p-2.5">{tradeError}</div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTradeModal(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={handleSubmitQuickTrade}
                className="px-4 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
              >
                ثبت نهایی معامله
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
