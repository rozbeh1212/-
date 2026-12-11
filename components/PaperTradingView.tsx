'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  Bot,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  History,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import ConfirmModal from '@/components/ConfirmModal';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import type { MarketArchiveMetaSnapshot } from '@/lib/quant/indexedDbArchive';
import {
  applyPaperCashFlow,
  archiveAndResetPaperAccount,
  calculateBreakEvenSellPriceToman,
  cancelPendingPaperOrder,
  computePaperJournalAnalytics,
  createPaperAccount,
  evaluatePaperAccountLive,
  evaluatePreTradeRiskGuardrails,
  exportPaperTradeHistoryCsv,
  exportPaperWorkspaceJson,
  getSymbolBarOnOrBeforeDate,
  importPaperWorkspaceJson,
  PaperAccountState,
  PaperOrderTimeInForce,
  PaperOrderType,
  PaperTradingWorkspaceState,
  parseLocalizedNumber,
  reconcilePaperAccountWithMarket,
  resetPaperSymbolTrancheCycle,
  resolvePaperMajmaAlert,
  runRealisticPaperCausalityAudit,
  submitPaperOrder,
  syncShadowBotAccount,
  updatePaperAccountSettings,
  updatePaperPositionStops,
} from '@/lib/quant/paperTradingEngine';
import type {
  ResolvedSignalTrancheView,
  UnifiedPaperSignal,
} from '@/lib/quant/paperSignalTrancheEngine';
import PaperLiveSignalsDesk from '@/components/PaperLiveSignalsDesk';
import {
  checkRialTomanTypo,
  formatScaledCapital,
  getTehranMarketStatus,
  getTrueBoardBarPriceToman,
  isLiveQuoteConsistentWithCsvBar,
} from '@/lib/quant/persianFormat';
import { REGISTRY_MAP, REGISTRY_V11, splitOrderFeeComponents } from '@/lib/quant/registry';
import { isLiveOrFreshQuote, TsetmcTickerQuote } from '@/lib/quant/tsetmcService';

export interface PaperSignalPreset {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  suggestedShares?: number;
  labelFa?: string;
  reasonFa?: string;
}

interface PaperTradingViewProps {
  ctx: PrecomputedMarket;
  workspace: PaperTradingWorkspaceState;
  onChangeWorkspace: (
    next: PaperTradingWorkspaceState,
    pushUndoForAccountId?: string
  ) => void;
  onUndoAccount: (accountId: string) => boolean;
  canUndoAccount: (accountId: string) => boolean;
  signalPresets?: PaperSignalPreset[];
  unifiedSignals?: UnifiedPaperSignal[];
  liveQuotes?: TsetmcTickerQuote[];
  liveFeedLabelFa?: string;
  liveFeedSyncing?: boolean;
  onRefreshLiveFeed?: () => void;
  archiveMeta?: MarketArchiveMetaSnapshot | null;
  onGoToDataTab: () => void;
  onNotifyAction?: (msg: string) => void;
}

type InnerSubTab = 'positions' | 'chart' | 'ledger';
type ChartViewMode = 'twr' | 'equity';

function fmtNum(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Math.round(val).toLocaleString('en-US');
}

function fmtPct(val: number): string {
  if (!Number.isFinite(val)) return '0.0%';
  const clean = Math.abs(val) < 0.05 ? 0 : val;
  const sign = clean > 0 ? '+' : '';
  return `${sign}${clean.toFixed(1)}%`;
}

export default function PaperTradingView({
  ctx,
  workspace,
  onChangeWorkspace,
  onUndoAccount,
  canUndoAccount,
  signalPresets = [],
  unifiedSignals = [],
  liveQuotes = [],
  liveFeedLabelFa,
  liveFeedSyncing = false,
  onRefreshLiveFeed,
  archiveMeta,
  onGoToDataTab,
  onNotifyAction,
}: PaperTradingViewProps) {
  const activeAccount = useMemo(
    () =>
      workspace.accounts.find((a) => a.id === workspace.activeAccountId) ??
      workspace.accounts[0],
    [workspace.accounts, workspace.activeAccountId]
  );

  const shadowBotAccount = useMemo(
    () =>
      workspace.accounts.find(
        (a) => a.mode === 'BOT_SHADOW' && a.id !== activeAccount.id
      ),
    [workspace.accounts, activeAccount.id]
  );

  const liveQuoteMap = useMemo(
    () => new Map(liveQuotes.map((q) => [q.symbol, q])),
    [liveQuotes]
  );

  const valuation = useMemo(
    () => evaluatePaperAccountLive(activeAccount, ctx, undefined, liveQuotes),
    [activeAccount, ctx, liveQuotes]
  );

  const journalAnalytics = useMemo(
    () => computePaperJournalAnalytics(activeAccount),
    [activeAccount]
  );

  const availableSymbols = useMemo(() => {
    const heldSyms = Object.keys(activeAccount.positions).filter(
      (s) => (activeAccount.positions[s]?.shares ?? 0) > 0
    );
    const loaded = Object.keys(ctx.datasets).filter(
      (s) => s !== '__GOLD_COMPOSITE__' && (ctx.datasets[s]?.length ?? 0) > 0
    );
    const registrySyms = REGISTRY_V11.map((r) => r.symbol);
    return Array.from(new Set([...heldSyms, ...loaded, ...registrySyms]));
  }, [ctx.datasets, activeAccount.positions]);

  const [innerTab, setInnerTab] = useState<InnerSubTab>('positions');
  const [chartMode, setChartMode] = useState<ChartViewMode>('twr');
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<PaperOrderType>('MARKET_INSTANT');
  const [timeInForce, setTimeInForce] = useState<PaperOrderTimeInForce>('GTC');
  const [expiresDate, setExpiresDate] = useState<string>('');
  const [symbol, setSymbol] = useState<string>(() => availableSymbols[0] || 'فولاد');
  const [symbolSearch, setSymbolSearch] = useState<string>('');
  const [sharesStr, setSharesStr] = useState<string>('5000');
  const [priceStr, setPriceStr] = useState<string>(() => {
    const firstSym = availableSymbols[0] || 'فولاد';
    const bars = ctx.datasets[firstSym];
    const px = getTrueBoardBarPriceToman(bars?.[bars.length - 1]) || 1000;
    return String(Math.round(px));
  });
  const [diaryNote, setDiaryNote] = useState<string>('');
  const [activeSignalId, setActiveSignalId] = useState<string | undefined>(undefined);
  const [activeTrancheNumber, setActiveTrancheNumber] = useState<1 | 2 | 3 | undefined>(
    undefined
  );
  const [justExecutedFlash, setJustExecutedFlash] = useState<{
    symbol: string;
    trancheNumber?: 1 | 2 | 3;
    side: 'BUY' | 'SELL';
    shares: number;
    priceToman: number;
    at: number;
  } | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [stopLossStr, setStopLossStr] = useState<string>('');
  const [takeProfitStr, setTakeProfitStr] = useState<string>('');
  const [trailingPctStr, setTrailingPctStr] = useState<string>('');

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const orderFormRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!justExecutedFlash) return;
    const id = window.setTimeout(() => {
      setJustExecutedFlash((prev) =>
        prev && prev.at === justExecutedFlash.at ? null : prev
      );
    }, 8_000);
    return () => window.clearTimeout(id);
  }, [justExecutedFlash]);

  // Drawers & Modals
  const [cashFlowOpen, setCashFlowOpen] = useState(false);
  const [cashFlowType, setCashFlowType] = useState<'DEPOSIT' | 'WITHDRAWAL'>('DEPOSIT');
  const [cashFlowAmountStr, setCashFlowAmountStr] = useState('10000000');
  const [cashFlowNote, setCashFlowNote] = useState('');

  const [newAccountOpen, setNewAccountOpen] = useState(false);
  const [newAccountName, setNewAccountName] = useState('پورتفو پیپر جدید');
  const [newAccountCapStr, setNewAccountCapStr] = useState('100000000');
  const [newAccountDiscountStr, setNewAccountDiscountStr] = useState('0');
  const [newAccountAkhza, setNewAccountAkhza] = useState(true);
  const [newAccountSkim, setNewAccountSkim] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editName, setEditName] = useState(activeAccount.nameFa);
  const [editDiscountStr, setEditDiscountStr] = useState(
    String(activeAccount.brokerDiscountPct)
  );
  const [editAkhza, setEditAkhza] = useState(activeAccount.useFixedIncomeYield);
  const [editSkim, setEditSkim] = useState(activeAccount.safeSkimEnabled);
  const [editAutoBot, setEditAutoBot] = useState(
    Boolean(activeAccount.autoSyncBotSignals)
  );

  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [editingStopsSymbol, setEditingStopsSymbol] = useState<string | null>(null);
  const [posStopSlStr, setPosStopSlStr] = useState('');
  const [posStopTpStr, setPosStopTpStr] = useState('');
  const [posStopTrailStr, setPosStopTrailStr] = useState('');

  const [inspectedSeasonId, setInspectedSeasonId] = useState<string | null>(null);

  const [majmaDpsInputs, setMajmaDpsInputs] = useState<Record<string, string>>({});
  const [majmaBonusInputs, setMajmaBonusInputs] = useState<Record<string, string>>({});
  const [majmaRightsPctInputs, setMajmaRightsPctInputs] = useState<
    Record<string, string>
  >({});
  const [majmaRightsSubInputs, setMajmaRightsSubInputs] = useState<
    Record<string, string>
  >({});
  const [causalityMsg, setCausalityMsg] = useState<string | null>(null);

  const importJsonRef = useRef<HTMLInputElement>(null);

  const filteredSymbols = useMemo(() => {
    const q = symbolSearch.trim().toLowerCase();
    if (!q) return availableSymbols;
    const matched = availableSymbols.filter((sym) => {
      const nameFa = REGISTRY_MAP[sym]?.nameFa?.toLowerCase() ?? '';
      return sym.toLowerCase().includes(q) || nameFa.includes(q);
    });
    return matched.length > 0 ? matched : availableSymbols;
  }, [availableSymbols, symbolSearch]);

  const effectiveSymbol = filteredSymbols.includes(symbol)
    ? symbol
    : availableSymbols.includes(symbol)
    ? symbol
    : filteredSymbols[0] || 'فولاد';

  const latestBarInfo = useMemo(() => {
    const lastCal = ctx.calendar[ctx.calendar.length - 1];
    const dateCap = lastCal?.date ?? getTehranMarketStatus().tehranIsoDate;
    return getSymbolBarOnOrBeforeDate(ctx, effectiveSymbol, dateCap);
  }, [ctx, effectiveSymbol]);

  const csvRefPriceToman = useMemo(() => {
    return getTrueBoardBarPriceToman(latestBarInfo.bar);
  }, [latestBarInfo]);

  const liveSymbolQuote = liveQuoteMap.get(effectiveSymbol);
  const rawLiveQuotePriceToman =
    liveSymbolQuote && isLiveOrFreshQuote(liveSymbolQuote)
      ? liveSymbolQuote.lastPriceToman > 0
        ? liveSymbolQuote.lastPriceToman
        : liveSymbolQuote.finalPriceToman
      : 0;
  const liveQuotePriceToman =
    rawLiveQuotePriceToman > 0 &&
    isLiveQuoteConsistentWithCsvBar(rawLiveQuotePriceToman, latestBarInfo.bar)
      ? rawLiveQuotePriceToman
      : 0;

  const refPriceToman = liveQuotePriceToman > 0 ? liveQuotePriceToman : csvRefPriceToman;

  const parsedShares = Math.max(0, Math.floor(parseLocalizedNumber(sharesStr)));
  const parsedPrice = Math.max(0, parseLocalizedNumber(priceStr));
  const parsedSl = Math.max(0, Math.round(parseLocalizedNumber(stopLossStr)));
  const parsedTp = Math.max(0, Math.round(parseLocalizedNumber(takeProfitStr)));
  const parsedTrail = Math.max(0, parseLocalizedNumber(trailingPctStr));

  const typoWarning = useMemo(() => {
    if (refPriceToman <= 0 || parsedPrice <= 0) return null;
    const res = checkRialTomanTypo(parsedPrice, refPriceToman);
    return res.suspicious ? res.message : null;
  }, [parsedPrice, refPriceToman]);

  const spec = REGISTRY_MAP[effectiveSymbol];
  const orderCategory = spec?.category ?? 'SECTOR_ETF';

  const feePreview = useMemo(() => {
    const gross = parsedShares * parsedPrice;
    return splitOrderFeeComponents(
      gross,
      orderCategory,
      side,
      activeAccount.brokerDiscountPct
    );
  }, [parsedShares, parsedPrice, orderCategory, side, activeAccount.brokerDiscountPct]);

  const projectedBreakEvenSellToman = useMemo(() => {
    if (side !== 'BUY' || parsedPrice <= 0) return 0;
    const buyFeeRate = splitOrderFeeComponents(
      10_000_000,
      orderCategory,
      'BUY',
      activeAccount.brokerDiscountPct
    ).effectiveRate;
    const allInBuyCost = parsedPrice * (1 + buyFeeRate);
    return calculateBreakEvenSellPriceToman(
      allInBuyCost,
      orderCategory,
      activeAccount.brokerDiscountPct
    );
  }, [side, parsedPrice, orderCategory, activeAccount.brokerDiscountPct]);

  const preTradeGuardrails = useMemo(
    () =>
      evaluatePreTradeRiskGuardrails(activeAccount, ctx, {
        symbol: effectiveSymbol,
        side,
        shares: parsedShares,
        priceToman: parsedPrice,
      }),
    [activeAccount, ctx, effectiveSymbol, side, parsedShares, parsedPrice]
  );

  const botConflictWarning = useMemo(() => {
    const matched = signalPresets.find((s) => s.symbol === effectiveSymbol);
    if (!matched) return undefined;
    if (matched.side !== side) {
      return `هشدار انضباط ربات: جهت پیشنهادی V32.0 برای «${effectiveSymbol}» ${
        matched.side === 'BUY' ? 'خرید' : 'فروش'
      } بوده اما شما در حال ثبت ${side === 'BUY' ? 'خرید' : 'فروش'} هستید.`;
    }
    return undefined;
  }, [signalPresets, effectiveSymbol, side]);

  const updateActiveAccount = (nextAcc: PaperAccountState, pushUndo = true) => {
    onChangeWorkspace(
      {
        ...workspace,
        accounts: workspace.accounts.map((a) => (a.id === nextAcc.id ? nextAcc : a)),
      },
      pushUndo ? nextAcc.id : undefined
    );
  };

  const openSettingsForActive = () => {
    setEditName(activeAccount.nameFa);
    setEditDiscountStr(String(activeAccount.brokerDiscountPct));
    setEditAkhza(activeAccount.useFixedIncomeYield);
    setEditSkim(activeAccount.safeSkimEnabled);
    setEditAutoBot(Boolean(activeAccount.autoSyncBotSignals));
    setSettingsOpen((v) => !v);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const updated = updatePaperAccountSettings(activeAccount, {
      nameFa: editName,
      brokerDiscountPct: parseLocalizedNumber(editDiscountStr),
      useFixedIncomeYield: editAkhza,
      safeSkimEnabled: editSkim,
      autoSyncBotSignals: editAutoBot,
    });
    updateActiveAccount(updated, true);
    setSettingsOpen(false);
    setFeedback({
      type: 'ok',
      msg: `تنظیمات حساب «${updated.nameFa}» ذخیره شد (تخفیف کارگزاری ${updated.brokerDiscountPct}٪).`,
    });
  };

  const handleSelectSymbol = (nextSym: string) => {
    setSymbol(nextSym);
    setActiveSignalId(undefined);
    setActiveTrancheNumber(undefined);
    const bars = ctx.datasets[nextSym];
    const lastBar = bars?.[bars.length - 1];
    const liveQ = liveQuoteMap.get(nextSym);
    const livePx =
      liveQ && isLiveOrFreshQuote(liveQ)
        ? liveQ.lastPriceToman > 0
          ? liveQ.lastPriceToman
          : liveQ.finalPriceToman
        : 0;
    if (livePx > 0 && isLiveQuoteConsistentWithCsvBar(livePx, lastBar)) {
      setPriceStr(String(Math.round(livePx)));
      return;
    }
    if (lastBar) {
      const px = getTrueBoardBarPriceToman(lastBar);
      if (px > 0) setPriceStr(String(Math.round(px)));
    }
  };

  const handleQuickExecuteUnifiedSignal = ({
    signal,
    view,
  }: {
    signal: UnifiedPaperSignal;
    view: ResolvedSignalTrancheView;
  }) => {
    setFeedback(null);
    const execPrice = signal.priceToman;
    const execShares = view.nextActionShares;
    if (execPrice <= 0 || execShares <= 0) {
      setFeedback({
        type: 'err',
        msg: `قیمت یا تعداد سهم معتبر برای اجرای سریع «${signal.symbol}» در دسترس نیست (نقد آزاد یا موجودی را بررسی کنید).`,
      });
      return;
    }

    const res = submitPaperOrder(activeAccount, {
      symbol: signal.symbol,
      side: view.side,
      orderType: 'MARKET_INSTANT',
      shares: execShares,
      limitPriceToman: execPrice,
      liveQuotePriceToman: signal.isLiveQuotePrice ? execPrice : undefined,
      twoStepSettlement: true,
      diaryNoteFa:
        view.side === 'BUY' && view.nextTrancheNumber
          ? `${signal.priorityLabelFa} — خرید پله ${view.nextTrancheNumber} (${signal.layerLabelFa}): ${signal.commandFa}`
          : `${signal.priorityLabelFa} — فروش سیگنال (${signal.layerLabelFa}): ${signal.commandFa}`,
      signalId: signal.id,
      trancheNumber: view.side === 'BUY' ? (view.nextTrancheNumber ?? undefined) : undefined,
      ctx,
    });

    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }

    updateActiveAccount(res.account, true);
    setJustExecutedFlash({
      symbol: signal.symbol,
      trancheNumber: view.side === 'BUY' ? (view.nextTrancheNumber ?? undefined) : undefined,
      side: view.side,
      shares: execShares,
      priceToman: execPrice,
      at: Date.now(),
    });
    const msg =
      view.side === 'BUY'
        ? `✓ خرید پله ${view.nextTrancheNumber ?? 1} «${signal.symbol}» (${fmtNum(
            execShares
          )} سهم با نرخ ${fmtNum(
            execPrice
          )} تومان) با موفقیت ثبت شد و دکمه این پله بسته شد.`
        : `✓ فروش سیگنال «${signal.symbol}» (${fmtNum(execShares)} سهم با نرخ ${fmtNum(
            execPrice
          )} تومان) با موفقیت ثبت شد.`;
    setFeedback({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleLoadUnifiedSignalToForm = ({
    signal,
    view,
  }: {
    signal: UnifiedPaperSignal;
    view: ResolvedSignalTrancheView;
  }) => {
    setSymbol(signal.symbol);
    setSide(view.side);
    setActiveSignalId(signal.id);
    setActiveTrancheNumber(
      view.side === 'BUY' ? (view.nextTrancheNumber ?? undefined) : undefined
    );
    if (signal.priceToman > 0) {
      setPriceStr(String(Math.round(signal.priceToman)));
    }
    if (view.nextActionShares > 0) {
      setSharesStr(String(Math.round(view.nextActionShares)));
    }
    setDiaryNote(
      view.side === 'BUY' && view.nextTrancheNumber
        ? `${signal.priorityLabelFa} · پله ${view.nextTrancheNumber} — ${signal.commandFa}`
        : `${signal.priorityLabelFa} — ${signal.commandFa}`
    );
    setFeedback({
      type: 'ok',
      msg:
        view.side === 'BUY' && view.nextTrancheNumber
          ? `${signal.priorityLabelFa}: پله ${view.nextTrancheNumber} نماد «${signal.symbol}» در فرم سفارش بارگذاری شد — برای ثبت نهایی دکمه «ثبت سفارش» را بزنید.`
          : `${signal.priorityLabelFa}: سفارش فروش «${signal.symbol}» در فرم بارگذاری شد.`,
    });
    orderFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleResetSymbolCycle = (sym: string) => {
    const updated = resetPaperSymbolTrancheCycle(activeAccount, sym);
    updateActiveAccount(updated, true);
    const msg = `چرخه پله‌های «${sym}» به پله ۱ بازنشانی شد — آماده اجرای سیگنال جدید.`;
    setFeedback({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleQuickPctShares = (pct: number) => {
    if (side === 'SELL') {
      const held = activeAccount.positions[effectiveSymbol]?.shares ?? 0;
      setSharesStr(String(Math.max(0, Math.floor((held * pct) / 100))));
      return;
    }
    if (parsedPrice <= 0) return;
    const budget = (valuation.spendableFreeCashToman * pct) / 100;
    // Compute fee rate independently of current parsedShares (fixes 0-share boundary bug!)
    const exactFeeRate = splitOrderFeeComponents(
      10_000_000,
      orderCategory,
      'BUY',
      activeAccount.brokerDiscountPct
    ).effectiveRate;
    let affordable = Math.floor(budget / (parsedPrice * (1 + exactFeeRate)));
    while (affordable > 0) {
      const grossCheck = affordable * parsedPrice;
      const feeCheck = splitOrderFeeComponents(
        grossCheck,
        orderCategory,
        'BUY',
        activeAccount.brokerDiscountPct
      ).totalFeeToman;
      if (grossCheck + feeCheck <= budget + 0.5) break;
      affordable -= 1;
    }
    setSharesStr(String(Math.max(0, affordable)));
  };

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = submitPaperOrder(activeAccount, {
      symbol: effectiveSymbol,
      side,
      orderType,
      timeInForce: orderType === 'MARKET_INSTANT' ? undefined : timeInForce,
      expiresDate:
        orderType !== 'MARKET_INSTANT' && timeInForce === 'GTD' && expiresDate
          ? expiresDate
          : undefined,
      shares: parsedShares,
      limitPriceToman: parsedPrice,
      liveQuotePriceToman: liveQuotePriceToman > 0 ? liveQuotePriceToman : undefined,
      stopLossToman: side === 'BUY' && parsedSl > 0 ? parsedSl : undefined,
      takeProfitToman: side === 'BUY' && parsedTp > 0 ? parsedTp : undefined,
      trailingStopPct: side === 'BUY' && parsedTrail > 0 ? parsedTrail : undefined,
      twoStepSettlement: true,
      diaryNoteFa: diaryNote,
      ruleDeviationWarningFa: botConflictWarning,
      signalId: activeSignalId,
      trancheNumber: side === 'BUY' ? activeTrancheNumber : undefined,
      ctx,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    const executedTrancheUsed =
      side === 'BUY'
        ? activeTrancheNumber ??
          res.account.signalTrancheStates?.[effectiveSymbol]?.tranchesCompleted
        : undefined;
    updateActiveAccount(res.account, true);
    if (res.executedTrade) {
      setJustExecutedFlash({
        symbol: effectiveSymbol,
        trancheNumber:
          executedTrancheUsed && executedTrancheUsed >= 1 && executedTrancheUsed <= 3
            ? (executedTrancheUsed as 1 | 2 | 3)
            : undefined,
        side,
        shares: parsedShares,
        priceToman: parsedPrice,
        at: Date.now(),
      });
    }
    setDiaryNote('');
    setActiveSignalId(undefined);
    setActiveTrancheNumber(undefined);
    setStopLossStr('');
    setTakeProfitStr('');
    setTrailingPctStr('');
    const msg = res.createdPendingOrder
      ? `سفارش ${orderType === 'MARKET_NEXT_DAY' ? 'بازگشایی روز بعد' : 'محدود'} ${
          side === 'BUY' ? 'خرید' : 'فروش'
        } ${fmtNum(parsedShares)} سهم ${effectiveSymbol} با قیمت ${fmtNum(
          parsedPrice
        )} تومان (${timeInForce}) در صف انتظار ثبت شد.`
      : `✓ معامله پیپر ${side === 'BUY' ? 'خرید' : 'فروش'}${
          side === 'BUY' && executedTrancheUsed ? ` (پله ${executedTrancheUsed})` : ''
        } ${fmtNum(parsedShares)} سهم ${effectiveSymbol} با نرخ ${fmtNum(
          parsedPrice
        )} تومان با موفقیت ثبت و ذخیره شد.`;
    setFeedback({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleRunCatchup = () => {
    const { account: updated, report } = reconcilePaperAccountWithMarket(
      activeAccount,
      ctx
    );
    updateActiveAccount(updated, true);
    const msg =
      report.daysReplayed > 0 || report.settlementsUnlockedCount > 0
        ? `تسویه فاصله زمانی کامل شد (${report.daysReplayed} روز معاملاتی: ${report.ordersFilledCount} سفارش کامل، ${report.ordersPartiallyFilledCount} پرشدن جزئی، ${report.stopsTriggeredCount} حد ضرر/سود، ${report.settlementsUnlockedCount} تسویه آزاد شد و ${fmtNum(
            report.akhzaInterestAccruedToman
          )} تومان سود اخزا به نقد آزاد افزوده شد).`
        : 'حساب پیپر هم‌اکنون با آخرین تاریخ دیتای واقعی کاملاً همگام است.';
    setFeedback({ type: 'ok', msg });
  };

  const handleSyncShadowBotNow = () => {
    const targetBot =
      activeAccount.mode === 'BOT_SHADOW' ? activeAccount : shadowBotAccount;
    if (!targetBot) {
      setFeedback({
        type: 'err',
        msg: 'حساب ربات سایه V32.0 در لیست حساب‌ها یافت نشد.',
      });
      return;
    }
    const res = syncShadowBotAccount(targetBot, ctx, signalPresets, {
      forceSameDay: true,
    });
    onChangeWorkspace(
      {
        ...workspace,
        accounts: workspace.accounts.map((a) =>
          a.id === targetBot.id ? res.account : a
        ),
      },
      targetBot.id
    );
    setFeedback({ type: 'ok', msg: res.summaryFa });
  };

  const handleCashFlowSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseLocalizedNumber(cashFlowAmountStr);
    const res = applyPaperCashFlow(activeAccount, {
      type: cashFlowType,
      amountToman: amt,
      noteFa: cashFlowNote,
      ctx,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    updateActiveAccount(res.account, true);
    setCashFlowOpen(false);
    setCashFlowNote('');
    setFeedback({
      type: 'ok',
      msg: `${cashFlowType === 'DEPOSIT' ? 'واریز' : 'برداشت'} ${fmtNum(
        amt
      )} تومان در حساب پیپر ثبت شد (شاخص TWR بدون خطا حفظ شد).`,
    });
  };

  const handleCreateAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const cap = Math.max(1_000_000, parseLocalizedNumber(newAccountCapStr));
    const disc = Math.min(30, Math.max(0, parseLocalizedNumber(newAccountDiscountStr)));
    const lastCal = ctx.calendar[ctx.calendar.length - 1];
    const goldBars = ctx.datasets[ctx.goldBenchmarkSymbol ?? 'عیار'];
    const lastGoldBar = goldBars?.[goldBars.length - 1];
    const goldPx = (lastGoldBar?.adjFinal && lastGoldBar.adjFinal > 0 ? lastGoldBar.adjFinal : lastGoldBar?.final) ?? 4348;
    const created = createPaperAccount({
      nameFa: newAccountName.trim() || 'حساب پیپر جدید',
      mode: 'PERSONAL',
      initialCapitalToman: cap,
      brokerDiscountPct: disc,
      useFixedIncomeYield: newAccountAkhza,
      safeSkimEnabled: newAccountSkim,
      startDate: lastCal?.date,
      startJDate: lastCal?.jDate,
      goldEntryPriceToman: goldPx,
    });
    onChangeWorkspace({
      ...workspace,
      activeAccountId: created.id,
      accounts: [...workspace.accounts, created],
    });
    setNewAccountOpen(false);
    setFeedback({
      type: 'ok',
      msg: `حساب پیپر «${created.nameFa}» با سرمایه ${formatScaledCapital(cap)} ایجاد شد.`,
    });
  };

  const handleConfirmArchiveSeason = () => {
    const nextWs = archiveAndResetPaperAccount(workspace, activeAccount.id, { ctx });
    onChangeWorkspace(nextWs);
    setConfirmArchiveOpen(false);
    setFeedback({
      type: 'ok',
      msg: 'فصل فعلی بدون حذف سابقه در بخش «بایگانی فصل‌ها» ذخیره شد و حساب برای فصل جدید آماده شد.',
    });
  };

  const handleExportJson = () => {
    const json = exportPaperWorkspaceJson(workspace);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paper_trading_backup_${valuation.latestDate || 'latest'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJournalCsv = () => {
    const csv = exportPaperTradeHistoryCsv(activeAccount);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paper_journal_${activeAccount.id}_${valuation.latestDate || 'latest'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const res = importPaperWorkspaceJson(txt);
      if (res.error || !res.workspace) {
        setFeedback({ type: 'err', msg: res.error ?? 'بازیابی فایل ناموفق بود.' });
      } else {
        onChangeWorkspace(res.workspace);
        setFeedback({
          type: 'ok',
          msg: `بکاپ پیپر تریدینگ با ${res.workspace.accounts.length} حساب با موفقیت بازیابی شد.`,
        });
      }
    } finally {
      e.target.value = '';
    }
  };

  const handleRunCausalityCheck = () => {
    const res = runRealisticPaperCausalityAudit(
      ctx,
      activeAccount.initialCapitalToman,
      15
    );
    setCausalityMsg(
      res.passed
        ? `آزمون علیت واقعی (Zero Look-Ahead) روی ${res.daysTested} روز (${
            res.probeSymbol ?? 'نقد/اخزا'
          } · ${res.ordersTested} سفارش و ${res.settlementsTested} تسویه T+1/T+2) با اختلاف ${res.maxDiffToman.toFixed(
            2
          )} تومان تایید شد.`
        : `اختلاف علیت مشاهده شد (${fmtNum(res.maxDiffToman)} تومان).`
    );
  };

  const handleSavePositionStops = (sym: string) => {
    const res = updatePaperPositionStops(activeAccount, sym, {
      stopLossToman: parseLocalizedNumber(posStopSlStr) || undefined,
      takeProfitToman: parseLocalizedNumber(posStopTpStr) || undefined,
      trailingStopPct: parseLocalizedNumber(posStopTrailStr) || undefined,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    updateActiveAccount(res.account, true);
    setEditingStopsSymbol(null);
    setFeedback({
      type: 'ok',
      msg: `تنظیمات حد ضرر / حد سود برای «${sym}» ذخیره شد.`,
    });
  };

  // Unified multi-line chart data comparing Active Account vs Shadow Bot V32.0 vs Gold 100% vs Passive 66/34
  const chartData = useMemo(() => {
    const botByDate = new Map(
      (shadowBotAccount?.dailySnapshots ?? []).map((s) => [s.date, s])
    );
    return activeAccount.dailySnapshots.map((s) => {
      const botSnap = botByDate.get(s.date);
      return {
        jDate: s.jDate,
        paperPct: Number(s.cumulativeReturnPct.toFixed(2)),
        botPct: botSnap ? Number(botSnap.cumulativeReturnPct.toFixed(2)) : undefined,
        goldPct: Number(s.gold100ReturnPct.toFixed(2)),
        passivePct: Number(s.passive6634ReturnPct.toFixed(2)),
        equity: Math.round(s.totalEquityToman),
        goldEquity: Math.round(s.gold100EquityToman),
        passiveEquity: Math.round(s.passive6634EquityToman),
      };
    });
  }, [activeAccount.dailySnapshots, shadowBotAccount]);

  const hasBotOverlaySeries = useMemo(
    () => chartData.some((d) => typeof d.botPct === 'number'),
    [chartData]
  );

  const inspectedSeason = useMemo(
    () => workspace.archivedSeasons.find((s) => s.id === inspectedSeasonId) ?? null,
    [workspace.archivedSeasons, inspectedSeasonId]
  );

  const unresolvedAlerts = activeAccount.majmaAlerts.filter((a) => !a.resolved);
  const pendingOrdersList = activeAccount.pendingOrders.filter(
    (o) => o.status === 'PENDING'
  );
  const pendingSettlementsList = activeAccount.pendingSettlements.filter(
    (s) => s.status === 'PENDING_T1'
  );

  return (
    <div className="space-y-5" data-testid="paper-trading-view">
      {/* Confirmation Modal for Archive Season & Reset */}
      <ConfirmModal
        open={confirmArchiveOpen}
        title="بایگانی فصل فعلی و شروع مجدد حساب پیپر"
        description={`آیا مطمئن هستید که می‌خواهید فصل فعلی حساب «${activeAccount.nameFa}» را ببندید؟ تمام معاملات و نتایج این فصل بدون حذف در بخش «بایگانی فصل‌ها» ذخیره می‌شود و حساب با سرمایه اولیه ${fmtNum(
          activeAccount.initialCapitalToman
        )} تومان برای فصل جدید ریست می‌گردد.`}
        confirmLabel="بله، بایگانی و شروع فصل جدید"
        cancelLabel="انصراف"
        tone="amber"
        onConfirm={handleConfirmArchiveSeason}
        onCancel={() => setConfirmArchiveOpen(false)}
      />

      {/* Top Header Strip: Account Switcher, Persistent Archive Metadata, Catchup & Shadow Bot CTA */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              سیستم کامل پیپر تریدینگ (شبیه‌ساز واقعی بورس تهران)
            </h1>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              کارمزد و مالیات ایران، صف قفل، محدودیت حجم ۲۰٪ (Partial Fill)، تسویه T+1/T+2، حد ضرر/سود و سود اخزا ·{' '}
              <span className="text-teal-700 font-medium">ذخیره خودکار IndexedDB</span>
              {valuation.usingLiveTsetmcPrices ? (
                <>
                  {' '}
                  · <span className="text-emerald-700 font-medium">قیمت زنده تابلو TSETMC فعال</span>
                </>
              ) : null}
              {archiveMeta && archiveMeta.symbolCount > 0 ? (
                <>
                  {' '}
                  · آرشیو بازار:{' '}
                  <span
                    className="font-mono tabular-nums text-slate-700 whitespace-nowrap"
                    dir="ltr"
                  >
                    {archiveMeta.symbolCount} symbols / {archiveMeta.latestJDate}
                  </span>
                </>
              ) : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="paper-catchup-btn"
              onClick={handleRunCatchup}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                valuation.staleMarketDays > 0
                  ? 'bg-amber-600 hover:bg-amber-700 text-white'
                  : 'bg-teal-700 hover:bg-teal-800 text-white'
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>
                {valuation.staleMarketDays > 0
                  ? `بروزرسانی و تسویه ${valuation.staleMarketDays} روز فاصله`
                  : 'همگام‌سازی و تسویه با بازار'}
              </span>
            </button>

            <button
              type="button"
              data-testid="paper-sync-bot-btn"
              onClick={handleSyncShadowBotNow}
              className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>اجرای سیگنال V32.0 در ربات</span>
            </button>

            <button
              type="button"
              onClick={() => onUndoAccount(activeAccount.id)}
              disabled={!canUndoAccount(activeAccount.id)}
              className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 flex items-center gap-1 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>بازگشت</span>
            </button>

            <button
              type="button"
              onClick={handleExportJson}
              className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>بکاپ JSON</span>
            </button>

            <input
              ref={importJsonRef}
              type="file"
              accept=".json"
              onChange={handleImportJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importJsonRef.current?.click()}
              className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>بازیابی</span>
            </button>
          </div>
        </div>

        {/* Account Selector + Settings + Cash Flow + Archive controls */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {workspace.accounts.map((acc) => {
              const isSelected = acc.id === activeAccount.id;
              return (
                <button
                  key={acc.id}
                  type="button"
                  data-testid={`paper-account-tab-${acc.id}`}
                  onClick={() => {
                    setSettingsOpen(false);
                    onChangeWorkspace({ ...workspace, activeAccountId: acc.id });
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border whitespace-nowrap ${
                    isSelected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {acc.nameFa}
                </button>
              );
            })}
            <button
              type="button"
              data-testid="paper-new-account-toggle"
              onClick={() => setNewAccountOpen((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-teal-700 hover:bg-teal-50 border border-dashed border-teal-300 flex items-center gap-1 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>حساب جدید</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              data-testid="paper-account-settings-btn"
              onClick={openSettingsForActive}
              className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium flex items-center gap-1 whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>تنظیمات حساب</span>
            </button>
            <button
              type="button"
              data-testid="paper-cashflow-toggle-btn"
              onClick={() => setCashFlowOpen((v) => !v)}
              className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium flex items-center gap-1 whitespace-nowrap"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>واریز / برداشت</span>
            </button>
            <button
              type="button"
              data-testid="paper-archive-season-btn"
              onClick={() => setConfirmArchiveOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium flex items-center gap-1 whitespace-nowrap"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>بایگانی فصل و شروع مجدد</span>
            </button>
            <button
              type="button"
              onClick={onGoToDataTab}
              className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium whitespace-nowrap"
            >
              آپلود / سینک تلگرام
            </button>
          </div>
        </div>

        {/* Inline Account Settings Form */}
        {settingsOpen && (
          <form
            onSubmit={handleSaveSettings}
            data-testid="paper-account-settings-form"
            className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[200px] flex-1">
                <label className="block text-slate-700 font-medium mb-1">
                  نام حساب پیپر
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-md border border-slate-200 bg-white"
                />
              </div>
              <div className="w-44">
                <label className="block text-slate-700 font-medium mb-1">
                  تخفیف کارگزاری (۰ تا ۳۰٪)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={editDiscountStr}
                  onChange={(e) => setEditDiscountStr(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-md border border-slate-200 bg-white font-mono"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-md bg-teal-700 text-white font-semibold hover:bg-teal-800 whitespace-nowrap"
              >
                ذخیره تنظیمات
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editAkhza}
                  onChange={(e) => setEditAkhza(e.target.checked)}
                />
                <span>سود روزشمار اخزا روی نقد آزاد غیرمسدود</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editSkim}
                  onChange={(e) => setEditSkim(e.target.checked)}
                />
                <span>ذخیره ۵.۵٪ سود تحقق‌یافته در خزانه امن (Safe Skim)</span>
              </label>
              {activeAccount.mode === 'BOT_SHADOW' && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editAutoBot}
                    onChange={(e) => setEditAutoBot(e.target.checked)}
                  />
                  <span>ثبت خودکار سیگنال‌های V32.0 پس از هر سینک دیتا</span>
                </label>
              )}
            </div>
          </form>
        )}

        {/* Inline New Account Form */}
        {newAccountOpen && (
          <form
            onSubmit={handleCreateAccount}
            className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[200px] flex-1">
                <label className="block text-slate-700 font-medium mb-1">
                  نام حساب پیپر
                </label>
                <input
                  type="text"
                  value={newAccountName}
                  onChange={(e) => setNewAccountName(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-md border border-slate-200 bg-white"
                />
              </div>
              <div className="w-44">
                <label className="block text-slate-700 font-medium mb-1">
                  سرمایه اولیه (تومان)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={newAccountCapStr}
                  onChange={(e) => setNewAccountCapStr(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-md border border-slate-200 bg-white font-mono"
                />
              </div>
              <div className="w-36">
                <label className="block text-slate-700 font-medium mb-1">
                  تخفیف کارمزد (%)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={newAccountDiscountStr}
                  onChange={(e) => setNewAccountDiscountStr(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-md border border-slate-200 bg-white font-mono"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-md bg-teal-700 text-white font-semibold hover:bg-teal-800 whitespace-nowrap"
              >
                ایجاد حساب
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newAccountAkhza}
                  onChange={(e) => setNewAccountAkhza(e.target.checked)}
                />
                <span>سود روزشمار اخزا فعال باشد</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newAccountSkim}
                  onChange={(e) => setNewAccountSkim(e.target.checked)}
                />
                <span>خزانه امن سود (۵.۵٪ Skim)</span>
              </label>
            </div>
          </form>
        )}

        {/* Inline Deposit/Withdrawal Form */}
        {cashFlowOpen && (
          <form
            onSubmit={handleCashFlowSubmit}
            className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-end gap-3 text-xs"
          >
            <div>
              <label className="block text-slate-700 font-medium mb-1">نوع تراکنش</label>
              <select
                value={cashFlowType}
                onChange={(e) =>
                  setCashFlowType(e.target.value as 'DEPOSIT' | 'WITHDRAWAL')
                }
                className="px-3 py-1.5 rounded-md border border-slate-200 bg-white"
              >
                <option value="DEPOSIT">واریز نقد جدید</option>
                <option value="WITHDRAWAL">برداشت وجه از حساب</option>
              </select>
            </div>
            <div className="w-44">
              <label className="block text-slate-700 font-medium mb-1">
                مبلغ (تومان)
              </label>
              <input
                type="text"
                dir="ltr"
                value={cashFlowAmountStr}
                onChange={(e) => setCashFlowAmountStr(e.target.value)}
                className="w-full px-3 py-1.5 rounded-md border border-slate-200 bg-white font-mono"
              />
            </div>
            <div className="min-w-[180px] flex-1">
              <label className="block text-slate-700 font-medium mb-1">
                یادداشت (اختیاری)
              </label>
              <input
                type="text"
                value={cashFlowNote}
                onChange={(e) => setCashFlowNote(e.target.value)}
                placeholder="مثال: تزریق حقوق ماهانه"
                className="w-full px-3 py-1.5 rounded-md border border-slate-200 bg-white"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-md bg-slate-900 text-white font-semibold hover:bg-slate-800 whitespace-nowrap"
            >
              ثبت در دفتر
            </button>
          </form>
        )}

        {feedback && (
          <div
            role="status"
            data-testid="paper-feedback-banner"
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'bg-teal-50 border-teal-200 text-teal-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            <span>{feedback.msg}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="underline text-[11px] shrink-0"
            >
              بستن
            </button>
          </div>
        )}
      </section>

      {/* "Where Do I Stand Right Now?" (الان چکاره‌ام؟) 4-KPI Strip */}
      <section
        aria-label="وضعیت الان من"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">
            ارزش کل حساب پیپر ({valuation.usingLiveTsetmcPrices ? 'لحظه‌ای تابلو' : 'پایان روز CSV'})
          </div>
          <div
            className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900"
            dir="ltr"
            data-testid="paper-total-equity"
          >
            {fmtNum(valuation.totalEquityToman)}{' '}
            <span className="text-xs font-normal text-slate-500">تومان</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 flex items-center justify-between gap-2">
            <span>خالص واریزی: {fmtNum(valuation.netInvestedCapitalToman)}</span>
            <span className="font-mono tabular-nums whitespace-nowrap" dir="ltr">
              {valuation.latestJDate}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">سود و زیان خالص (پس از کارمزد و مالیات)</div>
          <div
            className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${
              valuation.totalNetPnlToman >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
            dir="ltr"
          >
            {valuation.totalNetPnlToman >= 0 ? '+' : ''}
            {fmtNum(valuation.totalNetPnlToman)}{' '}
            <span className="text-xs font-normal">تومان</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 flex items-center justify-between gap-2">
            <span>تحقق‌یافته: {fmtNum(valuation.realizedPnlToman)}</span>
            <span>باز: {fmtNum(valuation.unrealizedPnlToman)}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">بازده واقعی (TWR) در مقایسه با طلا</div>
          <div
            className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${
              valuation.twrReturnPct >= valuation.gold100ReturnPct
                ? 'text-teal-700'
                : 'text-amber-700'
            }`}
            dir="ltr"
          >
            {fmtPct(valuation.twrReturnPct)}
          </div>
          <div
            className="mt-1 text-[11px] text-slate-500 flex items-center justify-between font-mono tabular-nums"
            dir="ltr"
          >
            <span>Gold: {fmtPct(valuation.gold100ReturnPct)}</span>
            <span>66/34: {fmtPct(valuation.passive6634ReturnPct)}</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">نقد قابل سفارش (پس از رزرو صف)</div>
          <div
            className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900"
            dir="ltr"
            data-testid="paper-free-cash"
          >
            {fmtNum(valuation.spendableFreeCashToman)}{' '}
            <span className="text-xs font-normal text-slate-500">تومان</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 flex items-center justify-between gap-1">
            <span>
              {valuation.reservedBuyCashToman > 0
                ? `رزرو صف: ${fmtNum(valuation.reservedBuyCashToman)}`
                : `در راه T+1/T+2: ${fmtNum(valuation.pendingSettlementsToman)}`}
            </span>
            <span>اخزا: +{fmtNum(activeAccount.fixedIncomeInterestEarnedToman)}</span>
          </div>
        </div>
      </section>

      {/* Last Time-Gap Catchup Report */}
      {activeAccount.lastCatchupReport &&
        activeAccount.lastCatchupReport.daysReplayed > 0 && (
          <section className="bg-white border border-teal-200 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-teal-900">
                <CalendarClock className="w-4 h-4 text-teal-700" />
                <span>
                  گزارش تسویه فاصله زمانی ({activeAccount.lastCatchupReport.fromJDate} تا{' '}
                  {activeAccount.lastCatchupReport.toJDate})
                </span>
              </div>
              <span
                className="text-xs font-mono tabular-nums text-slate-600"
                dir="ltr"
              >
                {activeAccount.lastCatchupReport.daysReplayed} trading days replayed
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50">
                <div className="text-slate-500">سفارش‌های پرشده / جزئی</div>
                <div className="font-mono font-bold text-slate-900 mt-0.5" dir="ltr">
                  {activeAccount.lastCatchupReport.ordersFilledCount} full /{' '}
                  {activeAccount.lastCatchupReport.ordersPartiallyFilledCount ?? 0} partial
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50">
                <div className="text-slate-500">تسویه T+1/T+2 آزادشده</div>
                <div className="font-mono font-bold text-slate-900 mt-0.5" dir="ltr">
                  {fmtNum(activeAccount.lastCatchupReport.settlementsUnlockedCashToman)} T
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50">
                <div className="text-slate-500">سود اخزا تجمیع‌شده</div>
                <div className="font-mono font-bold text-emerald-700 mt-0.5" dir="ltr">
                  +{fmtNum(activeAccount.lastCatchupReport.akhzaInterestAccruedToman)} T
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50">
                <div className="text-slate-500">تغییر ارزش سبد در این دوره</div>
                <div
                  className={`font-mono font-bold mt-0.5 ${
                    activeAccount.lastCatchupReport.pnlDeltaToman >= 0
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                  }`}
                  dir="ltr"
                >
                  {activeAccount.lastCatchupReport.pnlDeltaToman >= 0 ? '+' : ''}
                  {fmtNum(activeAccount.lastCatchupReport.pnlDeltaToman)} T
                </div>
              </div>
            </div>
          </section>
        )}

      {/* Majma / Unadjusted Corporate Action Alerts (DPS, Bonus Shares, Rights Issue) */}
      {unresolvedAlerts.length > 0 && (
        <section className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              هشدار احتمال مجمع / افزایش سرمایه روی نمادهای سبد ({unresolvedAlerts.length})
            </span>
          </div>
          <div className="space-y-3">
            {unresolvedAlerts.map((alert) => (
              <div
                key={alert.id}
                className="p-3 bg-white border border-amber-200 rounded-lg space-y-2.5 text-xs"
              >
                <div className="font-medium text-slate-900">{alert.messageFa}</div>
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-0.5">
                      سود نقدی هر سهم (تومان)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      placeholder="مثلاً 200"
                      value={majmaDpsInputs[alert.id] ?? ''}
                      onChange={(e) =>
                        setMajmaDpsInputs((prev) => ({
                          ...prev,
                          [alert.id]: e.target.value,
                        }))
                      }
                      className="w-24 px-2 py-1 border border-slate-200 rounded font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const res = resolvePaperMajmaAlert(activeAccount, {
                        alertId: alert.id,
                        action: 'DPS_CASH',
                        dpsPerShareToman: parseLocalizedNumber(
                          majmaDpsInputs[alert.id] ?? ''
                        ),
                      });
                      if (res.error) setFeedback({ type: 'err', msg: res.error });
                      else updateActiveAccount(res.account, true);
                    }}
                    className="px-2.5 py-1 rounded bg-teal-700 text-white font-semibold hover:bg-teal-800 whitespace-nowrap"
                  >
                    ثبت سود نقدی
                  </button>

                  <div>
                    <label className="block text-[11px] text-slate-500 mb-0.5">
                      سهام جایزه (%)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      placeholder="50"
                      value={majmaBonusInputs[alert.id] ?? ''}
                      onChange={(e) =>
                        setMajmaBonusInputs((prev) => ({
                          ...prev,
                          [alert.id]: e.target.value,
                        }))
                      }
                      className="w-20 px-2 py-1 border border-slate-200 rounded font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const res = resolvePaperMajmaAlert(activeAccount, {
                        alertId: alert.id,
                        action: 'BONUS_SHARES',
                        bonusPct: parseLocalizedNumber(majmaBonusInputs[alert.id] ?? ''),
                      });
                      if (res.error) setFeedback({ type: 'err', msg: res.error });
                      else updateActiveAccount(res.account, true);
                    }}
                    className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold hover:bg-slate-800 whitespace-nowrap"
                  >
                    سهام جایزه
                  </button>

                  <div>
                    <label className="block text-[11px] text-slate-500 mb-0.5">
                      حق‌تقدم (%)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      placeholder="100"
                      value={majmaRightsPctInputs[alert.id] ?? ''}
                      onChange={(e) =>
                        setMajmaRightsPctInputs((prev) => ({
                          ...prev,
                          [alert.id]: e.target.value,
                        }))
                      }
                      className="w-20 px-2 py-1 border border-slate-200 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-0.5">
                      اسمی (تومان)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      placeholder="100"
                      value={majmaRightsSubInputs[alert.id] ?? '100'}
                      onChange={(e) =>
                        setMajmaRightsSubInputs((prev) => ({
                          ...prev,
                          [alert.id]: e.target.value,
                        }))
                      }
                      className="w-20 px-2 py-1 border border-slate-200 rounded font-mono"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const res = resolvePaperMajmaAlert(activeAccount, {
                        alertId: alert.id,
                        action: 'RIGHTS_ISSUE',
                        rightsPct: parseLocalizedNumber(
                          majmaRightsPctInputs[alert.id] ?? ''
                        ),
                        subscriptionPriceToman:
                          parseLocalizedNumber(majmaRightsSubInputs[alert.id] ?? '100') ||
                          100,
                      });
                      if (res.error) setFeedback({ type: 'err', msg: res.error });
                      else updateActiveAccount(res.account, true);
                    }}
                    className="px-2.5 py-1 rounded bg-amber-700 text-white font-semibold hover:bg-amber-800 whitespace-nowrap"
                  >
                    ثبت حق‌تقدم
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const res = resolvePaperMajmaAlert(activeAccount, {
                        alertId: alert.id,
                        action: 'DISMISS',
                      });
                      updateActiveAccount(res.account, false);
                    }}
                    className="px-2.5 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                  >
                    افت عادی بود
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* FULL UNIFIED LIVE SIGNALS & 3-TRANCHE EXECUTION DESK (ALL PRIORITIES 1, 2, 3, ...) */}
      <PaperLiveSignalsDesk
        signals={unifiedSignals}
        positions={activeAccount.positions}
        signalTrancheStates={activeAccount.signalTrancheStates ?? {}}
        currentIsoDate={valuation.latestDate || getTehranMarketStatus().tehranIsoDate}
        spendableCashToman={valuation.spendableFreeCashToman}
        activeLoadedSignalId={activeSignalId}
        justExecutedFlash={justExecutedFlash}
        onQuickExecuteSignal={handleQuickExecuteUnifiedSignal}
        onLoadSignalToForm={handleLoadUnifiedSignalToForm}
        onResetSymbolCycle={handleResetSymbolCycle}
        liveFeedLabelFa={liveFeedLabelFa}
        liveFeedSyncing={liveFeedSyncing}
        onRefreshLiveFeed={onRefreshLiveFeed}
      />

      {/* Main Split Workspace: Order Ticket (5 cols) | Positions, Charts & Ledger (7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Order Entry & Active Tranche Indicator */}
        <section
          ref={orderFormRef}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">ثبت سفارش پیپر واقعی</h2>
            <div
              className="text-[11px] text-slate-500 font-mono tabular-nums flex items-center gap-2"
              dir="ltr"
            >
              {liveQuotePriceToman > 0 && (
                <span className="text-emerald-700 font-semibold">
                  Live: {fmtNum(liveQuotePriceToman)} T
                </span>
              )}
              {csvRefPriceToman > 0 && (
                <span>CSV: {fmtNum(csvRefPriceToman)} T</span>
              )}
            </div>
          </div>

          {activeSignalId && (
            <div className="rounded-lg bg-teal-50 border border-teal-200 px-3 py-2 text-xs text-teal-900 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold">
                <Sparkles className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                <span>
                  سیگنال زنده «{effectiveSymbol}»
                  {side === 'BUY' && activeTrancheNumber
                    ? ` (پله ${activeTrancheNumber})`
                    : ''}{' '}
                  در فرم آماده ثبت است.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveSignalId(undefined);
                  setActiveTrancheNumber(undefined);
                }}
                className="text-[11px] font-semibold text-teal-700 hover:underline shrink-0"
              >
                لغو انتخاب
              </button>
            </div>
          )}

          <form onSubmit={handleSubmitOrder} className="space-y-3.5 text-xs">
            {/* Side Toggle */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="paper-side-buy"
                onClick={() => setSide('BUY')}
                className={`py-2 rounded-lg font-bold border transition-colors flex items-center justify-center gap-1.5 ${
                  side === 'BUY'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>خرید (BUY)</span>
              </button>
              <button
                type="button"
                data-testid="paper-side-sell"
                onClick={() => setSide('SELL')}
                className={`py-2 rounded-lg font-bold border transition-colors flex items-center justify-center gap-1.5 ${
                  side === 'SELL'
                    ? 'bg-rose-700 text-white border-rose-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>فروش (SELL)</span>
              </button>
            </div>

            {/* Searchable Symbol Picker & Execution Mode */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <div className="space-y-1.5">
                <label
                  htmlFor="paper-symbol-select"
                  className="block font-medium text-slate-700"
                >
                  نماد معاملاتی
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="paper-symbol-search"
                    value={symbolSearch}
                    onChange={(e) => {
                      const q = e.target.value;
                      setSymbolSearch(q);
                      const clean = q.trim().toLowerCase();
                      if (clean) {
                        const firstMatch = availableSymbols.find(
                          (s) =>
                            s.toLowerCase().includes(clean) ||
                            (REGISTRY_MAP[s]?.nameFa?.toLowerCase().includes(clean) ??
                              false)
                        );
                        if (firstMatch) handleSelectSymbol(firstMatch);
                      }
                    }}
                    placeholder="جستجوی سریع نماد..."
                    className="w-full pr-8 pl-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 text-[11px] focus:outline-none focus:bg-white focus:border-teal-600"
                  />
                </div>
                <select
                  id="paper-symbol-select"
                  data-testid="paper-symbol-select"
                  value={effectiveSymbol}
                  onChange={(e) => handleSelectSymbol(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-teal-600"
                >
                  {filteredSymbols.map((sym) => {
                    const hasRealBars = (ctx.datasets[sym]?.length ?? 0) > 0;
                    const heldQty = activeAccount.positions[sym]?.shares ?? 0;
                    return (
                      <option key={sym} value={sym}>
                        {sym} {REGISTRY_MAP[sym]?.nameFa ? `— ${REGISTRY_MAP[sym].nameFa}` : ''}
                        {heldQty > 0 ? ` (دارایی: ${fmtNum(heldQty)})` : ''}
                        {hasRealBars ? ' ✓' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="paper-order-type"
                  className="block font-medium text-slate-700"
                >
                  نوع اجرا
                </label>
                <select
                  id="paper-order-type"
                  data-testid="paper-order-type"
                  value={orderType}
                  onChange={(e) => setOrderType(e.target.value as PaperOrderType)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-teal-600"
                >
                  <option value="MARKET_INSTANT">اجرای فوری روی قیمت روز (±۱۵٪)</option>
                  <option value="LIMIT">سفارش محدود در صف (بررسی با کندل بعدی)</option>
                  <option value="MARKET_NEXT_DAY">بازگشایی روز معاملاتی بعد</option>
                </select>
                {orderType !== 'MARKET_INSTANT' && (
                  <div className="text-[11px] text-slate-500">
                    اعتبار فعلی:{' '}
                    <span className="font-mono font-semibold text-slate-700">
                      {timeInForce}
                    </span>{' '}
                    (قابل تغییر در تنظیمات پیشرفته)
                  </div>
                )}
              </div>
            </div>

            {/* Shares + Quick Pct */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="paper-shares-input" className="font-medium text-slate-700">
                  تعداد سهم / واحد
                </label>
                <div className="flex items-center gap-1">
                  {[25, 50, 100].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      data-testid={`paper-quick-pct-${pct}`}
                      onClick={() => handleQuickPctShares(pct)}
                      className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono text-[11px]"
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
              <input
                id="paper-shares-input"
                data-testid="paper-shares-input"
                type="text"
                dir="ltr"
                value={sharesStr}
                onChange={(e) => setSharesStr(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono tabular-nums focus:outline-none focus:border-teal-600"
              />
            </div>

            {/* Price Toman with Live & CSV Quick Fill */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <label htmlFor="paper-price-input" className="font-medium text-slate-700">
                  قیمت هر سهم (تومان)
                </label>
                <div className="flex items-center gap-2 text-[11px]">
                  {liveQuotePriceToman > 0 && (
                    <button
                      type="button"
                      onClick={() => setPriceStr(String(Math.round(liveQuotePriceToman)))}
                      className="text-emerald-700 hover:underline font-mono"
                      dir="ltr"
                    >
                      تابلو زنده ({fmtNum(liveQuotePriceToman)})
                    </button>
                  )}
                  {csvRefPriceToman > 0 && (
                    <button
                      type="button"
                      onClick={() => setPriceStr(String(Math.round(csvRefPriceToman)))}
                      className="text-teal-700 hover:underline font-mono"
                      dir="ltr"
                    >
                      کندل CSV ({fmtNum(csvRefPriceToman)})
                    </button>
                  )}
                </div>
              </div>
              <input
                id="paper-price-input"
                data-testid="paper-price-input"
                type="text"
                dir="ltr"
                value={priceStr}
                onChange={(e) => setPriceStr(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono tabular-nums focus:outline-none focus:border-teal-600"
              />
              {typoWarning && (
                <div className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                  {typoWarning}
                </div>
              )}
            </div>

            {/* Collapsible Advanced Controls: SL / TP / Trailing Stop & Order Time-In-Force */}
            <div className="border-t border-slate-100 pt-2">
              <button
                type="button"
                data-testid="paper-advanced-toggle"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="w-full flex items-center justify-between py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
              >
                <span className="flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-teal-700" />
                  <span>تنظیمات پیشرفته (حد ضرر / حد سود / اعتبار زمانی سفارش)</span>
                </span>
                {advancedOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>

              {advancedOpen && (
                <div className="mt-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                  {orderType !== 'MARKET_INSTANT' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">
                          اعتبار زمانی سفارش صف
                        </label>
                        <select
                          data-testid="paper-tif-select"
                          value={timeInForce}
                          onChange={(e) =>
                            setTimeInForce(e.target.value as PaperOrderTimeInForce)
                          }
                          className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-[11px]"
                        >
                          <option value="GTC">معتبر تا لغو (GTC)</option>
                          <option value="DAY">فقط جلسه بعدی (DAY)</option>
                          <option value="GTD">تا تاریخ مشخص (GTD)</option>
                        </select>
                      </div>
                      {timeInForce === 'GTD' && (
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">
                            تاریخ انقضا (میلادی YYYY-MM-DD)
                          </label>
                          <input
                            type="date"
                            dir="ltr"
                            value={expiresDate}
                            onChange={(e) => setExpiresDate(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white font-mono text-[11px]"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {side === 'BUY' && (
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">
                          حد ضرر (تومان)
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          data-testid="paper-sl-input"
                          placeholder="اختیاری"
                          value={stopLossStr}
                          onChange={(e) => setStopLossStr(e.target.value)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white font-mono text-[11px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">
                          حد سود (تومان)
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          data-testid="paper-tp-input"
                          placeholder="اختیاری"
                          value={takeProfitStr}
                          onChange={(e) => setTakeProfitStr(e.target.value)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white font-mono text-[11px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">
                          تریلینگ (%)
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          data-testid="paper-trail-input"
                          placeholder="مثلاً 8"
                          value={trailingPctStr}
                          onChange={(e) => setTrailingPctStr(e.target.value)}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 bg-white font-mono text-[11px]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Pre-Trade Risk Guardrails */}
            {preTradeGuardrails.length > 0 && (
              <div className="space-y-1.5" data-testid="paper-risk-guardrails">
                {preTradeGuardrails.map((w) => (
                  <div
                    key={w.code}
                    className={`text-[11px] rounded-lg p-2.5 flex items-start gap-2 border ${
                      w.severity === 'warn'
                        ? 'text-amber-900 bg-amber-50 border-amber-200'
                        : 'text-slate-700 bg-slate-50 border-slate-200'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                    <span>{w.messageFa}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Bot Discipline Warning (Anti-FOMO) */}
            {botConflictWarning && (
              <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{botConflictWarning}</span>
              </div>
            )}

            {/* Diary Note */}
            <div>
              <label
                htmlFor="paper-diary-note"
                className="block font-medium text-slate-700 mb-1"
              >
                یادداشت معاملاتی (ژورنال شخصی — اختیاری)
              </label>
              <input
                id="paper-diary-note"
                type="text"
                value={diaryNote}
                onChange={(e) => setDiaryNote(e.target.value)}
                placeholder="مثال: ورود پله اول به دلیل افت حباب طلا و ورود پول حقیقی"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-teal-600"
              />
            </div>

            {/* Fee, Break-Even & Total Preview */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between text-slate-600">
                <span>ارزش ناخالص معامله</span>
                <span
                  className="font-mono tabular-nums font-semibold text-slate-900"
                  dir="ltr"
                >
                  {fmtNum(parsedShares * parsedPrice)} T
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>
                  کارمزد{' '}
                  {feePreview.taxToman > 0
                    ? '+ مالیات ۰.۵٪ فروش سهام'
                    : 'بورس و کارگزاری'}
                  {activeAccount.brokerDiscountPct > 0
                    ? ` (تخفیف ${activeAccount.brokerDiscountPct}٪)`
                    : ''}
                </span>
                <span className="font-mono tabular-nums text-slate-800" dir="ltr">
                  {fmtNum(feePreview.totalFeeToman)} T
                </span>
              </div>
              {side === 'BUY' && projectedBreakEvenSellToman > 0 && (
                <div className="flex items-center justify-between text-slate-600">
                  <span>قیمت سر‌به‌سر فروش (رفت و برگشت + مالیات)</span>
                  <span
                    className="font-mono tabular-nums font-semibold text-teal-800"
                    dir="ltr"
                    data-testid="paper-breakeven-preview"
                  >
                    {fmtNum(Math.ceil(projectedBreakEvenSellToman))} T
                  </span>
                </div>
              )}
              <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between font-bold text-slate-900">
                <span>
                  {side === 'BUY' ? 'کل کسر از نقد آزاد' : 'خالص تسویه (T+1/T+2)'}
                </span>
                <span className="font-mono tabular-nums" dir="ltr">
                  {fmtNum(
                    side === 'BUY'
                      ? parsedShares * parsedPrice + feePreview.totalFeeToman
                      : Math.max(0, parsedShares * parsedPrice - feePreview.totalFeeToman)
                  )}{' '}
                  T
                </span>
              </div>
            </div>

            <button
              type="submit"
              data-testid="paper-submit-order-btn"
              className={`w-full py-2.5 rounded-lg font-bold text-white transition-colors flex items-center justify-center gap-1.5 ${
                side === 'BUY'
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : 'bg-rose-700 hover:bg-rose-800'
              }`}
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {orderType === 'MARKET_INSTANT'
                  ? `ثبت قطعی ${side === 'BUY' ? 'خرید' : 'فروش'} پیپر`
                  : 'ارسال به صف انتظار واقعی'}
              </span>
            </button>
          </form>
        </section>

        {/* Right Column: Tabbed Portfolio, Pending Queue, Charts & Ledger */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="paper-subtab-positions"
                onClick={() => setInnerTab('positions')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  innerTab === 'positions'
                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                دارایی‌ها و صف‌ها ({valuation.openPositionsDetailed.length})
              </button>
              <button
                type="button"
                data-testid="paper-subtab-chart"
                onClick={() => setInnerTab('chart')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  innerTab === 'chart'
                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                نمودار مقایسه با ربات و طلا
              </button>
              <button
                type="button"
                data-testid="paper-subtab-ledger"
                onClick={() => setInnerTab('ledger')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  innerTab === 'ledger'
                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                ژورنال، آمار و بایگانی ({activeAccount.tradeHistory.length})
              </button>
            </div>

            <div
              className="text-[11px] text-slate-500 font-mono tabular-nums whitespace-nowrap"
              dir="ltr"
            >
              Max DD: {(Math.abs(valuation.maxDrawdownPct) < 0.05 ? 0 : valuation.maxDrawdownPct).toFixed(1)}%
            </div>
          </div>

          {innerTab === 'positions' && (
            <div className="space-y-5">
              {/* Open Positions */}
              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2">
                  پوزیشن‌های باز در سبد پیپر
                </h3>
                {valuation.openPositionsDetailed.length === 0 ? (
                  <div className="p-6 text-center rounded-lg bg-slate-50 border border-slate-100 text-xs text-slate-500">
                    هنوز سهم یا صندوقی در این حساب پیپر نخریده‌اید. از فرم سمت راست اولین معامله خود را ثبت کنید.
                  </div>
                ) : (
                  <div className="overflow-x-auto -mx-1 px-1">
                    <table className="w-full min-w-[640px] text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 px-2 text-right font-medium">نماد</th>
                          <th className="py-2 px-2 text-left font-medium">تعداد</th>
                          <th className="py-2 px-2 text-left font-medium">بهای تمام‌شده / سر‌به‌سر</th>
                          <th className="py-2 px-2 text-left font-medium">قیمت روز</th>
                          <th className="py-2 px-2 text-left font-medium">ارزش روز</th>
                          <th className="py-2 px-2 text-left font-medium">سود / زیان</th>
                          <th className="py-2 px-2 text-center font-medium">عملیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {valuation.openPositionsDetailed.map((row) => {
                          const pos = row.position;
                          const isEditingStops = editingStopsSymbol === pos.symbol;
                          return (
                            <React.Fragment key={pos.symbol}>
                              <tr className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-2 font-semibold text-slate-900">
                                  <div>{pos.symbol}</div>
                                  <div className="text-[10px] text-slate-400 font-normal">
                                    ورود خام {fmtNum(pos.rawEntryPriceToman)} ·{' '}
                                    {row.holdingDays} روز
                                    {(pos.lots?.length ?? 0) > 1
                                      ? ` · ${pos.lots!.length} پله`
                                      : ''}
                                  </div>
                                  {(pos.stopLossToman ||
                                    pos.takeProfitToman ||
                                    pos.trailingStopPct) && (
                                    <div
                                      className="text-[10px] text-teal-700 font-mono mt-0.5"
                                      dir="ltr"
                                    >
                                      {pos.stopLossToman
                                        ? `SL:${fmtNum(pos.stopLossToman)} `
                                        : ''}
                                      {pos.takeProfitToman
                                        ? `TP:${fmtNum(pos.takeProfitToman)} `
                                        : ''}
                                      {pos.trailingStopPct
                                        ? `TR:${pos.trailingStopPct}%`
                                        : ''}
                                    </div>
                                  )}
                                </td>
                                <td
                                  className="py-2.5 px-2 text-left font-mono tabular-nums"
                                  dir="ltr"
                                >
                                  {fmtNum(pos.shares)}
                                </td>
                                <td
                                  className="py-2.5 px-2 text-left font-mono tabular-nums"
                                  dir="ltr"
                                >
                                  <div>{fmtNum(pos.avgCostToman)}</div>
                                  <div className="text-[10px] text-slate-400">
                                    BE: {fmtNum(Math.ceil(row.breakEvenSellPriceToman))}
                                  </div>
                                </td>
                                <td
                                  className="py-2.5 px-2 text-left font-mono tabular-nums"
                                  dir="ltr"
                                >
                                  <div>{fmtNum(row.latestPriceToman)}</div>
                                  <span
                                    className={`block text-[10px] ${
                                      row.priceSource === 'LIVE_TSETMC'
                                        ? 'text-emerald-700'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {row.priceSource === 'LIVE_TSETMC'
                                      ? 'زنده تابلو'
                                      : 'CSV'}
                                    {row.isLockedQueue ? ' · صف قفل' : ''}
                                  </span>
                                </td>
                                <td
                                  className="py-2.5 px-2 text-left font-mono tabular-nums font-medium"
                                  dir="ltr"
                                >
                                  {fmtNum(row.marketValueToman)}
                                </td>
                                <td
                                  className={`py-2.5 px-2 text-left font-mono tabular-nums font-semibold ${
                                    row.unrealizedPnlToman >= 0
                                      ? 'text-emerald-700'
                                      : 'text-rose-700'
                                  }`}
                                  dir="ltr"
                                >
                                  {fmtPct(row.unrealizedPct)}
                                  <span className="block text-[10px] font-normal">
                                    {row.unrealizedPnlToman >= 0 ? '+' : ''}
                                    {fmtNum(row.unrealizedPnlToman)}
                                  </span>
                                </td>
                                <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (isEditingStops) {
                                          setEditingStopsSymbol(null);
                                        } else {
                                          setEditingStopsSymbol(pos.symbol);
                                          setPosStopSlStr(
                                            pos.stopLossToman
                                              ? String(pos.stopLossToman)
                                              : ''
                                          );
                                          setPosStopTpStr(
                                            pos.takeProfitToman
                                              ? String(pos.takeProfitToman)
                                              : ''
                                          );
                                          setPosStopTrailStr(
                                            pos.trailingStopPct
                                              ? String(pos.trailingStopPct)
                                              : ''
                                          );
                                        }
                                      }}
                                      className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] whitespace-nowrap"
                                    >
                                      حد ضرر
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSide('SELL');
                                        setSymbol(pos.symbol);
                                        setSharesStr(String(pos.shares));
                                        setPriceStr(String(Math.round(row.latestPriceToman)));
                                      }}
                                      className="px-2 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold text-[11px] whitespace-nowrap"
                                    >
                                      فروش
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              {isEditingStops && (
                                <tr className="bg-slate-50/90">
                                  <td colSpan={7} className="p-2.5">
                                    <div className="flex flex-wrap items-end gap-2 text-[11px]">
                                      <div>
                                        <label className="block text-slate-500 mb-0.5">
                                          حد ضرر (تومان)
                                        </label>
                                        <input
                                          type="text"
                                          dir="ltr"
                                          value={posStopSlStr}
                                          onChange={(e) =>
                                            setPosStopSlStr(e.target.value)
                                          }
                                          className="w-24 px-2 py-1 border border-slate-200 rounded bg-white font-mono"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-slate-500 mb-0.5">
                                          حد سود (تومان)
                                        </label>
                                        <input
                                          type="text"
                                          dir="ltr"
                                          value={posStopTpStr}
                                          onChange={(e) =>
                                            setPosStopTpStr(e.target.value)
                                          }
                                          className="w-24 px-2 py-1 border border-slate-200 rounded bg-white font-mono"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-slate-500 mb-0.5">
                                          تریلینگ (%)
                                        </label>
                                        <input
                                          type="text"
                                          dir="ltr"
                                          value={posStopTrailStr}
                                          onChange={(e) =>
                                            setPosStopTrailStr(e.target.value)
                                          }
                                          className="w-20 px-2 py-1 border border-slate-200 rounded bg-white font-mono"
                                        />
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleSavePositionStops(pos.symbol)}
                                        className="px-3 py-1 rounded bg-teal-700 text-white font-semibold hover:bg-teal-800"
                                      >
                                        ثبت
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingStopsSymbol(null)}
                                        className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600"
                                      >
                                        بستن
                                      </button>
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
              </div>

              {/* Pending Limit Orders */}
              {pendingOrdersList.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-amber-600" />
                    <span>سفارش‌های محدود در صف انتظار ({pendingOrdersList.length})</span>
                  </h3>
                  <div className="space-y-2">
                    {pendingOrdersList.map((o) => (
                      <div
                        key={o.id}
                        className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900">
                            {o.side === 'BUY' ? 'خرید' : 'فروش'} {fmtNum(o.shares)} سهم{' '}
                            {o.symbol} به نرخ{' '}
                            <span className="font-mono" dir="ltr">
                              {fmtNum(o.limitPriceToman)}
                            </span>{' '}
                            تومان ·{' '}
                            <span className="font-mono text-slate-500">
                              {o.timeInForce ?? 'GTC'}
                            </span>
                            {(o.filledShares ?? 0) > 0 && (
                              <span className="text-teal-700 mr-1">
                                (پرشده تا الان: {fmtNum(o.filledShares ?? 0)} سهم)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            ثبت در {o.createdJDate}
                            {o.lastCheckedNoteFa
                              ? ` · ${o.lastCheckedNoteFa}`
                              : ' · در انتظار کندل بعدی بازار'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateActiveAccount(
                              cancelPendingPaperOrder(activeAccount, o.id),
                              true
                            )
                          }
                          className="px-2.5 py-1 rounded bg-white border border-slate-200 hover:bg-rose-50 text-rose-700 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>لغو سفارش</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Pending T+1 / T+2 Settlements */}
              {pendingSettlementsList.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    نقدینگی در صف تسویه کارگزاری (T+1 / T+2)
                  </h3>
                  <div className="space-y-1.5">
                    {pendingSettlementsList.map((s) => (
                      <div
                        key={s.id}
                        className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <span>
                          فروش {s.symbol} ({s.settlementCycleLabel ?? 'T+1'}) — آزادسازی در{' '}
                          <strong className="font-mono" dir="ltr">
                            {s.unlockBusinessJDate}
                          </strong>
                        </span>
                        <span className="font-mono font-bold text-slate-900" dir="ltr">
                          {fmtNum(s.netToReallocate)} T
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {innerTab === 'chart' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  مقایسه عملکرد: حساب فعلی در برابر ربات V32.0، طلای ۱۰۰٪ و سبد ۶۶/۳۴
                </h3>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
                  <button
                    type="button"
                    onClick={() => setChartMode('twr')}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                      chartMode === 'twr'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    بازده TWR (%)
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('equity')}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                      chartMode === 'equity'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    ارزش تومانی
                  </button>
                </div>
              </div>

              {chartData.length < 2 ? (
                <div className="p-8 text-center rounded-lg bg-slate-50 border border-slate-100 text-xs text-slate-500">
                  نمودار مقایسه پس از ثبت معاملات و عبور حداقل ۲ روز معاملاتی از بازار (یا اجرای تسویه فاصله زمانی) ترسیم می‌شود.
                </div>
              ) : (
                <div className="h-72 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="jDate" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis
                        tickFormatter={(v: number) =>
                          chartMode === 'twr' ? `${v}%` : formatScaledCapital(v)
                        }
                        tick={{ fontSize: 11, fill: '#64748B' }}
                      />
                      <Tooltip
                        formatter={(val: unknown) =>
                          chartMode === 'twr'
                            ? `${Number(val).toFixed(2)}%`
                            : `${fmtNum(Number(val))} T`
                        }
                      />
                      <Legend />
                      {chartMode === 'twr' ? (
                        <>
                          <Line
                            type="monotone"
                            dataKey="paperPct"
                            name={`${activeAccount.nameFa} (%)`}
                            stroke="#0F766E"
                            strokeWidth={2.5}
                            dot={false}
                          />
                          {hasBotOverlaySeries && (
                            <Line
                              type="monotone"
                              dataKey="botPct"
                              name="ربات سایه V32.0 (%)"
                              stroke="#1E293B"
                              strokeWidth={2}
                              strokeDasharray="6 3"
                              dot={false}
                            />
                          )}
                          <Line
                            type="monotone"
                            dataKey="goldPct"
                            name="طلای ۱۰۰٪ (%)"
                            stroke="#D97706"
                            strokeWidth={2}
                            dot={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="passivePct"
                            name="سبد منفعل ۶۶/۳۴ (%)"
                            stroke="#64748B"
                            strokeWidth={1.5}
                            strokeDasharray="4 4"
                            dot={false}
                          />
                        </>
                      ) : (
                        <>
                          <Line
                            type="monotone"
                            dataKey="equity"
                            name="ارزش کل حساب پیپر"
                            stroke="#0F766E"
                            strokeWidth={2.5}
                            dot={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="goldEquity"
                            name="معادل طلای ۱۰۰٪"
                            stroke="#D97706"
                            strokeWidth={2}
                            dot={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="passiveEquity"
                            name="معادل ۶۶/۳۴ منفعل"
                            stroke="#64748B"
                            strokeWidth={1.5}
                            strokeDasharray="4 4"
                            dot={false}
                          />
                        </>
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}

          {innerTab === 'ledger' && (
            <div className="space-y-5">
              {/* Trading Psychology & Performance Analytics Strip */}
              <div
                className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs"
                data-testid="paper-journal-analytics"
              >
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">نرخ برد (Win Rate)</div>
                  <div
                    className="mt-1 font-mono font-bold text-slate-900 tabular-nums"
                    dir="ltr"
                  >
                    {journalAnalytics.closedTradesCount > 0
                      ? `${journalAnalytics.winRatePct.toFixed(1)}% (${journalAnalytics.winCount}/${journalAnalytics.closedTradesCount})`
                      : '—'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">ضریب سود (Profit Factor)</div>
                  <div
                    className="mt-1 font-mono font-bold text-slate-900 tabular-nums"
                    dir="ltr"
                  >
                    {journalAnalytics.profitFactor !== null
                      ? journalAnalytics.profitFactor.toFixed(2)
                      : '—'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">بیشترین ضرر متوالی / کل کارمزد</div>
                  <div
                    className="mt-1 font-mono font-bold text-slate-900 tabular-nums"
                    dir="ltr"
                  >
                    {journalAnalytics.maxConsecutiveLosses} streak ·{' '}
                    {fmtNum(journalAnalytics.totalCommissionAndTaxToman)} T
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">انضباط ربات vs خلاف ربات (FOMO)</div>
                  <div
                    className="mt-1 font-mono font-bold tabular-nums text-[11px]"
                    dir="ltr"
                  >
                    <span className="text-teal-700">
                      Bot: {fmtNum(journalAnalytics.botAlignedPnlToman)}
                    </span>{' '}
                    /{' '}
                    <span className="text-amber-700">
                      Dev: {fmtNum(journalAnalytics.deviatedPnlToman)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Realistic Causality Audit */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-700">
                  <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                  <span>
                    {causalityMsg ??
                      'تست تطابق زمانی واقعی (Zero Look-Ahead): آزمودن سفارش محدود + تسویه T+1/T+2 + اخزا روی دیتای واقعی'}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="paper-causality-btn"
                  onClick={handleRunCausalityCheck}
                  className="px-3 py-1 rounded bg-white border border-slate-200 hover:bg-slate-100 font-semibold text-slate-800 whitespace-nowrap"
                >
                  اجرای تست علیت
                </button>
              </div>

              {/* Trade History + CSV Export */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <History className="w-4 h-4 text-slate-500" />
                    <span>دفتر ژورنال و معاملات حساب پیپر</span>
                  </h3>
                  {activeAccount.tradeHistory.length > 0 && (
                    <button
                      type="button"
                      data-testid="paper-export-csv-btn"
                      onClick={handleExportJournalCsv}
                      className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                      <span>خروجی CSV اکسل</span>
                    </button>
                  )}
                </div>

                {activeAccount.tradeHistory.length === 0 ? (
                  <div className="p-6 text-center rounded-lg bg-slate-50 border border-slate-100 text-xs text-slate-500">
                    هنوز تراکنشی در این حساب پیپر ثبت نشده است.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-80 overflow-y-auto -mx-1 px-1">
                    <table className="w-full min-w-[580px] text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 px-2.5 text-right font-medium">تاریخ</th>
                          <th className="py-2 px-2.5 text-right font-medium">عملیات / نماد</th>
                          <th className="py-2 px-2.5 text-left font-medium">تعداد</th>
                          <th className="py-2 px-2.5 text-left font-medium">قیمت</th>
                          <th className="py-2 px-2.5 text-left font-medium">کارمزد/مالیات</th>
                          <th className="py-2 px-2.5 text-left font-medium">سود تحقق‌یافته</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeAccount.tradeHistory.map((t) => (
                          <tr key={t.id} className="hover:bg-slate-50/70">
                            <td
                              className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap"
                              dir="ltr"
                            >
                              {t.jDate}
                            </td>
                            <td className="py-2 px-2.5">
                              <span
                                className={`font-bold ${
                                  t.side === 'BUY'
                                    ? 'text-emerald-700'
                                    : t.side === 'SELL'
                                    ? 'text-rose-700'
                                    : 'text-slate-700'
                                }`}
                              >
                                {t.side}
                              </span>{' '}
                              <span className="font-semibold text-slate-900">
                                {t.symbol}
                              </span>
                              {t.diaryNoteFa && (
                                <div className="text-[11px] text-slate-500">
                                  {t.diaryNoteFa}
                                </div>
                              )}
                              {t.ruleDeviationWarningFa && (
                                <div className="text-[11px] text-amber-700">
                                  {t.ruleDeviationWarningFa}
                                </div>
                              )}
                            </td>
                            <td
                              className="py-2 px-2.5 text-left font-mono tabular-nums"
                              dir="ltr"
                            >
                              {t.shares > 0 ? fmtNum(t.shares) : '-'}
                            </td>
                            <td
                              className="py-2 px-2.5 text-left font-mono tabular-nums"
                              dir="ltr"
                            >
                              {t.executionPriceToman > 0
                                ? fmtNum(t.executionPriceToman)
                                : '-'}
                            </td>
                            <td
                              className="py-2 px-2.5 text-left font-mono tabular-nums text-slate-600"
                              dir="ltr"
                            >
                              {t.totalFeeToman > 0 ? fmtNum(t.totalFeeToman) : '0'}
                            </td>
                            <td
                              className={`py-2 px-2.5 text-left font-mono tabular-nums font-semibold ${
                                t.realizedPnlToman > 0
                                  ? 'text-emerald-700'
                                  : t.realizedPnlToman < 0
                                  ? 'text-rose-700'
                                  : 'text-slate-400'
                              }`}
                              dir="ltr"
                            >
                              {t.realizedPnlToman !== 0 ? fmtNum(t.realizedPnlToman) : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Archived Seasons + Full Season Inspector */}
              {workspace.archivedSeasons.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-teal-700" />
                    <span>
                      فصل‌های بایگانی‌شده قبلی ({workspace.archivedSeasons.length})
                    </span>
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 text-right font-medium">حساب / بازه</th>
                          <th className="py-2 text-left font-medium">سرمایه اولیه</th>
                          <th className="py-2 text-left font-medium">ارزش نهایی</th>
                          <th className="py-2 text-left font-medium">بازده پیپر</th>
                          <th className="py-2 text-left font-medium">طلا</th>
                          <th className="py-2 text-center font-medium">جزئیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {workspace.archivedSeasons.map((s) => (
                          <tr key={s.id}>
                            <td className="py-2">
                              <div className="font-semibold text-slate-900">
                                {s.accountNameFa}
                              </div>
                              <div
                                className="text-[11px] text-slate-500 font-mono"
                                dir="ltr"
                              >
                                {s.startJDate} → {s.endJDate} ({s.tradesCount} trades)
                              </div>
                            </td>
                            <td
                              className="py-2 text-left font-mono tabular-nums"
                              dir="ltr"
                            >
                              {fmtNum(s.initialCapitalToman)}
                            </td>
                            <td
                              className="py-2 text-left font-mono tabular-nums font-semibold"
                              dir="ltr"
                            >
                              {fmtNum(s.finalEquityToman)}
                            </td>
                            <td
                              className={`py-2 text-left font-mono tabular-nums font-bold ${
                                s.twrReturnPct >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                              }`}
                              dir="ltr"
                            >
                              {fmtPct(s.twrReturnPct)}
                            </td>
                            <td
                              className="py-2 text-left font-mono tabular-nums text-amber-700"
                              dir="ltr"
                            >
                              {fmtPct(s.gold100ReturnPct)}
                            </td>
                            <td className="py-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedSeasonId((cur) =>
                                    cur === s.id ? null : s.id
                                  )
                                }
                                className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium whitespace-nowrap"
                              >
                                {inspectedSeasonId === s.id ? 'بستن پرونده' : 'مشاهده ریزمعاملات'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {inspectedSeason && (
                    <div
                      className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5 text-xs"
                      data-testid="paper-season-inspector"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-slate-900">
                          پرونده کامل فصل: {inspectedSeason.accountNameFa} (
                          {inspectedSeason.startJDate} تا {inspectedSeason.endJDate})
                        </div>
                        <span
                          className="font-mono text-[11px] text-slate-600"
                          dir="ltr"
                        >
                          Max DD: {inspectedSeason.maxDrawdownPct.toFixed(1)}% ·
                          Fee+Tax:{' '}
                          {fmtNum(
                            inspectedSeason.accountSnapshot.totalCommissionPaidToman +
                              inspectedSeason.accountSnapshot.totalTaxPaidToman
                          )}{' '}
                          T
                        </span>
                      </div>
                      {inspectedSeason.accountSnapshot.tradeHistory.length === 0 ? (
                        <div className="text-slate-500">
                          معامله‌ای در این فصل ثبت نشده بود.
                        </div>
                      ) : (
                        <div className="overflow-x-auto max-h-56 overflow-y-auto bg-white rounded border border-slate-200">
                          <table className="w-full text-[11px]">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500">
                                <th className="py-1.5 px-2 text-right">تاریخ</th>
                                <th className="py-1.5 px-2 text-right">عملیات / نماد</th>
                                <th className="py-1.5 px-2 text-left">تعداد</th>
                                <th className="py-1.5 px-2 text-left">قیمت</th>
                                <th className="py-1.5 px-2 text-left">سود/زیان</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {inspectedSeason.accountSnapshot.tradeHistory.map((t) => (
                                <tr key={t.id}>
                                  <td
                                    className="py-1.5 px-2 font-mono text-slate-600"
                                    dir="ltr"
                                  >
                                    {t.jDate}
                                  </td>
                                  <td className="py-1.5 px-2 font-semibold text-slate-900">
                                    {t.side} {t.symbol}
                                  </td>
                                  <td
                                    className="py-1.5 px-2 text-left font-mono"
                                    dir="ltr"
                                  >
                                    {t.shares > 0 ? fmtNum(t.shares) : '-'}
                                  </td>
                                  <td
                                    className="py-1.5 px-2 text-left font-mono"
                                    dir="ltr"
                                  >
                                    {t.executionPriceToman > 0
                                      ? fmtNum(t.executionPriceToman)
                                      : '-'}
                                  </td>
                                  <td
                                    className="py-1.5 px-2 text-left font-mono"
                                    dir="ltr"
                                  >
                                    {t.realizedPnlToman !== 0
                                      ? fmtNum(t.realizedPnlToman)
                                      : '-'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
