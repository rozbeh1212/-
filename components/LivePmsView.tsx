'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  DEFAULT_GOLD_PRICE_TOMAN,
  formatScaledCapital,
  formatTomanAndRial,
  getTehranMarketStatus,
  tomanToRial,
} from '@/lib/quant/persianFormat';
import {
  getBubbleThresholdForCategory,
  parseNumericInput,
  validateNavVsMarketPrice,
  validateOrderEntry,
} from '@/lib/quant/orderValidation';
import NavBubbleValidator from '@/components/NavBubbleValidator';
import ConfirmModal from '@/components/ConfirmModal';
import AdtvSlippageAlertBanner from '@/components/AdtvSlippageAlertBanner';
import LivePortfolioRiskAndRebalancePanel from '@/components/LivePortfolioRiskAndRebalancePanel';
import IranAccountingLedgerPanel from '@/components/IranAccountingLedgerPanel';
import BrokerAutoImportCard from '@/components/BrokerAutoImportCard';
import SystemConnectionMap, { WorkspaceJumpTarget } from '@/components/SystemConnectionMap';
import PmsGoldSpreadAlertCenter from '@/components/PmsGoldSpreadAlertCenter';
import PmsTransactionReconciliationPanel from '@/components/PmsTransactionReconciliationPanel';
import PmsNominalVsMarketChart from '@/components/PmsNominalVsMarketChart';
import type { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import {
  DEFAULT_LIVE_RISK_SETTINGS,
  evaluateAdtvSlippageAlert,
  LiveRiskControlSettings,
} from '@/lib/quant/portfolioOptimization';
import {
  accruePmsFixedIncome,
  completePendingSettlement,
  createDefaultLiquiditySplit,
  createInitialVault,
  createV281InitialVault,
  deletePmsTrade,
  editPmsTrade,
  generateLiveOrderSheet,
  normalizeVaultState,
  recordPmsTrade,
  removePmsPositionCompletely,
  updateLiquiditySplit,
} from '@/lib/quant/pmsEngine';
import {
  computeVaultTotalNavToman,
  getLockedBonusSharesBySymbol,
  resolveVaultGoldValuesToman,
} from '@/lib/quant/accountingLedger';
import { REGISTRY_MAP, REGISTRY_V11 } from '@/lib/quant/registry';
import { FeatureFlags, LiquiditySplitConfig, VaultState } from '@/lib/quant/types';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  BookOpenCheck,
  Check,
  Clock,
  Copy,
  Download,
  GitBranch,
  GitMerge,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';

interface LivePmsViewProps {
  ctx: PrecomputedMarket;
  flags: FeatureFlags;
  vault: VaultState;
  liveQuotes?: TsetmcTickerQuote[];
  onUpdateVault: (next: VaultState) => void;
  practiceMode?: boolean;
  onTogglePracticeMode?: (enabled: boolean) => void;
  onUndoLast?: () => boolean;
  canUndo?: boolean;
  onNotifyAction?: (messageFa: string) => void;
  liveRiskSettings?: LiveRiskControlSettings;
  onUpdateLiveRiskSettings?: (next: LiveRiskControlSettings) => void;
  onSendToExecutionAdvisor?: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
  onOpenBacktestComparison?: () => void;
  onNavigateWorkspaceTab?: (tab: 'today' | 'execution' | 'pms' | 'scenarios' | 'data') => void;
}

const BROKER_LIMIT_WARNING =
  'در کارگزاری حتماً نوع سفارش را روی حالت [قیمت مشخص / محدود] بگذارید و هرگز گزینه [به قیمت بازار] را انتخاب نکنید.';

function CopyButton({
  value,
  label,
  copiedId,
  id,
  onCopy,
}: {
  value: string;
  label: string;
  copiedId: string | null;
  id: string;
  onCopy: (id: string, text: string) => void;
}) {
  const isCopied = copiedId === id;
  return (
    <button
      type="button"
      onClick={() => onCopy(id, value)}
      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
    >
      {isCopied ? (
        <>
          <Check className="w-3 h-3 text-teal-700" />
          کپی شد
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" />
          {label}
        </>
      )}
    </button>
  );
}

export default function LivePmsView({
  ctx,
  flags,
  vault,
  liveQuotes,
  onUpdateVault,
  practiceMode = false,
  onTogglePracticeMode,
  onUndoLast,
  canUndo = false,
  onNotifyAction,
  liveRiskSettings = DEFAULT_LIVE_RISK_SETTINGS,
  onUpdateLiveRiskSettings,
  onSendToExecutionAdvisor,
  onOpenBacktestComparison,
  onNavigateWorkspaceTab,
}: LivePmsViewProps) {
  const safeVault = useMemo(() => normalizeVaultState(vault), [vault]);
  const [pmsSubTab, setPmsSubTab] = useState<
    'trades' | 'reconciliation' | 'risk' | 'accounting'
  >('trades');
  const [showConnectionMap, setShowConnectionMap] = useState<boolean>(false);

  const handleConnectionJump = (target: WorkspaceJumpTarget) => {
    if (target === 'pms_trades') {
      setPmsSubTab('trades');
      setShowConnectionMap(false);
    } else if (target === 'pms_risk') {
      setPmsSubTab('risk');
      setShowConnectionMap(false);
    } else if (target === 'pms_accounting') {
      setPmsSubTab('accounting');
      setShowConnectionMap(false);
    } else if (target === 'scenarios') {
      if (onNavigateWorkspaceTab) onNavigateWorkspaceTab('scenarios');
      else onOpenBacktestComparison?.();
    } else if (onNavigateWorkspaceTab) {
      onNavigateWorkspaceTab(target);
    }
  };
  const [initCapInput, setInitCapInput] = useState<string>(() =>
    practiceMode
      ? String(Math.max(1, Math.round(safeVault.initialCapital / 1_000_000)))
      : String(Math.max(1, Math.round(safeVault.initialCapital / 1_000_000_000)))
  );
  const [tradeSymbol, setTradeSymbol] = useState<string>('استیل');
  const [tradeSide, setTradeSide] = useState<'BUY' | 'SELL'>('BUY');
  const [tradeQty, setTradeQty] = useState<string>(() => (practiceMode ? '500' : '50000'));
  const [tradePrice, setTradePrice] = useState<string>('4348');
  const [liveNavRialInput, setLiveNavRialInput] = useState<string>('');
  const [boardPriceRialInput, setBoardPriceRialInput] = useState<string>('');
  const [orderCardNavInputs, setOrderCardNavInputs] = useState<Record<string, string>>({});
  const [orderCardBoardInputs, setOrderCardBoardInputs] = useState<Record<string, string>>({});
  const [twoStepSettlementEnabled, setTwoStepSettlementEnabled] = useState<boolean>(true);
  const [allowGoldParkDraw, setAllowGoldParkDraw] = useState<boolean>(true);
  const [pendingTypoConfirm, setPendingTypoConfirm] = useState<boolean>(false);
  const [pendingBubbleConfirm, setPendingBubbleConfirm] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
  const [editSharesInput, setEditSharesInput] = useState<string>('');
  const [editPriceInput, setEditPriceInput] = useState<string>('');
  const [confirmDeleteState, setConfirmDeleteState] = useState<
    | { kind: 'TRADE'; tradeId: string; title: string; description: string }
    | { kind: 'POSITION'; symbol: string; title: string; description: string }
    | null
  >(null);

  const handleConfirmDeleteAction = () => {
    if (!confirmDeleteState) return;
    if (confirmDeleteState.kind === 'TRADE') {
      const res = deletePmsTrade(safeVault, confirmDeleteState.tradeId);
      setConfirmDeleteState(null);
      if (res.error) {
        setFeedback({ type: 'err', msg: res.error });
        return;
      }
      onUpdateVault(res.vault);
      const msg = res.messageFa ?? 'تراکنش با موفقیت حذف و سبد به‌روزرسانی شد.';
      setFeedback({ type: 'ok', msg });
      onNotifyAction?.(msg);
      return;
    }

    const res = removePmsPositionCompletely(safeVault, confirmDeleteState.symbol);
    setConfirmDeleteState(null);
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    onUpdateVault(res.vault);
    const msg = res.messageFa ?? `نماد ${confirmDeleteState.symbol} به‌طور کامل حذف شد.`;
    setFeedback({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleSaveEditedTrade = (tradeId: string) => {
    const shares = parseNumericInput(editSharesInput);
    const price = parseNumericInput(editPriceInput);
    if (!shares || shares <= 0 || !price || price <= 0) {
      setFeedback({
        type: 'err',
        msg: 'تعداد سهم و قیمت ویرایش‌شده باید عدد معتبر و بزرگ‌تر از صفر باشند.',
      });
      return;
    }
    const res = editPmsTrade(safeVault, tradeId, {
      shares: Math.round(shares),
      price,
      safeSkimEnabled: flags.Safe_Skim,
      currentBarIdx: Math.max(0, ctx.calendar.length - 1),
      twoStepSettlement: twoStepSettlementEnabled,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    setEditingTradeId(null);
    onUpdateVault(res.vault);
    const msg = res.messageFa ?? 'معامله با موفقیت ویرایش و مانده سبد به‌روزرسانی شد.';
    setFeedback({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };
  const [orderSheetRequested, setOrderSheetRequested] = useState(true);
  const [tehranNow, setTehranNow] = useState<Date | null>(null);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) setTehranNow(new Date());
    });
    const timer = window.setInterval(() => {
      if (active) setTehranNow(new Date());
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const marketClock = useMemo(
    () => (tehranNow ? getTehranMarketStatus(tehranNow) : getTehranMarketStatus(new Date('2026-10-28T07:30:00Z'))),
    [tehranNow]
  );

  const lastDay = ctx.calendar[ctx.calendar.length - 1] ?? {
    date: marketClock.tehranIsoDate,
    jDate: marketClock.tehranJDate,
    jYear: 1405,
    jMonth: 8,
    jDay: 6,
  };
  const lastIdx = Math.max(0, ctx.calendar.length - 1);
  const latestAkhza = ctx.macro[ctx.macro.length - 1]?.akhzaAnnualRate ?? 0.385;

  const goldSym = ctx.goldBenchmarkSymbol ?? 'عیار';
  const primaryLoadedGold = ctx.loadedGoldEtfs?.[0] ?? 'عیار';
  const goldBars =
    ctx.datasets[goldSym] ??
    ctx.datasets[primaryLoadedGold] ??
    ctx.datasets['عیار'] ??
    ctx.datasets['لوتوس'];
  const lastGoldPrice = (() => {
    if (goldBars && goldBars.length > 0) {
      for (let i = goldBars.length - 1; i >= 0; i--) {
        if (Number.isFinite(goldBars[i].adjFinal) && goldBars[i].adjFinal > 0) {
          return goldBars[i].adjFinal;
        }
      }
    }
    return DEFAULT_GOLD_PRICE_TOMAN;
  })();

  const orderSheet = useMemo(() => {
    if (!orderSheetRequested) return null;
    return generateLiveOrderSheet(ctx, safeVault, flags);
  }, [ctx, safeVault, flags, orderSheetRequested]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1800);
    } catch {
      setFeedback({
        type: 'err',
        msg: 'دسترسی به کلیپ‌بورد مسدود بود؛ مقدار را به‌صورت دستی کپی کنید.',
      });
    }
  };

  const handleSwitchPracticeMode = (nextEnabled: boolean) => {
    onTogglePracticeMode?.(nextEnabled);
    setPendingTypoConfirm(false);
    setPendingBubbleConfirm(false);
    if (nextEnabled) {
      setInitCapInput('66');
      setTradeQty('500');
    } else {
      setInitCapInput('66');
      setTradeQty('50000');
    }
  };

  const handleInitCapital = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(initCapInput);
    if (!Number.isFinite(num) || num <= 0) {
      setFeedback({ type: 'err', msg: 'مقدار سرمایه اولیه باید یک عدد مثبت باشد.' });
      return;
    }
    const totalToman = practiceMode ? num * 1_000_000 : num * 1_000_000_000;
    const useV281 = flags.USE_V28_1_HYBRID_KISS || flags.USE_RELATIVE_GOLD_ROTATION;
    const next = useV281
      ? createV281InitialVault(totalToman, lastDay.date, lastGoldPrice, practiceMode)
      : createInitialVault(totalToman, lastDay.date, lastGoldPrice, practiceMode);
    onUpdateVault(next);
    setFeedback({
      type: 'ok',
      msg: practiceMode
        ? `حساب تمرین با سرمایه ${num.toLocaleString('en-US')} میلیون تومان (${useV281 ? 'ساختار ۴ کیف‌پول V28.1' : 'مقیاس کوچک ایمن'}) مقداردهی اولیه شد.`
        : `حساب پایه با سرمایه ${num.toLocaleString('en-US')} میلیارد تومان (${useV281 ? 'ساختار ۴ کیف‌پول V28.1 با ۶۰٪ پارک طلا' : 'تقسیم ۴ حسابه'}) مقداردهی اولیه شد.`,
    });
  };

  const handleAccrue365 = () => {
    const res = accruePmsFixedIncome(
      safeVault,
      lastDay.date,
      latestAkhza,
      flags.USE_FIXED_INCOME_ETF
    );
    onUpdateVault(res.updatedVault);
    setFeedback({
      type: 'ok',
      msg:
        res.daysAccrued > 0
          ? `سود ${res.daysAccrued} روز تقویمی (${formatScaledCapital(res.accruedAmount)} تومان) روی مانده آزاد و ذخیره پلکانی شناسایی شد.`
          : `محاسبه سود تا تاریخ ${lastDay.jDate} به‌روز است.`,
    });
  };

  // Reference price for Rial/Toman typo shield & NAV Bubble validation
  const symbolBars = ctx.datasets[tradeSymbol];
  const refSymbolPriceToman = symbolBars?.[symbolBars.length - 1]?.adjFinal ?? 0;
  const numericQty = parseNumericInput(tradeQty) ?? 0;
  const numericPriceToman = parseNumericInput(tradePrice) ?? 0;
  const totalOrderToman = Math.round(numericQty * numericPriceToman);

  const priceDisplay = formatTomanAndRial(numericPriceToman);
  const totalDisplay = formatTomanAndRial(totalOrderToman);

  const manualOrderAdtvAlert = evaluateAdtvSlippageAlert({
    symbol: tradeSymbol,
    side: tradeSide,
    orderShares: numericQty,
    priceToman: numericPriceToman,
    bars: symbolBars,
    warningThresholdPct: liveRiskSettings.adtvWarningThresholdPct,
    criticalThresholdPct: liveRiskSettings.adtvCriticalThresholdPct,
  });

  const parsedBoardRial = parseNumericInput(boardPriceRialInput);
  const effectiveBoardRial =
    parsedBoardRial !== null && parsedBoardRial > 0
      ? parsedBoardRial
      : priceDisplay.rial;

  const tradeCategory = REGISTRY_MAP[tradeSymbol]?.category;
  const orderValidation = validateOrderEntry({
    side: tradeSide,
    shares: numericQty,
    orderPriceToman: numericPriceToman,
    referencePriceToman: refSymbolPriceToman,
    navInput: liveNavRialInput,
    liveMarketPriceRial: effectiveBoardRial,
    category: tradeCategory,
  });
  const typoCheck = orderValidation.typoCheck;
  const navCheck = orderValidation.navValidation;

  const executeRecordTrade = () => {
    if (orderValidation.hardError) {
      setFeedback({ type: 'err', msg: orderValidation.hardError });
      return;
    }
    const shares = numericQty;
    const price = numericPriceToman;
    const res = recordPmsTrade(safeVault, {
      symbol: tradeSymbol,
      side: tradeSide,
      shares,
      price,
      date: marketClock.tehranIsoDate || lastDay.date,
      jDate: marketClock.tehranJDate || lastDay.jDate,
      safeSkimEnabled: flags.Safe_Skim,
      currentBarIdx: lastIdx,
      twoStepSettlement: twoStepSettlementEnabled,
      allowGoldParkDraw: tradeSide === 'BUY' && allowGoldParkDraw,
      goldRefPrice: lastGoldPrice,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    setPendingTypoConfirm(false);
    setPendingBubbleConfirm(false);
    onUpdateVault(res.vault);
    if (res.createdSettlement) {
      const cycle = res.createdSettlement.settlementCycleLabel ?? 'T+1';
      setFeedback({
        type: 'ok',
        msg: `گام اول فروش ${shares.toLocaleString('en-US')} واحد ${tradeSymbol} ثبت شد. مبلغ خالص در صف انتظار تسویه ${cycle} کارگزاری تا تاریخ ${res.createdSettlement.unlockBusinessJDate} قفل شد؛ امروز سفارش خرید طلا یا درآمد ثابت نزنید.`,
      });
    } else {
      setFeedback({
        type: 'ok',
        msg: `معامله ${tradeSide === 'BUY' ? 'خرید' : 'فروش'} ${shares.toLocaleString('en-US')} واحد ${tradeSymbol} با موفقیت در دفترکل ثبت شد.`,
      });
    }
  };

  const handleRecordTrade = (e: React.FormEvent) => {
    e.preventDefault();
    if (orderValidation.hardError) {
      setFeedback({ type: 'err', msg: orderValidation.hardError });
      return;
    }
    if (orderValidation.requiresTypoConfirm && !pendingTypoConfirm) {
      setPendingTypoConfirm(true);
      return;
    }
    if (orderValidation.requiresBubbleConfirm && !pendingBubbleConfirm) {
      setPendingBubbleConfirm(true);
      return;
    }
    executeRecordTrade();
  };

  const handleCompleteSettlement = (settlementId: string) => {
    const res = completePendingSettlement(safeVault, settlementId, {
      goldRefPrice: lastGoldPrice,
      v281PeckingOrder: Boolean(
        flags.USE_V28_1_HYBRID_KISS || flags.USE_RELATIVE_GOLD_ROTATION
      ),
      completedAtDate: marketClock.tehranIsoDate || lastDay.date,
      completedAtJDate: marketClock.tehranJDate || lastDay.jDate,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    onUpdateVault(res.vault);
    setFeedback({
      type: 'ok',
      msg: `تسویه T+1 تکمیل شد: قلک مستمری ${formatScaledCapital(res.toSkim)} ت · تکمیل طلا ${formatScaledCapital(res.toGold)} ت · درآمد ثابت ${formatScaledCapital(res.toFixed)} ت.`,
    });
  };

  const handleSiblingPctChange = (
    group: 'goldPair' | 'fixedPair',
    index: 0 | 1,
    rawVal: string
  ) => {
    const pct = Math.max(0, Math.min(100, Number(rawVal) || 0));
    const currentSplit: LiquiditySplitConfig =
      safeVault.liquiditySplit ?? createDefaultLiquiditySplit();
    const pair = [...currentSplit[group]] as LiquiditySplitConfig['goldPair'];
    pair[index] = { ...pair[index], targetPct: pct };
    pair[index === 0 ? 1 : 0] = { ...pair[index === 0 ? 1 : 0], targetPct: 100 - pct };
    onUpdateVault(
      updateLiquiditySplit(safeVault, {
        ...currentSplit,
        [group]: pair,
      })
    );
  };

  const handleSiblingUnitsChange = (
    group: 'goldPair' | 'fixedPair',
    index: 0 | 1,
    rawVal: string
  ) => {
    const units = Math.max(0, Math.floor(Number(rawVal) || 0));
    const currentSplit: LiquiditySplitConfig =
      safeVault.liquiditySplit ?? createDefaultLiquiditySplit();
    const pair = [...currentSplit[group]] as LiquiditySplitConfig['goldPair'];
    pair[index] = { ...pair[index], units };
    onUpdateVault(
      updateLiquiditySplit(safeVault, {
        ...currentSplit,
        [group]: pair,
      })
    );
  };

  const handleDownloadVault = () => {
    const blob = new Blob([JSON.stringify(safeVault, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = practiceMode ? 'vault_practice_v28.json' : 'vault_main_v28.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const pendingSettlements = (safeVault.pendingSettlements ?? []).filter(
    (s) => s.status === 'PENDING_T1'
  );
  const pendingSettlementTotal = pendingSettlements.reduce(
    (acc, s) => acc + s.netProceeds,
    0
  );

  const holdingsList = Object.values(safeVault.positions);
  const lockedBonusBySym = useMemo(
    () => getLockedBonusSharesBySymbol(safeVault),
    [safeVault]
  );
  const navInfo = useMemo(
    () => computeVaultTotalNavToman(safeVault, ctx),
    [safeVault, ctx]
  );
  const holdingsValue = navInfo.openHoldingsValueToman;
  const {
    goldParkValueToman: goldParkValue,
    goldShieldValueToman,
    totalGoldToman: totalCombinedGold,
  } = useMemo(
    () => resolveVaultGoldValuesToman(safeVault, lastGoldPrice),
    [safeVault, lastGoldPrice]
  );
  const totalPmsEquity = navInfo.totalNavToman;

  const liquiditySplit = safeVault.liquiditySplit ?? createDefaultLiquiditySplit();
  const goldConcentrated =
    liquiditySplit.goldPair[0].targetPct > 70 || liquiditySplit.goldPair[1].targetPct > 70;
  const fixedConcentrated =
    liquiditySplit.fixedPair[0].targetPct > 70 || liquiditySplit.fixedPair[1].targetPct > 70;

  return (
    <div className="space-y-6">
      {/* Top Bar: Tehran Market Hours + 1/1000 Practice Mode Toggle */}
      <section
        aria-label="ساعت بازار تهران و حالت تمرین مقیاس کوچک"
        className="bg-white border border-slate-200 rounded-xl p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Clock className="w-5 h-5 text-teal-700 mt-0.5 shrink-0" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                <span>ساعت زنده بازار تهران:</span>
                <span dir="ltr" className="font-mono tabular-nums text-teal-800">
                  {marketClock.tehranTimeStr}
                </span>
                <span className="text-slate-400">·</span>
                <span>{marketClock.weekdayFa}</span>
                <span dir="ltr" className="font-mono tabular-nums text-xs text-slate-600">
                  ({marketClock.tehranJDate})
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">صندوق‌های بخشی و درآمد ثابت (۹:۰۰ تا ۱۲:۳۰):</span>
                  <span
                    className={`font-semibold ${
                      marketClock.sectorAndFixedState === 'OPEN'
                        ? 'text-teal-700'
                        : marketClock.sectorAndFixedState === 'PRE_OPEN'
                        ? 'text-amber-700'
                        : 'text-slate-600'
                    }`}
                  >
                    {marketClock.sectorAndFixedLabel}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">صندوق‌های طلا (پیش‌گشایش ۱۱:۴۵–۱۲:۰۰ | پیوسته ۱۲:۰۰–۱۸:۰۰):</span>
                  <span
                    className={`font-semibold ${
                      marketClock.goldState === 'OPEN'
                        ? 'text-teal-700'
                        : marketClock.goldState === 'PRE_OPEN'
                        ? 'text-amber-700'
                        : 'text-slate-600'
                    }`}
                  >
                    {marketClock.goldLabel}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="toggle-connection-map-btn"
              aria-expanded={showConnectionMap}
              onClick={() => setShowConnectionMap((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                showConnectionMap
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-teal-50/70 text-teal-900 border-teal-200 hover:bg-teal-100/80'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5 shrink-0" />
              <span>نقشه ارتباط بخش‌ها</span>
            </button>

            <label className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={practiceMode}
                onChange={(e) => handleSwitchPracticeMode(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-900">
                  حالت تمرین واقعی با سرمایه کوچک (مقیاس ۱ به ۱۰۰۰)
                </div>
                <div className="text-slate-500">
                  {practiceMode
                    ? 'فعال: سرمایه مبنا ۶۶ میلیون تومان (جدای از حساب ۶۶ میلیاردی)'
                    : 'غیرفعال: مقیاس اصلی ۶۶ میلیارد تومان'}
                </div>
              </div>
            </label>
          </div>
        </div>

        {practiceMode && (
          <div className="px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span>
              حالت تمرین آزمایشی فعال است — تمام محاسبات، تعداد سهام، مبالغ ریال/تومان و صف تسویه T+1 با مقیاس کوچک ({formatScaledCapital(safeVault.initialCapital)} تومان) انجام می‌شود و دفترکل اصلی ۶۶ میلیاردی دست‌نخورده است.
            </span>
            <span className="font-mono tabular-nums font-semibold" dir="ltr">
              1 / 1000 Scale
            </span>
          </div>
        )}
      </section>

      {/* Real-Time Gold ETF Spread Anomaly Monitor & PMS Alert Notifications */}
      <PmsGoldSpreadAlertCenter
        ctx={ctx}
        liveQuotes={liveQuotes}
        onNotifyAction={onNotifyAction}
        onSendToExecutionAdvisor={onSendToExecutionAdvisor}
      />

      {/* Feature 1: Two-Step Settlement Queue (T+2 -> T+1) */}
      {pendingSettlements.length > 0 && (
        <section
          aria-label="صف دو مرحله‌ای تسویه کارگزاری"
          className="bg-amber-50/70 border border-amber-300 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  گام اول و دوم تسویه کارگزاری (Pending T+1 Settlement — {pendingSettlements.length} ردیف)
                </h2>
                <p className="text-xs text-amber-950 mt-1 leading-relaxed">
                  در بورس ایران، تسویه صندوق‌های بخشی <span className="font-mono">T+2</span> و تسویه صندوق‌های طلا و درآمد ثابت <span className="font-mono">T+1</span> است.{' '}
                  <strong>
                    به دلیل قانون تسویه بورس، پول فروش شما فردای کاری برای خرید طلا و درآمد ثابت آزاد می‌شود؛ امروز خرید نزنید تا خطای عدم موجودی نگیرید.
                  </strong>
                </p>
              </div>
            </div>
            <div className="text-left" dir="ltr">
              <div className="text-[11px] text-amber-900">جمع در انتظار آزادسازی</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {formatScaledCapital(pendingSettlementTotal)} T
              </div>
            </div>
          </div>

          <div className="divide-y divide-amber-200 bg-white border border-amber-200 rounded-lg overflow-hidden">
            {pendingSettlements.map((item) => {
              const isUnlockedByDate = marketClock.tehranIsoDate >= item.unlockBusinessDate;
              const hasDedicatedGoldPark =
                goldParkValue > 0 ||
                Math.abs(safeVault.goldShieldValue - safeVault.initialCapital * (10 / 66)) <
                  safeVault.initialCapital * 0.05;
              const currentGoldBucket = hasDedicatedGoldPark
                ? goldParkValue
                : goldShieldValueToman;
              const estTotal =
                safeVault.freeCash +
                currentGoldBucket +
                holdingsValue +
                item.netToReallocate;
              const estGoldDeficit = Math.max(0, estTotal * 0.6 - currentGoldBucket);
              const estToGold = Math.min(item.netToReallocate, estGoldDeficit);
              const estToFixed = Math.max(0, item.netToReallocate - estToGold);
              const reallocateFmt = formatTomanAndRial(item.netToReallocate);

              return (
                <div key={item.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold text-slate-900">
                        {isUnlockedByDate
                          ? `کارت گام دوم: تکمیل تسویه ${item.settlementCycleLabel ?? 'T+1'} (${item.symbol}) و بازگشت به طلا / درآمد ثابت / مستمری`
                          : `در انتظار تسویه ${item.settlementCycleLabel ?? 'T+1'}: فروش ${item.symbol} (تاریخ فروش: ${item.sellJDate})`}
                      </div>
                      <div className="text-xs text-slate-600">
                        تاریخ آزادسازی در کارگزاری:{' '}
                        <span className="font-mono font-semibold text-slate-900" dir="ltr">
                          {item.unlockBusinessJDate} ({item.unlockBusinessDate})
                        </span>
                        <span className="mx-1.5 text-slate-300">|</span>
                        وضعیت:{' '}
                        <span
                          className={`font-semibold ${
                            isUnlockedByDate ? 'text-teal-700' : 'text-amber-700'
                          }`}
                        >
                          {isUnlockedByDate
                            ? 'روز تسویه فرارسیده — آماده خرید طلا و درآمد ثابت'
                            : `در انتظار پایان روز کاری و تسویه ${item.settlementCycleLabel ?? 'T+1'}`}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCompleteSettlement(item.id)}
                      className="px-4 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      {isUnlockedByDate
                        ? 'تکمیل تسویه و انتقال به طلا / درآمد ثابت / مستمری'
                        : 'تایید آزادسازی دستی در کارگزاری (اجرای گام دوم)'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <div>
                      <div className="text-slate-500">تزریق به قلک مستمری (Safe Skim ۵.۵٪):</div>
                      <div className="font-mono tabular-nums font-semibold text-teal-800 mt-0.5" dir="ltr">
                        {Math.round(item.skimAmount).toLocaleString('en-US')} T (
                        {tomanToRial(item.skimAmount).toLocaleString('en-US')} R)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">
                        تخصیص اولویت اول به طلا ({liquiditySplit.goldPair[0].symbol} {liquiditySplit.goldPair[0].targetPct}٪ / {liquiditySplit.goldPair[1].symbol} {liquiditySplit.goldPair[1].targetPct}٪):
                      </div>
                      <div className="font-mono tabular-nums font-semibold text-amber-800 mt-0.5" dir="ltr">
                        {Math.round(estToGold).toLocaleString('en-US')} T (
                        {tomanToRial(estToGold).toLocaleString('en-US')} R)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">
                        انتقال مازاد به درآمد ثابت ({liquiditySplit.fixedPair[0].symbol} {liquiditySplit.fixedPair[0].targetPct}٪ / {liquiditySplit.fixedPair[1].symbol} {liquiditySplit.fixedPair[1].targetPct}٪):
                      </div>
                      <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5" dir="ltr">
                        {Math.round(estToFixed).toLocaleString('en-US')} T (
                        {tomanToRial(estToFixed).toLocaleString('en-US')} R)
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span>خالص آزادشونده به حروف: {reallocateFmt.rialWords} ({reallocateFmt.tomanWords})</span>
                    <span className="font-medium text-rose-800">{BROKER_LIMIT_WARNING}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4-Account Firewall KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>حساب ۱: نقد آزاد / درآمد ثابت</span>
            <span className="font-mono" dir="ltr">free_cash</span>
          </div>
          <div
            dir="ltr"
            className="mt-2 text-right text-2xl font-bold font-mono tabular-nums text-slate-900"
          >
            {formatScaledCapital(safeVault.freeCash)}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              سود ۳۶۵ روزه:{' '}
              <span dir="ltr" className="inline-block font-mono tabular-nums">
                {formatScaledCapital(safeVault.fixedIncomeInterestEarned)}
              </span>
            </span>
            <button
              type="button"
              data-testid="pms-open-reconciliation-shortcut"
              onClick={() => setPmsSubTab('reconciliation')}
              className="text-[11px] font-semibold text-teal-700 hover:text-teal-900 hover:underline whitespace-nowrap"
            >
              تطبیق موجودی ←
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>حساب ۲: ذخیره پلکانی و در تسویه</span>
            <span className="font-mono" dir="ltr">locked_reserve</span>
          </div>
          <div
            dir="ltr"
            className="mt-2 text-right text-2xl font-bold font-mono tabular-nums text-slate-900"
          >
            {formatScaledCapital(safeVault.lockedTrancheReserve + pendingSettlementTotal)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            در صف تسویه T+1:{' '}
            <span dir="ltr" className="inline-block font-mono tabular-nums">
              {formatScaledCapital(pendingSettlementTotal)}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>حساب ۳: قلک مستمری</span>
            <span className="font-mono" dir="ltr">safe_skim_vault</span>
          </div>
          <div
            dir="ltr"
            className="mt-2 text-right text-2xl font-bold font-mono tabular-nums text-teal-800"
          >
            {formatScaledCapital(safeVault.safeSkimVault)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            تزریق ۵.۵٪ سود برنده (Safe Skim)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>حساب ۴: سپر و پارک طلا</span>
            <span className="font-mono" dir="ltr">gold_total</span>
          </div>
          <div
            dir="ltr"
            className="mt-2 text-right text-2xl font-bold font-mono tabular-nums text-amber-700"
          >
            {formatScaledCapital(totalCombinedGold)}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            کل ارزش PMS:{' '}
            <span
              dir="ltr"
              data-testid="pms-total-equity-value"
              className="inline-block font-mono tabular-nums font-semibold text-slate-700"
            >
              {formatScaledCapital(totalPmsEquity)}
            </span>
            {(navInfo.pendingDpsToman > 0 || navInfo.lockedBonusValueToman > 0) && (
              <span className="block text-[11px] text-amber-700 mt-0.5">
                شامل سود مجمع و سهام جایزه قفل‌شده:{' '}
                <span dir="ltr" className="font-mono tabular-nums">
                  {formatScaledCapital(navInfo.pendingDpsToman + navInfo.lockedBonusValueToman)}
                </span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Optional Collapsible System Connection Map */}
      {showConnectionMap && (
        <SystemConnectionMap
          activeSection={
            pmsSubTab === 'trades'
              ? 'pms_trades'
              : pmsSubTab === 'risk'
              ? 'pms_risk'
              : 'pms_accounting'
          }
          onJump={handleConnectionJump}
          onClose={() => setShowConnectionMap(false)}
        />
      )}

      {/* Clean 3-Sub-Tab Switcher for Zero-Clutter Daily Navigation */}
      <nav
        role="tablist"
        aria-label="بخش‌های دفتر حساب، ریسک زنده و حسابداری ایران"
        className="flex flex-wrap items-center gap-1.5 p-1.5 bg-slate-100 border border-slate-200 rounded-xl"
      >
        <button
          type="button"
          role="tab"
          aria-selected={pmsSubTab === 'trades'}
          data-testid="pms-subtab-trades"
          onClick={() => setPmsSubTab('trades')}
          className={`flex-1 min-w-[170px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
            pmsSubTab === 'trades'
              ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Wallet className="w-4 h-4 text-teal-700 shrink-0" />
          <span>معامله و پوزیشن‌ها</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={pmsSubTab === 'reconciliation'}
          data-testid="pms-subtab-reconciliation"
          onClick={() => setPmsSubTab('reconciliation')}
          className={`flex-1 min-w-[170px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
            pmsSubTab === 'reconciliation'
              ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <GitMerge className="w-4 h-4 text-teal-700 shrink-0" />
          <span>تحلیل تراکنش (Sankey) و ارزش بازار</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={pmsSubTab === 'risk'}
          data-testid="pms-subtab-risk"
          onClick={() => setPmsSubTab('risk')}
          className={`flex-1 min-w-[170px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
            pmsSubTab === 'risk'
              ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Activity className="w-4 h-4 text-teal-700 shrink-0" />
          <span>ریسک زنده (شارپ) و مارکویتز</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={pmsSubTab === 'accounting'}
          data-testid="pms-subtab-accounting"
          onClick={() => setPmsSubTab('accounting')}
          className={`flex-1 min-w-[170px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-lg transition-colors whitespace-nowrap ${
            pmsSubTab === 'accounting'
              ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BookOpenCheck className="w-4 h-4 text-teal-700 shrink-0" />
          <span>حسابداری استاندارد ایران (GIPS / دفترکل)</span>
        </button>
      </nav>

      {/* SUB-TAB 2: Transaction Reconciliation (Recharts Sankey) + Nominal vs Live Market Value Chart */}
      {pmsSubTab === 'reconciliation' && (
        <div className="space-y-6">
          <PmsTransactionReconciliationPanel
            vault={safeVault}
            ctx={ctx}
            liveQuotes={liveQuotes}
          />
          <PmsNominalVsMarketChart
            vault={safeVault}
            ctx={ctx}
            liveQuotes={liveQuotes}
          />
        </div>
      )}

      {/* SUB-TAB 2: Live Portfolio Sharpe/MaxDD + Markowitz Auto-Rebalance + Active Trading On/Off Toggles */}
      {pmsSubTab === 'risk' && (
        <LivePortfolioRiskAndRebalancePanel
          ctx={ctx}
          vault={safeVault}
          settings={liveRiskSettings}
          onUpdateSettings={(next) => onUpdateLiveRiskSettings?.(next)}
          onSendToExecutionAdvisor={onSendToExecutionAdvisor}
          onOpenBacktestComparison={onOpenBacktestComparison}
        />
      )}

      {/* SUB-TAB 3: Iran-TSE Institutional Accounting (GIPS 2020 + IAS 29 + Double-Entry) */}
      {pmsSubTab === 'accounting' && (
        <IranAccountingLedgerPanel
          ctx={ctx}
          vault={safeVault}
          practiceMode={practiceMode}
          onUpdateVault={onUpdateVault}
          onNotifyAction={onNotifyAction}
          onOpenBrokerAutoImport={() => setPmsSubTab('trades')}
        />
      )}

      {/* SUB-TAB 1: Trades, Capital, Order Sheet, Open Positions CRUD, History & Sibling Split */}
      {pmsSubTab === 'trades' && (
        <>
          {feedback && (
            <div
              role="alert"
              className={`px-4 py-3 rounded-xl border text-sm ${
                feedback.type === 'ok'
                  ? 'bg-teal-50 border-teal-200 text-teal-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {feedback.msg}
            </div>
          )}

          {/* Automatic Incremental Brokerage Export Importer (.xlsx / .xls / .csv / Paste) */}
          <BrokerAutoImportCard
            ctx={ctx}
            vault={safeVault}
            practiceMode={practiceMode}
            safeSkimEnabled={flags.Safe_Skim}
            todayIsoDate={marketClock.tehranIsoDate || lastDay.date}
            todayJDate={marketClock.tehranJDate || lastDay.jDate}
            onUpdateVault={onUpdateVault}
            onNotifyAction={onNotifyAction}
          />

          {/* Initial Capital + Trade Form with Rial/Toman Anti-Typo Shield & Live NAV Bubble Guard */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form
          onSubmit={handleInitCapital}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              سرمایه اولیه و همگام‌سازی صندوق
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {practiceMode
                ? 'حالت تمرین (میلیون تومان) · ذخیره در vault_practice_v28.json'
                : 'تنظیم سرمایه روز اول و ذخیره در فایل vault_main_v28.json'}
            </p>
          </div>

          <div>
            <label
              htmlFor="pms-init-cap"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              {practiceMode
                ? 'سرمایه اولیه تمرین (میلیون تومان — پیش‌فرض ۶۶)'
                : 'سرمایه اولیه (میلیارد تومان — پیش‌فرض ۶۶)'}
            </label>
            <input
              id="pms-init-cap"
              type="number"
              min="1"
              step="1"
              value={initCapInput}
              onChange={(e) => setInitCapInput(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              مقداردهی روز اول
            </button>
            <button
              type="button"
              onClick={handleAccrue365}
              className="px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              به‌روزرسانی سود ۳۶۵ روزه
            </button>
            <button
              type="button"
              onClick={handleDownloadVault}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              دانلود {practiceMode ? 'vault_practice_v28.json' : 'vault_main_v28.json'}
            </button>
          </div>
        </form>

        <form
          onSubmit={handleRecordTrade}
          className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                ثبت معامله با سپر ضدخطای ریال/تومان و نگهبان حباب NAV
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                کپی تک‌کلیکی تعداد و قیمت به ریال برای کارگزاری + بررسی حباب ارزش ذاتی پیش از ارسال سفارش
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setOrderSheetRequested(true);
                const sheet = generateLiveOrderSheet(ctx, safeVault, flags);
                setFeedback({
                  type: sheet.blockedByGuard ? 'err' : 'ok',
                  msg: sheet.blockedByGuard
                    ? 'اسکن سفارش ۱۱:۳۰ متوقف شد: دیتای واقعی کامل (بنچمارک طلا و نمادها) برای اسکن موجود نیست.'
                    : `اسکن سفارش ۱۱:۳۰ اجرا شد: ${sheet.orders.length} پیشنهاد فعال شناسایی شد.`,
                });
              }}
              className="px-3.5 py-2 text-xs font-medium bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              اجرای اسکن سفارش ۱۱:۳۰
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label
                htmlFor="pms-symbol"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                نام نماد
              </label>
              <select
                id="pms-symbol"
                value={tradeSymbol}
                onChange={(e) => {
                  const sym = e.target.value;
                  setTradeSymbol(sym);
                  setPendingTypoConfirm(false);
                  setPendingBubbleConfirm(false);
                  const bars = ctx.datasets[sym];
                  const lastP = bars?.[bars.length - 1]?.adjFinal;
                  if (lastP) setTradePrice(String(Math.round(lastP)));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
              >
                {REGISTRY_V11.map((a) => (
                  <option key={a.symbol} value={a.symbol}>
                    {a.symbol} — {a.nameFa}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="pms-side"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                نوع عملیات
              </label>
              <select
                id="pms-side"
                value={tradeSide}
                onChange={(e) => {
                  setTradeSide(e.target.value as 'BUY' | 'SELL');
                  setPendingTypoConfirm(false);
                  setPendingBubbleConfirm(false);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
              >
                <option value="BUY">خرید (ورود / پله)</option>
                <option value="SELL">فروش (خروج)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="pms-qty"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                تعداد واحد
              </label>
              <input
                id="pms-qty"
                type="number"
                min="1"
                value={tradeQty}
                onChange={(e) => setTradeQty(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>

            <div>
              <label
                htmlFor="pms-price"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                قیمت سفارش (تومان)
              </label>
              <input
                id="pms-price"
                type="number"
                min="1"
                value={tradePrice}
                onChange={(e) => {
                  setTradePrice(e.target.value);
                  setPendingTypoConfirm(false);
                  setPendingBubbleConfirm(false);
                }}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>
          </div>

          {/* Rial / Toman + Persian Words Shield Display + One-Click Brokerage Copy */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-700">قیمت سفارش (برای کارگزاری):</span>
                <div className="flex items-center gap-1.5">
                  <CopyButton
                    id="form-qty"
                    value={String(Math.max(0, Math.round(numericQty)))}
                    label="کپی تعداد"
                    copiedId={copiedId}
                    onCopy={handleCopy}
                  />
                  <CopyButton
                    id="form-rial-price"
                    value={String(priceDisplay.rial)}
                    label="کپی قیمت ریال"
                    copiedId={copiedId}
                    onCopy={handleCopy}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-slate-900" dir="ltr">
                <span className="font-bold text-teal-800">{priceDisplay.rialFormatted} ریال</span>
                <span className="text-slate-400">/</span>
                <span>{priceDisplay.tomanFormatted} تومان</span>
              </div>
              <div className="text-slate-600">
                به حروف: <strong className="text-slate-900">{priceDisplay.rialWords}</strong> ({priceDisplay.tomanWords})
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-medium text-slate-700">مبلغ کل سفارش:</div>
              <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-slate-900" dir="ltr">
                <span className="font-bold text-slate-900">{totalDisplay.rialFormatted} ریال</span>
                <span className="text-slate-400">/</span>
                <span>{totalDisplay.tomanFormatted} تومان</span>
              </div>
              <div className="text-slate-600">
                به حروف: <strong className="text-slate-900">{totalDisplay.rialWords}</strong> ({totalDisplay.tomanWords})
              </div>
            </div>
          </div>

          {/* ADTV Slippage Warning Banner (shown on BUY orders when enabled in active trading) */}
          {tradeSide === 'BUY' && (
            <AdtvSlippageAlertBanner
              assessment={manualOrderAdtvAlert}
              enabled={liveRiskSettings.enableAdtvSlippageAlert}
              testId="pms-adtv-slippage-alert"
            />
          )}

          {/* Typo Deviation > 10% Alert + Confirmation */}
          {typoCheck.suspicious && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-rose-50 border border-rose-300 text-xs text-rose-900 space-y-2"
            >
              <div className="font-bold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                {typoCheck.message}
              </div>
              {pendingTypoConfirm && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={executeRecordTrade}
                    className="px-3 py-1.5 text-xs font-medium bg-rose-700 hover:bg-rose-800 text-white rounded-md"
                  >
                    تایید می‌کنم عدد صحیح است، ثبت شود
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingTypoConfirm(false)}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-rose-300 text-rose-900 rounded-md"
                  >
                    انصراف و اصلاح قیمت
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Modular Live NAV vs Market Price Validation (Category-Aware Threshold) */}
          <NavBubbleValidator
            idPrefix="pms"
            symbol={tradeSymbol}
            side={tradeSide}
            category={tradeCategory}
            orderPriceToman={numericPriceToman}
            onRoundPriceToman={(roundedT) => setTradePrice(String(roundedT))}
            navInput={liveNavRialInput}
            onNavInputChange={(val) => {
              setLiveNavRialInput(val);
              setPendingBubbleConfirm(false);
            }}
            boardPriceInput={boardPriceRialInput}
            onBoardPriceInputChange={(val) => {
              setBoardPriceRialInput(val);
              setPendingBubbleConfirm(false);
            }}
            defaultMarketPriceRial={priceDisplay.rial}
            precomputedResult={navCheck}
          />

          {/* Inline Bubble Warning Submission Gate when BUY premium exceeds category threshold */}
          {pendingBubbleConfirm && navCheck.isBubbleWarning && tradeSide === 'BUY' && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-rose-50 border border-rose-300 text-xs text-rose-900 space-y-2"
            >
              <div className="font-bold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                تاییدیه خرید با وجود حباب قیمتی (Bubble Warning +{navCheck.bubblePct.toFixed(2)}٪): قیمت بازار بیش از {getBubbleThresholdForCategory(tradeCategory).toFixed(1)}٪ بالاتر از NAV است. آیا با این ریسک سفارش ثبت شود؟
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={executeRecordTrade}
                  className="px-3 py-1.5 text-xs font-medium bg-rose-700 hover:bg-rose-800 text-white rounded-md"
                >
                  تایید می‌کنم با آگاهی از حباب ثبت شود
                </button>
                <button
                  type="button"
                  onClick={() => setPendingBubbleConfirm(false)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-rose-300 text-rose-900 rounded-md"
                >
                  انصراف و کاهش قیمت سفارش
                </button>
              </div>
            </div>
          )}

          {tradeSide === 'BUY' && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                data-testid="pms-allow-gold-park-draw"
                checked={allowGoldParkDraw}
                onChange={(e) => setAllowGoldParkDraw(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>
                در صورت کمبود نقد آزاد، مازاد خرید به‌طور خودکار از «پارک طلا» تأمین شود (اولویت فایروال V28.1)
              </span>
            </label>
          )}

          {tradeSide === 'SELL' && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={twoStepSettlementEnabled}
                onChange={(e) => setTwoStepSettlementEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              <span>
                اعمال قانون تسویه دو مرحله‌ای کارگزاری (ایجاد وضعیت Pending T+1 Settlement پیش از آزادشدن نقدینگی برای خرید طلا و درآمد ثابت)
              </span>
            </label>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 px-3 py-2 rounded-lg">
              {BROKER_LIMIT_WARNING}
            </p>
            <button
              type="submit"
              className="px-5 py-2.5 text-sm font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              ثبت قطعی معامله در حساب زنده
            </button>
          </div>
        </form>
      </div>

      {/* Feature 6: Liquidity Split between 2 Sibling Funds (Gold & Fixed-Income) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              تقسیم دارایی بین ۲ نماد هم‌خانواده (امنیت نقدشوندگی صندوق‌های طلا و درآمد ثابت)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              جلوگیری از تمرکز کل سرمایه در یک صندوق واحد — ثبت درصد هدف و تعداد واحد تفکیک‌شده برای هر نماد هم‌خانواده
            </p>
          </div>
          <span className="text-xs text-slate-500">
            پیش‌فرض توصیه‌شده: ۵۰٪ / ۵۰٪
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Gold Sibling Pair */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-amber-800">
                بخش طلا (سپر طلا + پارک ۶۰٪):{' '}
                <span className="ltr-isolate font-mono" dir="ltr">
                  {formatScaledCapital(totalCombinedGold)}
                </span>{' '}
                تومان
              </span>
              {goldConcentrated && (
                <span className="text-[11px] font-semibold text-rose-700">
                  هشدار تمرکز بالای ۷۰٪ در یک صندوق
                </span>
              )}
            </div>
            <div className="grid grid-cols-12 gap-2 px-2.5 text-[11px] font-medium text-slate-500">
              <div className="col-span-4">نماد صندوق طلا</div>
              <div className="col-span-3">سهم هدف (٪)</div>
              <div className="col-span-3">تعداد واحد</div>
              <div className="col-span-2 text-left">ارزش سهم</div>
            </div>
            <div className="space-y-2.5">
              {liquiditySplit.goldPair.map((item, idx) => {
                const slotToman = (totalCombinedGold * item.targetPct) / 100;
                return (
                  <div
                    key={item.symbol}
                    className="grid grid-cols-12 gap-2 items-center text-xs bg-slate-50 p-2.5 rounded-md border border-slate-200"
                  >
                    <div className="col-span-4 font-semibold text-slate-900">
                      {item.symbol}
                    </div>
                    <div className="col-span-3">
                      <label className="sr-only" htmlFor={`gold-pct-${idx}`}>
                        درصد {item.symbol}
                      </label>
                      <input
                        id={`gold-pct-${idx}`}
                        type="number"
                        min="0"
                        max="100"
                        value={item.targetPct}
                        onChange={(e) =>
                          handleSiblingPctChange('goldPair', idx as 0 | 1, e.target.value)
                        }
                        className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded bg-white text-left"
                        dir="ltr"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="sr-only" htmlFor={`gold-units-${idx}`}>
                        تعداد واحد {item.symbol}
                      </label>
                      <input
                        id={`gold-units-${idx}`}
                        type="number"
                        min="0"
                        placeholder="تعداد واحد"
                        value={item.units ?? 0}
                        onChange={(e) =>
                          handleSiblingUnitsChange('goldPair', idx as 0 | 1, e.target.value)
                        }
                        className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded bg-white text-left"
                        dir="ltr"
                      />
                    </div>
                    <div className="col-span-2 text-left font-mono tabular-nums text-slate-700" dir="ltr">
                      {formatScaledCapital(slotToman)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Fixed-Income Sibling Pair */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-teal-800">
                بخش درآمد ثابت (پارک نقد ۴۰٪): {formatScaledCapital(safeVault.freeCash)} تومان
              </span>
              {fixedConcentrated && (
                <span className="text-[11px] font-semibold text-rose-700">
                  هشدار تمرکز بالای ۷۰٪ در یک صندوق
                </span>
              )}
            </div>
            <div className="grid grid-cols-12 gap-2 px-2.5 text-[11px] font-medium text-slate-500">
              <div className="col-span-4">نماد درآمد ثابت</div>
              <div className="col-span-3">سهم هدف (٪)</div>
              <div className="col-span-3">تعداد واحد</div>
              <div className="col-span-2 text-left">ارزش سهم</div>
            </div>
            <div className="space-y-2.5">
              {liquiditySplit.fixedPair.map((item, idx) => {
                const slotToman = (safeVault.freeCash * item.targetPct) / 100;
                return (
                  <div
                    key={item.symbol}
                    className="grid grid-cols-12 gap-2 items-center text-xs bg-slate-50 p-2.5 rounded-md border border-slate-200"
                  >
                    <div className="col-span-4 font-semibold text-slate-900">
                      {item.symbol}
                    </div>
                    <div className="col-span-3">
                      <label className="sr-only" htmlFor={`fixed-pct-${idx}`}>
                        درصد {item.symbol}
                      </label>
                      <input
                        id={`fixed-pct-${idx}`}
                        type="number"
                        min="0"
                        max="100"
                        value={item.targetPct}
                        onChange={(e) =>
                          handleSiblingPctChange('fixedPair', idx as 0 | 1, e.target.value)
                        }
                        className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded bg-white text-left"
                        dir="ltr"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="sr-only" htmlFor={`fixed-units-${idx}`}>
                        تعداد واحد {item.symbol}
                      </label>
                      <input
                        id={`fixed-units-${idx}`}
                        type="number"
                        min="0"
                        placeholder="تعداد واحد"
                        value={item.units ?? 0}
                        onChange={(e) =>
                          handleSiblingUnitsChange('fixedPair', idx as 0 | 1, e.target.value)
                        }
                        className="w-full px-2 py-1 font-mono tabular-nums border border-slate-300 rounded bg-white text-left"
                        dir="ltr"
                      />
                    </div>
                    <div className="col-span-2 text-left font-mono tabular-nums text-slate-700" dir="ltr">
                      {formatScaledCapital(slotToman)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Pre-Execution Sanity Guard & Actionable Order Cards */}
      {orderSheet && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {orderSheet.blockedByGuard ? (
                <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />
              ) : (
                <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0" />
              )}
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  برگه سفارش پیشنهادی (نگهبان سلامت دیتا: Pre-Execution Sanity Guard)
                </h3>
                <p className="text-xs text-slate-500">
                  آخرین تاریخ فایل: <span className="font-mono">{orderSheet.sanity.latestJDate}</span> · تعداد NaN:{' '}
                  <span className="font-mono">{orderSheet.sanity.nanCount}</span> · جهش تعدیل‌نشده مجمع:{' '}
                  <span className="font-mono">{orderSheet.sanity.unadjustedJumpCount}</span>
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-medium ${
                orderSheet.blockedByGuard ? 'text-rose-800' : 'text-teal-800'
              }`}
            >
              {orderSheet.blockedByGuard ? 'سفارش‌گذاری مسدود شد' : 'سلامت دیتا تایید شد'}
            </span>
          </div>

          {orderSheet.blockedByGuard ? (
            <div className="p-5 text-sm text-rose-800 bg-rose-50/40">
              {orderSheet.sanity.errors.join(' | ')}
            </div>
          ) : orderSheet.orders.length === 0 ? (
            <div className="p-5 text-sm text-slate-600">
              در تاریخ {lastDay.jDate} هیچ موقعیت خرید یا فروش جدیدی با شرایط ۷ لایه تایید نشد (حفظ نقدینگی در پارک ۶۰٪ طلا / ۴۰٪ درآمد ثابت).
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {orderSheet.orders.map((ord) => {
                const priceFmt = formatTomanAndRial(ord.estimatedPrice);
                const valFmt = formatTomanAndRial(ord.suggestedShares * ord.estimatedPrice);
                const cardNavKey = `${ord.action}-${ord.symbol}`;
                const cardNavRaw = orderCardNavInputs[cardNavKey] ?? '';
                const cardBoardRaw = orderCardBoardInputs[cardNavKey] ?? '';
                const parsedCardBoard = parseNumericInput(cardBoardRaw);
                const cardMarketPriceRial =
                  parsedCardBoard !== null && parsedCardBoard > 0
                    ? parsedCardBoard
                    : priceFmt.rial;
                const cardBubble = validateNavVsMarketPrice({
                  navInput: cardNavRaw,
                  liveMarketPriceRial: cardMarketPriceRial,
                  side: ord.action === 'SELL' ? 'SELL' : 'BUY',
                });

                return (
                  <div key={cardNavKey} className="p-5 space-y-3 hover:bg-slate-50/60">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span
                          className={`font-bold ${
                            ord.action === 'BUY' ? 'text-teal-700' : 'text-rose-700'
                          }`}
                        >
                          {ord.action === 'BUY' ? `فرمان خرید پله ${ord.tranche}` : 'فرمان فروش (خروج)'}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-bold text-slate-900">
                          {ord.symbol} ({ord.nameFa})
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-xs text-slate-600">
                          صدک طلا: <span className="font-mono tabular-nums">{ord.goldPct.toFixed(1)}%</span> · IOFI:{' '}
                          <span className="font-mono tabular-nums">{ord.iofi.toFixed(2)}</span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setTradeSymbol(ord.symbol);
                            setTradeSide(ord.action === 'SELL' ? 'SELL' : 'BUY');
                            setTradeQty(String(ord.suggestedShares));
                            setTradePrice(String(Math.round(ord.estimatedPrice)));
                            setLiveNavRialInput(cardNavRaw);
                            setBoardPriceRialInput(cardBoardRaw);
                            setPendingTypoConfirm(false);
                            setPendingBubbleConfirm(false);
                          }}
                          className="px-3 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          ارسال به فرم ثبت
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-slate-500">تعداد واحد پیشنهادی</div>
                          <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5" dir="ltr">
                            {ord.suggestedShares.toLocaleString('en-US')}
                          </div>
                        </div>
                        <CopyButton
                          id={`ord-qty-${cardNavKey}`}
                          value={String(ord.suggestedShares)}
                          label="کپی عدد"
                          copiedId={copiedId}
                          onCopy={handleCopy}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-slate-500">قیمت سفارش (ریال / تومان)</div>
                          <div className="font-mono tabular-nums font-bold text-teal-800 mt-0.5" dir="ltr">
                            {priceFmt.rialFormatted} R / {priceFmt.tomanFormatted} T
                          </div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            {priceFmt.rialWords}
                          </div>
                        </div>
                        <CopyButton
                          id={`ord-rial-${cardNavKey}`}
                          value={String(priceFmt.rial)}
                          label="کپی ریال"
                          copiedId={copiedId}
                          onCopy={handleCopy}
                        />
                      </div>

                      <div>
                        <div className="text-slate-500">مبلغ کل معامله</div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5" dir="ltr">
                          {valFmt.rialFormatted} R / {valFmt.tomanFormatted} T
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          {valFmt.tomanWords} ({valFmt.rialWords})
                        </div>
                      </div>
                    </div>

                    <NavBubbleValidator
                      idPrefix={`card-${cardNavKey}`}
                      symbol={ord.symbol}
                      side={ord.action === 'SELL' ? 'SELL' : 'BUY'}
                      category={REGISTRY_MAP[ord.symbol]?.category}
                      compact
                      navInput={cardNavRaw}
                      onNavInputChange={(val) =>
                        setOrderCardNavInputs((prev) => ({
                          ...prev,
                          [cardNavKey]: val,
                        }))
                      }
                      boardPriceInput={cardBoardRaw}
                      onBoardPriceInputChange={(val) =>
                        setOrderCardBoardInputs((prev) => ({
                          ...prev,
                          [cardNavKey]: val,
                        }))
                      }
                      defaultMarketPriceRial={priceFmt.rial}
                      precomputedResult={cardBubble}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600">{ord.reason}</span>
                      <span className="font-medium text-rose-800">{BROKER_LIMIT_WARNING}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Active Positions & PMS History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section
          data-testid="pms-open-positions-section"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              پورتفوی فعال حساب زنده ({holdingsList.length} / ۶ اسلات)
            </h3>
            {canUndo && onUndoLast && (
              <button
                type="button"
                data-testid="pms-undo-btn"
                onClick={() => {
                  const ok = onUndoLast();
                  if (ok) {
                    setFeedback({
                      type: 'ok',
                      msg: 'آخرین تغییر حسابداری با موفقیت به حالت قبل بازگردانده شد.',
                    });
                  }
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                بازگشت تغییر قبلی (Undo)
              </button>
            )}
          </div>
          {holdingsList.length === 0 ? (
            <div className="p-5 text-xs text-slate-500">
              هنوز موقعیت بازی در حساب زنده ثبت نشده است. از فرم بالا یا «میز اجرا» معامله ثبت کنید.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 font-medium">نماد</th>
                    <th className="py-2 px-3 font-medium text-left">تعداد</th>
                    <th className="py-2 px-3 font-medium text-left">میانگین تمام‌شده (تومان / ریال)</th>
                    <th className="py-2 px-3 font-medium text-left">پله</th>
                    <th className="py-2 px-3 font-medium text-left">مدیریت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {holdingsList.map((pos) => {
                    const lockedBonusQty = lockedBonusBySym[pos.symbol] ?? 0;
                    return (
                    <tr key={pos.symbol} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{pos.symbol}</td>
                      <td className="py-2.5 px-3 text-left font-mono tabular-nums" dir="ltr">
                        <div>{pos.shares.toLocaleString('en-US')}</div>
                        {lockedBonusQty > 0 && (
                          <div
                            data-testid={`pms-locked-bonus-${pos.symbol}`}
                            dir="rtl"
                            className="inline-block mt-0.5 text-[10px] font-sans font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded"
                          >
                            +{lockedBonusQty.toLocaleString('en-US')} جایزه قفل
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-left font-mono tabular-nums" dir="ltr">
                        {Math.round(pos.avgCost).toLocaleString('en-US')} T /{' '}
                        {tomanToRial(pos.avgCost).toLocaleString('en-US')} R
                      </td>
                      <td className="py-2.5 px-3 text-left font-mono tabular-nums" dir="ltr">
                        {pos.tranchesBought} / 3
                      </td>
                      <td className="py-2.5 px-3 text-left">
                        <button
                          type="button"
                          data-testid={`pms-remove-position-${pos.symbol}`}
                          onClick={() =>
                            setConfirmDeleteState({
                              kind: 'POSITION',
                              symbol: pos.symbol,
                              title: `حذف کامل موقعیت اشتباهی «${pos.symbol}»`,
                              description: `با تایید این عملیات، کل دارایی باز «${pos.symbol}» (${pos.shares.toLocaleString(
                                'en-US'
                              )} سهم) و معاملات آن از پورتفو پاک می‌شود و کل وجه پرداخت‌شده با کارمزد دقیقاً به نقدینگی سبد برمی‌گردد. (تا چند ثانیه بعد هم با دکمه Undo قابل بازگشت است.)`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md transition-colors whitespace-nowrap"
                        >
                          <Trash2 className="w-3 h-3" />
                          حذف کامل
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section
          data-testid="pms-trade-history-section"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              تاریخچه معاملات و تسویه حساب زنده ({safeVault.tradeHistory.length})
            </h3>
            <span className="text-[11px] text-slate-500">
              امکان ویرایش یا حذف اتمیک با آپدیت خودکار سبد
            </span>
          </div>
          {safeVault.tradeHistory.length === 0 ? (
            <div className="p-5 text-xs text-slate-500">
              تراکنشی در حساب زنده ثبت نشده است.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 font-medium">تاریخ</th>
                    <th className="py-2 px-3 font-medium">نماد</th>
                    <th className="py-2 px-3 font-medium">عملیات</th>
                    <th className="py-2 px-3 font-medium text-left">حجم / مبلغ</th>
                    <th className="py-2 px-3 font-medium text-left">ویرایش / حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {safeVault.tradeHistory.slice(0, 15).map((tr) => {
                    const isEditable = tr.side === 'BUY' || tr.side === 'SELL';
                    const isEditing = editingTradeId === tr.id;
                    return (
                      <React.Fragment key={tr.id}>
                        <tr className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {tr.jDate}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                            {tr.symbol}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={
                                tr.side === 'BUY'
                                  ? 'text-teal-700 font-medium'
                                  : tr.side === 'SELL'
                                  ? 'text-rose-700 font-medium'
                                  : 'text-amber-800'
                              }
                            >
                              {tr.side === 'BUY'
                                ? 'خرید'
                                : tr.side === 'SELL'
                                ? 'فروش'
                                : 'تسویه / مستمری'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono tabular-nums" dir="ltr">
                            <div className="font-semibold text-slate-900">
                              {formatScaledCapital(tr.grossAmount)}
                            </div>
                            {isEditable && (
                              <div className="text-[10px] text-slate-500">
                                {Math.round(tr.shares).toLocaleString('en-US')} ×{' '}
                                {Math.round(tr.price).toLocaleString('en-US')} T
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-left">
                            <div className="inline-flex items-center gap-1.5">
                              {isEditable && (
                                <button
                                  type="button"
                                  data-testid={`pms-edit-trade-${tr.id}`}
                                  onClick={() => {
                                    if (isEditing) {
                                      setEditingTradeId(null);
                                    } else {
                                      setEditingTradeId(tr.id);
                                      setEditSharesInput(String(Math.round(tr.shares)));
                                      setEditPriceInput(String(Math.round(tr.price)));
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                                  title="ویرایش حجم یا قیمت معامله"
                                >
                                  <Pencil className="w-3 h-3" />
                                  ویرایش
                                </button>
                              )}
                              <button
                                type="button"
                                data-testid={`pms-delete-trade-${tr.id}`}
                                onClick={() =>
                                  setConfirmDeleteState({
                                    kind: 'TRADE',
                                    tradeId: tr.id,
                                    title: `حذف تراکنش ${tr.side === 'BUY' ? 'خرید' : tr.side === 'SELL' ? 'فروش' : ''} «${tr.symbol}»`,
                                    description:
                                      tr.side === 'BUY'
                                        ? `خرید ${Math.round(tr.shares).toLocaleString(
                                            'en-US'
                                          )} سهم ${tr.symbol} حذف می‌شود و کل مبلغ پرداختی با کارمزد دقیقاً به کیف‌پول نقد/پارک سبد بازمی‌گردد.`
                                        : tr.side === 'SELL'
                                        ? `فروش ${Math.round(tr.shares).toLocaleString(
                                            'en-US'
                                          )} سهم ${tr.symbol} لغو می‌شود، تسویه T+1/نقد برگشت می‌خورد و سهام به پورتفوی فعال بازمی‌گردد.`
                                        : `این رکورد از تاریخچه حذف می‌شود.`,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 rounded-md transition-colors"
                                title="حذف تراکنش و برگشت خودکار وجه"
                              >
                                <Trash2 className="w-3 h-3" />
                                حذف
                              </button>
                            </div>
                          </td>
                        </tr>
                        {isEditing && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={5} className="p-3">
                              <div className="flex flex-wrap items-end gap-3">
                                <label className="text-[11px] text-slate-600 flex flex-col gap-1">
                                  <span>تعداد سهام جدید</span>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    dir="ltr"
                                    data-testid="pms-edit-trade-shares-input"
                                    value={editSharesInput}
                                    onChange={(e) => setEditSharesInput(e.target.value)}
                                    className="w-28 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
                                  />
                                </label>
                                <label className="text-[11px] text-slate-600 flex flex-col gap-1">
                                  <span>قیمت واقعی (تومان)</span>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    dir="ltr"
                                    data-testid="pms-edit-trade-price-input"
                                    value={editPriceInput}
                                    onChange={(e) => setEditPriceInput(e.target.value)}
                                    className="w-28 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
                                  />
                                </label>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    data-testid="pms-save-edit-trade-btn"
                                    onClick={() => handleSaveEditedTrade(tr.id)}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    ذخیره و آپدیت سبد
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingTradeId(null)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg transition-colors"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                    انصراف
                                  </button>
                                </div>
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
        </>
      )}

      <ConfirmModal
        open={confirmDeleteState !== null}
        title={confirmDeleteState?.title ?? ''}
        description={confirmDeleteState?.description ?? ''}
        confirmLabel="بله، حذف و آپدیت سبد"
        cancelLabel="انصراف"
        tone="rose"
        onConfirm={handleConfirmDeleteAction}
        onCancel={() => setConfirmDeleteState(null)}
      />
    </div>
  );
}
