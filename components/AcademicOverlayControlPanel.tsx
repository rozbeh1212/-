'use client';

import React, { useMemo, useState } from 'react';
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
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Cpu,
  Database,
  FlaskConical,
  HelpCircle,
  Power,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import SignalDetailPlaybookDrawer from './SignalDetailPlaybookDrawer';
import type { AcademicStrategyId } from '@/lib/quant/academicBlindBacktest';
import type { V31SignalRecord } from '@/lib/quant/backtestEngine';
import {
  arbitrateCrossEngineSignals,
  ArbitratedRow,
} from '@/lib/quant/crossEngineArbiter';
import type { T1LiquidityRadarAssessment } from '@/lib/quant/executionIntelAudit';
import {
  ACADEMIC_STRATEGY_META,
  AcademicLiveSignal,
  AcademicLiveSignalsBundle,
  AcademicOverlayConfig,
  ALL_ACADEMIC_STRATEGY_IDS,
  ALL_FOUR_PILLAR_IDS,
  computeTrancheExecutionPlan,
  FOUR_PILLAR_META,
  FourPillarId,
  FourPillarLiveSignal,
  RankedUnifiedSignalItem,
  UnifiedAcademicOverlayResult,
} from '@/lib/quant/unifiedAcademicOverlay';

export interface AcademicOverlayControlPanelProps {
  config: AcademicOverlayConfig;
  onChangeConfig: (next: AcademicOverlayConfig) => void;
  overlayResult: UnifiedAcademicOverlayResult;
  liveSignals: AcademicLiveSignalsBundle;
  compact?: boolean;
  /** Core V32.0 live signals (Gold, Silver, Saffron, Sector ETFs, Bourse Leaders, Leveraged) */
  coreSignals?: V31SignalRecord[];
  /** T+1 ADTV / Queue liquidity radar keyed by symbol */
  liquidityRadarBySymbol?: Record<string, T1LiquidityRadarAssessment>;
  /** Real loaded Silver ETF symbols in current market context */
  loadedSilverEtfs?: string[];
  /** Quick trade modal callback for Core V32.0 signals */
  onQuickTradeCoreSignal?: (sig: V31SignalRecord) => void;
  /** Navigate to Data tab to upload Silver or missing CSVs */
  onGoToDataTab?: () => void;
  onSendSignalToExecution?: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
}

const ALLOCATION_OPTIONS = [5, 10, 15, 20, 25] as const;

type TableFilterMode =
  | 'ALL'
  | 'ACTIONABLE'
  | 'GOLD_SILVER'
  | 'BOURSE_SAFFRON_LEV'
  | 'ACADEMIC_70B'
  | 'FOUR_PILLAR';

type RowLayer = 'CORE_V32' | 'ACADEMIC_70B' | 'FOUR_PILLAR' | 'SILVER_PROMPT';

interface UnifiedTableRow {
  rowKey: string;
  layer: RowLayer;
  categoryGroup: 'GOLD_SILVER' | 'BOURSE_SAFFRON_LEV' | 'ACADEMIC_70B' | 'FOUR_PILLAR';
  moduleId: string;
  moduleNameFa: string;
  layerLabelFa: string;
  citationShort: string;
  isOn: boolean;
  actionable: boolean;
  action: 'BUY' | 'SELL' | 'HOLD';
  isSwitchAction?: boolean;
  vetoActive: boolean;
  symbol: string;
  heldShares: number;
  priceToman: number;
  priorityRank: number | null;
  strategyRank: number | null;
  score: number;
  winProbPct: number | null;
  allocatedSharePct: number;
  recommendedToman: number;
  recommendedShares: number;
  portfolioPct: number;
  trancheCount: number;
  trancheSplitsPct: number[];
  trancheAmountsToman: number[];
  trancheScheduleFa: string;
  trancheTimingFa: string;
  metricValueText: string;
  commandFa: string;
  rationaleFa: string;
  fundingRuleFa: string;
  riskVetoNoteFa?: string;
  auditSubtextFa: string;
  coreSignal?: V31SignalRecord;
  liquidityRadar?: T1LiquidityRadarAssessment;
}

const GOLD_OR_SILVER_SYMBOLS = new Set([
  'عیار',
  'لوتوس',
  'کهربا',
  'مثقال',
  'گنج',
  'زرفام',
  'گوهر',
  'ناب',
  'طلا',
  'نفیس',
  'جواهر',
  'آلتون',
  'زر',
  'نقران',
  'سیلور',
  'نقرآبی',
  'نقرما',
  'نقراتی',
  'سیمین',
  'SilverBar',
]);

function fmtBillions(val: number): string {
  const sign = val < 0 ? '-' : '';
  return `${sign}${(Math.abs(val) / 1_000_000_000).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} B`;
}

function fmtTomanCompact(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) {
    return `${(val / 1_000_000_000).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} B`;
  }
  if (abs >= 1_000_000) {
    return `${Math.round(val / 1_000_000).toLocaleString('en-US')} M`;
  }
  return `${Math.round(val).toLocaleString('en-US')} T`;
}

function fmtSignedPct(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}%`;
}

function fmtDelta(val: number, suffix = '', decimals = 2): string {
  if (!Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}${suffix}`;
}

function getMetricDir(text: string): 'rtl' | 'ltr' {
  return /[\u0600-\u06FF]/.test(text) ? 'rtl' : 'ltr';
}

function scoreBarColor(score: number, veto: boolean): string {
  if (veto) return 'bg-rose-500';
  if (score >= 75) return 'bg-emerald-600';
  if (score >= 55) return 'bg-teal-600';
  if (score >= 35) return 'bg-amber-500';
  return 'bg-slate-400';
}

function coreClusterTitleFa(sig: V31SignalRecord): string {
  switch (sig.cluster) {
    case 'GOLD_FUNDS':
      return 'صندوق طلای شمش';
    case 'SILVER_ETF':
      return 'اسلیو نقره V32.0';
    case 'SAFFRON_ETF':
      return 'صندوق زعفران فصلی';
    case 'LEVERAGED_ETF':
      return 'صندوق اهرمی (اسنایپر)';
    default:
      return sig.clusterLabelFa || 'سهام و صندوق بخشی بورس';
  }
}

export default function AcademicOverlayControlPanel({
  config,
  onChangeConfig,
  overlayResult,
  liveSignals,
  compact = false,
  coreSignals = [],
  liquidityRadarBySymbol = {},
  loadedSilverEtfs = [],
  onQuickTradeCoreSignal,
  onGoToDataTab,
  onSendSignalToExecution,
}: AcademicOverlayControlPanelProps) {
  const [tableFilter, setTableFilter] = useState<TableFilterMode>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showQuickGuide, setShowQuickGuide] = useState<boolean>(false);
  const [expandedRowKey, setExpandedRowKey] = useState<string | null>(null);
  const [showChart, setShowChart] = useState<boolean>(!compact);
  const [showBlindOosDetails, setShowBlindOosDetails] = useState<boolean>(false);

  const activeStrategyCount = useMemo(
    () =>
      config.enabled
        ? ALL_ACADEMIC_STRATEGY_IDS.filter((id) => config.strategies[id]).length
        : 0,
    [config]
  );

  const activePillarCount = useMemo(
    () =>
      config.fourPillarsEnabled
        ? ALL_FOUR_PILLAR_IDS.filter((id) => config.pillars[id]).length
        : 0,
    [config]
  );

  const handleToggleAcademicMaster = () => {
    const nextEnabled = !config.enabled;
    const anyIndivOn = ALL_ACADEMIC_STRATEGY_IDS.some((id) => config.strategies[id]);
    onChangeConfig({
      ...config,
      enabled: nextEnabled,
      strategies:
        nextEnabled && !anyIndivOn
          ? {
              NAV_BUBBLE_ARB: true,
              VRP_COVERED_CALL: true,
              IME_COMMODITY_LEAD_LAG: true,
              RIGHTS_CAPITULATION_REVERSAL: true,
            }
          : config.strategies,
    });
  };

  const handleToggleStrategy = (id: AcademicStrategyId) => {
    const nextValue = !config.strategies[id];
    onChangeConfig({
      ...config,
      enabled: nextValue ? true : config.enabled,
      strategies: {
        ...config.strategies,
        [id]: nextValue,
      },
    });
  };

  const handleToggleFourPillarsMaster = () => {
    const nextEnabled = !config.fourPillarsEnabled;
    const anyIndivOn = ALL_FOUR_PILLAR_IDS.some((id) => config.pillars[id]);
    onChangeConfig({
      ...config,
      fourPillarsEnabled: nextEnabled,
      pillars:
        nextEnabled && !anyIndivOn
          ? {
              PILLAR1_MICROSTRUCTURE: true,
              PILLAR2_HMM_KALMAN: true,
              PILLAR3_CODAL_NLP: true,
              PILLAR4_HRP_META_DSR: true,
            }
          : config.pillars,
    });
  };

  const handleTogglePillar = (id: FourPillarId) => {
    const nextValue = !config.pillars[id];
    onChangeConfig({
      ...config,
      fourPillarsEnabled: nextValue ? true : config.fourPillarsEnabled,
      pillars: {
        ...config.pillars,
        [id]: nextValue,
      },
    });
  };

  const handleTogglePriorityMode = () => {
    onChangeConfig({
      ...config,
      priorityWeightedMode: !config.priorityWeightedMode,
    });
  };

  const handleChangeAllocation = (pct: number) => {
    onChangeConfig({
      ...config,
      allocationPct: pct,
    });
  };

  const chartSeries = useMemo(() => {
    const raw = overlayResult.equityCurve;
    if (raw.length <= 160) return raw;
    const step = Math.ceil(raw.length / 160);
    return raw.filter((_, idx) => idx % step === 0 || idx === raw.length - 1);
  }, [overlayResult.equityCurve]);

  const signalById = useMemo(() => {
    const map = {} as Record<AcademicStrategyId, AcademicLiveSignal>;
    for (const s of liveSignals.allSignals) {
      map[s.strategyId] = s;
    }
    return map;
  }, [liveSignals.allSignals]);

  const pillarSignalById = useMemo(() => {
    const map = {} as Record<FourPillarId, FourPillarLiveSignal>;
    for (const p of liveSignals.allPillarSignals) {
      map[p.pillarId] = p;
    }
    return map;
  }, [liveSignals.allPillarSignals]);

  const rankedByModuleId = useMemo(() => {
    const map = new Map<string, RankedUnifiedSignalItem>();
    for (const item of liveSignals.rankedUnifiedQueue) {
      map.set(item.moduleId, item);
    }
    return map;
  }, [liveSignals.rankedUnifiedQueue]);

  // Build ONE MASTER unified institutional table combining:
  // 1) Core V32.0 Live Signals (Gold, Silver, Saffron, Bourse Leaders, Sector ETFs, Leveraged)
  // 2) 4 Arbitrage & Rights Strategies
  // 3) 4 Quant Pillars
  // ZERO DELETION & STRONGEST-SIGNAL-WINS: All 3 engines run together with zero conflict;
  // whichever emits the stronger signal takes entry priority without deleting Core V32.0.
  const allUnifiedRows: ArbitratedRow<UnifiedTableRow>[] = useMemo(() => {
    const vaultTotal = Math.max(1, liveSignals.totalVaultToman || 66_000_000_000);
    const rows: UnifiedTableRow[] = [];

    // --- LAYER A: Core V32.0 (Gold, Silver, Saffron, Bourse, Sector ETFs, Leveraged) ---
    const coreVisible = coreSignals.filter((s) => s.bucket !== 'AKHZA_HUB');
    for (const sig of coreVisible) {
      const heldShares = Math.max(0, Math.floor(sig.heldShares ?? 0));
      const isGoldOrSilver =
        sig.cluster === 'GOLD_FUNDS' || sig.cluster === 'SILVER_ETF';

      const rawIsBuy =
        sig.actionType === 'BUY_TRANCHE' || sig.actionType === 'SNIPER_BUY';
      const rawIsSell =
        sig.actionType === 'SELL_TRANCHE' ||
        sig.actionType === 'SNIPER_BUBBLE_EXIT' ||
        sig.actionType === 'TRIM_BUBBLE' ||
        Boolean(sig.silverNavSwitchTarget);

      // STRICT OWNERSHIP GUARD: SELL / Switch is ONLY permitted when heldShares > 0!
      const isBuy = rawIsBuy && !sig.antiTrapVetoed && sig.enabledByCheckbox;
      const isSell = rawIsSell && heldShares > 0;
      const action: 'BUY' | 'SELL' | 'HOLD' = isBuy
        ? 'BUY'
        : isSell
          ? 'SELL'
          : 'HOLD';

      const px = Math.max(0, sig.priceToman || 0);
      const rawToman = isBuy
        ? Math.max(0, Math.round(sig.recommendedToman || 0))
        : isSell
          ? Math.max(
              0,
              Math.round(sig.recommendedToman || sig.heldValueToman || heldShares * px)
            )
          : 0;

      let recShares = px > 0 && rawToman > 0 ? Math.floor(rawToman / px) : 0;
      if (isSell) {
        recShares = Math.min(heldShares, Math.max(1, recShares));
      }
      const recToman =
        action !== 'HOLD' && recShares > 0 && px > 0
          ? Math.round(recShares * px)
          : isBuy && rawToman > 0
            ? rawToman
            : 0;

      const actionable =
        (action === 'BUY' && recToman > 0) ||
        (action === 'SELL' && heldShares > 0 && recShares > 0);

      const liq = liquidityRadarBySymbol[sig.symbol];
      const baseTranche = computeTrancheExecutionPlan({
        recommendedToman: recToman,
        totalVaultToman: vaultTotal,
        hasMicroVeto: Boolean(
          sig.antiTrapVetoed ||
            liq?.riskLevel === 'QUEUE_LOCKED' ||
            liq?.riskLevel === 'HALTED'
        ),
        hmmStressThrottleActive: liveSignals.hmmStressThrottleActive,
      });

      const useLiqDays =
        Boolean(liq && liq.recommendedDaysToExecute > 1 && liq.dailyTranchesToman.length > 1) &&
        recToman > 0;
      const trancheCount = useLiqDays
        ? liq!.recommendedDaysToExecute
        : baseTranche.trancheCount;
      const trancheAmountsToman = useLiqDays
        ? liq!.dailyTranchesToman
        : baseTranche.trancheAmountsToman;
      const trancheSplitsPct = useLiqDays
        ? liq!.dailyTranchesToman.map((amt) =>
            Math.max(1, Math.round((amt / Math.max(1, recToman)) * 100))
          )
        : baseTranche.trancheSplitsPct;
      const trancheScheduleFa = useLiqDays
        ? `${liq!.recommendedDaysToExecute} پله روزانه (سقف ADTV)`
        : baseTranche.trancheScheduleFa;
      const trancheTimingFa = useLiqDays
        ? `به دلیل سقف مشارکت ۱۲٪ ارزش معاملات روزانه (${liq!.adtvParticipationPct?.toFixed(1) ?? '—'}٪ ADTV)، سفارش در ${liq!.recommendedDaysToExecute} روز کاری تقسیم شود.`
        : baseTranche.trancheTimingFa;

      const portfolioPct =
        recToman > 0 ? Number(((recToman / vaultTotal) * 100).toFixed(2)) : 0;

      const metricParts: string[] = [`T=${sig.thermometer.toFixed(0)}`];
      if (sig.silverGsrZScore !== null && sig.silverGsrZScore !== undefined) {
        metricParts.push(
          `GSR Z=${sig.silverGsrZScore >= 0 ? '+' : ''}${sig.silverGsrZScore.toFixed(1)}`
        );
      } else if (sig.isLaggingGoldSma90) {
        metricParts.push('Lag Gold');
      }
      if (Number.isFinite(sig.navDiscountPct) && Math.abs(sig.navDiscountPct) >= 0.3) {
        metricParts.push(
          `NAV ${sig.navDiscountPct >= 0 ? '+' : ''}${sig.navDiscountPct.toFixed(1)}%`
        );
      }
      metricParts.push(`BPR ${sig.bpr3d.toFixed(2)}`);

      const fundingRuleFa = isBuy
        ? sig.isLaggingGoldSma90 || (sig.silverGsrZScore ?? 0) >= 1.5
          ? 'تأمین از مازاد اخزا (> ۱۰٪) و در صورت جاماندگی، مازاد طلا (> ۴۵٪)'
          : 'تأمین صرفاً از مازاد سپر اخزا (> ۱۰٪) — کف طلا ۴۵٪ قفل'
        : isSell
          ? 'مقصد نقد فروش: تکمیل سپر اخزا ۱۵٪ ← بازگشت به خانه طلای شمش'
          : 'پایش پیوسته هسته V32.0 (بدون نیاز به جابه‌جایی سرمایه)';

      const score = Math.round(sig.unifiedScore ?? sig.confidencePct ?? 0);

      rows.push({
        rowKey: `core-${sig.symbol}`,
        layer: 'CORE_V32',
        categoryGroup: isGoldOrSilver ? 'GOLD_SILVER' : 'BOURSE_SAFFRON_LEV',
        moduleId: sig.symbol,
        moduleNameFa: coreClusterTitleFa(sig),
        layerLabelFa: 'هسته V32.0',
        citationShort: 'V32.0 Unified Arbiter (T + Lag/GSR + Lévy + OWN)',
        isOn: sig.enabledByCheckbox || heldShares > 0,
        actionable,
        action,
        isSwitchAction: Boolean(sig.silverNavSwitchTarget && heldShares > 0),
        vetoActive: Boolean(sig.antiTrapVetoed),
        symbol: sig.symbol,
        heldShares,
        priceToman: px,
        priorityRank: null, // assigned after unified sorting across all actionable rows
        strategyRank: sig.unifiedRank ?? null,
        score,
        winProbPct: null,
        allocatedSharePct: 0,
        recommendedToman: recToman,
        recommendedShares: recShares,
        portfolioPct,
        trancheCount,
        trancheSplitsPct,
        trancheAmountsToman,
        trancheScheduleFa,
        trancheTimingFa,
        metricValueText: metricParts.join(' · '),
        commandFa:
          sig.silverNavSwitchTarget && heldShares > 0
            ? `تبدیل همگن نقره «${sig.symbol}» به «${sig.silverNavSwitchTarget}» (اختلاف حباب +${(sig.silverNavSwitchSpreadPct ?? 0).toFixed(2)}٪)`
            : sig.commandFa,
        rationaleFa: sig.rationaleFa,
        fundingRuleFa,
        riskVetoNoteFa:
          sig.antiTrapVetoed && sig.antiTrapReasonFa
            ? sig.antiTrapReasonFa
            : liq?.queueAlertFa ?? undefined,
        auditSubtextFa: `امتیاز داور V32.0: ${score}/100 · دماسنج ${sig.thermometer.toFixed(0)} (${sig.zoneLabelFa})`,
        coreSignal: sig,
        liquidityRadar: liq,
      });
    }

    // If no real Silver ETF CSV has been uploaded yet, show an honest ready-to-activate row inside the table
    const hasCoreSilverRow = coreVisible.some((s) => s.cluster === 'SILVER_ETF');
    if (!hasCoreSilverRow && loadedSilverEtfs.length === 0) {
      rows.push({
        rowKey: 'silver-ready-prompt',
        layer: 'SILVER_PROMPT',
        categoryGroup: 'GOLD_SILVER',
        moduleId: 'SILVER_READY_PROMPT',
        moduleNameFa: 'اسلیو نقره V32.0 (GSR و آربیتراژ NAV)',
        layerLabelFa: 'آماده فعال‌سازی',
        citationShort: 'Silver GSR Z-Score + Homogeneous Bullion NAV Switch',
        isOn: true,
        actionable: false,
        action: 'HOLD',
        vetoActive: false,
        symbol: 'نقران / سیلور / نقرآبی',
        heldShares: 0,
        priceToman: 0,
        priorityRank: null,
        strategyRank: null,
        score: 0,
        winProbPct: null,
        allocatedSharePct: 0,
        recommendedToman: 0,
        recommendedShares: 0,
        portfolioPct: 0,
        trancheCount: 1,
        trancheSplitsPct: [100],
        trancheAmountsToman: [0],
        trancheScheduleFa: '—',
        trancheTimingFa: 'پس از بارگذاری فایل CSV واقعی نقره، پله‌بندی خودکار فعال می‌شود.',
        metricValueText: 'بدون دیتای ساختگی — در انتظار فایل CSV واقعی نقره',
        commandFa:
          'برای نمایش سیگنال خرید/فروش نقره و آربیتراژ حباب بین نقران، سیلور، نقرآبی و سیمین، فایل CSV واقعی نقره را بارگذاری کنید.',
        rationaleFa:
          'موتور V32.0 و استراتژی‌های آربیتراژ هر دو از صندوق‌های شمش نقره (نقران، سیلور، نقرآبی، نقرما، نقراتی، سیمین) پشتیبانی می‌کنند، اما مطابق قفل ایمنی داده واقعی، هیچ قیمت یا سیگنال ساختگی تولید نمی‌شود.',
        fundingRuleFa: 'سقف اسلیو نقره ۱۵٪ سبد (تک‌نماد ۱۰٪) · تأمین از اخزا و مازاد طلا در GSR Z ≥ +1.5',
        auditSubtextFa: 'قفل ایمنی همگنی نقره و داده ۱۰۰٪ واقعی فعال است',
      });
    }

    // --- LAYER B: 4 Arbitrage & Rights Strategies ---
    for (const id of ALL_ACADEMIC_STRATEGY_IDS) {
      const meta = ACADEMIC_STRATEGY_META[id];
      const isOn = config.enabled && config.strategies[id];
      const sig = signalById[id];
      const contrib = overlayResult.strategyContributions.find((c) => c.id === id);
      const ranked = rankedByModuleId.get(id);

      const heldShares = Math.max(0, Math.floor(ranked?.heldShares ?? sig?.heldShares ?? 0));
      const rawAction = ranked?.action ?? (isOn && sig ? sig.action : 'HOLD');
      // STRICT OWNERSHIP GUARD (UI defense-in-depth): NEVER allow SELL when heldShares === 0!
      const action: 'BUY' | 'SELL' | 'HOLD' =
        rawAction === 'SELL' && heldShares <= 0 ? 'HOLD' : rawAction;
      const actionable = Boolean(
        isOn &&
          ranked &&
          (action === 'BUY' || (action === 'SELL' && heldShares > 0))
      );

      const stratRank = contrib?.priorityRank ?? sig?.priorityRank ?? 4;
      const baseScore = contrib?.priorityScore ?? sig?.priorityScore ?? 50;
      const winProb = contrib?.winRatePct ?? sig?.winProbPct ?? meta.priorWinRate * 100;
      const allocShare = isOn
        ? (contrib?.allocatedSharePct ?? sig?.allocatedSharePct ?? 0)
        : 0;

      const recToman = actionable
        ? (ranked?.recommendedToman ?? sig?.recommendedToman ?? 0)
        : 0;
      const recShares = actionable
        ? action === 'SELL'
          ? Math.min(heldShares, ranked?.recommendedShares ?? sig?.recommendedShares ?? 0)
          : (ranked?.recommendedShares ?? sig?.recommendedShares ?? 0)
        : 0;

      const fallbackTranche = computeTrancheExecutionPlan({
        recommendedToman: recToman,
        totalVaultToman: vaultTotal,
        hasMicroVeto: sig ? liveSignals.microstructureVetoSymbols.includes(sig.symbol) : false,
        hmmStressThrottleActive: liveSignals.hmmStressThrottleActive,
      });

      const auditSubtextFa =
        contrib && overlayResult.hasData
          ? `دوره کور مستقل: ${fmtSignedPct(contrib.blindOosReturnPct, 1)} · شارپ ${contrib.sharpeRatio.toFixed(2)}`
          : `پیش‌فرض آکادمیک · Max DD ~${meta.priorMaxDd * 100}%`;

      rows.push({
        rowKey: id,
        layer: 'ACADEMIC_70B',
        categoryGroup: 'ACADEMIC_70B',
        moduleId: id,
        moduleNameFa: meta.shortLabelFa,
        layerLabelFa: 'آربیتراژ',
        citationShort: meta.citationShort,
        isOn,
        actionable,
        action,
        vetoActive: Boolean(sig?.killSwitchActive),
        symbol: ranked?.symbol ?? sig?.symbol ?? '—',
        heldShares,
        priceToman: ranked?.priceToman ?? sig?.priceToman ?? 0,
        priorityRank: null,
        strategyRank: stratRank,
        score: ranked?.priorityScore ?? baseScore,
        winProbPct: ranked?.winProbPct ?? winProb,
        allocatedSharePct: allocShare,
        recommendedToman: recToman,
        recommendedShares: recShares,
        portfolioPct: actionable ? (ranked?.portfolioPct ?? fallbackTranche.portfolioPct) : 0,
        trancheCount: ranked?.trancheCount ?? fallbackTranche.trancheCount,
        trancheSplitsPct: ranked?.trancheSplitsPct ?? fallbackTranche.trancheSplitsPct,
        trancheAmountsToman: ranked?.trancheAmountsToman ?? fallbackTranche.trancheAmountsToman,
        trancheScheduleFa: ranked?.trancheScheduleFa ?? fallbackTranche.trancheScheduleFa,
        trancheTimingFa: ranked?.trancheTimingFa ?? fallbackTranche.trancheTimingFa,
        metricValueText:
          ranked?.metricValueText ?? sig?.metricValueText ?? 'در انتظار دیتای تلگرام/CSV',
        commandFa: ranked?.commandFa ?? sig?.commandFa ?? meta.descriptionFa,
        rationaleFa: ranked?.rationaleFa ?? sig?.rationaleFa ?? meta.descriptionFa,
        fundingRuleFa:
          ranked?.fundingRuleFa ??
          sig?.fundingRuleFa ??
          'تأمین از اسلیو تاکتیکی (کف طلا ۴۵٪ و اخزا ۱۰٪ قفل)',
        riskVetoNoteFa: ranked?.riskVetoNoteFa,
        auditSubtextFa,
      });
    }

    // --- LAYER C: 4 Modern Quant Pillars ---
    for (const id of ALL_FOUR_PILLAR_IDS) {
      const meta = FOUR_PILLAR_META[id];
      const isOn = config.fourPillarsEnabled && config.pillars[id];
      const sig = pillarSignalById[id];
      const contrib = overlayResult.pillarContributions.find((c) => c.id === id);
      const ranked = rankedByModuleId.get(id);

      const heldShares = Math.max(0, Math.floor(ranked?.heldShares ?? sig?.heldShares ?? 0));
      const rawAction = ranked?.action ?? (isOn && sig ? sig.action : 'HOLD');
      // STRICT OWNERSHIP GUARD (UI defense-in-depth): NEVER allow SELL when heldShares === 0!
      const action: 'BUY' | 'SELL' | 'HOLD' =
        rawAction === 'SELL' && heldShares <= 0 ? 'HOLD' : rawAction;
      const actionable = Boolean(
        isOn &&
          ranked &&
          (action === 'BUY' || (action === 'SELL' && heldShares > 0))
      );

      const recToman = actionable
        ? (ranked?.recommendedToman ?? sig?.recommendedToman ?? 0)
        : 0;
      const recShares = actionable
        ? action === 'SELL'
          ? Math.min(heldShares, ranked?.recommendedShares ?? sig?.recommendedShares ?? 0)
          : (ranked?.recommendedShares ?? sig?.recommendedShares ?? 0)
        : 0;

      const fallbackTranche = computeTrancheExecutionPlan({
        recommendedToman: recToman,
        totalVaultToman: vaultTotal,
        hasMicroVeto: Boolean(sig?.vetoActive),
        hmmStressThrottleActive: liveSignals.hmmStressThrottleActive,
      });

      const auditSubtextFa =
        contrib && overlayResult.hasData
          ? `مداخله علّی در بک‌تست: ${isOn ? `${contrib.activeDays} روز` : 'خاموش'}`
          : meta.citationShort;

      rows.push({
        rowKey: id,
        layer: 'FOUR_PILLAR',
        categoryGroup: 'FOUR_PILLAR',
        moduleId: id,
        moduleNameFa: meta.shortLabelFa,
        layerLabelFa: 'موتور ۴ رکن',
        citationShort: meta.citationShort,
        isOn,
        actionable,
        action,
        vetoActive: Boolean(isOn && sig?.vetoActive),
        symbol: ranked?.symbol ?? sig?.symbol ?? '—',
        heldShares,
        priceToman: ranked?.priceToman ?? sig?.priceToman ?? 0,
        priorityRank: null,
        strategyRank: null,
        score: ranked?.priorityScore ?? (sig?.confidencePct ?? 60),
        winProbPct: ranked?.winProbPct ?? (sig?.confidencePct ?? 60),
        allocatedSharePct: ranked?.allocatedSharePct ?? 0,
        recommendedToman: recToman,
        recommendedShares: recShares,
        portfolioPct: actionable ? (ranked?.portfolioPct ?? fallbackTranche.portfolioPct) : 0,
        trancheCount: ranked?.trancheCount ?? fallbackTranche.trancheCount,
        trancheSplitsPct: ranked?.trancheSplitsPct ?? fallbackTranche.trancheSplitsPct,
        trancheAmountsToman: ranked?.trancheAmountsToman ?? fallbackTranche.trancheAmountsToman,
        trancheScheduleFa: ranked?.trancheScheduleFa ?? fallbackTranche.trancheScheduleFa,
        trancheTimingFa: ranked?.trancheTimingFa ?? fallbackTranche.trancheTimingFa,
        metricValueText: ranked?.metricValueText ?? sig?.metricValueText ?? '—',
        commandFa: ranked?.commandFa ?? sig?.commandFa ?? meta.descriptionFa,
        rationaleFa: ranked?.rationaleFa ?? sig?.rationaleFa ?? meta.descriptionFa,
        fundingRuleFa:
          ranked?.fundingRuleFa ??
          sig?.fundingRuleFa ??
          'فیلتر علّی روی اسلیو تاکتیکی بدون شکست کف طلا و اخزا',
        riskVetoNoteFa: ranked?.riskVetoNoteFa,
        auditSubtextFa,
      });
    }

    // Arbitrate across all 3 engines without deleting any row:
    // - Strongest signal score wins top priority (#1, #2, #3...)
    // - Same-symbol collisions pick the strongest signal & prevent double-spending or BUY/SELL conflict
    // - Core V32.0 is never deleted and wins exact score ties as the primary engine
    return arbitrateCrossEngineSignals(rows);
  }, [
    coreSignals,
    liquidityRadarBySymbol,
    loadedSilverEtfs,
    config,
    signalById,
    pillarSignalById,
    overlayResult,
    rankedByModuleId,
    liveSignals.totalVaultToman,
    liveSignals.microstructureVetoSymbols,
    liveSignals.hmmStressThrottleActive,
  ]);

  const filterCounts = useMemo(() => {
    let actionable = 0;
    let goldSilver = 0;
    let bourseSaffronLev = 0;
    let academic70b = 0;
    let fourPillar = 0;

    for (const r of allUnifiedRows) {
      if (r.actionable) actionable++;
      if (
        r.categoryGroup === 'GOLD_SILVER' ||
        (r.layer === 'ACADEMIC_70B' &&
          (r.moduleId === 'NAV_BUBBLE_ARB' || GOLD_OR_SILVER_SYMBOLS.has(r.symbol)))
      ) {
        goldSilver++;
      }
      if (r.categoryGroup === 'BOURSE_SAFFRON_LEV') bourseSaffronLev++;
      if (r.layer === 'ACADEMIC_70B') academic70b++;
      if (r.layer === 'FOUR_PILLAR') fourPillar++;
    }

    return {
      all: allUnifiedRows.length,
      actionable,
      goldSilver,
      bourseSaffronLev,
      academic70b,
      fourPillar,
    };
  }, [allUnifiedRows]);

  const filteredRows = useMemo(() => {
    let base: ArbitratedRow<UnifiedTableRow>[];
    switch (tableFilter) {
      case 'ACTIONABLE':
        base = allUnifiedRows.filter((r) => r.actionable);
        break;
      case 'GOLD_SILVER':
        base = allUnifiedRows.filter(
          (r) =>
            r.categoryGroup === 'GOLD_SILVER' ||
            (r.layer === 'ACADEMIC_70B' &&
              (r.moduleId === 'NAV_BUBBLE_ARB' || GOLD_OR_SILVER_SYMBOLS.has(r.symbol)))
        );
        break;
      case 'BOURSE_SAFFRON_LEV':
        base = allUnifiedRows.filter((r) => r.categoryGroup === 'BOURSE_SAFFRON_LEV');
        break;
      case 'ACADEMIC_70B':
        base = allUnifiedRows.filter((r) => r.layer === 'ACADEMIC_70B');
        break;
      case 'FOUR_PILLAR':
        base = allUnifiedRows.filter((r) => r.layer === 'FOUR_PILLAR');
        break;
      default:
        base = allUnifiedRows;
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((r) =>
      [r.symbol, r.moduleNameFa, r.layerLabelFa, r.commandFa, r.metricValueText]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [allUnifiedRows, tableFilter, searchQuery]);

  const totalRecommendedToman = useMemo(
    () =>
      allUnifiedRows
        .filter((r) => r.actionable)
        .reduce((acc, item) => acc + item.recommendedToman, 0),
    [allUnifiedRows]
  );

  const totalRecommendedPortfolioPct = useMemo(() => {
    const vault = Math.max(1, liveSignals.totalVaultToman || 66_000_000_000);
    return Number(((totalRecommendedToman / vault) * 100).toFixed(2));
  }, [totalRecommendedToman, liveSignals.totalVaultToman]);

  const actionableCount = filterCounts.actionable;
  const actionableBuyCount = useMemo(
    () => allUnifiedRows.filter((r) => r.actionable && r.action === 'BUY').length,
    [allUnifiedRows]
  );
  const actionableSellCount = useMemo(
    () => allUnifiedRows.filter((r) => r.actionable && r.action === 'SELL').length,
    [allUnifiedRows]
  );

  return (
    <section
      data-testid="academic-overlay-control-panel"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 scroll-mt-20"
    >
      {/* =================================================================== */}
      {/* 1. COMPACT UNIFIED CONTROL BAR (COHESIVE WITH V32.0 COMMAND CENTER) */}
      {/* =================================================================== */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <FlaskConical className="w-4 h-4 text-teal-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              جدول سیگنال‌های زنده و برنامه ورود/خروج
            </h3>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span dir="ltr" className="font-mono tabular-nums text-xs text-slate-500">
              {liveSignals.jDate}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
            <span className="font-semibold text-slate-700">
              {coreSignals.filter((s) => s.bucket !== 'AKHZA_HUB').length > 0
                ? `هسته اصلی V32.0: فعال (${coreSignals.filter((s) => s.bucket !== 'AKHZA_HUB').length} نماد)`
                : 'هسته اصلی V32.0: در انتظار CSV بازار'}
            </span>
            <span aria-hidden="true">·</span>
            <span
              data-testid="academic-overlay-status-text"
              className={activeStrategyCount > 0 ? 'font-semibold text-teal-700' : 'text-slate-500'}
            >
              آربیتراژ:{' '}
              {activeStrategyCount > 0
                ? `روشن (${activeStrategyCount}/۴ · سقف ${config.allocationPct}٪)`
                : 'خاموش'}
            </span>
            <span aria-hidden="true">·</span>
            <span
              data-testid="four-pillar-overlay-status-text"
              className={activePillarCount > 0 ? 'font-semibold text-indigo-700' : 'text-slate-500'}
            >
              ۴ رکن:{' '}
              {activePillarCount > 0 ? `روشن (${activePillarCount}/۴)` : 'خاموش'}
            </span>
            <span aria-hidden="true">·</span>
            <span
              data-testid="priority-mode-status-text"
              className={config.priorityWeightedMode ? 'font-semibold text-slate-700' : 'text-slate-500'}
            >
              قوی‌ترین سیگنال وارد می‌شود ({config.priorityWeightedMode ? 'اولویت علمی' : 'هم‌وزن'})
            </span>
          </div>
        </div>

        {/* Master ON/OFF Switches & Priority Mode Toggle */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            data-testid="academic-overlay-master-toggle"
            onClick={handleToggleAcademicMaster}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              config.enabled
                ? 'bg-teal-700 hover:bg-teal-800 text-white'
                : 'bg-slate-900 hover:bg-slate-800 text-white'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>{config.enabled ? 'آربیتراژ: روشن' : 'روشن کردن آربیتراژ'}</span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={config.fourPillarsEnabled}
            data-testid="four-pillar-overlay-master-toggle"
            onClick={handleToggleFourPillarsMaster}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              config.fourPillarsEnabled
                ? 'bg-indigo-700 hover:bg-indigo-800 text-white'
                : 'bg-white border border-slate-300 hover:bg-slate-50 text-slate-800'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>{config.fourPillarsEnabled ? '۴ رکن: روشن' : 'روشن کردن ۴ رکن'}</span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={config.priorityWeightedMode}
            data-testid="priority-weighted-mode-toggle"
            onClick={handleTogglePriorityMode}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
              config.priorityWeightedMode
                ? 'bg-teal-50 border-teal-600/50 text-teal-900 hover:bg-teal-100'
                : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>
              {config.priorityWeightedMode ? 'اولویت علمی: روشن' : 'حالت هم‌وزن'}
            </span>
          </button>

          <button
            type="button"
            aria-expanded={showQuickGuide}
            data-testid="toggle-quick-guide-btn"
            onClick={() => setShowQuickGuide((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
              showQuickGuide
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>راهنمای سریع</span>
          </button>
        </div>
      </div>

      {/* Collapsible 3-Step Plain-Persian Quick Guide */}
      {showQuickGuide && (
        <div
          data-testid="unified-table-quick-guide"
          className="bg-slate-50/90 border border-slate-200/80 rounded-lg p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-700"
        >
          <div className="space-y-1">
            <div className="font-bold text-slate-900">۱. رقابت بدون تداخل هر ۳ موتور</div>
            <p className="leading-6 text-[11px] text-slate-600">
              هسته اصلی V32.0، آربیتراژ و ۴ رکن هم‌زمان کار می‌کنند و هیچ استراتژی حذف نمی‌شود؛ هر کدام سیگنال قوی‌تری بدهد <strong>اولویت #۱</strong> می‌گیرد و روی نماد مشترک از ورود تکراری جلوگیری می‌شود.
            </p>
          </div>
          <div className="space-y-1 md:border-r md:border-slate-200/80 md:pr-4">
            <div className="font-bold text-slate-900">۲. قبل از سفارش حتماً «جزئیات» را باز کنید</div>
            <p className="leading-6 text-[11px] text-slate-600">
              با کلیک روی نام هر نماد یا دکمه <strong>«جزئیات»</strong>، راهنمای کامل شامل مبلغ دقیق هر پله، ساعت مناسب سفارش در کارگزاری، ترجمه ساده شاخص‌ها، شرایط عدم اجرا و دکمه کپی کامل باز می‌شود.
            </p>
          </div>
          <div className="space-y-1 md:border-r md:border-slate-200/80 md:pr-4">
            <div className="font-bold text-slate-900">۳. قانون قفل مالکیت و ثبت معامله</div>
            <p className="leading-6 text-[11px] text-slate-600">
              سیستم هرگز برای نمادی که نخریده‌اید دستور فروش نمی‌دهد؛ هر معامله خرید یا فروش را پس از اجرا در سبد ثبت کنید تا جدول فردا دقیقاً بر مبنای موجودی واقعی شما به‌روزرسانی شود.
            </p>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* 2. EXECUTIVE CAPITAL & EXECUTION SUMMARY STRIP (4 CLEAN CELLS)      */}
      {/* =================================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="bg-slate-50 rounded-lg p-3 space-y-0.5">
          <div className="text-slate-500">جمع پول پیشنهادی ورود/خروج فردا</div>
          <div className="flex items-baseline gap-2">
            <span dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-900">
              {totalRecommendedToman > 0 ? fmtBillions(totalRecommendedToman) : '0.00 B'}
            </span>
            <span className="text-[11px] font-semibold text-teal-700">
              ({totalRecommendedPortfolioPct.toFixed(1)}٪ از کل سبد)
            </span>
          </div>
        </div>

        <div className="bg-slate-50 rounded-lg p-3 space-y-0.5">
          <div className="text-slate-500">دستورات قطعی آماده اجرا (T+1)</div>
          <div className="flex items-baseline gap-2">
            <span className="text-base font-bold text-slate-900">
              {actionableCount > 0 ? `${actionableCount} دستور` : '۰ دستور'}
            </span>
            <span className="text-[11px] text-slate-500">
              {actionableBuyCount} خرید · {actionableSellCount} فروش (فقط روی دارایی سبد)
            </span>
          </div>
        </div>

        <div className="bg-slate-50 rounded-lg p-3 space-y-1">
          <div className="flex items-center justify-between gap-2 text-slate-500">
            <span>سقف بودجه آربیتراژ</span>
            <span dir="ltr" className="font-mono font-bold text-slate-800">
              {fmtBillions(liveSignals.totalBudgetToman)}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {ALLOCATION_OPTIONS.map((pct) => (
              <button
                key={pct}
                type="button"
                data-testid={`academic-alloc-${pct}`}
                onClick={() => handleChangeAllocation(pct)}
                className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                  config.allocationPct === pct
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>

        <div className="bg-slate-50 rounded-lg p-3 space-y-0.5">
          <div className="text-slate-500">قفل مالکیت و سپر ریسک سبد</div>
          <div className="flex items-center gap-1.5 font-semibold text-xs pt-0.5">
            {liveSignals.hmmStressThrottleActive ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span className="text-amber-800">ترمز استرس HMM فعال (کاهش ۴۰٪ ورود)</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="text-slate-800">فروش فقط روی دارایی ثبت‌شده · کف طلا قفل</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* =================================================================== */}
      {/* 3. ONE SINGLE MASTER LIVE SIGNALS & EXECUTION PLAN TABLE            */}
      {/* =================================================================== */}
      <div data-testid="academic-overlay-live-signals" className="space-y-3">
        {/* 6 Clean Institutional Filter Tabs + Live Search Input */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `همه سیگنال‌ها (${filterCounts.all})` },
                { id: 'ACTIONABLE', label: `آماده خرید/فروش (${filterCounts.actionable})` },
                { id: 'GOLD_SILVER', label: `طلا و نقره (${filterCounts.goldSilver})` },
                {
                  id: 'BOURSE_SAFFRON_LEV',
                  label: `سهام، بخشی، زعفران و اهرمی (${filterCounts.bourseSaffronLev})`,
                },
                { id: 'ACADEMIC_70B', label: `آربیتراژ و حق‌تقدم (${filterCounts.academic70b})` },
                { id: 'FOUR_PILLAR', label: `۴ رکن کوانت (${filterCounts.fourPillar})` },
              ] as { id: TableFilterMode; label: string }[]
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                data-testid={`unified-table-filter-${f.id}`}
                onClick={() => setTableFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  tableFilter === f.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64 shrink-0">
            <Search
              className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              data-testid="unified-table-search-input"
              aria-label="جستجوی نماد یا استراتژی در جدول سیگنال‌ها"
              placeholder="جستجوی نماد یا استراتژی..."
              className="w-full pr-8 pl-7 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-600/30"
            />
            {searchQuery.trim().length > 0 && (
              <button
                type="button"
                aria-label="پاک کردن جستجو"
                data-testid="unified-table-search-clear"
                onClick={() => setSearchQuery('')}
                className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="text-[11px] text-slate-500">
          روی نام هر نماد یا دکمه <strong>«جزئیات»</strong> بزنید تا توضیح کامل، تفکیک پله‌ها، ترجمه ساده شاخص‌ها و شرایط احتیاطی باز شود. سیگنال فروش فقط روی دارایی‌های ثبت‌شده در سبد شما صادر می‌شود.
        </div>

        {filteredRows.length === 0 ? (
          <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-6 text-center space-y-2">
            <div>
              {searchQuery.trim()
                ? `هیچ ردیفی مطابق با «${searchQuery.trim()}» در این فیلتر پیدا نشد.`
                : 'در این فیلتر، دستور خرید یا فروش قطعی برای تاریخ جاری وجود ندارد (پایش فعال بدون اجبار معامله).'}
            </div>
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                پاک کردن جستجو
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200/80 rounded-lg">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">اولویت و قدرت</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">چه کاری بکنم؟ (نماد)</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">کدام استراتژی؟</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">چقدر پول بگذارم؟</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap">چند پله برم؟</th>
                  <th className="py-2.5 px-2 font-semibold">دلیل ساده و شاخص</th>
                  <th className="py-2.5 px-2 font-semibold whitespace-nowrap text-left">اقدام و جزئیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => {
                  const isExpanded = expandedRowKey === row.rowKey;
                  const isBuy = row.action === 'BUY';
                  const isSell = row.action === 'SELL';
                  const isAcad = row.layer === 'ACADEMIC_70B';
                  const isPillar = row.layer === 'FOUR_PILLAR';
                  const isCore = row.layer === 'CORE_V32';
                  const isSilverPrompt = row.layer === 'SILVER_PROMPT';

                  return (
                    <React.Fragment key={row.rowKey}>
                      <tr
                        data-testid={
                          row.actionable && row.priorityRank !== null
                            ? `ranked-unified-signal-card-${row.priorityRank}`
                            : `unified-module-row-${row.moduleId}`
                        }
                        data-row-action={row.action}
                        data-row-held-shares={row.heldShares}
                        data-row-layer={row.layer}
                        className={`transition-colors ${
                          !row.isOn
                            ? 'bg-slate-50/40 text-slate-400 hover:bg-slate-50/80'
                            : isSilverPrompt
                              ? 'bg-sky-50/35 hover:bg-sky-50/60'
                              : row.actionable
                                ? 'bg-white hover:bg-teal-50/25'
                                : 'bg-white hover:bg-slate-50/80'
                        }`}
                      >
                        {/* COL 1: Unified Priority Rank, Score Bar & Win Probability */}
                        <td className="py-3 px-2 align-top whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span
                              data-testid={
                                isAcad ? `strategy-priority-rank-${row.moduleId}` : undefined
                              }
                              className={`font-bold ${
                                !row.isOn
                                  ? 'text-slate-400'
                                  : row.actionable
                                    ? 'text-teal-800'
                                    : isSilverPrompt
                                      ? 'text-sky-800'
                                      : 'text-slate-700'
                              }`}
                            >
                              {row.actionable && row.priorityRank !== null
                                ? `اولویت #${row.priorityRank}`
                                : row.resolutionStatus === 'CONFLUENCE'
                                  ? 'تأیید همسو'
                                  : row.resolutionStatus === 'OUTRANKED'
                                    ? 'اولویت پایین‌تر'
                                    : isSilverPrompt
                                      ? 'آماده'
                                      : row.strategyRank !== null
                                        ? `رتبه ${row.strategyRank}`
                                        : 'پایش'}
                            </span>
                            {!isSilverPrompt && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">·</span>
                                <span
                                  dir="ltr"
                                  className={`font-mono tabular-nums font-bold ${
                                    !row.isOn ? 'text-slate-400' : 'text-slate-900'
                                  }`}
                                >
                                  {row.score}
                                </span>
                              </>
                            )}
                          </div>
                          {!isSilverPrompt && (
                            <div className="mt-1 h-1.5 w-16 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className={`h-full ${
                                  !row.isOn
                                    ? 'bg-slate-300'
                                    : scoreBarColor(row.score, row.vetoActive)
                                }`}
                                style={{ width: `${Math.min(100, Math.max(6, row.score))}%` }}
                              />
                            </div>
                          )}
                          <div className="mt-1 text-[11px] text-slate-500">
                            {row.winProbPct !== null ? (
                              <>
                                برد:{' '}
                                <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-700">
                                  ~{row.winProbPct.toFixed(0)}%
                                </span>
                              </>
                            ) : isSilverPrompt ? (
                              <span className="text-sky-700">نیازمند CSV</span>
                            ) : (
                              <span>داور V32.0</span>
                            )}
                          </div>
                        </td>

                        {/* COL 2: Symbol, Definitive Action & Saved Portfolio Ownership */}
                        <td className="py-3 px-2 align-top whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRowKey((prev) =>
                                prev === row.rowKey ? null : row.rowKey
                              )
                            }
                            className="inline-flex items-center gap-1 text-right hover:underline decoration-slate-400 underline-offset-4 cursor-pointer"
                            title="مشاهده راهنمای کامل و جزئیات این ردیف"
                          >
                            {row.isOn && isBuy && (
                              <ArrowUpRight className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            )}
                            {row.isOn && isSell && (
                              <ArrowDownLeft className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                            )}
                            <span
                              className={`font-bold ${
                                !row.isOn
                                  ? 'text-slate-400'
                                  : isSilverPrompt
                                    ? 'text-sky-900'
                                    : row.vetoActive
                                      ? 'text-rose-700'
                                      : isBuy
                                        ? 'text-emerald-700'
                                        : isSell
                                          ? 'text-amber-700'
                                          : 'text-slate-700'
                              }`}
                            >
                              {!row.isOn
                                ? isCore
                                  ? `غیرفعال ${row.symbol}`
                                  : row.symbol && row.symbol !== '—'
                                    ? `غیرفعال · ${row.symbol}`
                                    : 'غیرفعال (خاموش)'
                                : isSilverPrompt
                                  ? row.symbol
                                  : row.vetoActive
                                    ? `وتو ${row.symbol}`
                                    : isBuy
                                      ? `خرید ${row.symbol}`
                                      : isSell
                                        ? row.isSwitchAction
                                          ? `تبدیل ${row.symbol}`
                                          : isPillar
                                            ? `کاهش بتا ${row.symbol}`
                                            : `فروش ${row.symbol}`
                                        : row.symbol === '—'
                                          ? 'در انتظار دیتا'
                                          : `پایش ${row.symbol}`}
                            </span>
                          </button>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {row.heldShares > 0 ? (
                              <span className="font-semibold text-teal-700">
                                در سبد:{' '}
                                <span dir="ltr" className="font-mono tabular-nums">
                                  {row.heldShares.toLocaleString('en-US')}
                                </span>{' '}
                                سهم
                              </span>
                            ) : isSilverPrompt ? (
                              <span>در انتظار بارگذاری</span>
                            ) : (
                              <span>در سبد: ۰</span>
                            )}
                            {row.priceToman > 0 && (
                              <>
                                {' · '}
                                <span dir="ltr" className="font-mono tabular-nums text-slate-700">
                                  {Math.round(row.priceToman).toLocaleString('en-US')} T
                                </span>
                              </>
                            )}
                          </div>
                        </td>

                        {/* COL 3: Category, Strategy / Pillar Name & Weight Share */}
                        <td className="py-3 px-2 align-top min-w-[130px] max-w-[165px]">
                          <div
                            className={`font-bold leading-5 ${
                              !row.isOn ? 'text-slate-500' : 'text-slate-900'
                            }`}
                          >
                            {row.moduleNameFa}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                            <span
                              className={
                                isAcad
                                  ? 'text-teal-700 font-medium'
                                  : isPillar
                                    ? 'text-indigo-700 font-medium'
                                    : isSilverPrompt
                                      ? 'text-sky-700 font-medium'
                                      : 'text-slate-600 font-medium'
                              }
                            >
                              {row.layerLabelFa}
                            </span>
                            {isAcad && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  سهم:{' '}
                                  <strong
                                    dir="ltr"
                                    data-testid={`strategy-alloc-share-${row.moduleId}`}
                                    className={`font-mono tabular-nums ${
                                      row.isOn ? 'text-slate-800' : 'text-slate-400'
                                    }`}
                                  >
                                    {row.isOn ? `${row.allocatedSharePct.toFixed(1)}%` : '0%'}
                                  </strong>
                                </span>
                              </>
                            )}
                          </div>
                        </td>

                        {/* COL 4: Exact Money, % of Total Portfolio & Share Count */}
                        <td className="py-3 px-2 align-top whitespace-nowrap">
                          {row.isOn && row.actionable && row.recommendedToman > 0 ? (
                            <div className="space-y-0.5">
                              <div className="flex items-baseline gap-1.5">
                                <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                                  {fmtTomanCompact(row.recommendedToman)}
                                </span>
                                <span className="text-[11px] font-bold text-teal-700">
                                  ({row.portfolioPct.toFixed(1)}٪ سبد)
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                <span dir="ltr" className="font-mono tabular-nums text-slate-700">
                                  {row.recommendedShares.toLocaleString('en-US')}
                                </span>{' '}
                                سهم
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* COL 5: Exact Step / Tranche Plan (چند پله برم؟) */}
                        <td className="py-3 px-2 align-top whitespace-nowrap">
                          {row.isOn && row.actionable && row.recommendedToman > 0 ? (
                            <div className="space-y-0.5">
                              <div className="font-bold text-slate-800">
                                {row.trancheScheduleFa}
                              </div>
                              <div dir="ltr" className="font-mono tabular-nums text-[11px] text-slate-500">
                                {row.trancheAmountsToman
                                  .slice(0, 3)
                                  .map((amt) => fmtTomanCompact(amt))
                                  .join(' · ')}
                                {row.trancheAmountsToman.length > 3 ? ' …' : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* COL 6: Clear Persian Reason, Key Quant Metric & Risk Veto */}
                        <td className="py-3 px-2 align-top min-w-[180px] max-w-[270px]">
                          <div
                            className={`leading-5 ${
                              !row.isOn ? 'text-slate-400' : 'text-slate-800 font-medium'
                            }`}
                          >
                            {row.commandFa}
                          </div>
                          <div
                            dir={getMetricDir(row.metricValueText)}
                            className="mt-0.5 font-mono tabular-nums text-[11px] text-slate-500 truncate"
                            title={row.metricValueText}
                          >
                            {row.metricValueText}
                          </div>
                          {row.confirmedByModulesFa.length > 0 && (
                            <div className="mt-1 text-[11px] font-semibold text-teal-700">
                              تأیید همسو: {row.confirmedByModulesFa.join('، ')}
                            </div>
                          )}
                          {row.supersededNoteFa && (
                            <div className="mt-1 text-[11px] text-slate-500">
                              {row.supersededNoteFa}
                            </div>
                          )}
                          {row.isOn && row.riskVetoNoteFa && (
                            <div className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>{row.riskVetoNoteFa}</span>
                            </div>
                          )}
                        </td>

                        {/* COL 7: Per-Row Control (ON/OFF or Core V32) + Details + Execute */}
                        <td className="py-3 px-2 align-top whitespace-nowrap">
                          <div className="flex flex-col items-end gap-1.5">
                            <div className="flex items-center gap-1.5">
                              {(isAcad || isPillar) && (
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={row.isOn}
                                  data-testid={
                                    isAcad
                                      ? `academic-strategy-toggle-${row.moduleId}`
                                      : `four-pillar-toggle-${row.moduleId}`
                                  }
                                  onClick={() =>
                                    isAcad
                                      ? handleToggleStrategy(row.moduleId as AcademicStrategyId)
                                      : handleTogglePillar(row.moduleId as FourPillarId)
                                  }
                                  className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors shrink-0 cursor-pointer ${
                                    row.isOn
                                      ? isAcad
                                        ? 'bg-teal-700 text-white hover:bg-teal-800'
                                        : 'bg-indigo-700 text-white hover:bg-indigo-800'
                                      : 'bg-white border border-slate-300 text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {row.isOn ? 'روشن' : 'خاموش'}
                                </button>
                              )}

                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                data-testid={`row-details-toggle-${row.moduleId}`}
                                onClick={() =>
                                  setExpandedRowKey((prev) =>
                                    prev === row.rowKey ? null : row.rowKey
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                  isExpanded
                                    ? 'bg-slate-900 border-slate-900 text-white'
                                    : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-700'
                                }`}
                              >
                                <span>{isExpanded ? 'بستن' : 'جزئیات'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                              </button>
                            </div>

                            {/* Actionable Execute Buttons */}
                            {isSilverPrompt && onGoToDataTab && (
                              <button
                                type="button"
                                onClick={onGoToDataTab}
                                className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Database className="w-3 h-3" />
                                <span>بارگذاری CSV نقره</span>
                              </button>
                            )}

                            {isCore &&
                              row.actionable &&
                              row.coreSignal &&
                              onQuickTradeCoreSignal && (
                                <button
                                  type="button"
                                  onClick={() => onQuickTradeCoreSignal(row.coreSignal!)}
                                  className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <span>{isBuy ? 'ثبت خرید' : 'ثبت فروش'}</span>
                                </button>
                              )}

                            {(isAcad || isPillar) &&
                              onSendSignalToExecution &&
                              row.actionable &&
                              row.recommendedShares > 0 &&
                              (isBuy || (isSell && row.heldShares > 0)) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSendSignalToExecution({
                                      symbol: row.symbol,
                                      side: isBuy ? 'BUY' : 'SELL',
                                      shares: row.recommendedShares,
                                      reasonFa: `[اولویت #${row.priorityRank ?? 1} · ${row.moduleNameFa} · ${row.trancheScheduleFa}] ${row.commandFa}`,
                                    })
                                  }
                                  className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Send className="w-3 h-3" />
                                  <span>ارسال به میز اجرا</span>
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>

                      {/* EXPANDABLE PLAIN-PERSIAN PLAYBOOK DRAWER */}
                      {isExpanded && (
                        <tr className="bg-slate-50/85">
                          <td colSpan={7} className="p-0">
                            <SignalDetailPlaybookDrawer
                              input={{
                                layer: row.layer,
                                moduleId: row.moduleId,
                                moduleNameFa: row.moduleNameFa,
                                layerLabelFa: row.layerLabelFa,
                                symbol: row.symbol,
                                action: row.action,
                                actionable: row.actionable,
                                isOn: row.isOn,
                                vetoActive: row.vetoActive,
                                isSwitchAction: row.isSwitchAction,
                                heldShares: row.heldShares,
                                priceToman: row.priceToman,
                                score: row.score,
                                winProbPct: row.winProbPct,
                                recommendedToman: row.recommendedToman,
                                recommendedShares: row.recommendedShares,
                                portfolioPct: row.portfolioPct,
                                trancheSplitsPct: row.trancheSplitsPct,
                                trancheAmountsToman: row.trancheAmountsToman,
                                trancheScheduleFa: row.trancheScheduleFa,
                                trancheTimingFa: row.trancheTimingFa,
                                metricValueText: row.metricValueText,
                                commandFa: row.commandFa,
                                rationaleFa: row.rationaleFa,
                                fundingRuleFa: row.fundingRuleFa,
                                riskVetoNoteFa: row.riskVetoNoteFa,
                                citationShort: row.citationShort,
                                auditSubtextFa: row.auditSubtextFa,
                                adtvParticipationPct: row.liquidityRadar?.adtvParticipationPct,
                                liquiditySummaryFa: row.liquidityRadar?.summaryFa,
                                perCapitaLabelFa: row.liquidityRadar?.perCapitaLabelFa,
                                antiTrapReasonFa: row.coreSignal?.antiTrapReasonFa,
                              }}
                              coreSignal={row.coreSignal}
                              liquidityRadar={row.liquidityRadar}
                              onQuickTradeCoreSignal={onQuickTradeCoreSignal}
                              onGoToDataTab={onGoToDataTab}
                              onSendSignalToExecution={onSendSignalToExecution}
                            />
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

      {/* =================================================================== */}
      {/* 4. UNIFIED BACKTEST COMPARISON + RECHARTS CURVE + BLIND 70B AUDIT   */}
      {/* =================================================================== */}
      {!compact && overlayResult.hasData && (
        <div
          data-testid="academic-overlay-backtest-summary"
          className="pt-4 border-t border-slate-200/80 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-900">
              مقایسه مستقیم بک‌تست: هسته قفل‌شده V32.0 در برابر سبد یکپارچه (
              {overlayResult.priorityWeightedMode ? 'اولویت‌بندی علمی' : 'هم‌وزن'})
            </div>
            <div className="flex items-center gap-3">
              {overlayResult.blindOosSummary && (
                <button
                  type="button"
                  data-testid="toggle-blind-oos-details-btn"
                  onClick={() => setShowBlindOosDetails((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <span>{showBlindOosDetails ? 'بستن ممیزی بک‌تست کور' : 'ممیزی بک‌تست کور'}</span>
                  {showBlindOosDetails ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowChart((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
              >
                <span>{showChart ? 'بستن نمودار مقایسه' : 'نمایش نمودار مقایسه'}</span>
                {showChart ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {showBlindOosDetails && overlayResult.blindOosSummary && (
            <div
              data-testid="embedded-blind-oos-strip"
              className="bg-slate-50 rounded-lg p-3.5 grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs border border-slate-200/70"
            >
              <div>
                <div className="text-slate-500">بازه آزمون کور (Blind OOS)</div>
                <div dir="ltr" className="font-mono font-semibold text-slate-900 mt-0.5">
                  {overlayResult.blindOosSummary.blindOosStartJDate} → {overlayResult.blindOosSummary.blindOosEndJDate}
                </div>
              </div>
              <div>
                <div className="text-slate-500">بازده دوره کور آربیتراژ</div>
                <div dir="ltr" className="font-mono font-bold text-teal-800 mt-0.5">
                  {fmtSignedPct(overlayResult.blindOosSummary.blindOosReturnPct, 2)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">آلفا نسبت به اخزا ۳۴٪</div>
                <div dir="ltr" className="font-mono font-bold text-emerald-700 mt-0.5">
                  {fmtSignedPct(overlayResult.blindOosSummary.blindOosAlphaVsRfPct, 2)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">شارپ / Max DD کور</div>
                <div dir="ltr" className="font-mono font-semibold text-slate-900 mt-0.5">
                  {overlayResult.blindOosSummary.blindOosSharpeRatio.toFixed(2)} / -{overlayResult.blindOosSummary.blindOosMaxDdPct.toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="text-slate-500">ارزش نهایی مستقل آربیتراژ</div>
                <div dir="ltr" className="font-mono font-bold text-slate-900 mt-0.5">
                  {fmtBillions(overlayResult.blindOosSummary.finalCapitalToman)} ({overlayResult.blindOosSummary.totalTrades} معامله)
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-slate-50 rounded-lg p-3 space-y-1">
              <div className="text-slate-500">CAGR ترکیبی (در برابر هسته)</div>
              <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-900">
                {fmtSignedPct(overlayResult.combinedCagrPct, 1)}
              </div>
              <div className="text-[11px] text-slate-500">
                هسته: <span dir="ltr" className="font-mono">{fmtSignedPct(overlayResult.coreCagrPct, 1)}</span>
                {' · '}
                <span
                  dir="ltr"
                  className={`font-mono font-semibold ${
                    overlayResult.deltaCagrPct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {fmtDelta(overlayResult.deltaCagrPct, '%', 2)}
                </span>
              </div>
            </div>

            <div className="bg-slate-50 rounded-lg p-3 space-y-1">
              <div className="text-slate-500">نسبت شارپ ترکیبی</div>
              <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-900">
                {overlayResult.combinedSharpeRatio.toFixed(2)}
              </div>
              <div className="text-[11px] text-slate-500">
                هسته: <span dir="ltr" className="font-mono">{overlayResult.coreSharpeRatio.toFixed(2)}</span>
                {' · '}
                <span
                  dir="ltr"
                  className={`font-mono font-semibold ${
                    overlayResult.deltaSharpeRatio >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {fmtDelta(overlayResult.deltaSharpeRatio, '', 2)}
                </span>
              </div>
            </div>

            <div className="bg-slate-50 rounded-lg p-3 space-y-1">
              <div className="text-slate-500">بیشترین افت (Max DD)</div>
              <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-900">
                -{overlayResult.combinedMaxDdPct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500">
                هسته: <span dir="ltr" className="font-mono">-{overlayResult.coreMaxDdPct.toFixed(1)}%</span>
                {' · '}
                ترمز فعال: <span dir="ltr" className="font-mono">{overlayResult.brakeThrottleDays}</span> روز
              </div>
            </div>

            <div className="bg-slate-50 rounded-lg p-3 space-y-1">
              <div className="text-slate-500">ارزش نهایی ترکیبی</div>
              <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-teal-800">
                {fmtBillions(overlayResult.combinedFinalEquityToman)}
              </div>
              <div className="text-[11px] text-slate-500">
                تفاوت:{' '}
                <span
                  dir="ltr"
                  className={`font-mono font-semibold ${
                    overlayResult.deltaFinalEquityToman >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {overlayResult.deltaFinalEquityToman >= 0 ? '+' : ''}
                  {fmtBillions(overlayResult.deltaFinalEquityToman)}
                </span>
              </div>
            </div>
          </div>

          {showChart && chartSeries.length > 2 && (
            <div className="h-[260px] w-full pt-2" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartSeries} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="jDate" tick={{ fontSize: 10, fill: '#64748B' }} minTickGap={28} />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#64748B' }}
                    tickFormatter={(v: number) => `${v.toFixed(0)}%`}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      `${Number(value ?? 0).toFixed(2)}%`,
                      String(name ?? ''),
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line
                    type="monotone"
                    dataKey="coreReturnPct"
                    name="هسته قفل‌شده V32.0 (%)"
                    stroke="#64748B"
                    strokeWidth={2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="combinedReturnPct"
                    name={
                      overlayResult.isOverlayActive
                        ? `ترکیبی فعال (${activeStrategyCount} آربیتراژ + ${activePillarCount} رکن · ${
                            overlayResult.priorityWeightedMode ? 'اولویت علمی' : 'هم‌وزن'
                          })`
                        : 'ترکیبی (خاموش — منطبق بر هسته)'
                    }
                    stroke="#0F766E"
                    strokeWidth={2.4}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
