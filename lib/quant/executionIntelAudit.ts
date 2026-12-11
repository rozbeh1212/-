import {
  detectQueueAndBandStatus,
  evaluateFxGapMacroSignal,
  interpretTsetmcInstrumentState,
} from './iranMarketIntel';
import { splitOrderFeeComponents } from './registry';
import { TsetmcTickerQuote } from './tsetmcService';
import {
  MacroBar,
  SanitizedBar,
  TradeRecord,
  UsdMetadata,
} from './types';
import { V31QueueStatus, V31SignalRecord } from './v31Engine';

// ============================================================================
// ITEM 3: PRE-EXECUTION T+1 LIQUIDITY, QUEUE-LOCK & BUYER-POWER RADAR
// ============================================================================

export type LiquidityRadarRiskLevel =
  | 'SAFE'
  | 'SPLIT_REQUIRED'
  | 'QUEUE_LOCKED'
  | 'HALTED'
  | 'THIN_LIQUIDITY';

export type PerCapitaFlowDirection =
  | 'BUYER_DOMINANT'
  | 'SELLER_DOMINANT'
  | 'INST_ACCUMULATION'
  | 'BALANCED';

export interface T1LiquidityRadarAssessment {
  symbol: string;
  side: 'BUY' | 'SELL';
  orderToman: number;
  adtv20Toman: number;
  liveTodayTurnoverToman: number | null;
  adtvParticipationPct: number | null;
  dailyCapToman: number;
  riskLevel: LiquidityRadarRiskLevel;
  riskLabelFa: string;
  recommendedDaysToExecute: number;
  dailyTranchesToman: number[];
  perCapitaDirection: PerCapitaFlowDirection;
  perCapitaLabelFa: string;
  queueAlertFa: string | null;
  summaryFa: string;
}

function buildTrancheSchedule(
  orderToman: number,
  dailyCapToman: number,
  minOrderFloorToman: number,
  maxDays = 10
): number[] {
  const safeOrder = Math.max(0, Math.round(orderToman));
  if (safeOrder <= 0) return [];
  if (dailyCapToman <= 0 || safeOrder <= dailyCapToman) {
    return [safeOrder];
  }

  let days = Math.min(maxDays, Math.max(2, Math.ceil(safeOrder / dailyCapToman)));
  while (days > 1 && safeOrder / days < minOrderFloorToman) {
    days--;
  }
  if (days <= 1) return [safeOrder];

  const baseChunk = Math.floor(safeOrder / days);
  const remainder = safeOrder - baseChunk * days;
  const tranches: number[] = [];
  for (let i = 0; i < days; i++) {
    tranches.push(baseChunk + (i < remainder ? 1 : 0));
  }
  return tranches;
}

export function assessLiquidityAndQueueRadar(params: {
  symbol: string;
  side: 'BUY' | 'SELL';
  orderToman: number;
  adtv20Toman: number;
  bpr3d: number;
  iofi5dPct: number;
  instNetFlowPct?: number;
  queueStatus: V31QueueStatus;
  eodPumpTrap: boolean;
  liveQuote?: TsetmcTickerQuote;
  maxDailyAdtvPct?: number;
  minOrderFloorToman?: number;
}): T1LiquidityRadarAssessment {
  const {
    symbol,
    side,
    orderToman,
    adtv20Toman,
    bpr3d,
    iofi5dPct,
    instNetFlowPct = 0,
    queueStatus,
    eodPumpTrap,
    liveQuote,
    maxDailyAdtvPct = 0.12,
    minOrderFloorToman = 100_000_000,
  } = params;

  const safeOrder = Math.max(0, Math.round(orderToman));
  const safeAdtv = Number.isFinite(adtv20Toman) && adtv20Toman > 0 ? adtv20Toman : 0;
  const safeCapPct = Math.max(0.05, Math.min(0.3, maxDailyAdtvPct));
  const dailyCapToman = safeAdtv > 0 ? Math.round(safeAdtv * safeCapPct) : 0;
  const adtvParticipationPct =
    safeAdtv > 0 && safeOrder > 0
      ? Number(((safeOrder / safeAdtv) * 100).toFixed(1))
      : null;

  const liveTodayTurnoverToman =
    liveQuote && Number.isFinite(liveQuote.valueRial) && liveQuote.valueRial > 0
      ? Math.round(liveQuote.valueRial / 10)
      : null;

  // Inspect live TSETMC halt & static queue lock if quote exists
  const liveState = liveQuote
    ? interpretTsetmcInstrumentState(liveQuote.instrumentState)
    : null;
  const isHalted = Boolean(liveQuote?.isHalted || liveState?.isHalted);
  const liveBand = liveQuote
    ? detectQueueAndBandStatus({
        lastPriceRial: liveQuote.lastPriceRial,
        yesterdayPriceRial: liveQuote.yesterdayPriceRial,
        staticMinRial: liveQuote.staticMinRial,
        staticMaxRial: liveQuote.staticMaxRial,
        category: liveQuote.category,
      })
    : null;
  const liveQueueStatus = liveQuote?.queueStatus ?? liveBand?.queueStatus ?? 'NORMAL';
  const isNarrowBandCrisis = Boolean(
    liveQuote?.isNarrowBandCrisis ?? liveBand?.isNarrowBandCrisis
  );

  const isBuyLocked =
    queueStatus === 'LIMIT_UP_LOCK' || liveQueueStatus === 'BUY_LOCKED';
  const isSellLocked =
    queueStatus === 'LIMIT_DOWN_LOCK' || liveQueueStatus === 'SELL_LOCKED';

  let queueAlertFa: string | null = null;
  if (isHalted) {
    queueAlertFa = `نماد «${symbol}» در وضعیت متوقف/مسدود (${liveState?.labelFa ?? 'متوقف'}) است — تا بازگشایی تابلو صبر کنید.`;
  } else if (side === 'BUY' && isBuyLocked) {
    queueAlertFa = `قفل صف خرید در «${symbol}» — از ارسال سفارش سرخطی یا هیجانی پرهیز کنید.`;
  } else if (side === 'SELL' && isSellLocked) {
    queueAlertFa = `قفل صف فروش در «${symbol}» — احتمال عدم نقدشوندگی یک‌روزه و نیاز به خروج پلکانی.`;
  } else if (side === 'BUY' && (eodPumpTrap || queueStatus === 'EOD_PUMP_TRAP')) {
    queueAlertFa = `تله پمپ پایانی روی «${symbol}» (فاصله قیمت پایانی از آخرین معامله) — خرید در بازگشایی متعادل T+1 بهتر است.`;
  } else if (isNarrowBandCrisis) {
    queueAlertFa = `دامنه نوسان محدود (${liveBand?.dailyBandPct ?? 'محدود'}٪) روی «${symbol}» فعال است — نقدشوندگی با تاخیر انجام می‌شود.`;
  }

  // Multi-day tranche splitting check against ADTV20 capacity
  const dailyTranchesToman =
    safeOrder > 0 && dailyCapToman > 0
      ? buildTrancheSchedule(safeOrder, dailyCapToman, minOrderFloorToman)
      : safeOrder > 0
        ? [safeOrder]
        : [];
  const recommendedDaysToExecute = Math.max(1, dailyTranchesToman.length);

  // Per-capita Buyer Power (BPR3D) & Retail/Inst OWN Flow interpretation
  const safeBpr = Number.isFinite(bpr3d) && bpr3d > 0 ? bpr3d : 1.0;
  let perCapitaDirection: PerCapitaFlowDirection = 'BALANCED';
  let perCapitaLabelFa = `قدرت سرانه متعادل (BPR ${safeBpr.toFixed(2)}x)`;

  if (safeBpr >= 1.25 && iofi5dPct > 0.5) {
    perCapitaDirection = 'BUYER_DOMINANT';
    perCapitaLabelFa = `برتری سرانه خریدار حقیقی (BPR ${safeBpr.toFixed(2)}x · ورود +${iofi5dPct.toFixed(1)}٪)`;
  } else if (instNetFlowPct >= 1.5 && safeBpr >= 0.95) {
    perCapitaDirection = 'INST_ACCUMULATION';
    perCapitaLabelFa = `جمع‌آوری حقوقی (+${instNetFlowPct.toFixed(1)}٪) با سرانه ${safeBpr.toFixed(2)}x`;
  } else if (safeBpr <= 0.82 || iofi5dPct <= -1.2) {
    perCapitaDirection = 'SELLER_DOMINANT';
    perCapitaLabelFa = `برتری فشار فروش یا خروج سرانه (BPR ${safeBpr.toFixed(2)}x · IOFI ${iofi5dPct.toFixed(1)}٪)`;
  }

  let riskLevel: LiquidityRadarRiskLevel = 'SAFE';
  let riskLabelFa = 'نقدشوندگی روان (اجرای یک‌روزه مجاز)';
  if (isHalted) {
    riskLevel = 'HALTED';
    riskLabelFa = 'نماد متوقف / مسدود';
  } else if (
    (side === 'BUY' && (isBuyLocked || eodPumpTrap || queueStatus === 'EOD_PUMP_TRAP')) ||
    (side === 'SELL' && isSellLocked)
  ) {
    riskLevel = 'QUEUE_LOCKED';
    riskLabelFa = isBuyLocked
      ? 'قفل صف خرید'
      : isSellLocked
        ? 'قفل صف فروش'
        : 'هشدار پمپ پایانی';
  } else if (safeAdtv <= 0 || safeAdtv < minOrderFloorToman * 2) {
    riskLevel = 'THIN_LIQUIDITY';
    riskLabelFa = 'عمق معاملات ناکافی / نامشخص';
  } else if (recommendedDaysToExecute > 1) {
    riskLevel = 'SPLIT_REQUIRED';
    riskLabelFa = `نیاز به تقسیم در ${recommendedDaysToExecute} روز کاری`;
  }

  let summaryFa = riskLabelFa;
  if (riskLevel === 'SPLIT_REQUIRED' && adtvParticipationPct !== null) {
    const perDayM = Math.round((dailyTranchesToman[0] ?? 0) / 1_000_000);
    summaryFa = `سفارش معادل ${adtvParticipationPct.toFixed(1)}٪ گردش روزانه (ADTV20) است؛ برای جلوگیری از اسلیپیج در ${recommendedDaysToExecute} پله روزانه (~${perDayM.toLocaleString('en-US')} M/روز) اجرا شود.`;
  } else if (riskLevel === 'SAFE' && adtvParticipationPct !== null) {
    summaryFa = `سهم سفارش تنها ${adtvParticipationPct.toFixed(1)}٪ از میانگین گردش ۲۰ روزه است (زیر سقف ${(safeCapPct * 100).toFixed(0)}٪) — اجرای کامل در روز T+1 ایمن است.`;
  } else if (queueAlertFa) {
    summaryFa = queueAlertFa;
  }

  return {
    symbol,
    side,
    orderToman: safeOrder,
    adtv20Toman: safeAdtv,
    liveTodayTurnoverToman,
    adtvParticipationPct,
    dailyCapToman,
    riskLevel,
    riskLabelFa,
    recommendedDaysToExecute,
    dailyTranchesToman,
    perCapitaDirection,
    perCapitaLabelFa,
    queueAlertFa,
    summaryFa,
  };
}

export function buildBatchT1LiquidityRadar(
  signals: readonly V31SignalRecord[],
  liveQuotes: readonly TsetmcTickerQuote[] = [],
  maxDailyAdtvPct = 0.12
): Record<string, T1LiquidityRadarAssessment> {
  const map: Record<string, T1LiquidityRadarAssessment> = {};
  const quoteBySym = new Map<string, TsetmcTickerQuote>();
  for (const q of liveQuotes) {
    quoteBySym.set(q.symbol, q);
  }

  for (const sig of signals) {
    const isSell =
      sig.actionType === 'SELL_TRANCHE' ||
      sig.actionType === 'SNIPER_BUBBLE_EXIT' ||
      sig.actionType === 'TRIM_BUBBLE';
    const orderToman =
      sig.recommendedToman > 0 ? sig.recommendedToman : sig.heldValueToman;
    map[sig.symbol] = assessLiquidityAndQueueRadar({
      symbol: sig.symbol,
      side: isSell ? 'SELL' : 'BUY',
      orderToman,
      adtv20Toman: sig.adtv20Toman,
      bpr3d: sig.bpr3d,
      iofi5dPct: sig.iofi5dPct,
      instNetFlowPct: sig.instNetFlowPct,
      queueStatus: sig.queueStatus,
      eodPumpTrap: sig.eodPumpTrap,
      liveQuote: quoteBySym.get(sig.symbol),
      maxDailyAdtvPct,
    });
  }
  return map;
}

// ============================================================================
// ITEM 4: TAVAFOQI vs FREE USD GAP REGIME & EXPORT SECTOR BRAKE
// ============================================================================

export type FxGapBrakeRegime = 'SUPPRESSION_TRAP' | 'CONVERGENCE_RALLY' | 'BALANCED';

export interface FxGapTimelinePoint {
  date: string;
  jDate: string;
  usdFreeToman: number;
  usdTavafoqiToman: number;
  fxGapPct: number;
  threshold30: number;
}

export interface FxGapIntelReport {
  available: boolean;
  hasHistoricalSeries: boolean;
  latestDate: string;
  latestJDate: string;
  usdFreeToman: number;
  usdTavafoqiToman: number;
  latestGapPct: number;
  prev20dGapPct: number;
  delta20dPct: number;
  thresholdPct: number;
  suppressionBrakeActive: boolean;
  regime: FxGapBrakeRegime;
  exportExposureScalePct: number;
  priorityExportSymbols: string[];
  headlineFa: string;
  guidanceFa: string;
  emptyReasonFa?: string;
  series: FxGapTimelinePoint[];
}

export const EXPORT_CONVERGENCE_PRIORITY_SYMBOLS = [
  'فملی',
  'فولاد',
  'پالایش',
  'پتروآگاه',
] as const;

export function buildFxGapTimelineAndRegime(params: {
  macroBars: readonly MacroBar[];
  usdMetadata?: UsdMetadata;
  maxChartPoints?: number;
}): FxGapIntelReport {
  const { macroBars, usdMetadata, maxChartPoints = 180 } = params;

  const validPairBars = macroBars.filter(
    (b) =>
      Number.isFinite(b.usdFxRate) &&
      b.usdFxRate > 0 &&
      b.usdFreeRate !== undefined &&
      Number.isFinite(b.usdFreeRate) &&
      b.usdFreeRate > 0
  );

  // Spot fallback only if real MACRO has FX and real USD_METADATA has USD_Free
  if (validPairBars.length === 0) {
    const latestWithOfficial = [...macroBars]
      .reverse()
      .find((b) => Number.isFinite(b.usdFxRate) && b.usdFxRate > 0);
    const spotFree = usdMetadata?.freeMarketUsdToman ?? 0;

    if (latestWithOfficial && spotFree > 0) {
      const spotEval = evaluateFxGapMacroSignal({
        usdFreeToman: spotFree,
        usdTavafoqiToman: latestWithOfficial.usdFxRate,
      });
      const suppressionBrakeActive = spotEval.fxGapPct >= 30;
      const regime: FxGapBrakeRegime = suppressionBrakeActive
        ? 'SUPPRESSION_TRAP'
        : 'BALANCED';
      const scalePct = suppressionBrakeActive ? 60 : 100;
      return {
        available: true,
        hasHistoricalSeries: false,
        latestDate: latestWithOfficial.date,
        latestJDate: latestWithOfficial.jDate,
        usdFreeToman: spotFree,
        usdTavafoqiToman: latestWithOfficial.usdFxRate,
        latestGapPct: spotEval.fxGapPct,
        prev20dGapPct: spotEval.fxGapPct,
        delta20dPct: 0,
        thresholdPct: 30,
        suppressionBrakeActive,
        regime,
        exportExposureScalePct: scalePct,
        priorityExportSymbols: [...EXPORT_CONVERGENCE_PRIORITY_SYMBOLS],
        headlineFa: suppressionBrakeActive
          ? `فاصله دلار توافقی از آزاد ${spotEval.fxGapPct.toFixed(1)}٪ (≥ ۳۰٪) — ترمز ۵۰٪ تا ۶۵٪ صنایع صادراتی`
          : spotEval.headlineFa,
        guidanceFa: suppressionBrakeActive
          ? 'سرکوب نرخ ارز صادراتی بالای آستانه ۳۰٪ است؛ وزن سهام دلاری روی ۶۰٪ محدود و اولویت با پناهگاه طلای شمش می‌ماند.'
          : spotEval.actionGuidanceFa,
        series: [
          {
            date: latestWithOfficial.date,
            jDate: latestWithOfficial.jDate,
            usdFreeToman: Math.round(spotFree),
            usdTavafoqiToman: Math.round(latestWithOfficial.usdFxRate),
            fxGapPct: spotEval.fxGapPct,
            threshold30: 30,
          },
        ],
      };
    }

    return {
      available: false,
      hasHistoricalSeries: false,
      latestDate: '',
      latestJDate: '',
      usdFreeToman: 0,
      usdTavafoqiToman: 0,
      latestGapPct: 0,
      prev20dGapPct: 0,
      delta20dPct: 0,
      thresholdPct: 30,
      suppressionBrakeActive: false,
      regime: 'BALANCED',
      exportExposureScalePct: 100,
      priorityExportSymbols: [...EXPORT_CONVERGENCE_PRIORITY_SYMBOLS],
      headlineFa: 'در انتظار ستون واقعی USD_Free و FX در فایل کلان',
      guidanceFa:
        'برای پایش شکاف دلار توافقی و دلار آزاد، فایل MACRO.csv دارای ستون‌های واقعی FX و USD_Free (یا فایل USD_METADATA) را بارگذاری کنید.',
      emptyReasonFa:
        'ستون‌های نرخ دلار آزاد (USD_Free) و توافقی (FX) در داده‌های فعلی موجود نیست.',
      series: [],
    };
  }

  const rawPoints: FxGapTimelinePoint[] = validPairBars.map((b) => {
    const free = b.usdFreeRate as number;
    const tav = b.usdFxRate;
    const gap = Number((((free - tav) / tav) * 100).toFixed(1));
    return {
      date: b.date,
      jDate: b.jDate,
      usdFreeToman: Math.round(free),
      usdTavafoqiToman: Math.round(tav),
      fxGapPct: gap,
      threshold30: 30,
    };
  });

  const latest = rawPoints[rawPoints.length - 1];
  const prevIdx = Math.max(0, rawPoints.length - 21);
  const prevPoint = rawPoints[prevIdx];
  const delta20dPct = Number((latest.fxGapPct - prevPoint.fxGapPct).toFixed(1));

  const coreEval = evaluateFxGapMacroSignal({
    usdFreeToman: latest.usdFreeToman,
    usdTavafoqiToman: latest.usdTavafoqiToman,
    prevFxGapPct: prevPoint.fxGapPct,
  });

  // Explicit 30% FX Suppression Brake + Convergence Rally classification
  const suppressionBrakeActive =
    latest.fxGapPct >= 30 && delta20dPct > -1.0;

  let regime: FxGapBrakeRegime = 'BALANCED';
  let exportExposureScalePct = 100;
  let headlineFa = coreEval.headlineFa;
  let guidanceFa = coreEval.actionGuidanceFa;

  if (coreEval.regime === 'CONVERGENCE_BULLISH' || (latest.fxGapPct >= 20 && delta20dPct <= -1.0)) {
    regime = 'CONVERGENCE_RALLY';
    exportExposureScalePct = 100;
    headlineFa = `رژیم همگرایی صعودی ارز (شکاف ${latest.fxGapPct.toFixed(1)}٪ · تغییر ۲۰روزه ${delta20dPct.toFixed(1)}٪)`;
    guidanceFa = `دلار توافقی در حال کاهش فاصله با دلار آزاد است؛ حاشیه سود شرکت‌های دلاری (${EXPORT_CONVERGENCE_PRIORITY_SYMBOLS.join('، ')}) در حال بازگشت و پله کامل ۱۰۰٪ مجاز است.`;
  } else if (
    coreEval.regime === 'VALUE_TRAP_WARNING' ||
    latest.fxGapPct >= 40 ||
    suppressionBrakeActive
  ) {
    regime = 'SUPPRESSION_TRAP';
    exportExposureScalePct = latest.fxGapPct >= 40 ? 50 : 65;
    headlineFa = `ترمز سرکوب ارزی فعال (شکاف ${latest.fxGapPct.toFixed(1)}٪ ≥ ۳۰٪ · تغییر ۲۰روزه ${delta20dPct >= 0 ? '+' : ''}${delta20dPct.toFixed(1)}٪)`;
    guidanceFa = `فاصله دلار توافقی از آزاد در سطح سرکوب (${latest.fxGapPct.toFixed(1)}٪) است؛ سقف ورود به سهام دلاری روی ${exportExposureScalePct}٪ محدود و وزن بیشتر در شمش طلا و اخزا حفظ می‌شود.`;
  } else if (latest.fxGapPct >= 30) {
    regime = 'BALANCED';
    exportExposureScalePct = 85;
    headlineFa = `شکاف ارزی ${latest.fxGapPct.toFixed(1)}٪ (بالای ۳۰٪ اما در حال آرام‌شدن)`;
    guidanceFa =
      'شکاف بالای ۳۰٪ است ولی رشد آن متوقف شده؛ ورود پله‌ای با ضریب احتیاط ۸۵٪ انجام می‌شود.';
  }

  // Uniform downsample to maxChartPoints while strictly preserving first and last real bars
  let series: FxGapTimelinePoint[] = rawPoints;
  if (rawPoints.length > maxChartPoints && maxChartPoints >= 10) {
    const sampled: FxGapTimelinePoint[] = [];
    const step = (rawPoints.length - 1) / (maxChartPoints - 1);
    for (let k = 0; k < maxChartPoints - 1; k++) {
      sampled.push(rawPoints[Math.round(k * step)]);
    }
    sampled.push(rawPoints[rawPoints.length - 1]);
    series = sampled;
  }

  return {
    available: true,
    hasHistoricalSeries: rawPoints.length >= 2,
    latestDate: latest.date,
    latestJDate: latest.jDate,
    usdFreeToman: latest.usdFreeToman,
    usdTavafoqiToman: latest.usdTavafoqiToman,
    latestGapPct: latest.fxGapPct,
    prev20dGapPct: prevPoint.fxGapPct,
    delta20dPct,
    thresholdPct: 30,
    suppressionBrakeActive,
    regime,
    exportExposureScalePct,
    priorityExportSymbols: [...EXPORT_CONVERGENCE_PRIORITY_SYMBOLS],
    headlineFa,
    guidanceFa,
    series,
  };
}

// ============================================================================
// ITEM 5: REAL EXECUTION VS THEORETICAL BACKTEST AUDIT (SLIPPAGE & DISCIPLINE)
// ============================================================================

export type AuditRowComplianceStatus =
  | 'SYSTEM_FOLLOWED'
  | 'MANUAL_EXECUTION'
  | 'MANUAL_OVERRIDE'
  | 'SIGNAL_SKIPPED';

export interface ExecutionAuditTradeRow {
  id: string;
  date: string;
  jDate: string;
  symbol: string;
  side: 'BUY' | 'SELL' | 'OVERRIDE_SKIP';
  shares: number;
  actualPriceToman: number;
  benchmarkPriceToman: number | null;
  benchmarkSource: 'SYSTEM_SIGNAL' | 'MARKET_BAR_FINAL' | 'NONE';
  grossAmountToman: number;
  theoreticalFeeToman: number;
  actualFeeToman: number;
  feeVarianceToman: number;
  slippageBps: number | null;
  slippageToman: number;
  suggestedShares: number | null;
  sizeAdherencePct: number | null;
  latencyDays: number | null;
  complianceStatus: AuditRowComplianceStatus;
  complianceLabelFa: string;
  noteFa: string;
}

export interface ExecutionShortfallChartItem {
  labelFa: string;
  amountMillionToman: number;
  kind: 'FEE_THEORETICAL' | 'FEE_VARIANCE' | 'SLIPPAGE_IMPACT' | 'TOTAL_SHORTFALL';
}

export interface ExecutionDisciplineAuditSummary {
  hasTrades: boolean;
  totalAuditedActions: number;
  executedTradesCount: number;
  systemFollowedCount: number;
  manualExecutionCount: number;
  manualOverrideCount: number;
  skippedSignalsCount: number;
  adherenceRatePct: number;
  totalGrossVolumeToman: number;
  totalTheoreticalFeeToman: number;
  totalCommissionAndTaxToman: number;
  totalFeeVarianceToman: number;
  totalPriceSlippageToman: number;
  totalImplementationShortfallToman: number;
  avgSlippageBps: number | null;
  avgLatencyDays: number | null;
  chartBreakdown: ExecutionShortfallChartItem[];
  rows: ExecutionAuditTradeRow[];
}

export function buildExecutionDisciplineAudit(params: {
  tradeHistory: readonly TradeRecord[];
  datasets: Record<string, SanitizedBar[]>;
  barsBySymbolDate?: Record<string, Map<string, SanitizedBar>>;
  brokerDiscountPct?: number;
}): ExecutionDisciplineAuditSummary {
  const {
    tradeHistory,
    datasets,
    barsBySymbolDate,
    brokerDiscountPct = 0,
  } = params;

  const auditable = tradeHistory.filter(
    (t): t is TradeRecord & { side: 'BUY' | 'SELL' | 'OVERRIDE_SKIP' } =>
      t.side === 'BUY' || t.side === 'SELL' || t.side === 'OVERRIDE_SKIP'
  );

  if (auditable.length === 0) {
    return {
      hasTrades: false,
      totalAuditedActions: 0,
      executedTradesCount: 0,
      systemFollowedCount: 0,
      manualExecutionCount: 0,
      manualOverrideCount: 0,
      skippedSignalsCount: 0,
      adherenceRatePct: 100,
      totalGrossVolumeToman: 0,
      totalTheoreticalFeeToman: 0,
      totalCommissionAndTaxToman: 0,
      totalFeeVarianceToman: 0,
      totalPriceSlippageToman: 0,
      totalImplementationShortfallToman: 0,
      avgSlippageBps: null,
      avgLatencyDays: null,
      chartBreakdown: [],
      rows: [],
    };
  }

  let executedTradesCount = 0;
  let systemFollowedCount = 0;
  let manualExecutionCount = 0;
  let manualOverrideCount = 0;
  let skippedSignalsCount = 0;
  let totalGrossVolumeToman = 0;
  let totalTheoreticalFeeToman = 0;
  let totalCommissionAndTaxToman = 0;
  let totalPriceSlippageToman = 0;

  let bpsWeightSum = 0;
  let bpsGrossSum = 0;
  let latencySum = 0;
  let latencyCount = 0;

  const rows: ExecutionAuditTradeRow[] = auditable.map((t) => {
    // 1. Resolve causal/signal benchmark price without fabricating data
    let benchmarkPriceToman: number | null = null;
    let benchmarkSource: ExecutionAuditTradeRow['benchmarkSource'] = 'NONE';
    if (
      typeof t.systemSuggestedPrice === 'number' &&
      Number.isFinite(t.systemSuggestedPrice) &&
      t.systemSuggestedPrice > 0
    ) {
      benchmarkPriceToman = t.systemSuggestedPrice;
      benchmarkSource = 'SYSTEM_SIGNAL';
    } else {
      const bar =
        barsBySymbolDate?.[t.symbol]?.get(t.date) ??
        datasets[t.symbol]?.find((b) => b.date === t.date);
      if (bar && Number.isFinite(bar.adjFinal || bar.final) && (bar.adjFinal || bar.final) > 0) {
        benchmarkPriceToman = bar.adjFinal || bar.final;
        benchmarkSource = 'MARKET_BAR_FINAL';
      }
    }

    const suggestedShares =
      typeof t.systemSuggestedShares === 'number' &&
      Number.isFinite(t.systemSuggestedShares) &&
      t.systemSuggestedShares > 0
        ? t.systemSuggestedShares
        : null;

    const latencyDays =
      typeof t.latencyDays === 'number' && Number.isFinite(t.latencyDays)
        ? t.latencyDays
        : null;

    if (t.side === 'OVERRIDE_SKIP') {
      skippedSignalsCount++;
      if (latencyDays !== null) {
        latencySum += latencyDays;
        latencyCount++;
      }
      return {
        id: t.id,
        date: t.date,
        jDate: t.jDate,
        symbol: t.symbol,
        side: 'OVERRIDE_SKIP',
        shares: t.shares,
        actualPriceToman: t.price,
        benchmarkPriceToman,
        benchmarkSource,
        grossAmountToman: t.grossAmount,
        theoreticalFeeToman: 0,
        actualFeeToman: 0,
        feeVarianceToman: 0,
        slippageBps: null,
        slippageToman: 0,
        suggestedShares,
        sizeAdherencePct: 0,
        latencyDays,
        complianceStatus: 'SIGNAL_SKIPPED',
        complianceLabelFa: 'رد سیگنال سیستم',
        noteFa: t.overrideReason || t.reason,
      };
    }

    executedTradesCount++;
    totalGrossVolumeToman += Math.max(0, t.grossAmount);

    const feeSplit = splitOrderFeeComponents(
      t.grossAmount,
      t.category,
      t.side,
      t.brokerDiscountPctApplied ?? brokerDiscountPct
    );
    const theoreticalFeeToman = Math.round(feeSplit.totalFeeToman);
    const actualFeeToman = Math.round(Math.max(0, t.feeAndSlippage));
    const feeVarianceToman = actualFeeToman - theoreticalFeeToman;

    totalTheoreticalFeeToman += theoreticalFeeToman;
    totalCommissionAndTaxToman += actualFeeToman;

    // Positive slippageBps = adverse cost vs benchmark price (paid higher on BUY, sold lower on SELL)
    let slippageBps: number | null = null;
    let slippageToman = 0;
    if (benchmarkPriceToman && benchmarkPriceToman > 0) {
      const signedPriceDiff =
        t.side === 'BUY'
          ? t.price - benchmarkPriceToman
          : benchmarkPriceToman - t.price;
      slippageBps = Number(((signedPriceDiff / benchmarkPriceToman) * 10_000).toFixed(1));
      slippageToman = Math.round(signedPriceDiff * t.shares);
      totalPriceSlippageToman += slippageToman;
      bpsWeightSum += slippageBps * Math.max(1, t.grossAmount);
      bpsGrossSum += Math.max(1, t.grossAmount);
    } else if (typeof t.slippageBps === 'number' && Number.isFinite(t.slippageBps)) {
      slippageBps = t.slippageBps;
      slippageToman = Math.round((t.slippageBps / 10_000) * t.grossAmount);
      totalPriceSlippageToman += slippageToman;
      bpsWeightSum += slippageBps * Math.max(1, t.grossAmount);
      bpsGrossSum += Math.max(1, t.grossAmount);
    }

    if (latencyDays !== null) {
      latencySum += latencyDays;
      latencyCount++;
    }

    const sizeAdherencePct =
      suggestedShares && suggestedShares > 0
        ? Number(((t.shares / suggestedShares) * 100).toFixed(1))
        : null;

    let complianceStatus: AuditRowComplianceStatus = 'MANUAL_EXECUTION';
    let complianceLabelFa = 'ثبت دستی قیمت کارگزاری';
    if (t.executionSource === 'SYSTEM_RECOMMENDED') {
      complianceStatus = 'SYSTEM_FOLLOWED';
      complianceLabelFa = 'منطبق با سیگنال سیستم';
      systemFollowedCount++;
    } else if (t.executionSource === 'MANUAL_OVERRIDE') {
      complianceStatus = 'MANUAL_OVERRIDE';
      complianceLabelFa = 'تغییر دستی (Override)';
      manualOverrideCount++;
    } else {
      manualExecutionCount++;
    }

    return {
      id: t.id,
      date: t.date,
      jDate: t.jDate,
      symbol: t.symbol,
      side: t.side,
      shares: t.shares,
      actualPriceToman: t.price,
      benchmarkPriceToman,
      benchmarkSource,
      grossAmountToman: Math.round(t.grossAmount),
      theoreticalFeeToman,
      actualFeeToman,
      feeVarianceToman,
      slippageBps,
      slippageToman,
      suggestedShares,
      sizeAdherencePct,
      latencyDays,
      complianceStatus,
      complianceLabelFa,
      noteFa: t.overrideReason || t.reason,
    };
  });

  const totalAuditedActions = auditable.length;
  // Compliance count: strictly system-followed trades + manual real-price fills that did not override/skip
  const compliantActions = systemFollowedCount + manualExecutionCount;
  const adherenceRatePct = Number(
    ((compliantActions / Math.max(1, totalAuditedActions)) * 100).toFixed(1)
  );
  const totalFeeVarianceToman = totalCommissionAndTaxToman - totalTheoreticalFeeToman;
  const totalImplementationShortfallToman =
    totalCommissionAndTaxToman + totalPriceSlippageToman;
  const avgSlippageBps =
    bpsGrossSum > 0 ? Number((bpsWeightSum / bpsGrossSum).toFixed(1)) : null;
  const avgLatencyDays =
    latencyCount > 0 ? Number((latencySum / latencyCount).toFixed(1)) : null;

  const toMillion = (val: number) => Number((val / 1_000_000).toFixed(2));
  const chartBreakdown: ExecutionShortfallChartItem[] =
    executedTradesCount > 0
      ? [
          {
            labelFa: 'کارمزد و مالیات مصوب',
            amountMillionToman: toMillion(totalTheoreticalFeeToman),
            kind: 'FEE_THEORETICAL',
          },
          {
            labelFa: 'اختلاف کارمزد واقعی',
            amountMillionToman: toMillion(totalFeeVarianceToman),
            kind: 'FEE_VARIANCE',
          },
          {
            labelFa: 'اسلیپیج قیمتی (تومان)',
            amountMillionToman: toMillion(totalPriceSlippageToman),
            kind: 'SLIPPAGE_IMPACT',
          },
          {
            labelFa: 'جمع شکست اجرا',
            amountMillionToman: toMillion(totalImplementationShortfallToman),
            kind: 'TOTAL_SHORTFALL',
          },
        ]
      : [];

  return {
    hasTrades: true,
    totalAuditedActions,
    executedTradesCount,
    systemFollowedCount,
    manualExecutionCount,
    manualOverrideCount,
    skippedSignalsCount,
    adherenceRatePct,
    totalGrossVolumeToman: Math.round(totalGrossVolumeToman),
    totalTheoreticalFeeToman,
    totalCommissionAndTaxToman,
    totalFeeVarianceToman,
    totalPriceSlippageToman,
    totalImplementationShortfallToman,
    avgSlippageBps,
    avgLatencyDays,
    chartBreakdown,
    rows,
  };
}
