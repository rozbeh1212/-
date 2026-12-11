'use client';

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  CapitalDestination,
  evaluateExecutionPlan,
  ExecutionActionVerdict,
  ExecutionAdvisorPlan,
  ExecutionRigourLevel,
  ExecutionSliceStep,
  OrderSide,
} from '@/lib/quant/executionTimingAdvisor';
import { parseNumericInput } from '@/lib/quant/orderValidation';
import {
  calculateOrderCostBreakdown,
  suggestSlippagePct,
} from '@/lib/quant/orderCostCalculator';
import {
  checkRialTomanTypo,
  getTehranMarketStatus,
  rialToToman,
} from '@/lib/quant/persianFormat';
import { resolveAssetSpec } from '@/lib/quant/registry';
import {
  DEFAULT_TSETMC_WATCHLIST,
  normalizePersianSymbol,
  TsetmcExecutionSnapshot,
  TsetmcTickerQuote,
} from '@/lib/quant/tsetmcService';
import { VaultState } from '@/lib/quant/types';
import {
  DEFAULT_LIVE_RISK_SETTINGS,
  evaluateAdtvSlippageAlert,
  LiveRiskControlSettings,
} from '@/lib/quant/portfolioOptimization';
import AdtvSlippageAlertBanner from './AdtvSlippageAlertBanner';
import OrderCostReceiptCard from './OrderCostReceiptCard';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Copy,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';

export interface AdvisorSignalPreset {
  id: string;
  symbol: string;
  side: OrderSide;
  suggestedShares: number;
  labelFa?: string;
  reasonFa?: string;
}

export interface AdvisorExternalOrderRequest {
  id: number;
  symbol: string;
  side: OrderSide;
  shares: number;
  reasonFa?: string;
}

interface ExecutionTimingAdvisorCardProps {
  marketCtx: PrecomputedMarket;
  vault: VaultState;
  practiceMode: boolean;
  liveQuotes?: TsetmcTickerQuote[];
  actionableSignals?: AdvisorSignalPreset[];
  externalOrderRequest?: AdvisorExternalOrderRequest | null;
  onCommitExecutedTrade?: (params: {
    symbol: string;
    side: OrderSide;
    shares: number;
    priceToman: number;
    noteFa?: string;
  }) => { ok: boolean; message: string };
  liveRiskSettings?: LiveRiskControlSettings;
  onUpdateLiveRiskSettings?: (next: LiveRiskControlSettings) => void;
}

interface SnapshotFetchState {
  key: string;
  data: TsetmcExecutionSnapshot | null;
  error: string | null;
}

interface DailyPersistedProgress {
  symbol: string;
  side: OrderSide;
  targetShares: string;
  executedShares: string;
  bookedShares: number;
  destination: CapitalDestination;
}

interface AdvisorFeedback {
  type: 'ok' | 'info' | 'warn' | 'err';
  text: string;
}

const DESTINATION_OPTIONS: { value: CapitalDestination; labelFa: string }[] = [
  { value: 'SAME_BROKER_FIXED_INCOME', labelFa: 'پارک در درآمد ثابت همان کارگزاری (T+0)' },
  { value: 'SAME_BROKER_GOLD', labelFa: 'چرخش هم‌روز به صندوق طلا' },
  { value: 'EQUITY_ROTATION', labelFa: 'چرخش به سهام یا صندوق بخشی دیگر' },
  { value: 'BANK_WITHDRAWAL', labelFa: 'برداشت به حساب بانکی (تسویه T+1 / T+2)' },
];

const STALE_TAB_WAKE_MS = 90_000;
const SSR_DETERMINISTIC_DATE_MS = Date.parse('2026-10-28T07:30:00Z');
const clockListeners = new Set<() => void>();
let clockIntervalId: number | null = null;
let clientClockSnapshotMs = SSR_DETERMINISTIC_DATE_MS;

function subscribeClientClock(listener: () => void): () => void {
  clockListeners.add(listener);
  if (typeof window !== 'undefined' && clockIntervalId === null) {
    clientClockSnapshotMs = Date.now();
    clockIntervalId = window.setInterval(() => {
      clientClockSnapshotMs = Date.now();
      clockListeners.forEach((fn) => fn());
    }, 30_000);
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockIntervalId !== null) {
      window.clearInterval(clockIntervalId);
      clockIntervalId = null;
    }
  };
}

function getClientClockMs(): number | null {
  if (typeof window === 'undefined') return null;
  if (clientClockSnapshotMs === SSR_DETERMINISTIC_DATE_MS) {
    clientClockSnapshotMs = Date.now();
  }
  return clientClockSnapshotMs;
}

function getServerClockMs(): number | null {
  return null;
}

function formatInt(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Math.round(val).toLocaleString('en-US');
}

function formatTomanNum(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Number.isInteger(val)
    ? val.toLocaleString('en-US')
    : val.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function formatCompactToman(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0 تومان';
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)} میلیارد تومان`;
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} میلیون تومان`;
  return `${formatTomanNum(Math.round(val))} تومان`;
}

function formatCompactShares(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1)}K`;
  return formatInt(vol);
}

/** Dark-Cockpit verdict styling: calm & neutral unless real urgency/risk exists */
function getDarkCockpitVerdictStyle(verdict: ExecutionActionVerdict, hasHighRisk: boolean): {
  surface: string;
  accentText: string;
  labelFa: string;
} {
  if (verdict === 'EMERGENCY_EXIT' || hasHighRisk) {
    return {
      surface: 'bg-rose-50 border-rose-300',
      accentText: 'text-rose-900',
      labelFa: 'اضطراری — اقدام فوری',
    };
  }
  switch (verdict) {
    case 'COMPLETED':
      return {
        surface: 'bg-emerald-50/70 border-emerald-200',
        accentText: 'text-emerald-900',
        labelFa: 'تکمیل شده',
      };
    case 'OPPORTUNITY_NOW':
      return {
        surface: 'bg-teal-50/80 border-teal-200',
        accentText: 'text-teal-950',
        labelFa: 'فرصت قیمتی NAV',
      };
    case 'EXECUTE_NOW':
    case 'EXECUTE_SLICED_NOW':
      return {
        surface: 'bg-white border-teal-300',
        accentText: 'text-teal-900',
        labelFa: 'پنجره اجرا باز است',
      };
    case 'WAIT_FOR_WINDOW':
    default:
      return {
        surface: 'bg-white border-slate-200',
        accentText: 'text-slate-900',
        labelFa: 'صبر تا پنجره امن',
      };
  }
}

function getRigourShortTag(level: ExecutionRigourLevel): string {
  switch (level) {
    case 'NONE_COMPLETED':
      return 'تکمیل شده';
    case 'SIMPLE_ONE_SHOT':
      return 'اجرای یکجا (بدون نیاز به وسواس)';
    case 'LIGHT_SLICING':
      return 'پله‌بندی سبک (۲ تا ۳ پله)';
    case 'STRICT_INSTITUTIONAL':
      return 'حجم سنگین — پله‌بندی الزامی';
  }
}

function computeLocalDatasetStats(
  marketCtx: PrecomputedMarket,
  symbol: string
): {
  latestPriceRial: number;
  adv20Shares: number;
  adv20ValueToman: number;
} {
  const norm = normalizePersianSymbol(symbol);
  const directBars =
    marketCtx.datasets[symbol] ??
    Object.entries(marketCtx.datasets).find(
      ([k]) => normalizePersianSymbol(k) === norm
    )?.[1];

  if (!directBars || directBars.length === 0) {
    return { latestPriceRial: 0, adv20Shares: 0, adv20ValueToman: 0 };
  }

  let latestToman = 0;
  for (let i = directBars.length - 1; i >= 0; i -= 1) {
    const p = directBars[i]?.adjFinal || directBars[i]?.adjClose || 0;
    if (p > 0) {
      latestToman = p;
      break;
    }
  }

  const activeBars = directBars.filter((b) => b.volume > 0).slice(-20);
  const adv20Shares =
    activeBars.length > 0
      ? Math.round(activeBars.reduce((acc, b) => acc + b.volume, 0) / activeBars.length)
      : 0;
  const adv20ValueToman =
    activeBars.length > 0
      ? Math.round(
          activeBars.reduce(
            (acc, b) => acc + b.volume * (b.adjFinal || b.adjClose || latestToman),
            0
          ) / activeBars.length
        )
      : 0;

  return {
    latestPriceRial: Math.round(latestToman * 10),
    adv20Shares,
    adv20ValueToman,
  };
}

export default function ExecutionTimingAdvisorCard({
  marketCtx,
  vault,
  practiceMode,
  liveQuotes = [],
  actionableSignals = [],
  externalOrderRequest = null,
  onCommitExecutedTrade,
  liveRiskSettings = DEFAULT_LIVE_RISK_SETTINGS,
  onUpdateLiveRiskSettings,
}: ExecutionTimingAdvisorCardProps) {
  const symbolOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const addSym = (s: string) => {
      const clean = s.trim();
      if (!clean) return;
      const norm = normalizePersianSymbol(clean);
      if (seen.has(norm)) return;
      seen.add(norm);
      list.push(clean);
    };

    if (externalOrderRequest?.symbol) addSym(externalOrderRequest.symbol);
    actionableSignals.forEach((s) => addSym(s.symbol));
    Object.keys(vault.positions).forEach((s) => addSym(s));
    DEFAULT_TSETMC_WATCHLIST.forEach((s) => addSym(s));
    Object.keys(marketCtx.datasets).forEach((s) => addSym(s));
    return list;
  }, [externalOrderRequest, actionableSignals, vault.positions, marketCtx.datasets]);

  const initialSignal = actionableSignals[0] ?? null;
  const initialSymbol = initialSignal?.symbol ?? symbolOptions[0] ?? 'عیار';
  const initialHeldShares = vault.positions[initialSymbol]?.shares ?? 0;
  const [selectedSymbol, setSelectedSymbol] = useState<string>(initialSymbol);
  const [side, setSide] = useState<OrderSide>(
    initialSignal?.side ?? (initialHeldShares > 0 ? 'SELL' : 'BUY')
  );
  const [destination, setDestination] = useState<CapitalDestination>('SAME_BROKER_FIXED_INCOME');
  const [targetSharesInput, setTargetSharesInput] = useState<string>(
    initialSignal && initialSignal.suggestedShares > 0
      ? String(initialSignal.suggestedShares)
      : practiceMode
      ? '500'
      : '100000'
  );
  const [executedSharesInput, setExecutedSharesInput] = useState<string>('0');
  const [bookedSharesInVault, setBookedSharesInVault] = useState<number>(0);

  // Inline Per-Slice Check-Off state (zero 2-button disconnect!)
  const [activeSliceConfirmIdx, setActiveSliceConfirmIdx] = useState<number | null>(null);
  const [sliceFillPriceInput, setSliceFillPriceInput] = useState<string>('');
  const [customManualOpen, setCustomManualOpen] = useState<boolean>(false);
  const [customManualSharesInput, setCustomManualSharesInput] = useState<string>('');
  const [customManualPriceInput, setCustomManualPriceInput] = useState<string>('');

  // Interactive All-In Cost Receipt user overrides
  const [receiptPriceInput, setReceiptPriceInput] = useState<string>('');
  const [customSlippagePct, setCustomSlippagePct] = useState<number | null>(null);
  const [errorBufferPct, setErrorBufferPct] = useState<number>(0.5);

  // Collapsible Microstructure & 5-Level Orderbook drawer (closed by default for calm UI)
  const [detailsDrawerOpen, setDetailsDrawerOpen] = useState<boolean>(false);
  const [pastedOrderbook, setPastedOrderbook] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);
  const [feedback, setFeedback] = useState<AdvisorFeedback | null>(null);
  const [linkedSignalNote, setLinkedSignalNote] = useState<string | null>(null);

  const lastHandledExternalIdRef = useRef<number | null>(null);
  const lastQuoteFetchedAtRef = useRef<number>(0);
  const progressLoadedKeyRef = useRef<string | null>(null);

  // Hydration-safe Tehran clock
  const clientClockMs = useSyncExternalStore(
    subscribeClientClock,
    getClientClockMs,
    getServerClockMs
  );
  const effectiveNowMs = clientClockMs ?? SSR_DETERMINISTIC_DATE_MS;

  const dailyStorageKey = useMemo(() => {
    if (clientClockMs === null) return null;
    const tehranDay = getTehranMarketStatus(new Date(clientClockMs)).tehranIsoDate;
    return `banker_exec_progress_v1_${practiceMode ? 'practice' : 'main'}_${tehranDay}`;
  }, [clientClockMs, practiceMode]);

  // Restore today's slice progress on mount/mode change
  useEffect(() => {
    if (!dailyStorageKey || progressLoadedKeyRef.current === dailyStorageKey) return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      progressLoadedKeyRef.current = dailyStorageKey;
      if (externalOrderRequest && lastHandledExternalIdRef.current !== externalOrderRequest.id) {
        return;
      }
      try {
        const raw = window.localStorage.getItem(dailyStorageKey);
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<DailyPersistedProgress>;
        if (parsed.symbol && typeof parsed.symbol === 'string') setSelectedSymbol(parsed.symbol);
        if (parsed.side === 'BUY' || parsed.side === 'SELL') setSide(parsed.side);
        if (typeof parsed.targetShares === 'string' && parsed.targetShares.trim()) {
          setTargetSharesInput(parsed.targetShares);
        }
        if (typeof parsed.executedShares === 'string' && parsed.executedShares.trim()) {
          setExecutedSharesInput(parsed.executedShares);
        }
        if (
          typeof parsed.bookedShares === 'number' &&
          Number.isFinite(parsed.bookedShares) &&
          parsed.bookedShares >= 0
        ) {
          setBookedSharesInVault(Math.round(parsed.bookedShares));
        }
        if (
          parsed.destination === 'SAME_BROKER_FIXED_INCOME' ||
          parsed.destination === 'SAME_BROKER_GOLD' ||
          parsed.destination === 'EQUITY_ROTATION' ||
          parsed.destination === 'BANK_WITHDRAWAL'
        ) {
          setDestination(parsed.destination);
        }
      } catch {
        // Ignore corrupt progress storage
      }
    });
    return () => {
      active = false;
    };
  }, [dailyStorageKey, externalOrderRequest]);

  // Persist daily slice execution & vault-booked counts
  useEffect(() => {
    if (!dailyStorageKey || progressLoadedKeyRef.current !== dailyStorageKey) return;
    try {
      const payload: DailyPersistedProgress = {
        symbol: selectedSymbol,
        side,
        targetShares: targetSharesInput,
        executedShares: executedSharesInput,
        bookedShares: bookedSharesInVault,
        destination,
      };
      window.localStorage.setItem(dailyStorageKey, JSON.stringify(payload));
    } catch {
      // Non-fatal quota error
    }
  }, [
    dailyStorageKey,
    selectedSymbol,
    side,
    targetSharesInput,
    executedSharesInput,
    bookedSharesInVault,
    destination,
  ]);

  // Receive 1-click signal bridge from TodayCockpitView or MarketAndChartView
  useEffect(() => {
    if (!externalOrderRequest) return;
    if (lastHandledExternalIdRef.current === externalOrderRequest.id) return;
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      lastHandledExternalIdRef.current = externalOrderRequest.id;
      setSelectedSymbol(externalOrderRequest.symbol);
      setSide(externalOrderRequest.side);
      if (externalOrderRequest.shares > 0) {
        setTargetSharesInput(String(Math.round(externalOrderRequest.shares)));
        setExecutedSharesInput('0');
        setBookedSharesInVault(0);
        setActiveSliceConfirmIdx(null);
        setSliceFillPriceInput('');
        setReceiptPriceInput('');
        setCustomSlippagePct(null);
      }
      setLinkedSignalNote(externalOrderRequest.reasonFa ?? null);
      setFeedback({
        type: 'info',
        text: `سفارش ${externalOrderRequest.side === 'BUY' ? 'خرید' : 'فروش'} ${externalOrderRequest.symbol} (${formatInt(externalOrderRequest.shares)} سهم) در میز اجرا آماده شد.`,
      });
    });
    return () => {
      active = false;
    };
  }, [externalOrderRequest]);

  // Tab-wake stale-quote detection (>90s idle -> refresh live TSETMC)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (
        lastQuoteFetchedAtRef.current > 0 &&
        Date.now() - lastQuoteFetchedAtRef.current > STALE_TAB_WAKE_MS
      ) {
        setRefreshNonce((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // Keyed live TSETMC fetch
  const requestKey = `${selectedSymbol}|${refreshNonce}`;
  const [fetchState, setFetchState] = useState<SnapshotFetchState>({
    key: '',
    data: null,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const qs = new URLSearchParams({ symbol: selectedSymbol });
    if (refreshNonce > 0) qs.set('refresh', '1');

    fetch(`/api/tsetmc/execution-snapshot?${qs.toString()}`, {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as TsetmcExecutionSnapshot;
      })
      .then((json) => {
        if (cancelled) return;
        lastQuoteFetchedAtRef.current = Date.now();
        setFetchState({ key: requestKey, data: json, error: null });
      })
      .catch((err) => {
        if (cancelled || controller.signal.aborted) return;
        setFetchState({
          key: requestKey,
          data: null,
          error: err instanceof Error ? err.message : 'خطا در اتصال به TSETMC',
        });
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [requestKey, selectedSymbol, refreshNonce]);

  const isLoading = fetchState.key !== requestKey;
  const liveSnapshot = fetchState.key === requestKey ? fetchState.data : null;
  const fetchError = fetchState.key === requestKey ? fetchState.error : null;

  const localStats = useMemo(
    () => computeLocalDatasetStats(marketCtx, selectedSymbol),
    [marketCtx, selectedSymbol]
  );

  const parsedTargetShares = Math.max(0, Math.round(parseNumericInput(targetSharesInput) ?? 0));
  const parsedExecutedShares = Math.max(
    0,
    Math.min(parsedTargetShares, Math.round(parseNumericInput(executedSharesInput) ?? 0))
  );
  const effectiveBookedShares = Math.min(bookedSharesInVault, parsedExecutedShares);

  const matchedLiveQuote = useMemo(() => {
    const targetNorm = normalizePersianSymbol(selectedSymbol);
    return (
      liveQuotes.find((q) => normalizePersianSymbol(q.symbol) === targetNorm) ?? null
    );
  }, [liveQuotes, selectedSymbol]);

  const immediateReferencePriceRial =
    matchedLiveQuote?.lastPriceRial ||
    matchedLiveQuote?.finalPriceRial ||
    localStats.latestPriceRial;

  const plan: ExecutionAdvisorPlan = useMemo(() => {
    const spec = resolveAssetSpec(selectedSymbol);
    return evaluateExecutionPlan({
      symbol: selectedSymbol,
      side,
      totalTargetShares: parsedTargetShares,
      alreadyExecutedShares: parsedExecutedShares,
      category: spec?.category,
      referencePriceRial: immediateReferencePriceRial,
      brokerDiscountPct: vault.brokerDiscountPct ?? 0,
      liveSnapshot,
      fallbackAdv20Shares: localStats.adv20Shares,
      fallbackAdv20ValueToman: localStats.adv20ValueToman,
      pastedOrderbookText: pastedOrderbook,
      capitalDestination: destination,
      practiceMode,
      now: new Date(effectiveNowMs),
    });
  }, [
    selectedSymbol,
    side,
    parsedTargetShares,
    parsedExecutedShares,
    immediateReferencePriceRial,
    vault.brokerDiscountPct,
    localStats,
    liveSnapshot,
    pastedOrderbook,
    destination,
    practiceMode,
    effectiveNowMs,
  ]);

  const heldSharesInVault = useMemo(() => {
    const norm = normalizePersianSymbol(selectedSymbol);
    const direct =
      vault.positions[selectedSymbol] ??
      Object.entries(vault.positions).find(
        ([k]) => normalizePersianSymbol(k) === norm
      )?.[1];
    return direct?.shares ? Math.round(direct.shares) : 0;
  }, [vault.positions, selectedSymbol]);

  // Slippage & Receipt calculation
  const autoSlippagePct = useMemo(
    () =>
      suggestSlippagePct({
        category: plan.category,
        remainingAdvPct: plan.remainingAdvPct,
        orderbookSpreadPct: plan.orderbook?.spreadPct ?? null,
        remainingValueToman: plan.remainingValueToman,
      }),
    [plan.category, plan.remainingAdvPct, plan.orderbook?.spreadPct, plan.remainingValueToman]
  );
  const effectiveSlippagePct = customSlippagePct ?? autoSlippagePct;

  const livePriceToman =
    plan.recommendedLimitPriceToman > 0
      ? plan.recommendedLimitPriceToman
      : plan.effectivePriceToman;

  const receiptCustomPrice = parseNumericInput(receiptPriceInput);
  const receiptPriceToman =
    receiptPriceInput.trim() !== '' && receiptCustomPrice && receiptCustomPrice > 0
      ? receiptCustomPrice
      : livePriceToman;

  const sharesForReceipt = plan.remainingShares > 0 ? plan.remainingShares : parsedTargetShares;

  const adtvAssessment = useMemo(() => {
    const norm = normalizePersianSymbol(selectedSymbol);
    const bars =
      marketCtx.datasets[selectedSymbol] ??
      Object.entries(marketCtx.datasets).find(
        ([k]) => normalizePersianSymbol(k) === norm
      )?.[1];
    return evaluateAdtvSlippageAlert({
      symbol: selectedSymbol,
      side,
      orderShares: sharesForReceipt,
      priceToman: livePriceToman,
      bars,
      adtvSharesOverride: localStats.adv20Shares > 0 ? localStats.adv20Shares : undefined,
      warningThresholdPct: liveRiskSettings.adtvWarningThresholdPct,
      criticalThresholdPct: liveRiskSettings.adtvCriticalThresholdPct,
    });
  }, [
    selectedSymbol,
    side,
    sharesForReceipt,
    livePriceToman,
    marketCtx.datasets,
    localStats.adv20Shares,
    liveRiskSettings.adtvWarningThresholdPct,
    liveRiskSettings.adtvCriticalThresholdPct,
  ]);

  // Quick preview receipt for settlement note
  const settlementNoteFa =
    side === 'SELL'
      ? destination === 'BANK_WITHDRAWAL'
        ? plan.category === 'STOCK'
          ? 'تسویه بانکی سهام T+2 کاری است (۲ روز کاری پس از فروش با لحاظ تعطیلات رسمی).'
          : 'تسویه بانکی صندوق‌ها T+1 کاری است (روز کاری بعد).'
        : 'در صورت خرید هم‌روز داخل همان کارگزاری، قدرت خرید بلافاصله (T+0) فعال است.'
      : undefined;

  const handleCopy = (key: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  /** Unified atomic slice commit: validates 10x Rial/Toman typo, books to PMS Vault, AND updates slice progress in ONE click! */
  const commitFillAtomically = (sharesToBook: number, customPriceRaw: string, sliceLabel: string) => {
    if (!onCommitExecutedTrade) return;
    if (sharesToBook <= 0) {
      setFeedback({ type: 'warn', text: 'تعداد سهام برای ثبت باید بزرگ‌تر از صفر باشد.' });
      return;
    }

    const trimmedPrice = customPriceRaw.trim();
    const parsedCustom = trimmedPrice ? parseNumericInput(trimmedPrice) : null;
    if (trimmedPrice && (!parsedCustom || parsedCustom <= 0)) {
      setFeedback({
        type: 'err',
        text: 'قیمت واقعی واردشده معتبر نیست؛ عدد به تومان (مثلاً 65500) وارد کنید یا خالی بگذارید.',
      });
      return;
    }

    const fillPriceToman = parsedCustom && parsedCustom > 0 ? parsedCustom : livePriceToman;
    if (!fillPriceToman || fillPriceToman <= 0) {
      setFeedback({
        type: 'err',
        text: 'قیمت معتبری برای ثبت در دفتر حساب موجود نیست. قیمت واقعی (تومان) را وارد کنید.',
      });
      return;
    }

    // 10x Rial/Toman typo guard
    if (parsedCustom && livePriceToman > 0) {
      const typo = checkRialTomanTypo(parsedCustom, livePriceToman);
      if (typo.suspicious && typo.message) {
        setFeedback({ type: 'err', text: typo.message });
        return;
      }
    }

    const res = onCommitExecutedTrade({
      symbol: selectedSymbol,
      side,
      shares: sharesToBook,
      priceToman: fillPriceToman,
      noteFa: `${sliceLabel} — میز اجرای پله‌ای (${plan.tehranTimeStr} تهران)`,
    });

    if (res.ok) {
      const nextExecuted = Math.min(parsedTargetShares, parsedExecutedShares + sharesToBook);
      const nextBooked = effectiveBookedShares + sharesToBook;
      setExecutedSharesInput(String(nextExecuted));
      setBookedSharesInVault(nextBooked);
      setActiveSliceConfirmIdx(null);
      setSliceFillPriceInput('');
      setCustomManualOpen(false);
      setCustomManualSharesInput('');
      setCustomManualPriceInput('');
      setFeedback({
        type: 'ok',
        text: `${res.message} (${sliceLabel} در نرخ ${formatTomanNum(fillPriceToman)} تومان).`,
      });
    } else {
      setFeedback({ type: 'err', text: res.message });
    }
  };

  const applyScalePreset = (presetToman: number) => {
    const unitPrice = plan.effectivePriceToman > 0 ? plan.effectivePriceToman : 10_000;
    const shares = Math.max(100, Math.round(presetToman / unitPrice));
    setTargetSharesInput(String(shares));
    setExecutedSharesInput('0');
    setBookedSharesInVault(0);
    setActiveSliceConfirmIdx(null);
    setSliceFillPriceInput('');
  };

  const handleLoadSignal = (sig: AdvisorSignalPreset) => {
    setSelectedSymbol(sig.symbol);
    setSide(sig.side);
    if (sig.suggestedShares > 0) {
      setTargetSharesInput(String(Math.round(sig.suggestedShares)));
      setExecutedSharesInput('0');
      setBookedSharesInVault(0);
      setActiveSliceConfirmIdx(null);
      setSliceFillPriceInput('');
      setReceiptPriceInput('');
      setCustomSlippagePct(null);
    }
    setLinkedSignalNote(sig.reasonFa ?? null);
    setFeedback({
      type: 'info',
      text: `سیگنال ${sig.side === 'BUY' ? 'خرید' : 'فروش'} ${sig.symbol} (${formatInt(sig.suggestedShares)} سهم) بارگذاری شد.`,
    });
  };

  const hasHighRisk = Boolean(
    plan.underSupervision ||
      plan.magnetRiskDetected ||
      plan.actionVerdict === 'EMERGENCY_EXIT' ||
      (plan.navBubblePct !== null && Math.abs(plan.navBubblePct) > plan.navThresholdPct)
  );
  const verdictStyle = getDarkCockpitVerdictStyle(plan.actionVerdict, hasHighRisk);
  const showDetailsExpanded =
    detailsDrawerOpen || Boolean(pastedOrderbook.trim()) || plan.warnings.length > 0;

  const dataSourceLabel =
    liveSnapshot?.status === 'LIVE' ||
    liveSnapshot?.status === 'PARTIAL' ||
    matchedLiveQuote?.source === 'TSETMC_LIVE' ||
    matchedLiveQuote?.source === 'TSETMC_SCRAPE' ||
    matchedLiveQuote?.source === 'GOOGLE_SEARCH_LIVE' ||
    matchedLiveQuote?.source === 'CACHED_LIVE_SNAPSHOT'
      ? matchedLiveQuote?.source === 'GOOGLE_SEARCH_LIVE'
        ? 'تابلوی زنده (جستجوی گوگل)'
        : 'تابلوی زنده TSETMC'
      : localStats.latestPriceRial > 0
      ? 'دیتای فایل بارگذاری‌شده'
      : 'در انتظار مظنه زنده';

  const quickReceiptForSlice = (slice: ExecutionSliceStep) =>
    calculateOrderCostBreakdown({
      side,
      category: plan.category,
      shares: slice.shares,
      priceToman: rialToToman(slice.limitPriceRial) || livePriceToman,
      slippagePct: effectiveSlippagePct,
      errorBufferPct: 0,
      brokerDiscountPct: vault.brokerDiscountPct ?? 0,
    });

  return (
    <div
      data-testid="execution-timing-advisor-card"
      className="space-y-5 min-w-0"
    >
      {/* Top Quiet Meta Strip + Actionable Signal Shortcuts */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              میز اجرای پله‌ای و ماشین‌حساب هزینه
            </h2>
            {plan.underSupervision && (
              <span
                data-testid="advisor-supervision-badge"
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-rose-100 text-rose-900 rounded-md"
              >
                <ShieldAlert className="w-3 h-3" />
                <span>تحت احتیاط ناظر</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>
              تهران{' '}
              <strong className="font-mono tabular-nums text-slate-800" dir="ltr">
                {plan.tehranTimeStr}
              </strong>{' '}
              ({plan.weekdayFa})
            </span>
            <span aria-hidden="true">·</span>
            <span>{dataSourceLabel}</span>
            {isLoading && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-teal-700">در حال استعلام TSETMC...</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {actionableSignals.slice(0, 2).map((sig) => (
            <button
              key={sig.id}
              type="button"
              data-testid={`advisor-load-signal-${sig.symbol}`}
              onClick={() => handleLoadSignal(sig)}
              className="px-3 py-1.5 text-xs font-semibold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors flex items-center gap-1 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-teal-700" />
              <span>
                سیگنال {sig.side === 'BUY' ? 'خرید' : 'فروش'} {sig.symbol}
              </span>
            </button>
          ))}

          <button
            type="button"
            data-testid="advisor-refresh-btn"
            onClick={() => setRefreshNonce((n) => n + 1)}
            disabled={isLoading}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>بروزرسانی مظنه</span>
          </button>
        </div>
      </div>

      {/* Polite Feedback & Signal Reason */}
      <div aria-live="polite" className="space-y-2">
        {feedback && (
          <div
            data-testid="advisor-feedback-banner"
            className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : feedback.type === 'err'
                ? 'bg-rose-50 border-rose-200 text-rose-950'
                : feedback.type === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-teal-50/70 border-teal-200 text-teal-950'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-[11px] underline shrink-0"
            >
              بستن
            </button>
          </div>
        )}

        {linkedSignalNote && (
          <div className="px-3.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
            <strong className="text-slate-900">سیگنال متصل‌شده: </strong>
            {linkedSignalNote}
          </div>
        )}
      </div>

      {/* ROW 1: 3-Second Dark-Cockpit Hero Verdict Bar */}
      <section
        aria-label="حکم لحظه‌ای زمان و قیمت اجرا"
        className={`rounded-xl border p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 ${verdictStyle.surface}`}
      >
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className={`font-bold ${verdictStyle.accentText} flex items-center gap-1.5`}>
              {plan.actionVerdict === 'EMERGENCY_EXIT' || hasHighRisk ? (
                <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
              ) : plan.actionVerdict === 'COMPLETED' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-teal-700 shrink-0" />
              )}
              <span>{verdictStyle.labelFa}</span>
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="font-medium text-slate-800 inline-flex items-center gap-1">
              <Scale className="w-3.5 h-3.5 text-slate-500" />
              {getRigourShortTag(plan.rigourLevel)}
            </span>
            {plan.recommendedDays > 1 && (
              <>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="text-amber-900 font-semibold">
                  تقسیم در {plan.recommendedDays} روز کاری
                </span>
              </>
            )}
          </div>

          <h3 className={`text-sm sm:text-base font-bold ${verdictStyle.accentText}`}>
            {plan.actionTitleFa}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">{plan.actionSummaryFa}</p>
        </div>

        {/* Immediate Brokerage Copy Target (Rial Limit Price) */}
        {plan.recommendedLimitPriceRial > 0 && (
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 md:border-r md:border-slate-200 md:pr-5 shrink-0">
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500">قیمت محدود پیشنهادی کارگزاری</div>
              <div className="flex items-baseline gap-2">
                <strong
                  className="text-lg font-bold font-mono tabular-nums text-slate-950"
                  dir="ltr"
                >
                  {formatInt(plan.recommendedLimitPriceRial)}
                </strong>
                <span className="text-xs font-semibold text-slate-600">ریال</span>
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                ({formatTomanNum(plan.recommendedLimitPriceToman)} تومان)
              </div>
            </div>

            <button
              type="button"
              data-testid="advisor-copy-limit-rial-btn"
              onClick={() => handleCopy('hero-rial', String(plan.recommendedLimitPriceRial))}
              className="px-3.5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              {copiedKey === 'hero-rial' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>کپی شد</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>کپی ریال</span>
                </>
              )}
            </button>
          </div>
        )}
      </section>

      {/* ROW 2: Balanced 2-Column Broker-Companion Workspace (Stacks cleanly at 720px half-screen!) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Right Column (7 cols): Order Controls + Inline Per-Slice Check-Off Table */}
        <div className="xl:col-span-7 space-y-4 min-w-0">
          {/* Clean Order Setup Card */}
          <section
            aria-label="تنظیمات سفارش"
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Symbol */}
              <div>
                <label
                  htmlFor="advisor-symbol-select"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  نماد هدف
                </label>
                <select
                  id="advisor-symbol-select"
                  data-testid="advisor-symbol-select"
                  value={selectedSymbol}
                  onChange={(e) => {
                    setSelectedSymbol(e.target.value);
                    setExecutedSharesInput('0');
                    setBookedSharesInVault(0);
                    setActiveSliceConfirmIdx(null);
                    setSliceFillPriceInput('');
                    setReceiptPriceInput('');
                    setCustomSlippagePct(null);
                    setLinkedSignalNote(null);
                  }}
                  className="w-full px-2.5 py-2 text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                >
                  {symbolOptions.map((sym) => {
                    const s = resolveAssetSpec(sym);
                    return (
                      <option key={sym} value={sym}>
                        {sym} {s ? `— ${s.nameFa}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Side */}
              <div>
                <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                  جهت سفارش
                </span>
                <div className="grid grid-cols-2 gap-1 bg-slate-100 p-0.5 rounded-lg">
                  <button
                    type="button"
                    data-testid="advisor-side-sell"
                    aria-pressed={side === 'SELL'}
                    onClick={() => {
                      if (side === 'SELL') return;
                      setSide('SELL');
                      setExecutedSharesInput('0');
                      setBookedSharesInVault(0);
                      setActiveSliceConfirmIdx(null);
                      setSliceFillPriceInput('');
                    }}
                    className={`py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1 ${
                      side === 'SELL'
                        ? 'bg-rose-600 text-white'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <ArrowDownRight className="w-3.5 h-3.5" />
                    <span>فروش</span>
                  </button>
                  <button
                    type="button"
                    data-testid="advisor-side-buy"
                    aria-pressed={side === 'BUY'}
                    onClick={() => {
                      if (side === 'BUY') return;
                      setSide('BUY');
                      setExecutedSharesInput('0');
                      setBookedSharesInVault(0);
                      setActiveSliceConfirmIdx(null);
                      setSliceFillPriceInput('');
                    }}
                    className={`py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1 ${
                      side === 'BUY'
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    <span>خرید</span>
                  </button>
                </div>
              </div>

              {/* Target Shares */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="advisor-target-shares"
                    className="text-[11px] font-semibold text-slate-600"
                  >
                    حجم کل (سهم)
                  </label>
                  <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                    {formatCompactToman(plan.totalTargetValueToman)}
                  </span>
                </div>
                <input
                  id="advisor-target-shares"
                  data-testid="advisor-target-shares-input"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={targetSharesInput}
                  onChange={(e) => setTargetSharesInput(e.target.value)}
                  placeholder="500000"
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums text-left text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                />
              </div>

              {/* Destination */}
              <div>
                <label
                  htmlFor="advisor-destination"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  مقصد وجه
                </label>
                <select
                  id="advisor-destination"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value as CapitalDestination)}
                  className="w-full px-2.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                >
                  {DESTINATION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.labelFa}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Clean Progress Bar */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">
                  انجام‌شده امروز:{' '}
                  <strong
                    data-testid="advisor-progress-executed"
                    className="font-mono tabular-nums text-slate-900"
                    dir="ltr"
                  >
                    {formatInt(parsedExecutedShares)}
                  </strong>{' '}
                  از{' '}
                  <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                    {formatInt(parsedTargetShares)}
                  </strong>{' '}
                  سهم ({plan.progressPct.toFixed(0)}%)
                  {effectiveBookedShares > 0 && (
                    <span
                      data-testid="advisor-booked-summary"
                      className="text-emerald-700 font-semibold mr-2"
                    >
                      · ثبت‌شده در دفتر: {formatInt(effectiveBookedShares)}
                    </span>
                  )}
                </span>

                <div className="flex items-center gap-3">
                  <span className="text-slate-600">
                    مانده:{' '}
                    <strong className="font-mono tabular-nums text-teal-800" dir="ltr">
                      {formatInt(plan.remainingShares)} سهم
                    </strong>
                  </span>
                  {parsedExecutedShares > 0 && (
                    <button
                      type="button"
                      data-testid="advisor-reset-progress-btn"
                      onClick={() => {
                        setExecutedSharesInput('0');
                        setBookedSharesInVault(0);
                        setActiveSliceConfirmIdx(null);
                        setSliceFillPriceInput('');
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-900 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>صفر کردن</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-teal-600 transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, plan.progressPct))}%` }}
                />
              </div>
            </div>

            {side === 'BUY' && (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                {onUpdateLiveRiskSettings && (
                  <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <span>هشدار لغزش قیمت بر مبنای حجم روزانه (ADTV) در خرید</span>
                    <input
                      type="checkbox"
                      data-testid="advisor-adtv-toggle"
                      checked={liveRiskSettings.enableAdtvSlippageAlert}
                      onChange={(e) =>
                        onUpdateLiveRiskSettings({
                          ...liveRiskSettings,
                          enableAdtvSlippageAlert: e.target.checked,
                        })
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                    />
                  </label>
                )}
                <AdtvSlippageAlertBanner
                  assessment={adtvAssessment}
                  enabled={liveRiskSettings.enableAdtvSlippageAlert}
                  testId="advisor-adtv-slippage-alert"
                />
              </div>
            )}
          </section>

          {/* Interactive Inline Per-Slice Ledger Table */}
          <section
            aria-label="جدول پله‌های اجرایی امروز با ثبت مستقیم"
            className="bg-white border border-slate-200 rounded-xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900">
                برنامه پله‌های امروز ({plan.slices.length} پله · جمع {formatInt(plan.todayTargetShares)} سهم)
              </div>
              <button
                type="button"
                data-testid="advisor-custom-fill-toggle"
                onClick={() => setCustomManualOpen((v) => !v)}
                className="text-[11px] font-medium text-teal-800 hover:underline whitespace-nowrap"
              >
                {customManualOpen ? 'بستن ثبت حجم دلخواه' : '+ ثبت جزئی با حجم دلخواه'}
              </button>
            </div>

            {customManualOpen && onCommitExecutedTrade && (
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-100 flex flex-wrap items-end gap-2.5 text-xs">
                <div>
                  <label htmlFor="custom-fill-shares" className="block text-[11px] text-slate-600 mb-1">
                    تعداد انجام‌شده (سهم)
                  </label>
                  <input
                    id="custom-fill-shares"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={customManualSharesInput}
                    onChange={(e) => setCustomManualSharesInput(e.target.value)}
                    placeholder={String(plan.slices[0]?.shares ?? 10000)}
                    className="w-28 px-2.5 py-1.5 font-mono tabular-nums bg-white border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="custom-fill-price" className="block text-[11px] text-slate-600 mb-1">
                    قیمت واقعی (تومان)
                  </label>
                  <input
                    id="custom-fill-price"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={customManualPriceInput}
                    onChange={(e) => setCustomManualPriceInput(e.target.value)}
                    placeholder={livePriceToman > 0 ? String(Math.round(livePriceToman)) : 'تومان'}
                    className="w-28 px-2.5 py-1.5 font-mono tabular-nums bg-white border border-slate-200 rounded-md"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const qty = Math.round(parseNumericInput(customManualSharesInput) ?? 0);
                    commitFillAtomically(qty, customManualPriceInput, 'ثبت جزئی دلخواه');
                  }}
                  className="px-3.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded-md whitespace-nowrap"
                >
                  ثبت در دفتر حساب
                </button>
              </div>
            )}

            {plan.slices.length === 0 ? (
              <div
                data-testid="advisor-completed-banner"
                className="p-6 text-center text-xs text-emerald-900 bg-emerald-50/40 space-y-1"
              >
                <div className="font-bold flex items-center justify-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  <span>کل حجم سفارش امروز تکمیل و ثبت شده است</span>
                </div>
                <p className="text-slate-600">
                  در دفتر حساب می‌توانید تراکنش‌های ثبت‌شده یا گزینه Undo را مشاهده کنید.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {plan.slices.map((slice) => {
                  const isConfirming = activeSliceConfirmIdx === slice.index;
                  const sliceReceipt = quickReceiptForSlice(slice);

                  return (
                    <div key={slice.index} className="p-3.5 sm:px-4 space-y-2.5 hover:bg-slate-50/60 transition-colors">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span className="font-mono tabular-nums font-bold text-slate-900">
                            پله #{slice.index}
                          </span>
                          <span className="font-mono tabular-nums text-slate-600" dir="ltr">
                            {slice.timeLabelTehran}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">·</span>

                          {/* Copyable Shares */}
                          <button
                            type="button"
                            onClick={() => handleCopy(`sh-${slice.index}`, String(slice.shares))}
                            className="inline-flex items-center gap-1 font-mono tabular-nums font-bold text-slate-900 hover:text-teal-800"
                            title="کپی تعداد سهم"
                          >
                            <span dir="ltr">{formatInt(slice.shares)} سهم</span>
                            {copiedKey === `sh-${slice.index}` ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3 text-slate-400" />
                            )}
                          </button>

                          <span className="text-slate-300" aria-hidden="true">·</span>

                          {/* Copyable Rial Limit */}
                          {slice.limitPriceRial > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                handleCopy(`pr-${slice.index}`, String(slice.limitPriceRial))
                              }
                              className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-700 hover:text-teal-800 bg-slate-100 px-2 py-0.5 rounded"
                              title="کپی قیمت ریال برای کارگزاری"
                            >
                              <span dir="ltr">{formatInt(slice.limitPriceRial)} ریال</span>
                              {copiedKey === `pr-${slice.index}` ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3 text-slate-400" />
                              )}
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-mono tabular-nums text-slate-500" dir="ltr">
                            {formatCompactToman(sliceReceipt.expectedNetToman)}
                          </span>

                          {onCommitExecutedTrade && (
                            <button
                              type="button"
                              data-testid={`slice-row-book-trigger-${slice.index}`}
                              onClick={() => {
                                if (isConfirming) {
                                  setActiveSliceConfirmIdx(null);
                                } else {
                                  setActiveSliceConfirmIdx(slice.index);
                                  setSliceFillPriceInput('');
                                }
                              }}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                                isConfirming
                                  ? 'bg-slate-200 text-slate-800'
                                  : 'bg-teal-700 hover:bg-teal-800 text-white'
                              }`}
                            >
                              {isConfirming ? 'بستن' : 'انجام شد ← ثبت'}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="text-[11px] text-slate-500">{slice.noteFa}</div>

                      {/* Inline 1-Row Fill Price Confirmation right ON the slice row! */}
                      {isConfirming && (
                        <div
                          data-testid={`slice-inline-confirm-${slice.index}`}
                          className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5 bg-teal-50/50 rounded-lg p-3"
                        >
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <label
                              htmlFor={`slice-price-input-${slice.index}`}
                              className="font-semibold text-slate-800 whitespace-nowrap"
                            >
                              قیمت واقعی کارگزاری (تومان):
                            </label>
                            <input
                              id={`slice-price-input-${slice.index}`}
                              data-testid="advisor-fill-price-input"
                              type="text"
                              inputMode="numeric"
                              dir="ltr"
                              value={sliceFillPriceInput}
                              onChange={(e) => setSliceFillPriceInput(e.target.value)}
                              placeholder={
                                livePriceToman > 0 ? String(Math.round(livePriceToman)) : 'تومان'
                              }
                              className="w-32 px-2.5 py-1.5 text-xs font-mono tabular-nums text-left bg-white border border-teal-300 rounded-md focus:border-teal-600 focus:outline-none"
                            />
                            <span className="text-[11px] text-slate-500">
                              (خالی = نرخ زنده {formatTomanNum(livePriceToman)})
                            </span>
                          </div>

                          <button
                            type="button"
                            data-testid="advisor-commit-trade-btn"
                            onClick={() =>
                              commitFillAtomically(
                                slice.shares,
                                sliceFillPriceInput,
                                `پله #${slice.index}`
                              )
                            }
                            className="px-4 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg transition-colors whitespace-nowrap"
                          >
                            تأیید و ثبت {formatInt(slice.shares)} سهم در دفتر
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Left Column (5 cols): Live Interactive All-In Cost, Slippage & Error Buffer Receipt */}
        <div className="xl:col-span-5 min-w-0">
          <OrderCostReceiptCard
            symbol={selectedSymbol}
            side={side}
            category={plan.category}
            shares={sharesForReceipt}
            priceToman={receiptPriceToman}
            priceInputRaw={receiptPriceInput}
            onChangePriceInputRaw={setReceiptPriceInput}
            liveReferencePriceToman={livePriceToman}
            slippagePct={effectiveSlippagePct}
            suggestedSlippagePct={autoSlippagePct}
            onChangeSlippagePct={(v) => setCustomSlippagePct(v)}
            errorBufferPct={errorBufferPct}
            onChangeErrorBufferPct={setErrorBufferPct}
            availableFixedCashToman={vault.freeCash}
            settlementNoteFa={settlementNoteFa}
            brokerDiscountPct={vault.brokerDiscountPct ?? 0}
          />
        </div>
      </div>

      {/* ROW 3: Collapsible Market Microstructure, Scale Presets & 5-Level Orderbook */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <button
          type="button"
          data-testid="advisor-details-drawer-toggle"
          aria-expanded={showDetailsExpanded}
          onClick={() => setDetailsDrawerOpen((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
        >
          <span className="flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-teal-700" />
            <span>
              جزئیات تابلو TSETMC (دامنه مجاز، حباب NAV، ADV20)، تست مقیاس و پیست ۵ مظنه
            </span>
          </span>
          {showDetailsExpanded ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </button>

        {showDetailsExpanded && (
          <div className="p-4 pt-2 border-t border-slate-100 space-y-4">
            {/* Warnings (if any) */}
            {plan.warnings.length > 0 && (
              <div className="p-3 rounded-lg bg-rose-50/70 border border-rose-200 space-y-1">
                {plan.warnings.map((w, idx) => (
                  <div key={idx} className="text-xs text-rose-900 flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Quick Scale Presets */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500 font-medium ml-1">تست سریع مقیاس سرمایه:</span>
              {heldSharesInVault > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setTargetSharesInput(String(heldSharesInVault));
                    setExecutedSharesInput('0');
                    setBookedSharesInVault(0);
                  }}
                  className="px-2.5 py-1 text-[11px] font-medium bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 rounded-md"
                >
                  کل موجودی سبد ({formatInt(heldSharesInVault)})
                </button>
              )}
              <button
                type="button"
                data-testid="advisor-preset-small"
                onClick={() => applyScalePreset(66_000_000)}
                className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md"
              >
                سبک (۶۶ میلیون)
              </button>
              <button
                type="button"
                data-testid="advisor-preset-medium"
                onClick={() => applyScalePreset(2_500_000_000)}
                className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md"
              >
                متوسط (۲.۵ میلیارد)
              </button>
              <button
                type="button"
                data-testid="advisor-preset-heavy"
                onClick={() => applyScalePreset(12_000_000_000)}
                className="px-2.5 py-1 text-[11px] font-medium bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-md"
              >
                سنگین (۱۲ میلیارد)
              </button>
            </div>

            {/* Live Microstructure Telemetry Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                <div className="text-[11px] text-slate-500">قیمت و دامنه مجاز</div>
                <div className="font-mono tabular-nums font-bold text-slate-900 mt-1" dir="ltr">
                  {plan.effectivePriceToman > 0 ? `${formatTomanNum(plan.effectivePriceToman)} T` : '—'}
                </div>
                {plan.staticThresholdMinRial && plan.staticThresholdMaxRial && (
                  <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5" dir="ltr">
                    [{formatInt(plan.staticThresholdMinRial)} - {formatInt(plan.staticThresholdMaxRial)}] R
                  </div>
                )}
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                <div className="text-[11px] text-slate-500">حباب زنده NAV ابطال</div>
                <div
                  className={`font-mono tabular-nums font-bold mt-1 ${
                    plan.navBubblePct === null
                      ? 'text-slate-500'
                      : Math.abs(plan.navBubblePct) > plan.navThresholdPct
                      ? 'text-rose-700'
                      : 'text-teal-800'
                  }`}
                  dir="ltr"
                >
                  {plan.navBubblePct !== null
                    ? `${plan.navBubblePct > 0 ? '+' : ''}${plan.navBubblePct.toFixed(2)}%`
                    : 'ندارد'}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {liveSnapshot?.navRial && liveSnapshot.navRial > 0
                    ? `NAV: ${formatTomanNum(rialToToman(liveSnapshot.navRial))} T`
                    : '—'}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                <div className="text-[11px] text-slate-500">میانگین حجم (ADV20)</div>
                <div className="font-mono tabular-nums font-bold text-slate-900 mt-1" dir="ltr">
                  {plan.adv20Shares > 0 ? formatCompactShares(plan.adv20Shares) : '—'}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {plan.remainingAdvPct > 0 ? `سهم سفارش: ${plan.remainingAdvPct.toFixed(2)}%` : '—'}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                <div className="text-[11px] text-slate-500">قدرت خریدار حقیقی</div>
                <div
                  className={`font-mono tabular-nums font-bold mt-1 ${
                    !plan.clientType
                      ? 'text-slate-500'
                      : plan.clientType.buyerPowerRatio >= 1.2
                      ? 'text-teal-800'
                      : plan.clientType.buyerPowerRatio <= 0.8
                      ? 'text-rose-700'
                      : 'text-slate-900'
                  }`}
                  dir="ltr"
                >
                  {plan.clientType ? `${plan.clientType.buyerPowerRatio.toFixed(2)}x` : '—'}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {plan.clientType
                    ? plan.clientType.isFromHistoryFallback
                      ? plan.clientType.recDate ?? 'آخرین روز کاری'
                      : 'تابلوی زنده'
                    : '—'}
                </div>
              </div>
            </div>

            {/* Optional 5-Level Orderbook Paste */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="advisor-orderbook-textarea"
                  className="font-medium text-slate-700 flex items-center gap-1.5"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-teal-700" />
                  <span>پیست اختیاری عمق ۵ مظنه تابلو (TSETMC یا کارگزاری)</span>
                </label>
                {pastedOrderbook && (
                  <button
                    type="button"
                    onClick={() => setPastedOrderbook('')}
                    className="text-[11px] text-rose-700 hover:underline"
                  >
                    پاک کردن
                  </button>
                )}
              </div>
              <textarea
                id="advisor-orderbook-textarea"
                data-testid="advisor-orderbook-textarea"
                rows={3}
                dir="ltr"
                value={pastedOrderbook}
                onChange={(e) => setPastedOrderbook(e.target.value)}
                placeholder={'12  250000  655500  655800  180000  9\n8   410000  655400  655900  220000  11'}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
              />
              {plan.orderbook && (
                <div className="text-[11px] text-teal-800 font-medium">
                  عمق ۵ مظنه خوانده شد: بهترین خرید{' '}
                  <span className="font-mono" dir="ltr">
                    {formatInt(plan.orderbook.bestBidRial)}
                  </span>{' '}
                  ریال · بهترین فروش{' '}
                  <span className="font-mono" dir="ltr">
                    {formatInt(plan.orderbook.bestAskRial)}
                  </span>{' '}
                  ریال · شکاف{' '}
                  <span className="font-mono" dir="ltr">
                    {plan.orderbook.spreadPct.toFixed(2)}%
                  </span>
                </div>
              )}
            </div>

            {fetchError && (
              <div className="text-[11px] text-amber-800">
                خطای استعلام زنده TSETMC ({fetchError}) — محاسبه با داده‌های محلی انجام شد.
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
