import type { PrecomputedMarket } from './backtestEngine';
import { runPreExecutionSanityGuard } from './csvParser';
import { sanitizeCsvCell } from './iranHolidays';
import {
  buildChainLinkedGoldBenchmarkSeries,
  computeAkhzaDynamicUsdTarget,
  computeAssetVsGoldSma90Lag,
  computeLaplaceBpr3D,
  GOLD_ETF_BACKING_STYLE,
  V314_CURATED_EXPORT_LEADERS,
  V314_ELITE_SECTOR_ETFS,
  V314_EXCLUDED_LAGGARDS,
} from './iranMarketIntel';
import { isoDateToJalali } from './jalali';
import { interpolateRealMacro } from './macroLookup';
import { ENGINE_CONFIG, resolveAssetSpec } from './registry';
import { TsetmcTickerQuote } from './tsetmcService';
import {
  AssetCategory,
  BacktestResult,
  DEFAULT_V31_CHECKBOXES,
  EquityPoint,
  FeatureFlags,
  IndustryGroup,
  MacroBar,
  PnLAttributionRow,
  SanitizedBar,
  SensitivityResult,
  TradeRecord,
  V313GatesSummary,
  V313RealityCheckGate,
  V313RealityCheckVerdict,
  V314GatesSummary,
  V31AuditMetadata,
  V31Checkboxes,
  V31OosValidationSummary,
  VaultState,
  YearlyPerformanceRow,
} from './types';
import {
  buildLowBubbleBullionGoldIndex,
  classifyV30Cluster,
  computeUsdAnnualizedMomentumDecimal,
  detectV30MajmaBlackouts,
  getDrawdownBrakeLabelFa,
  V30ClusterId,
  V30DrawdownBrakeStage,
  V30DrawdownBrakeState,
  V30MajmaStatus,
  V30Zone,
} from './v30Engine';
import {
  computeCausalGsrAtIndex,
  computeCausalLevyLagVsLeaderAtIndex,
  computeUnifiedSignalScore,
  evaluateSilverNavArbitrageSwitch,
  isSilverSymbol,
  rankUnifiedBuyCandidates,
  SILVER_NAV_ARB_COOLDOWN_DAYS,
  SILVER_SLEEVE_MAX_WEIGHT,
  SILVER_SLEEVE_SINGLE_WEIGHT,
  SilverPeerQuoteSnapshot,
  UnifiedSignalScoreBreakdown,
} from './unifiedArbiter';

export type V31BucketId =
  | 'CORE_GOLD_SHIELD'
  | 'AKHZA_HUB'
  | 'TACTICAL_ROTATION'
  | 'LEVERAGED_SNIPER';

export type V31QueueStatus = 'NORMAL' | 'LIMIT_UP_LOCK' | 'LIMIT_DOWN_LOCK' | 'EOD_PUMP_TRAP';

export interface V31AlarmTag {
  id:
    | 'NAV_DISCOUNT'
    | 'NAV_BUBBLE'
    | 'DUAL_FX_SPREAD'
    | 'MARGIN_SETTLEMENT'
    | 'SELLER_EXHAUSTION'
    | 'CLUSTER_BREADTH'
    | 'RED_DAY_RS'
    | 'LEVERAGED_SNIPER_READY'
    | 'QUEUE_LOCK'
    | 'EOD_PUMP_TRAP'
    | 'MAJMA_LOCK';
  labelFa: string;
  tone: 'positive' | 'warning' | 'danger' | 'info';
  confidenceDelta: number;
}

export interface V31SignalRecord {
  symbol: string;
  nameFa: string;
  cluster: V30ClusterId;
  clusterLabelFa: string;
  bucket: V31BucketId;
  bucketLabelFa: string;
  category: AssetCategory;
  date: string;
  jDate: string;
  priceToman: number;
  thermometer: number; // 0..100 smooth composite
  zone: V30Zone;
  zoneLabelFa: string;
  confidencePct: number; // 0..100% non-blocking confidence booster
  activeAlarms: V31AlarmTag[];
  navDiscountPct: number; // (Price / NAV_Proxy - 1) * 100 (negative = discount, positive = bubble)
  navSource: 'LIVE_NAV' | 'SYNTHETIC_BASKET' | 'INTRINSIC_GOLD';
  dualFxSpreadPct: number;
  hasValidOwn: boolean;
  bpr3d: number;
  logBpr3D?: number;
  iofi5dPct: number;
  logVolZ60: number;
  ema8: number;
  ema10: number;
  ema20?: number;
  isLaggingGoldSma90?: boolean;
  adtv20Toman: number;
  queueStatus: V31QueueStatus;
  queueLabelFa: string;
  eodPumpTrap: boolean;
  majmaStatus: V30MajmaStatus;
  majmaLabelFa: string;
  // Leveraged ETF Sniper diagnostics
  leveragedGate1DiscountOk: boolean;
  leveragedGate2AbsorptionOk: boolean;
  leveragedGate3MacroOk: boolean;
  leveragedSniperTrigger: boolean;
  // Portfolio-aware sizing & actionable command
  enabledByCheckbox: boolean;
  isSmartStockFallbackActive?: boolean;
  saffronInSeason?: boolean;
  heldShares: number;
  heldTranches: number;
  heldValueToman: number;
  cooldownDaysRemaining: number;
  buySizeMultiplier: number;
  tranche1BoostApplied: boolean; // true when confidence >= 80% boosts Tranche 1 from 30% -> 40%
  actionType:
    | 'BUY_TRANCHE'
    | 'SNIPER_BUY'
    | 'SELL_TRANCHE'
    | 'SNIPER_BUBBLE_EXIT'
    | 'TRIM_BUBBLE'
    | 'BLOCKED'
    | 'HOLD';
  recommendedTranche: number;
  recommendedPctOfTarget: number;
  recommendedToman: number;
  commandFa: string;
  rationaleFa: string;
  blockReasonFa?: string;
  // V32.0 Unified Signal Arbiter (0..100) + Hard Anti-Trap Veto + Silver GSR/NAV Arbitrage
  unifiedScore?: number;
  unifiedRank?: number;
  unifiedBreakdown?: UnifiedSignalScoreBreakdown;
  verdictBadgeFa?: string;
  antiTrapVetoed?: boolean;
  antiTrapReasonFa?: string | null;
  instNetFlowPct?: number;
  hawkesExcitationScore?: number;
  levyGoldLeadScore?: number;
  silverGsrRatio?: number | null;
  silverGsrZScore?: number | null;
  silverNavSwitchTarget?: string | null;
  silverNavSwitchSpreadPct?: number | null;
}

export interface V31MacroSnapshot {
  date: string;
  jDate: string;
  usdFreeToman: number;
  usdOfficialToman: number;
  dualFxSpreadPct: number;
  dualFxAlarmActive: boolean;
  usdAnnualizedMomPct: number;
  akhzaAnnualPct: number;
  spreadAkhzaMinusUsdPct: number;
  isInflationaryMacro: boolean;
  isMarginSettlementWindow: boolean;
  underlyingBasket2dRetPct: number;
  goldThermometer: number;
  goldNavBubblePct: number;
  macroRegime: 'INFLATIONARY_FX' | 'DEFENSIVE_AKHZA' | 'BALANCED';
  macroRegimeLabelFa: string;
  coreGoldAnchorPct: number;
  tacticalGoldPct: number;
  akhzaHubPct: number;
  tacticalSectorPct: number;
  leveragedSniperCapPct: number;
  drawdownBrakeStage: V30DrawdownBrakeStage;
  drawdownBrakeLabelFa: string;
  buySizeMultiplier: number;
  currentNavDrawdownPct: number;
  explanationFa: string;
}

export interface V31DaySignalEvaluation {
  blocked: boolean;
  blockReasonFa?: string;
  missingSeriesFa: string[];
  dateIdx: number;
  date: string;
  jDate: string;
  activeCheckboxes: V31Checkboxes;
  macro: V31MacroSnapshot;
  signals: V31SignalRecord[];
  entrySignals: V31SignalRecord[];
  exitSignals: V31SignalRecord[];
  sniperSignals: V31SignalRecord[];
}

export interface V31EvaluateOptions {
  vault?: VaultState;
  liveQuotes?: TsetmcTickerQuote[];
  explicitNavBySymbol?: Record<string, number>;
  drawdownBrakeState?: V30DrawdownBrakeState;
  totalEquityOverride?: number;
  /** Optional minimum order floor override (used by Live Brokerage Planner for sub-1B accounts) */
  minOrderFloorOverride?: number;
  thresholdScale?: number; // 0.9 | 1.0 | 1.1 for sensitivity10Pct
  adtvCappedClusters?: Set<V30ClusterId>;
  heldPositionsMap?: Record<
    string,
    {
      shares: number;
      tranchesBought: number;
      tranchesSold: number;
      avgCost: number;
      peakPrice: number;
      entryIdx?: number;
      lastBuyIdx: number;
      initialPeakShares?: number;
      exitTranche1Idx?: number;
      lastSellIdx?: number;
      partialBubbleExited?: boolean;
    }
  >;
  daysSinceLastSilverSwitch?: number;
}

/** V31.2 Balanced Minimum Order & Residual Liquidation Floor (100M Toman) */
export const V31_MIN_ORDER_FLOOR_TOMAN = 100_000_000;

const METALS_UNDERLYING_STOCKS = ['فملی', 'فولاد', 'فخوز', 'کگل', 'کچاد'];
const PETRO_UNDERLYING_STOCKS = [
  'شپنا',
  'شبندر',
  'نوری',
  'شپدیس',
  'زاگرس',
  'شاراک',
  'مارون',
];
const INDEX_HEAVY_STOCKS = [...METALS_UNDERLYING_STOCKS, ...PETRO_UNDERLYING_STOCKS];
const METALS_SECTOR_ETFS = new Set(['فلزفارابی', 'متال', 'آذرین', 'استیل']);
const PETRO_SECTOR_ETFS = new Set(['پتروآگاه', 'پتروداریوش', 'پالایش']);
const DEEP_SECTOR_ETF_LEADERS = V314_ELITE_SECTOR_ETFS;
const BULLION_GOLD_ETFS = new Set(['عیار', 'کهربا', 'گوهر']);
const SAFFRON_ETFS = new Set(['نهال', 'سافرون']);
const LEVERAGED_ETFS = new Set(['اهرم', 'شتاب', 'موج', 'توان', 'جهش', 'بیدار']);
const FIXED_INCOME_ETFS = new Set(['افران', 'یاقوت', 'کارا', 'کمند', 'فیروزا', 'همای']);

const BUCKET_LABELS_FA: Record<V31BucketId, string> = {
  CORE_GOLD_SHIELD: 'باکت ۱ — هسته طلای شمش (۶۰٪ هدف · ۴۵٪ کف سخت)',
  AKHZA_HUB: 'باکت ۲ — سپر نقد اخزا (۱۵٪ هدف · ۱۰٪ کف)',
  TACTICAL_ROTATION: 'باکت ۳ — لیدرهای منتخب بورس و زعفران (سقف ۲۵٪ / ۱۰٪)',
  LEVERAGED_SNIPER: 'باکت ۵ — اهرمی اختیاری (سقف ۵٪)',
};

const CLUSTER_LABELS_FA: Record<V30ClusterId, string> = {
  EXPORT_METALS: 'فلزات و معادن صادراتی',
  PETRO_REFINERY: 'پتروشیمی و پالایشی',
  GOLD_FUNDS: 'صندوق‌های طلای شمش‌محور',
  SILVER_ETF: 'صندوق‌های نقره و گواهی شمش نقره (GSR)',
  LEVERAGED_ETF: 'صندوق‌های اهرمی سهامی',
  SAFFRON_ETF: 'صندوق‌های کالایی زعفران',
  FIXED_INCOME_HUB: 'صندوق‌های درآمد ثابت (اخزا)',
};

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Seasonal Saffron Harvest Accumulation Window:
 * Strictly Jalali months 7–11 (مهر تا بهمن).
 */
export function isSaffronHarvestSeason(jMonth: number): boolean {
  return Number.isFinite(jMonth) && jMonth >= 7 && jMonth <= 11;
}

/**
 * Aggregates and deduplicates trade rows strictly by unique `(date, symbol, side)`
 * so zero duplicate same-day orders can ever appear in execution logs or CSV exports.
 */
export function deduplicateDailyTrades(trades: TradeRecord[]): TradeRecord[] {
  const map = new Map<string, TradeRecord>();
  const orderedKeys: string[] = [];

  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    const key = `${t.date}|${t.symbol}|${t.side}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...t });
      orderedKeys.push(key);
    } else {
      const totalShares = prev.shares + t.shares;
      const totalGross = prev.grossAmount + t.grossAmount;
      const weightedPx = totalShares > 0 ? totalGross / totalShares : prev.price;
      const totalFee = prev.feeAndSlippage + t.feeAndSlippage;
      const totalPnl = (prev.realizedPnl ?? 0) + (t.realizedPnl ?? 0);
      const mergedReason = prev.reason.includes(t.reason)
        ? prev.reason
        : `${prev.reason} + ${t.reason}`;
      map.set(key, {
        ...prev,
        shares: totalShares,
        price: Number(weightedPx.toFixed(2)),
        grossAmount: totalGross,
        feeAndSlippage: totalFee,
        realizedPnl: totalPnl,
        tranche: Math.max(prev.tranche ?? 1, t.tranche ?? 1),
        slippageBps: Math.max(prev.slippageBps ?? 0, t.slippageBps ?? 0),
        latencyDays: Math.max(prev.latencyDays ?? 1, t.latencyDays ?? 1),
        reason: mergedReason,
      });
    }
  }

  return orderedKeys.map((k, idx) => ({
    ...map.get(k)!,
    id: `v31-${idx + 1}`,
  }));
}

/**
 * Exports backtest trades to a formula-safe UTF-8 CSV with strictly unique `(date, symbol, side)` rows.
 */
export function exportBacktestTradesToSafeCsv(trades: TradeRecord[]): string {
  const deduped = deduplicateDailyTrades(trades);
  const headers = ['date', 'jDate', 'symbol', 'side', 'shares', 'price', 'value', 'reason'];
  const rows = deduped.map((t) =>
    [
      sanitizeCsvCell(t.date),
      sanitizeCsvCell(t.jDate),
      sanitizeCsvCell(t.symbol),
      sanitizeCsvCell(t.side),
      sanitizeCsvCell(Math.round(t.shares)),
      sanitizeCsvCell(Math.round(t.price)),
      sanitizeCsvCell(Math.round(t.shares * t.price)),
      sanitizeCsvCell(t.reason),
    ].join(',')
  );
  return '\uFEFF' + [headers.join(','), ...rows].join('\n');
}

export function classifyV31Bucket(symbol: string, cluster: V30ClusterId): V31BucketId {
  if (FIXED_INCOME_ETFS.has(symbol) || cluster === 'FIXED_INCOME_HUB') return 'AKHZA_HUB';
  if (LEVERAGED_ETFS.has(symbol) || cluster === 'LEVERAGED_ETF') return 'LEVERAGED_SNIPER';
  if (BULLION_GOLD_ETFS.has(symbol) || cluster === 'GOLD_FUNDS') return 'CORE_GOLD_SHIELD';
  return 'TACTICAL_ROTATION';
}

/**
 * Quarterly Iranian brokerage margin-settlement calendar alarm:
 * Last 6 trading days of Mordad (5), Aban (8), Bahman (11), and Esfand (12).
 * Uses strictly causal Jalali date day-of-month (day >= 22 in 31-day/30-day/29-day months).
 */
export function isQuarterlyMarginSettlementWindow(jDate: string): boolean {
  const parts = jDate.split(/[-/]/);
  if (parts.length < 3) return false;
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(month) || !Number.isFinite(day)) return false;
  // Iranian brokerage quarterly margin-settlement window: end of Khordad(3), Shahrivar(6), Azar(9), Esfand(12)
  if (month === 3 || month === 6 || month === 9 || month === 12) {
    return day >= 20;
  }
  return false;
}

/**
 * 4-Fingerprint Queue Lock & EOD Pump Trap Detector (strictly causal on bar t & 20D avgVol):
 * 1) Flat limit candle (range <= 0.3% at daily cap |ret| >= 2.5%)
 * 2) Last vs Final gap >= 2.0%
 * 3) Volume collapse < 25% of 20D average at limit move
 * 4) Extreme OWN buyer/seller headcount asymmetry (>= 5.5x or <= 0.18x at limit)
 * Plus EOD Pump Trap (close >= final * 1.025).
 */
export function detectV31QueueFingerprint(
  bar: SanitizedBar,
  avgVolOrPrevPrice: number,
  maybeAvgVol20?: number
): { status: V31QueueStatus; eodPumpTrap: boolean; labelFa: string } {
  const avgVol20 = maybeAvgVol20 !== undefined ? maybeAvgVol20 : avgVolOrPrevPrice;
  const dailyRet =
    maybeAvgVol20 !== undefined && avgVolOrPrevPrice > 0
      ? (bar.close - avgVolOrPrevPrice) / avgVolOrPrevPrice
      : bar.netReturn ?? 0;

  const rangeRatio = bar.low > 0 ? (bar.high - bar.low) / bar.low : 1;
  const lastVsFinal = bar.final > 0 ? (bar.close - bar.final) / bar.final : 0;
  const eodPumpTrap = lastVsFinal >= 0.025;
  const volCollapse = avgVol20 > 0 && bar.volume > 0 && bar.volume < avgVol20 * 0.25;

  const buyCnt = Math.max(0, bar.retailBuyCount || 0);
  const sellCnt = Math.max(0, bar.retailSellCount || 0);
  const headcountRatio =
    buyCnt > 0 && sellCnt > 0 ? sellCnt / buyCnt : buyCnt > 0 ? 0.1 : sellCnt > 0 ? 10 : 1;
  const extremeBuyAsymmetry =
    dailyRet >= 0.024 && (headcountRatio >= 5.5 || (buyCnt > 0 && sellCnt === 0));
  const extremeSellAsymmetry =
    dailyRet <= -0.024 && (headcountRatio <= 0.18 || (sellCnt > 0 && buyCnt === 0));

  const flatUp = dailyRet >= 0.026 && rangeRatio <= 0.003;
  const flatDown = dailyRet <= -0.025 && rangeRatio <= 0.003;

  const upSignals =
    (flatUp ? 2 : 0) +
    (lastVsFinal >= 0.02 && dailyRet >= 0.02 ? 1 : 0) +
    (volCollapse && dailyRet >= 0.025 ? 1 : 0) +
    (extremeBuyAsymmetry ? 1 : 0);

  const downSignals =
    (flatDown ? 2 : 0) +
    (lastVsFinal <= -0.02 && dailyRet <= -0.02 ? 1 : 0) +
    (volCollapse && dailyRet <= -0.024 ? 1 : 0) +
    (extremeSellAsymmetry ? 1 : 0);

  if (bar.isLockedQueue && dailyRet >= 0) {
    return { status: 'LIMIT_UP_LOCK', eodPumpTrap, labelFa: 'قفل صف خرید (لغو ورود T+1)' };
  }
  if (bar.isLockedQueue && dailyRet < 0) {
    return { status: 'LIMIT_DOWN_LOCK', eodPumpTrap, labelFa: 'قفل صف فروش (تعویق فروش تا ۵ روز)' };
  }
  if (upSignals >= 2) {
    return { status: 'LIMIT_UP_LOCK', eodPumpTrap, labelFa: 'قفل صف خرید (۴ ردپای قیمت+OWN)' };
  }
  if (downSignals >= 2) {
    return { status: 'LIMIT_DOWN_LOCK', eodPumpTrap, labelFa: 'قفل صف فروش (۴ ردپای قیمت+OWN)' };
  }
  if (eodPumpTrap) {
    return { status: 'EOD_PUMP_TRAP', eodPumpTrap: true, labelFa: 'تله پامپ آخر وقت (تاخیر T+2)' };
  }
  return { status: 'NORMAL', eodPumpTrap: false, labelFa: 'صف عادی و قابل معامله' };
}

export interface V31ThermometerBarInput {
  date?: string;
  adjFinal: number;
  close?: number;
  volume: number;
  value?: number;
  usdFx?: number;
  retailBuyVol?: number;
  retailSellVol?: number;
  instBuyVol?: number;
  instSellVol?: number;
  retailBuyCount?: number;
  retailSellCount?: number;
}

export interface V31ThermometerOwnInput {
  retailBuyVol?: number;
  retailSellVol?: number;
  instBuyVol?: number;
  instSellVol?: number;
  retailBuyCount?: number;
  retailSellCount?: number;
}

export interface V31ThermometerResult {
  thermometer: number; // 0..100
  isWarmup: boolean;
  validHistoryCount: number;
  pUsd: number;
  pUsdSma: number;
  pUsdRatioToSma: number;
  dailyVol60: number;
  pUsdPercentile250: number; // 0..100 (45% weight)
  devScore: number; // 0..100 (35% weight)
  ownHeatScore: number; // 0..100 (20% weight)
  logVolZ60: number;
  iofi5D: number; // -1..+1
  rawBpr3D: number; // Laplace-smoothed [0.2, 5.0]
  logBpr3D: number; // display/telemetry only
  sellerExhaustion: boolean;
  hasValidOwn: boolean;
}

/**
 * V31.3 Standalone Strictly Causal Thermometer (`0..100`):
 * - Single forward pass over `0..dateIdx` with ZERO `.slice()` allocations and ZERO look-ahead.
 * - Consistent currency units: `pUsd = adjFinal / usdFx`.
 * - Exact formula:
 *   `45% * pUsdPercentile250`
 *   `+ 35% * devScore` where `devScore = clamp(50 + 50 * Math.tanh(((pUsd / pUsdSma) - 1) / Math.max(dailyVol60 * Math.sqrt(20), 0.05) / 1.8), 0, 100)`
 *     (`sma90` for Gold/Saffron, `0.5 * sma60 + 0.5 * sma90` for other clusters)
 *   `+ 20% * directional ownHeatScore` where
 *     `ownHeatScore = clamp(50 + clamp(logVolZ60 * (pUsdRatioToSma >= 1 ? 1 : -1) * 14, -25, 25) + clamp(iofi5D * 20, -20, 20) + (sellerExhaustion ? -10 : 0), 0, 100)`.
 */
export function computeV31Thermometer(
  bars: readonly V31ThermometerBarInput[],
  ownBars: readonly (V31ThermometerOwnInput | null | undefined)[] | null | undefined,
  dateIdx: number,
  cluster: V30ClusterId | string,
  minHistory = 60,
  usdFxSeries?: ArrayLike<number>
): V31ThermometerResult {
  const safeEnd = Math.min(Math.max(0, Math.floor(dateIdx)), Math.max(0, bars.length - 1));
  if (bars.length === 0 || dateIdx < 0) {
    return {
      thermometer: 50,
      isWarmup: true,
      validHistoryCount: 0,
      pUsd: 0,
      pUsdSma: 0,
      pUsdRatioToSma: 1,
      dailyVol60: 0,
      pUsdPercentile250: 50,
      devScore: 50,
      ownHeatScore: 50,
      logVolZ60: 0,
      iofi5D: 0,
      rawBpr3D: 1.0,
      logBpr3D: 0,
      sellerExhaustion: false,
      hasValidOwn: false,
    };
  }

  const maxLen = safeEnd + 1;
  const pUsdRing = new Float64Array(maxLen);
  const pUsdRetRing = new Float64Array(maxLen);
  const pxRing = new Float64Array(maxLen);
  const logVolRing = new Float64Array(maxLen);
  const ownNetRing = new Float64Array(maxLen);
  const sellPerCapRing = new Float64Array(maxLen);
  const buyValRing = new Float64Array(maxLen);
  const buyCntRing = new Float64Array(maxLen);
  const sellValRing = new Float64Array(maxLen);
  const sellCntRing = new Float64Array(maxLen);

  let validCount = 0;
  let lastUsdFx = 1;
  let lastValidOwnToday = false;
  let lastInstNetBuy = 0;

  for (let i = 0; i <= safeEnd; i++) {
    const b = bars[i];
    if (!b || !Number.isFinite(b.adjFinal) || b.adjFinal <= 0) continue;

    let fx =
      usdFxSeries && usdFxSeries[i] > 0
        ? usdFxSeries[i]
        : b.usdFx && b.usdFx > 0
          ? b.usdFx
          : 0;
    if (fx <= 0 && b.date) {
      const m = interpolateRealMacro(b.date, isoDateToJalali(b.date));
      fx = m.usdFreeRate && m.usdFreeRate > 0 ? m.usdFreeRate : m.usdFxRate;
    }
    if (fx > 0) lastUsdFx = fx;
    const effFx = lastUsdFx > 0 ? lastUsdFx : 1;

    const pUsd = b.adjFinal / effFx;
    const idx = validCount;
    validCount++;

    pxRing[idx] = b.adjFinal;
    pUsdRing[idx] = pUsd;
    pUsdRetRing[idx] =
      idx > 0 && pUsdRing[idx - 1] > 0
        ? clamp((pUsd - pUsdRing[idx - 1]) / pUsdRing[idx - 1], -0.35, 0.35)
        : 0;
    const vol = Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;
    logVolRing[idx] = Math.log(1 + vol);

    const own = ownBars?.[i] ?? b;
    const rBuyVol = Math.max(0, own?.retailBuyVol ?? 0);
    const rSellVol = Math.max(0, own?.retailSellVol ?? 0);
    const iBuyVol = Math.max(0, own?.instBuyVol ?? 0);
    const iSellVol = Math.max(0, own?.instSellVol ?? 0);
    const rBuyCnt = Math.max(0, own?.retailBuyCount ?? 0);
    const rSellCnt = Math.max(0, own?.retailSellCount ?? 0);

    const totBuyVol = rBuyVol + iBuyVol;
    const totSellVol = rSellVol + iSellVol;
    const validOwn = totBuyVol > 0 && totSellVol > 0 && (rBuyCnt > 0 || rSellCnt > 0);
    lastValidOwnToday = validOwn;
    lastInstNetBuy = iBuyVol - iSellVol;

    const totOwnFlow = Math.max(1, totBuyVol + totSellVol);
    ownNetRing[idx] = validOwn ? (rBuyVol - rSellVol) / (totOwnFlow * 0.5) : 0;

    buyValRing[idx] = rBuyVol * b.adjFinal;
    buyCntRing[idx] = rBuyCnt;
    sellValRing[idx] = rSellVol * b.adjFinal;
    sellCntRing[idx] = rSellCnt;
    sellPerCapRing[idx] = rSellCnt > 0 ? (rSellVol * b.adjFinal) / rSellCnt : 0;
  }

  if (validCount === 0) {
    return {
      thermometer: 50,
      isWarmup: true,
      validHistoryCount: 0,
      pUsd: 0,
      pUsdSma: 0,
      pUsdRatioToSma: 1,
      dailyVol60: 0,
      pUsdPercentile250: 50,
      devScore: 50,
      ownHeatScore: 50,
      logVolZ60: 0,
      iofi5D: 0,
      rawBpr3D: 1.0,
      logBpr3D: 0,
      sellerExhaustion: false,
      hasValidOwn: false,
    };
  }

  const last = validCount - 1;
  const pUsd = pUsdRing[last];

  // 250-day empirical percentile rank (mid-rank so constant series = 50.0)
  const w250Start = Math.max(0, last - 249);
  const w250Len = last - w250Start + 1;
  let lessCnt = 0;
  let eqCnt = 0;
  for (let k = w250Start; k <= last; k++) {
    if (pUsdRing[k] < pUsd) lessCnt++;
    else if (pUsdRing[k] === pUsd) eqCnt++;
  }
  const pUsdPercentile250 = clamp(((lessCnt + 0.5 * eqCnt) / w250Len) * 100, 0, 100);

  // Cluster-aware pUsdSma: sma90 for Gold/Saffron, 0.5 * sma60 + 0.5 * sma90 for all others
  const w60Start = Math.max(0, last - 59);
  const w60Len = last - w60Start + 1;
  let sum60 = 0;
  for (let k = w60Start; k <= last; k++) sum60 += pUsdRing[k];
  const sma60 = sum60 / w60Len;

  const w90Start = Math.max(0, last - 89);
  const w90Len = last - w90Start + 1;
  let sum90 = 0;
  for (let k = w90Start; k <= last; k++) sum90 += pUsdRing[k];
  const sma90 = sum90 / w90Len;

  const isGoldOrSaffron = cluster === 'GOLD_FUNDS' || cluster === 'SAFFRON_ETF';
  const pUsdSma = isGoldOrSaffron ? sma90 : 0.5 * sma60 + 0.5 * sma90;
  const pUsdRatioToSma = pUsdSma > 0 ? pUsd / pUsdSma : 1;

  // 60-day daily return volatility of pUsd
  const retStart = Math.max(1, last - 59);
  const retLen = Math.max(0, last - retStart + 1);
  let dailyVol60 = 0;
  if (retLen >= 2) {
    let sumR = 0;
    for (let k = retStart; k <= last; k++) sumR += pUsdRetRing[k];
    const meanR = sumR / retLen;
    let varR = 0;
    for (let k = retStart; k <= last; k++) {
      const dr = pUsdRetRing[k] - meanR;
      varR += dr * dr;
    }
    dailyVol60 = Math.sqrt(varR / Math.max(1, retLen - 1));
  }

  const volScale = Math.max(dailyVol60 * Math.sqrt(20), 0.05);
  const devScore = clamp(
    50 + 50 * Math.tanh((pUsdRatioToSma - 1) / volScale / 1.8),
    0,
    100
  );

  // 60D Log-Volume Z-Score
  let sumLv = 0;
  for (let k = w60Start; k <= last; k++) sumLv += logVolRing[k];
  const meanLv = sumLv / w60Len;
  let varLv = 0;
  for (let k = w60Start; k <= last; k++) {
    const dl = logVolRing[k] - meanLv;
    varLv += dl * dl;
  }
  const stdLv = Math.sqrt(varLv / Math.max(1, w60Len - 1));
  const logVolZ60 = stdLv > 1e-6 ? clamp((logVolRing[last] - meanLv) / stdLv, -3.5, 3.5) : 0;

  // 5-day IOFI average (-1..+1)
  const f5Start = Math.max(0, last - 4);
  let sumIofi5 = 0;
  for (let k = f5Start; k <= last; k++) sumIofi5 += ownNetRing[k];
  const iofi5D = lastValidOwnToday ? clamp(sumIofi5 / (last - f5Start + 1), -1, 1) : 0;

  // 3-day Laplace-smoothed rawBpr3D ([0.2, 5.0])
  const b3Start = Math.max(0, last - 2);
  let sumBv3 = 0;
  let sumBc3 = 0;
  let sumSv3 = 0;
  let sumSc3 = 0;
  for (let k = b3Start; k <= last; k++) {
    sumBv3 += buyValRing[k];
    sumBc3 += buyCntRing[k];
    sumSv3 += sellValRing[k];
    sumSc3 += sellCntRing[k];
  }
  const laplaceBpr = computeLaplaceBpr3D(sumBv3, sumBc3, sumSv3, sumSc3, 3);

  // Seller Exhaustion detection
  const i15 = Math.max(0, last - 15);
  const r15Pct = pxRing[i15] > 0 ? ((pxRing[last] - pxRing[i15]) / pxRing[i15]) * 100 : 0;
  let avgSellPerCap10 = sellPerCapRing[last];
  if (last >= 5) {
    const spStart = Math.max(0, last - 10);
    let spSum = 0;
    for (let k = spStart; k < last; k++) spSum += sellPerCapRing[k];
    avgSellPerCap10 = spSum / Math.max(1, last - spStart);
  }
  const sellerExhaustion =
    lastValidOwnToday &&
    logVolZ60 < -0.4 &&
    r15Pct <= -4.0 &&
    sellPerCapRing[last] < avgSellPerCap10 * 0.92 &&
    lastInstNetBuy > 0;

  const dirSign = pUsdRatioToSma >= 1 ? 1 : -1;
  const ownHeatScore = clamp(
    50 +
      clamp(logVolZ60 * dirSign * 14, -25, 25) +
      clamp(iofi5D * 20, -20, 20) +
      (sellerExhaustion ? -10 : 0),
    0,
    100
  );

  const isWarmup = validCount < Math.max(1, minHistory);
  const rawThermo = 0.45 * pUsdPercentile250 + 0.35 * devScore + 0.2 * ownHeatScore;
  const thermometer = isWarmup ? 50 : Number(clamp(rawThermo, 0, 100).toFixed(1));

  return {
    thermometer,
    isWarmup,
    validHistoryCount: validCount,
    pUsd,
    pUsdSma,
    pUsdRatioToSma,
    dailyVol60,
    pUsdPercentile250: Number(pUsdPercentile250.toFixed(2)),
    devScore: Number(devScore.toFixed(2)),
    ownHeatScore: Number(ownHeatScore.toFixed(2)),
    logVolZ60: Number(logVolZ60.toFixed(3)),
    iofi5D: Number(iofi5D.toFixed(4)),
    rawBpr3D: laplaceBpr.rawBpr3D,
    logBpr3D: laplaceBpr.logBpr3D,
    sellerExhaustion,
    hasValidOwn: lastValidOwnToday,
  };
}

export interface V31DrawdownBrakeState extends V30DrawdownBrakeState {
  /** Ring of last 20 Time-Weighted NAV values for exact NAV SMA-20 stepped recovery */
  navHistory20: number[];
  navSma20: number;
  consecutiveAboveSma20: number;
  /** Yesterday's end-of-day equity saved AFTER yesterday's Safe Skim pension payout */
  prevEndOfDayEquity: number;
  enteredStage2: boolean;
}

export interface V31DrawdownBrakeInput {
  /** Today's end-of-day total portfolio equity AFTER any Safe Skim pension paid today */
  currentEquity: number;
  /** Safe Skim pension withdrawn today (added back to numerator so TWR is 100% immune to pension payouts) */
  pensionPaidToday?: number;
  /** Optional explicit yesterday post-pension equity; defaults to prevState.prevEndOfDayEquity */
  prevEndOfDayEquity?: number;
  goldThermometer?: number;
  goldNavBubblePct?: number;
}

export interface V31DrawdownWaterfallDirectives {
  exitLeveragedPct: number; // 100
  trimSectorAndStocksPct: number; // 30
  trimTacticalGoldPct: number; // 30 ONLY IF goldThermometer >= 35 || goldNavBubblePct >= 3.0, else 0
  respectCoreGoldFloorPct: number; // 25
}

export interface V31DrawdownBrakeStepResult {
  state: V31DrawdownBrakeState;
  triggerStage2Waterfall: boolean;
  dailyTwrReturn: number;
  waterfallDirectives: V31DrawdownWaterfallDirectives | null;
}

export function createV31DrawdownBrakeState(initialEquity = 0): V31DrawdownBrakeState {
  return {
    stage: 'NORMAL',
    buySizeMultiplier: 1.0,
    navIndex: 1.0,
    peakNavIndex: 1.0,
    troughNavIndex: 1.0,
    navEma5: 1.0,
    navEma15: 1.0,
    currentNavDdPct: 0,
    consecutiveAboveEma15: 0,
    sessionsSinceStage2Trim: 0,
    stage2FiredForCurrentDip: false,
    stage1Triggers: 0,
    stage2Triggers: 0,
    navHistory20: [1.0],
    navSma20: 1.0,
    consecutiveAboveSma20: 0,
    prevEndOfDayEquity: initialEquity > 0 ? initialEquity : 0,
    enteredStage2: false,
  };
}

/**
 * V31.3 2-Stage Inflation-Safe Smart Drawdown Brake (`stepDrawdownBrake`):
 * - Time-Weighted NAV (`TWR`) strictly immune to `Safe Skim` pension payouts
 *   (`prevEndOfDayEquity` is always saved AFTER yesterday's pension).
 * - Stage 1 (`DD <= -12%`): Freeze buys (`buySizeMultiplier = 0.0`).
 * - Stage 2 (`DD <= -16%`): Fire T+1 protective waterfall ONCE per episode
 *   (exit 100% Leveraged, trim 30% Sector/Stocks, trim 30% Tactical Gold ONLY IF
 *   `goldThermometer >= 35 || goldNavBubblePct >= 3.0` while respecting the 25% Core Gold floor).
 * - Stepped Recovery:
 *   - `0% -> 50%` at `DD >= -8%` (Stage 1) / `DD >= -10%` (Stage 2) OR `5` consecutive days above `NAV SMA-20`.
 *   - `50% -> 100%` at `DD >= -4%` OR `10` consecutive days above `NAV SMA-20`.
 */
export function stepDrawdownBrake(
  prevState: V31DrawdownBrakeState,
  input: V31DrawdownBrakeInput
): V31DrawdownBrakeStepResult {
  const pensionToday = Math.max(0, Number.isFinite(input.pensionPaidToday ?? 0) ? (input.pensionPaidToday ?? 0) : 0);
  const currentEq = Number.isFinite(input.currentEquity) && input.currentEquity > 0 ? input.currentEquity : 0;
  const basePrevEq =
    input.prevEndOfDayEquity && input.prevEndOfDayEquity > 0
      ? input.prevEndOfDayEquity
      : prevState.prevEndOfDayEquity > 0
        ? prevState.prevEndOfDayEquity
        : currentEq + pensionToday;

  const dailyTwrReturn =
    basePrevEq > 0 && currentEq + pensionToday > 0
      ? clamp((currentEq + pensionToday) / basePrevEq - 1, -0.35, 0.35)
      : 0;

  const navIndex = Math.max(0.05, prevState.navIndex * (1 + dailyTwrReturn));
  const peakNavIndex = Math.max(prevState.peakNavIndex, navIndex);
  const currentNavDdPct = peakNavIndex > 0 ? ((navIndex - peakNavIndex) / peakNavIndex) * 100 : 0;

  // Rolling 20-day NAV SMA (pure copy without mutating prevState)
  const prevHist = Array.isArray(prevState.navHistory20) ? prevState.navHistory20 : [prevState.navIndex];
  const startHist = Math.max(0, prevHist.length - 19);
  const navHistory20: number[] = [];
  let sum20 = 0;
  for (let k = startHist; k < prevHist.length; k++) {
    navHistory20.push(prevHist[k]);
    sum20 += prevHist[k];
  }
  navHistory20.push(navIndex);
  sum20 += navIndex;
  const navSma20 = sum20 / navHistory20.length;

  const alpha5 = 2 / (5 + 1);
  const alpha15 = 2 / (15 + 1);
  const navEma5 = alpha5 * navIndex + (1 - alpha5) * prevState.navEma5;
  const navEma15 = alpha15 * navIndex + (1 - alpha15) * prevState.navEma15;

  const consecutiveAboveSma20 = navIndex > navSma20 ? prevState.consecutiveAboveSma20 + 1 : 0;
  const consecutiveAboveEma15 = navIndex > navEma15 ? prevState.consecutiveAboveEma15 + 1 : 0;

  let stage: V30DrawdownBrakeStage = prevState.stage;
  let buySizeMultiplier = prevState.buySizeMultiplier;
  let troughNavIndex = prevState.troughNavIndex;
  let sessionsSinceStage2Trim = prevState.sessionsSinceStage2Trim;
  let stage2FiredForCurrentDip = prevState.stage2FiredForCurrentDip;
  let enteredStage2 = prevState.enteredStage2;
  let stage1Triggers = prevState.stage1Triggers;
  let stage2Triggers = prevState.stage2Triggers;
  let triggerStage2Waterfall = false;
  let waterfallDirectives: V31DrawdownWaterfallDirectives | null = null;

  if (stage === 'STAGE_2_PROTECTIVE') {
    sessionsSinceStage2Trim++;
    troughNavIndex = Math.min(troughNavIndex, navIndex);
  }

  // Downside Triggers
  if (currentNavDdPct <= -16.0 && !stage2FiredForCurrentDip) {
    stage = 'STAGE_2_PROTECTIVE';
    buySizeMultiplier = 0.0;
    stage2FiredForCurrentDip = true;
    enteredStage2 = true;
    sessionsSinceStage2Trim = 0;
    troughNavIndex = navIndex;
    stage2Triggers++;
    triggerStage2Waterfall = true;

    const gThermo = input.goldThermometer ?? 50;
    const gBubble = input.goldNavBubblePct ?? 0;
    const allowTacticalGoldTrim = gThermo >= 35 || gBubble >= 3.0;
    waterfallDirectives = {
      exitLeveragedPct: 100,
      trimSectorAndStocksPct: 30,
      trimTacticalGoldPct: allowTacticalGoldTrim ? 30 : 0,
      respectCoreGoldFloorPct: 25,
    };
  } else if (currentNavDdPct <= -12.0 && (stage === 'NORMAL' || stage === 'STAGE_1_RECOVERY')) {
    stage = 'STAGE_1_FREEZE';
    buySizeMultiplier = 0.0;
    stage1Triggers++;
  }

  // Stepped Recovery (Anti-Cash-Trap):
  // 0% -> 50% at DD >= -8% (Stage 1) / DD >= -10% (Stage 2) OR 5 days above NAV SMA-20
  // 50% -> 100% at DD >= -4% OR 10 days above NAV SMA-20
  if (!triggerStage2Waterfall) {
    if (stage === 'STAGE_1_FREEZE') {
      if (currentNavDdPct >= -8.0 || consecutiveAboveSma20 >= 5) {
        stage = 'STAGE_1_RECOVERY';
        buySizeMultiplier = 0.5;
      }
    } else if (stage === 'STAGE_2_PROTECTIVE') {
      if (currentNavDdPct >= -10.0 || consecutiveAboveSma20 >= 5) {
        stage = 'STAGE_1_RECOVERY';
        buySizeMultiplier = 0.5;
      }
    } else if (stage === 'STAGE_1_RECOVERY') {
      if (currentNavDdPct >= -4.0 || consecutiveAboveSma20 >= 10) {
        stage = 'NORMAL';
        buySizeMultiplier = 1.0;
        stage2FiredForCurrentDip = false;
        enteredStage2 = false;
        sessionsSinceStage2Trim = 0;
        troughNavIndex = navIndex;
      }
    }
  }

  // Reset dip flag cleanly if portfolio makes a fresh TWR high
  if (navIndex >= peakNavIndex * 0.999) {
    stage2FiredForCurrentDip = false;
    enteredStage2 = false;
  }

  return {
    state: {
      stage,
      buySizeMultiplier,
      navIndex,
      peakNavIndex,
      troughNavIndex,
      navEma5,
      navEma15,
      currentNavDdPct: Number(currentNavDdPct.toFixed(2)),
      consecutiveAboveEma15,
      sessionsSinceStage2Trim,
      stage2FiredForCurrentDip,
      stage1Triggers,
      stage2Triggers,
      navHistory20,
      navSma20,
      consecutiveAboveSma20,
      prevEndOfDayEquity: currentEq, // Saved strictly AFTER today's pension payout
      enteredStage2,
    },
    triggerStage2Waterfall,
    dailyTwrReturn,
    waterfallDirectives,
  };
}

interface V31SymbolPrecomputed {
  symbol: string;
  nameFa: string;
  cluster: V30ClusterId;
  bucket: V31BucketId;
  category: AssetCategory;
  industry: IndustryGroup;
  isIndividualStock: boolean;
  price: Float64Array; // aligned to ctx.calendar length (0 if not yet listed)
  thermometer: Float64Array;
  hasValidOwn: Uint8Array;
  bpr3d: Float64Array;
  logBpr3d: Float64Array;
  iofi5dPct: Float64Array;
  logVolZ60: Float64Array;
  navDiscountPct: Float64Array;
  navSourceCode: Uint8Array; // 0 = INTRINSIC_GOLD, 1 = SYNTHETIC_BASKET, 2 = LIVE_NAV
  ema8: Float64Array;
  ema10: Float64Array;
  ema20: Float64Array;
  isLaggingGoldSma90: Uint8Array;
  adtv20Toman: Float64Array;
  ret1dPct: Float64Array;
  ret15dPct: Float64Array;
  sellerExhaustion: Uint8Array;
  queueCode: Uint8Array; // 0 = NORMAL, 1 = LIMIT_UP, 2 = LIMIT_DOWN, 3 = EOD_PUMP
  eodPumpTrap: Uint8Array;
  majmaCode: Uint8Array; // 0 = CLEAR, 1 = PRE_MAJMA, 2 = POST_MAJMA
  majmaReasonByDate: Map<string, string>;
  // V32.0 Causal Unified Arbiter & Silver Microstructure Precomputed Series
  instNetFlowPct: Float64Array;
  hawkesExcitation: Float64Array;
  gsrRatio: Float64Array;
  gsrZScore: Float64Array;
  levyGoldLeadScore: Float64Array;
}

interface V31PrecomputedCache {
  n: number;
  symbols: string[];
  preferredGoldSym: string;
  bullionIndexSeries: Float64Array;
  goldBenchSeries: Float64Array;
  usdFreeSeries: Float64Array;
  usdOfficialSeries: Float64Array;
  dualFxSpreadPct: Float64Array;
  usdAnnualizedMomDec: Float64Array;
  akhzaAnnualDec: Float64Array;
  akhzaDailyYield: Float64Array;
  cpiSeries: Float64Array;
  underlyingBasket2dRetPct: Float64Array;
  marketBench1dRetPct: Float64Array;
  clusterBreadthBelow40Pct: Record<V30ClusterId, Float64Array>;
  bySymbol: Record<string, V31SymbolPrecomputed>;
}

const V31_CACHE_MAP = new WeakMap<PrecomputedMarket, V31PrecomputedCache>();

function buildBasketDailyReturnSeries(
  ctx: PrecomputedMarket,
  constituents: string[]
): Float64Array {
  const n = ctx.calendar.length;
  const ret = new Float64Array(n);
  const loaded = constituents.filter((s) => (ctx.datasets[s]?.length ?? 0) > 0);
  if (loaded.length === 0) return ret;

  const prevPx: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const d = ctx.calendar[i].date;
    let sum = 0;
    let cnt = 0;
    for (let k = 0; k < loaded.length; k++) {
      const sym = loaded[k];
      const bar = ctx.barsBySymbolDate[sym]?.get(d);
      const px = bar?.adjFinal ?? 0;
      if (px > 0) {
        const p = prevPx[sym];
        if (p && p > 0) {
          const r = (px - p) / p;
          if (Math.abs(r) < 0.22) {
            sum += r;
            cnt++;
          }
        }
        prevPx[sym] = px;
      }
    }
    ret[i] = cnt > 0 ? sum / cnt : 0;
  }
  return ret;
}

function getOrBuildV31Cache(ctx: PrecomputedMarket): V31PrecomputedCache {
  const existing = V31_CACHE_MAP.get(ctx);
  if (existing && existing.n === ctx.calendar.length) return existing;

  const n = ctx.calendar.length;
  const getMacro = (date: string, jDate: string): MacroBar =>
    ctx.macroByDate.get(date) ?? interpolateRealMacro(date, jDate);

  const usdFreeSeries = new Float64Array(n);
  const usdOfficialSeries = new Float64Array(n);
  const dualFxSpreadPct = new Float64Array(n);
  const usdAnnualizedMomDec = new Float64Array(n);
  const akhzaAnnualDec = new Float64Array(n);
  const akhzaDailyYield = new Float64Array(n);
  const cpiSeries = new Float64Array(n);

  let lastUsdFree = 28_000;
  let lastUsdOfficial = 25_000;
  let lastAkhza = 0.34;
  let lastCpi = 100;

  const usdFreeArrNum: number[] = new Array(n);

  for (let i = 0; i < n; i++) {
    const day = ctx.calendar[i];
    const m = getMacro(day.date, day.jDate);
    if (m.usdFxRate > 0) lastUsdOfficial = m.usdFxRate;
    const freeCand = m.usdFreeRate && m.usdFreeRate > 0 ? m.usdFreeRate : lastUsdOfficial * 1.25;
    if (freeCand > 0) lastUsdFree = freeCand;
    if (m.akhzaAnnualRate > 0) lastAkhza = m.akhzaAnnualRate;
    if (m.cpiIndex > 0) lastCpi = m.cpiIndex;

    usdFreeSeries[i] = lastUsdFree;
    usdFreeArrNum[i] = lastUsdFree;
    usdOfficialSeries[i] = lastUsdOfficial;
    dualFxSpreadPct[i] =
      lastUsdOfficial > 0 ? ((lastUsdFree - lastUsdOfficial) / lastUsdOfficial) * 100 : 0;
    akhzaAnnualDec[i] = lastAkhza;
    akhzaDailyYield[i] = Math.pow(1 + lastAkhza, 1 / 250) - 1;
    cpiSeries[i] = lastCpi;
  }

  for (let i = 0; i < n; i++) {
    usdAnnualizedMomDec[i] = computeUsdAnnualizedMomentumDecimal(usdFreeArrNum, i);
  }

  // Build Bullion Gold Low-Bubble Index & Strict Real Gold Benchmark Series (BUG FIX 2)
  // Wire directly to real uploaded adjFinal of عیار, کهربا, لوتوس, طلا (preferring bullion-backed عیار + کهربا),
  // using causal chain-linked daily return ratios so late-listing ETFs never distort the benchmark and
  // goldCagrPct / gold100FinalEquity / Passive 66/34 NEVER collapse to 0%.
  const bullion = buildLowBubbleBullionGoldIndex(ctx);
  const goldSym = ctx.goldBenchmarkSymbol ?? '';
  const bullionCandidatesAll = ['عیار', 'کهربا', 'گوهر'].filter(
    (s) => (ctx.datasets[s]?.length ?? 0) > 0
  );
  const fallbackGoldAll = Array.from(
    new Set([
      ...bullionCandidatesAll,
      ...['لوتوس', 'طلا', 'مثقال', 'زرفام', 'جواهر', 'ناب', 'نفیس', 'آلتون'].filter(
        (s) => (ctx.datasets[s]?.length ?? 0) > 0
      ),
      ...ctx.loadedGoldEtfs.filter((s) => (ctx.datasets[s]?.length ?? 0) > 0),
    ])
  );

  // Choose preferredGoldSym: prefer earliest-covering bullion ETF (عیار / کهربا) so startIdx has real price coverage
  const pickEarliestSym = (list: string[]): string | undefined => {
    let best: string | undefined;
    let bestStartDate = '9999-99-99';
    for (const s of list) {
      const firstDate = ctx.datasets[s]?.[0]?.date ?? '9999-99-99';
      if (firstDate < bestStartDate) {
        bestStartDate = firstDate;
        best = s;
      }
    }
    return best;
  };
  const preferredGoldSym =
    pickEarliestSym(bullionCandidatesAll) ??
    bullion.primaryBullionSymbol ??
    pickEarliestSym(fallbackGoldAll) ??
    goldSym;

  const bullionIndexSeries = new Float64Array(n);
  let lastBullionIdx = 10_000;
  for (let i = 0; i < n; i++) {
    const v = bullion.bullionIndexByDate.get(ctx.calendar[i].date);
    if (v && v > 0) lastBullionIdx = v;
    bullionIndexSeries[i] = lastBullionIdx;
  }

  // Chain-linked Real Gold Benchmark Series via iranMarketIntel (guaranteed > 0, zero NaN, zero flat-0% collapse)
  const calendarDates = ctx.calendar.map((c) => c.date);
  const goldBenchBuilt = buildChainLinkedGoldBenchmarkSeries(
    calendarDates,
    (sym, date) => ctx.barsBySymbolDate[sym]?.get(date)?.adjFinal,
    bullionCandidatesAll,
    fallbackGoldAll,
    'شاخص ترکیبی طلا'
  );
  const goldBenchSeries = goldBenchBuilt.series;

  // Build causal underlying basket return series for Synthetic NAV Proxies
  const metalsBasketRet = buildBasketDailyReturnSeries(ctx, METALS_UNDERLYING_STOCKS);
  const petroBasketRet = buildBasketDailyReturnSeries(ctx, PETRO_UNDERLYING_STOCKS);
  const broadBasketRet = buildBasketDailyReturnSeries(ctx, INDEX_HEAVY_STOCKS);

  // If no individual stocks are loaded, fall back to Sector ETFs for broad market basket so Leveraged Proxy still functions
  const hasAnyIndexStock = INDEX_HEAVY_STOCKS.some((s) => (ctx.datasets[s]?.length ?? 0) > 0);
  const fallbackSectorRet = hasAnyIndexStock
    ? broadBasketRet
    : buildBasketDailyReturnSeries(ctx, [
        ...Array.from(METALS_SECTOR_ETFS),
        ...Array.from(PETRO_SECTOR_ETFS),
      ]);

  const underlyingBasket2dRetPct = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r0 = fallbackSectorRet[i] ?? 0;
    const r1 = i > 0 ? fallbackSectorRet[i - 1] ?? 0 : 0;
    underlyingBasket2dRetPct[i] = ((1 + r0) * (1 + r1) - 1) * 100;
  }

  // Market average 1D return (preferring leveraged/sector ETFs for red-day relative strength detection)
  const marketBench1dRetPct = new Float64Array(n);
  const levLoaded = Array.from(LEVERAGED_ETFS).filter((s) => (ctx.datasets[s]?.length ?? 0) > 0);
  const levRet =
    levLoaded.length > 0 ? buildBasketDailyReturnSeries(ctx, levLoaded) : fallbackSectorRet;
  for (let i = 0; i < n; i++) {
    marketBench1dRetPct[i] = levRet[i] * 100;
  }

  // Gold peer median/mean for bullion intrinsic bubble estimation
  const goldSymsLoaded = ctx.loadedGoldEtfs.length > 0 ? ctx.loadedGoldEtfs : goldSym ? [goldSym] : [];

  const benchmarkDatesSet = new Set<string>(ctx.masterDates);
  const symbols = Object.keys(ctx.datasets).filter((s) => s !== 'شاخص ترکیبی طلا');
  const bySymbol: Record<string, V31SymbolPrecomputed> = {};

  for (const sym of symbols) {
    const spec = resolveAssetSpec(sym);
    const cluster = classifyV30Cluster(sym);
    const bucket = classifyV31Bucket(sym, cluster);
    const category: AssetCategory = spec?.category ?? (bucket === 'CORE_GOLD_SHIELD' ? 'GOLD_BENCHMARK' : 'STOCK');
    const industry: IndustryGroup = spec?.industry ?? 'METALS';
    const isIndividualStock = category === 'STOCK';

    const rawBars = ctx.datasets[sym] ?? [];
    const majmaMap = detectV30MajmaBlackouts(sym, rawBars, benchmarkDatesSet, isIndividualStock);
    const majmaReasonByDate = new Map<string, string>();

    const price = new Float64Array(n);
    const thermometer = new Float64Array(n);
    const hasValidOwn = new Uint8Array(n);
    const bpr3d = new Float64Array(n);
    const logBpr3d = new Float64Array(n);
    const iofi5dPct = new Float64Array(n);
    const logVolZ60 = new Float64Array(n);
    const navDiscountPct = new Float64Array(n);
    const navSourceCode = new Uint8Array(n);
    const ema8 = new Float64Array(n);
    const ema10 = new Float64Array(n);
    const ema20 = new Float64Array(n);
    const adtv20Toman = new Float64Array(n);
    const ret1dPct = new Float64Array(n);
    const ret15dPct = new Float64Array(n);
    const sellerExhaustion = new Uint8Array(n);
    const queueCode = new Uint8Array(n);
    const eodPumpTrap = new Uint8Array(n);
    const majmaCode = new Uint8Array(n);
    const instNetFlowPct = new Float64Array(n);
    const hawkesExcitation = new Float64Array(n);
    const gsrRatio = new Float64Array(n);
    const gsrZScore = new Float64Array(n);
    const levyGoldLeadScore = new Float64Array(n);
    const isSilverSym = cluster === 'SILVER_ETF' || isSilverSymbol(sym);
    let hawkesIntensity = 0;

    // Causal rolling buffers (fixed-index, zero .slice() allocations inside hot loop)
    const pUsdRing = new Float64Array(n);
    const pUsdRetRing = new Float64Array(n);
    const pxRing = new Float64Array(n);
    const logVolRing = new Float64Array(n);
    const volRing = new Float64Array(n);
    const valRing = new Float64Array(n);
    const ownNetRing = new Float64Array(n);
    const retailBuyValRing = new Float64Array(n);
    const retailBuyCntRing = new Float64Array(n);
    const retailSellValRing = new Float64Array(n);
    const retailSellCntRing = new Float64Array(n);
    const sellPerCapRing = new Float64Array(n);

    let activeCount = 0;
    let lastPx = 0;
    let curEma8 = 0;
    let curEma10 = 0;
    let curEma20 = 0;
    const alpha8 = 2 / (8 + 1);
    const alpha10 = 2 / (10 + 1);
    const alpha20 = 2 / (20 + 1);

    // Synthetic NAV proxy rolling tracker (strictly causal)
    let syntheticNav = 0;
    let lastObservedBarIdx = -1;
    // Warm-up guard: 60 bars on full datasets (graceful scale-down only on tiny synthetic test histories < 120 bars)
    const effectiveMinHistory = rawBars.length >= 120 ? 60 : Math.min(20, Math.max(5, Math.floor(rawBars.length * 0.2)));

    for (let i = 0; i < n; i++) {
      const day = ctx.calendar[i];
      const bar = ctx.barsBySymbolDate[sym]?.get(day.date);

      if (!bar || bar.adjFinal <= 0) {
        // Carry forward last valid values safely when symbol didn't trade today
        if (lastObservedBarIdx >= 0) {
          price[i] = price[lastObservedBarIdx];
          thermometer[i] = thermometer[lastObservedBarIdx];
          hasValidOwn[i] = hasValidOwn[lastObservedBarIdx];
          bpr3d[i] = bpr3d[lastObservedBarIdx];
          logBpr3d[i] = logBpr3d[lastObservedBarIdx];
          iofi5dPct[i] = iofi5dPct[lastObservedBarIdx];
          logVolZ60[i] = logVolZ60[lastObservedBarIdx];
          navDiscountPct[i] = navDiscountPct[lastObservedBarIdx];
          navSourceCode[i] = navSourceCode[lastObservedBarIdx];
          ema8[i] = ema8[lastObservedBarIdx];
          ema10[i] = ema10[lastObservedBarIdx];
          ema20[i] = ema20[lastObservedBarIdx];
          adtv20Toman[i] = adtv20Toman[lastObservedBarIdx];
          instNetFlowPct[i] = 0;
          hawkesExcitation[i] = hawkesIntensity * 0.72;
          hawkesIntensity *= 0.72;
        } else {
          thermometer[i] = 50;
          bpr3d[i] = 1;
          logBpr3d[i] = 0;
        }
        continue;
      }

      const px = bar.adjFinal;
      const idx = activeCount;
      activeCount++;
      lastObservedBarIdx = i;

      price[i] = px;
      pxRing[idx] = px;
      ret1dPct[i] = lastPx > 0 ? ((px - lastPx) / lastPx) * 100 : bar.netReturn * 100;
      lastPx = px;

      curEma8 = idx === 0 ? px : alpha8 * px + (1 - alpha8) * curEma8;
      curEma10 = idx === 0 ? px : alpha10 * px + (1 - alpha10) * curEma10;
      curEma20 = idx === 0 ? px : alpha20 * px + (1 - alpha20) * curEma20;
      ema8[i] = curEma8;
      ema10[i] = curEma10;
      ema20[i] = curEma20;

      const usdFree = usdFreeSeries[i] > 0 ? usdFreeSeries[i] : 30_000;
      const pUsd = px / usdFree;
      pUsdRing[idx] = pUsd;
      pUsdRetRing[idx] =
        idx > 0 && pUsdRing[idx - 1] > 0
          ? clamp((pUsd - pUsdRing[idx - 1]) / pUsdRing[idx - 1], -0.35, 0.35)
          : 0;

      const vol = Math.max(0, bar.volume);
      const valToman = bar.value > 0 ? bar.value : vol * px;
      volRing[idx] = vol;
      valRing[idx] = valToman;
      logVolRing[idx] = Math.log(1 + vol);

      // 20D ADTV & avg volume (causal)
      const w20Start = Math.max(0, idx - 19);
      const w20Len = idx - w20Start + 1;
      let sumVal20 = 0;
      let sumVol20 = 0;
      for (let k = w20Start; k <= idx; k++) {
        sumVal20 += valRing[k];
        sumVol20 += volRing[k];
      }
      adtv20Toman[i] = sumVal20 / w20Len;
      const avgVol20 = sumVol20 / w20Len;

      // 60D Winsorized Log-Volume Z-Score (causal)
      const w60Start = Math.max(0, idx - 59);
      const w60Len = idx - w60Start + 1;
      let sumLv = 0;
      for (let k = w60Start; k <= idx; k++) sumLv += logVolRing[k];
      const meanLv = sumLv / w60Len;
      let varLv = 0;
      for (let k = w60Start; k <= idx; k++) {
        const diff = logVolRing[k] - meanLv;
        varLv += diff * diff;
      }
      const stdLv = Math.sqrt(varLv / Math.max(1, w60Len - 1));
      const lvZ = stdLv > 1e-6 ? clamp((logVolRing[idx] - meanLv) / stdLv, -3.5, 3.5) : 0;
      logVolZ60[i] = lvZ;

      // 15D Return (causal)
      const i15 = Math.max(0, idx - 15);
      const px15 = pxRing[i15];
      const r15 = px15 > 0 ? ((px - px15) / px15) * 100 : 0;
      ret15dPct[i] = r15;

      // V31.3 Exact Causal Thermometer — 45% pUsdPercentile250 + 35% devScore + 20% directional ownHeatScore
      // 1) 250D empirical percentile rank of pUsd
      const w250Start = Math.max(0, idx - 249);
      const w250Len = idx - w250Start + 1;
      let lessCnt = 0;
      let eqCnt = 0;
      for (let k = w250Start; k <= idx; k++) {
        if (pUsdRing[k] < pUsd) lessCnt++;
        else if (pUsdRing[k] === pUsd) eqCnt++;
      }
      const pUsdPercentile250 = clamp(((lessCnt + 0.5 * eqCnt) / w250Len) * 100, 0, 100);

      // 2) Cluster-specific pUsdSma: sma90 for Gold/Saffron, 0.5 * sma60 + 0.5 * sma90 for others
      let sum60 = 0;
      for (let k = w60Start; k <= idx; k++) sum60 += pUsdRing[k];
      const sma60 = sum60 / w60Len;

      const w90Start = Math.max(0, idx - 89);
      const w90Len = idx - w90Start + 1;
      let sum90 = 0;
      for (let k = w90Start; k <= idx; k++) sum90 += pUsdRing[k];
      const sma90 = sum90 / w90Len;

      const smaRef =
        cluster === 'GOLD_FUNDS' || cluster === 'SAFFRON_ETF'
          ? sma90
          : 0.5 * sma60 + 0.5 * sma90;
      const pUsdRatioToSma = smaRef > 0 ? pUsd / smaRef : 1;

      // 60-day daily return volatility of pUsd -> devScore denominator = max(dailyVol60 * sqrt(20), 0.05)
      const retStart = Math.max(1, idx - 59);
      const retLen = Math.max(0, idx - retStart + 1);
      let dailyVol60 = 0;
      if (retLen >= 2) {
        let sumR = 0;
        for (let k = retStart; k <= idx; k++) sumR += pUsdRetRing[k];
        const meanR = sumR / retLen;
        let varR = 0;
        for (let k = retStart; k <= idx; k++) {
          const dr = pUsdRetRing[k] - meanR;
          varR += dr * dr;
        }
        dailyVol60 = Math.sqrt(varR / Math.max(1, retLen - 1));
      }
      const volScale = Math.max(dailyVol60 * Math.sqrt(20), 0.05);
      const devScore = clamp(
        50 + 50 * Math.tanh((pUsdRatioToSma - 1) / volScale / 1.8),
        0,
        100
      );

      // 3) OWN Smart-Money Flow — V31.3 Laplace-Smoothed rawBpr3D ([0.2, 5.0]) + 5D IOFI + Seller Exhaustion
      const totalBuyVol = Math.max(0, bar.retailBuyVol + bar.instBuyVol);
      const totalSellVol = Math.max(0, bar.retailSellVol + bar.instSellVol);
      const retailBuyCnt = Math.max(0, bar.retailBuyCount ?? 0);
      const retailSellCnt = Math.max(0, bar.retailSellCount ?? 0);
      const validOwnToday = totalBuyVol > 0 && totalSellVol > 0 && (retailBuyCnt > 0 || retailSellCnt > 0);
      hasValidOwn[i] = validOwnToday ? 1 : 0;

      const buyValToday = Math.max(0, bar.retailBuyVol) * px;
      const sellValToday = Math.max(0, bar.retailSellVol) * px;
      retailBuyValRing[idx] = buyValToday;
      retailBuyCntRing[idx] = retailBuyCnt;
      retailSellValRing[idx] = sellValToday;
      retailSellCntRing[idx] = retailSellCnt;
      const sellPerCap = retailSellCnt > 0 ? sellValToday / retailSellCnt : 0;
      sellPerCapRing[idx] = sellPerCap;

      const netRetailVol = bar.retailBuyVol - bar.retailSellVol;
      const totVolFlow = Math.max(1, totalBuyVol + totalSellVol);
      ownNetRing[idx] = validOwnToday ? netRetailVol / (totVolFlow * 0.5) : 0;

      // 3-day Laplace-smoothed Buyer Power Ratio centered at 1.0, strictly clamped to [0.2, 5.0]
      const b3Start = Math.max(0, idx - 2);
      let sumBv3 = 0;
      let sumBc3 = 0;
      let sumSv3 = 0;
      let sumSc3 = 0;
      for (let k = b3Start; k <= idx; k++) {
        sumBv3 += retailBuyValRing[k];
        sumBc3 += retailBuyCntRing[k];
        sumSv3 += retailSellValRing[k];
        sumSc3 += retailSellCntRing[k];
      }
      const laplaceBpr = computeLaplaceBpr3D(sumBv3, sumBc3, sumSv3, sumSc3, 3);
      bpr3d[i] = validOwnToday ? Number(laplaceBpr.rawBpr3D.toFixed(2)) : 1.0;
      logBpr3d[i] = validOwnToday ? laplaceBpr.logBpr3D : 0;

      // 5-day average IOFI (-1..+1)
      const f5Start = Math.max(0, idx - 4);
      let sumIofi5 = 0;
      for (let k = f5Start; k <= idx; k++) sumIofi5 += ownNetRing[k];
      const iofi5Avg = validOwnToday ? clamp(sumIofi5 / (idx - f5Start + 1), -1, 1) : 0;
      iofi5dPct[i] = validOwnToday ? Number((iofi5Avg * 100).toFixed(1)) : 0;

      // Seller Exhaustion detection from OWN
      let avgSellPerCap10 = sellPerCap;
      if (idx >= 5) {
        const spStart = Math.max(0, idx - 10);
        let spSum = 0;
        for (let k = spStart; k < idx; k++) spSum += sellPerCapRing[k];
        avgSellPerCap10 = spSum / Math.max(1, idx - spStart);
      }
      const instNetBuy = bar.instBuyVol - bar.instSellVol;
      const instFlowPctToday =
        validOwnToday && totVolFlow > 0
          ? clamp((instNetBuy / (totVolFlow * 0.5)) * 100, -100, 100)
          : 0;
      instNetFlowPct[i] = Number(instFlowPctToday.toFixed(1));
      const isExhausted =
        validOwnToday &&
        lvZ < -0.4 &&
        r15 <= -4.0 &&
        sellPerCap < avgSellPerCap10 * 0.92 &&
        instNetBuy > 0;
      sellerExhaustion[i] = isExhausted ? 1 : 0;

      // Directional ownHeatScore (20% weight)
      const dirSign = pUsdRatioToSma >= 1 ? 1 : -1;
      const ownHeatScore = clamp(
        50 +
          clamp(lvZ * dirSign * 14, -25, 25) +
          clamp(iofi5Avg * 20, -20, 20) +
          (isExhausted ? -10 : 0),
        0,
        100
      );

      // Composite V31.3 Causal Thermometer (0..100)
      const thermo =
        activeCount < effectiveMinHistory
          ? 50
          : 0.45 * pUsdPercentile250 + 0.35 * devScore + 0.2 * ownHeatScore;
      thermometer[i] = Number(clamp(thermo, 0, 100).toFixed(1));

      // Dual-Mode Real CSV NAV / Synthetic / Intrinsic NAV Proxy (strictly causal)
      let navPct = 0;
      let nSrcCode = 0; // 0 = INTRINSIC_GOLD, 1 = SYNTHETIC_BASKET, 2 = LIVE_NAV

      if (bar.nav !== undefined && Number.isFinite(bar.nav) && bar.nav > 0) {
        nSrcCode = 2;
        navPct = clamp(((px - bar.nav) / bar.nav) * 100, -45, 65);
      } else if (bucket === 'LEVERAGED_SNIPER') {
        nSrcCode = 1;
        if (syntheticNav <= 0) {
          syntheticNav = px;
        } else {
          const dailyLevBasketRet = 2.0 * (fallbackSectorRet[i] ?? 0) - akhzaDailyYield[i];
          syntheticNav = Math.max(1, syntheticNav * (1 + clamp(dailyLevBasketRet, -0.25, 0.25)));
          syntheticNav = syntheticNav * 0.985 + px * 0.015;
        }
        navPct = syntheticNav > 0 ? ((px - syntheticNav) / syntheticNav) * 100 : 0;
      } else if (METALS_SECTOR_ETFS.has(sym)) {
        nSrcCode = 1;
        if (syntheticNav <= 0) {
          syntheticNav = px;
        } else {
          const r = metalsBasketRet[i] ?? 0;
          syntheticNav = Math.max(1, syntheticNav * (1 + clamp(r, -0.18, 0.18)));
          syntheticNav = syntheticNav * 0.97 + px * 0.03;
        }
        navPct = syntheticNav > 0 ? ((px - syntheticNav) / syntheticNav) * 100 : 0;
      } else if (PETRO_SECTOR_ETFS.has(sym)) {
        nSrcCode = 1;
        if (syntheticNav <= 0) {
          syntheticNav = px;
        } else {
          const r = petroBasketRet[i] ?? 0;
          syntheticNav = Math.max(1, syntheticNav * (1 + clamp(r, -0.18, 0.18)));
          syntheticNav = syntheticNav * 0.97 + px * 0.03;
        }
        navPct = syntheticNav > 0 ? ((px - syntheticNav) / syntheticNav) * 100 : 0;
      } else if (bucket === 'CORE_GOLD_SHIELD') {
        nSrcCode = 0;
        const goldSma45Start = Math.max(0, idx - 44);
        let gSum = 0;
        for (let k = goldSma45Start; k <= idx; k++) gSum += pUsdRing[k];
        const gMean = gSum / (idx - goldSma45Start + 1);
        const usdParityBubble = gMean > 0 ? ((pUsd - gMean) / gMean) * 100 : 0;

        let peerSum = 0;
        let peerCnt = 0;
        for (const gs of goldSymsLoaded) {
          if (gs === sym) continue;
          const gb = ctx.barsBySymbolDate[gs]?.get(day.date);
          if (gb && gb.adjFinal > 0) {
            peerSum += gb.netReturn;
            peerCnt++;
          }
        }
        const peerShift = peerCnt > 0 ? (bar.netReturn - peerSum / peerCnt) * 100 : 0;
        navPct = clamp(usdParityBubble * 0.85 + peerShift * 0.5, -25, 35);
      } else {
        navPct = smaRef > 0 ? clamp(((pUsd - smaRef) / smaRef) * 100, -35, 45) : 0;
      }
      navDiscountPct[i] = Number(navPct.toFixed(2));
      navSourceCode[i] = nSrcCode;

      // 4-Fingerprint Queue & EOD Pump Trap + Causal Hawkes Queue Excitation [0..100]
      const qRes = detectV31QueueFingerprint(bar, avgVol20);
      queueCode[i] =
        qRes.status === 'LIMIT_UP_LOCK'
          ? 1
          : qRes.status === 'LIMIT_DOWN_LOCK'
            ? 2
            : qRes.status === 'EOD_PUMP_TRAP'
              ? 3
              : 0;
      eodPumpTrap[i] = qRes.eodPumpTrap ? 1 : 0;

      const eventShock =
        (qRes.status === 'LIMIT_UP_LOCK' || qRes.status === 'LIMIT_DOWN_LOCK' ? 38 : 0) +
        (qRes.eodPumpTrap ? 28 : 0) +
        (Math.abs(ret1dPct[i]) >= 4.0 ? 18 : Math.abs(ret1dPct[i]) >= 2.5 ? 9 : 0) +
        (lvZ >= 1.5 ? 14 : 0);
      hawkesIntensity = clamp(hawkesIntensity * 0.68 + eventShock, 0, 100);
      hawkesExcitation[i] = Number(hawkesIntensity.toFixed(1));

      // Majma Blackout Status
      const mj = majmaMap.get(day.date);
      if (mj && mj.status === 'PRE_MAJMA_BLACKOUT') {
        majmaCode[i] = 1;
        majmaReasonByDate.set(day.date, mj.reasonFa);
      } else if (mj && mj.status === 'POST_MAJMA_LOCK') {
        majmaCode[i] = 2;
        majmaReasonByDate.set(day.date, mj.reasonFa);
      } else {
        majmaCode[i] = 0;
      }
    }

    // V31.4 Gold-Home strictly causal Relative-to-Gold Gate: (assetPrice / goldPrice) < SMA90(assetPrice / goldPrice)
    const { isLagging: isLaggingGoldSma90 } = computeAssetVsGoldSma90Lag(price, goldBenchSeries, 90);

    // V32.0 Causal Silver Gold-to-Silver Ratio (GSR 120D Z-score) & Causal 60D Lévy Area lag vs Gold
    for (let i = 0; i < n; i++) {
      if (isSilverSym && price[i] > 0 && goldBenchSeries[i] > 0) {
        const gsr = computeCausalGsrAtIndex(goldBenchSeries, price, i, 120);
        gsrRatio[i] = gsr.ratio;
        gsrZScore[i] = gsr.valid ? gsr.zScore : 0;
      }
      if (bucket !== 'CORE_GOLD_SHIELD' && bucket !== 'AKHZA_HUB' && price[i] > 0 && goldBenchSeries[i] > 0) {
        // Compute causal 60D Lévy lag every 5 sessions and on the final 10 sessions for O(1) amortized speed with zero look-ahead
        if (i === 0 || i % 5 === 0 || i >= n - 10) {
          levyGoldLeadScore[i] = computeCausalLevyLagVsLeaderAtIndex(goldBenchSeries, price, i, 60);
        } else {
          levyGoldLeadScore[i] = levyGoldLeadScore[i - 1];
        }
      }
    }

    bySymbol[sym] = {
      symbol: sym,
      nameFa: spec?.nameFa ?? sym,
      cluster,
      bucket,
      category,
      industry,
      isIndividualStock,
      price,
      thermometer,
      hasValidOwn,
      bpr3d,
      logBpr3d,
      iofi5dPct,
      logVolZ60,
      navDiscountPct,
      navSourceCode,
      ema8,
      ema10,
      ema20,
      isLaggingGoldSma90,
      adtv20Toman,
      ret1dPct,
      ret15dPct,
      sellerExhaustion,
      queueCode,
      eodPumpTrap,
      majmaCode,
      majmaReasonByDate,
      instNetFlowPct,
      hawkesExcitation,
      gsrRatio,
      gsrZScore,
      levyGoldLeadScore,
    };
  }

  // Precompute Cluster Breadth (% of cluster symbols with thermometer < 40 on day i)
  const allClusters: V30ClusterId[] = [
    'EXPORT_METALS',
    'PETRO_REFINERY',
    'GOLD_FUNDS',
    'SILVER_ETF',
    'LEVERAGED_ETF',
    'SAFFRON_ETF',
    'FIXED_INCOME_HUB',
  ];
  const clusterBreadthBelow40Pct = {} as Record<V30ClusterId, Float64Array>;
  for (const cid of allClusters) {
    const arr = new Float64Array(n);
    const members = symbols.filter((s) => bySymbol[s].cluster === cid);
    for (let i = 0; i < n; i++) {
      let active = 0;
      let below40 = 0;
      for (let k = 0; k < members.length; k++) {
        const rec = bySymbol[members[k]];
        if (rec.price[i] > 0) {
          active++;
          if (rec.thermometer[i] < 40) below40++;
        }
      }
      arr[i] = active > 0 ? (below40 / active) * 100 : 0;
    }
    clusterBreadthBelow40Pct[cid] = arr;
  }

  const cache: V31PrecomputedCache = {
    n,
    symbols,
    preferredGoldSym,
    bullionIndexSeries,
    goldBenchSeries,
    usdFreeSeries,
    usdOfficialSeries,
    dualFxSpreadPct,
    usdAnnualizedMomDec,
    akhzaAnnualDec,
    akhzaDailyYield,
    cpiSeries,
    underlyingBasket2dRetPct,
    marketBench1dRetPct,
    clusterBreadthBelow40Pct,
    bySymbol,
  };
  V31_CACHE_MAP.set(ctx, cache);
  return cache;
}

/**
 * SINGLE SOURCE OF TRUTH — BANKER ONLINE V31 SIGNAL ENGINE
 * Strictly causal: reads ONLY cached arrays at index `0..dateIdx` (zero look-ahead, zero array slicing).
 * Used identically by BOTH historical backtester (`runV31Backtest` with T+1 execution)
 * and Live Today Signal Radar (`dateIdx = ctx.calendar.length - 1`).
 */
export function evaluateBankerV31Signals(
  ctx: PrecomputedMarket | null,
  dateIdx: number,
  activeCheckboxes: V31Checkboxes = DEFAULT_V31_CHECKBOXES,
  options: V31EvaluateOptions = {}
): V31DaySignalEvaluation {
  const checkboxes: V31Checkboxes = { ...DEFAULT_V31_CHECKBOXES, ...activeCheckboxes };

  // Strict Real-Data Gate (ONLY_REAL_UPLOADED_DATA = True)
  if (!ctx || ctx.blockedReason || ctx.calendar.length === 0 || !ctx.goldBenchmarkSymbol) {
    const missingSeriesFa: string[] = [];
    if (!ctx || !ctx.goldBenchmarkSymbol) {
      missingSeriesFa.push('فایل واقعی صندوق‌های طلای شمش‌محور (عیار / کهربا / لوتوس / طلا)');
    }
    if (!ctx || Object.keys(ctx.datasets).length < 2) {
      missingSeriesFa.push('فایل‌های واقعی قیمت و حقیقی/حقوقی صندوق‌های بخشی و درآمد ثابت (PRICE / OWN)');
    }
    const emptyMacro: V31MacroSnapshot = {
      date: '',
      jDate: '—',
      usdFreeToman: 0,
      usdOfficialToman: 0,
      dualFxSpreadPct: 0,
      dualFxAlarmActive: false,
      usdAnnualizedMomPct: 0,
      akhzaAnnualPct: 35,
      spreadAkhzaMinusUsdPct: 35,
      isInflationaryMacro: false,
      isMarginSettlementWindow: false,
      underlyingBasket2dRetPct: 0,
      goldThermometer: 50,
      goldNavBubblePct: 0,
      macroRegime: 'BALANCED',
      macroRegimeLabelFa: 'در انتظار بارگذاری فایل‌های واقعی بورس تهران',
      coreGoldAnchorPct: 60,
      tacticalGoldPct: 0,
      akhzaHubPct: 15,
      tacticalSectorPct: 25,
      leveragedSniperCapPct: 0,
      drawdownBrakeStage: 'NORMAL',
      drawdownBrakeLabelFa: getDrawdownBrakeLabelFa('NORMAL'),
      buySizeMultiplier: 1.0,
      currentNavDrawdownPct: 0,
      explanationFa:
        'حالت سخت‌گیرانه دیتای واقعی فعال است (تولید داده مصنوعی مسدود). پس از بارگذاری فایل‌های PRICE و OWN، موتور واحد V31.4 Gold-Home فعال می‌شود.',
    };
    return {
      blocked: true,
      blockReasonFa:
        ctx?.blockedReason ??
        'فایل‌های واقعی طلا و صندوق‌های بازار بارگذاری نشده‌اند؛ موتور V31 برای جلوگیری از سیگنال جعلی متوقف است.',
      missingSeriesFa,
      dateIdx: 0,
      date: '',
      jDate: '—',
      activeCheckboxes: checkboxes,
      macro: emptyMacro,
      signals: [],
      entrySignals: [],
      exitSignals: [],
      sniperSignals: [],
    };
  }

  const cache = getOrBuildV31Cache(ctx);
  const idx = clamp(Math.floor(dateIdx), 0, cache.n - 1);
  const day = ctx.calendar[idx];
  const scale = options.thresholdScale ?? 1.0;

  // Scaled round thresholds for ±10% sensitivity audit (V31.3 Round Numbers)
  const goldTopThreshold = clamp(80 / scale, 70, 90);

  // Macro & Alarms on day `idx`
  const usdFreeToman = cache.usdFreeSeries[idx];
  const usdOfficialToman = cache.usdOfficialSeries[idx];
  const dualFxSpreadPct = cache.dualFxSpreadPct[idx];
  const dualFxAlarmActive = checkboxes.enableDualFxSpreadAlarm && dualFxSpreadPct >= 35.0;
  const usdMomDec = cache.usdAnnualizedMomDec[idx];
  const usdAnnualizedMomPct = Number((usdMomDec * 100).toFixed(1));
  const akhzaDec = cache.akhzaAnnualDec[idx];
  const akhzaAnnualPct = Number((akhzaDec * 100).toFixed(1));
  const spreadAkhzaMinusUsdPct = Number((akhzaAnnualPct - usdAnnualizedMomPct).toFixed(1));
  const isInflationaryMacro = usdMomDec > akhzaDec;
  const isMarginWindow =
    checkboxes.enableMarginSettlementAlarm && isQuarterlyMarginSettlementWindow(day.jDate);
  const underlyingBasket2dRetPct = Number(cache.underlyingBasket2dRetPct[idx].toFixed(2));
  const marketBench1dRetPct = cache.marketBench1dRetPct[idx];

  const goldRec = cache.bySymbol[cache.preferredGoldSym] ?? cache.bySymbol[ctx.goldBenchmarkSymbol];
  const goldThermometer = goldRec ? goldRec.thermometer[idx] : 50;
  const goldNavBubblePct = goldRec ? goldRec.navDiscountPct[idx] : 0;

  // Drawdown Brake state (live vault or backtest state)
  let brakeStage: V30DrawdownBrakeStage = 'NORMAL';
  let buySizeMultiplier = 1.0;
  let currentNavDrawdownPct = 0;

  if (options.drawdownBrakeState) {
    brakeStage = checkboxes.enableProtectionsAndBrake
      ? options.drawdownBrakeState.stage
      : 'NORMAL';
    buySizeMultiplier = checkboxes.enableProtectionsAndBrake
      ? options.drawdownBrakeState.buySizeMultiplier
      : 1.0;
    currentNavDrawdownPct = options.drawdownBrakeState.currentNavDdPct;
  } else if (options.vault && checkboxes.enableProtectionsAndBrake) {
    const v = options.vault;
    const heldVal = Object.values(v.positions).reduce((s, p) => {
      const px = cache.bySymbol[p.symbol]?.price[idx] || p.avgCost;
      return s + p.shares * px;
    }, 0);
    const totEq =
      v.freeCash + v.safeSkimVault + v.goldShieldValue + (v.goldParkValue ?? 0) + heldVal;
    const baseCap = Math.max(v.initialCapital, ENGINE_CONFIG.BASE_CAPITAL_TOMAN, 1);
    currentNavDrawdownPct = Number(
      Math.min(0, ((totEq + v.totalPensionWithdrawn - baseCap) / baseCap) * 100).toFixed(2)
    );
    if (currentNavDrawdownPct <= -16) {
      brakeStage = 'STAGE_2_PROTECTIVE';
      buySizeMultiplier = 0.0;
    } else if (currentNavDrawdownPct <= -12) {
      brakeStage = 'STAGE_1_FREEZE';
      buySizeMultiplier = 0.0;
    } else if (currentNavDrawdownPct <= -8) {
      brakeStage = 'STAGE_1_RECOVERY';
      buySizeMultiplier = 0.5;
    }
  }

  // Portfolio total equity for exact Toman sizing
  let totalEquity = options.totalEquityOverride ?? ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  if (!options.totalEquityOverride && options.vault) {
    const v = options.vault;
    const heldVal = Object.values(v.positions).reduce((s, p) => {
      const px = cache.bySymbol[p.symbol]?.price[idx] || p.avgCost;
      return s + p.shares * px;
    }, 0);
    totalEquity = Math.max(
      1_000_000,
      v.freeCash + v.safeSkimVault + v.goldShieldValue + (v.goldParkValue ?? 0) + heldVal
    );
  }

  // Live quote lookup (used ONLY at the last index for live NAV / live price enrichment)
  const quoteBySym = new Map<string, TsetmcTickerQuote>();
  if (options.liveQuotes && idx === cache.n - 1) {
    for (const q of options.liveQuotes) quoteBySym.set(q.symbol, q);
  }

  // V31.4 Gold-Home Macro Compass: 60% Bullion Gold Core (45% Floor / 75% Band) + 15% Lean Akhza Buffer (10% Floor) + 25% Elite Bourse + Optional 5% Leveraged
  const usdTarget = computeAkhzaDynamicUsdTarget(akhzaDec, usdMomDec, 80);
  const coreGoldAnchorPct = checkboxes.enableCoreBullionGold ? 60 : 0;
  const leveragedSniperCapPct = checkboxes.enableLeveragedSniper ? 5 : 0;
  let macroRegime: V31MacroSnapshot['macroRegime'] = 'BALANCED';
  let macroRegimeLabelFa = 'معماری طلا-محور V31.4 (۶۰٪ هسته شمش · ۱۵٪ سپر اخزا · ۲۵٪ لیدرهای بورس)';
  const tacticalGoldPct = 0;
  let akhzaHubPct = 15;
  let tacticalSectorPct = Math.max(
    0,
    100 - coreGoldAnchorPct - akhzaHubPct - leveragedSniperCapPct
  );

  if (isInflationaryMacro && goldNavBubblePct < 12.0) {
    macroRegime = 'INFLATIONARY_FX';
    macroRegimeLabelFa = 'رژیم تورمی دلاری V31.4 (طلا خانه پیش‌فرض سرمایه ۶۰–۷۵٪)';
    akhzaHubPct = 15;
    tacticalSectorPct = Math.max(
      0,
      100 - coreGoldAnchorPct - akhzaHubPct - leveragedSniperCapPct
    );
  } else if (
    spreadAkhzaMinusUsdPct >= 8 ||
    brakeStage === 'STAGE_1_FREEZE' ||
    brakeStage === 'STAGE_2_PROTECTIVE' ||
    goldNavBubblePct >= 12.0
  ) {
    macroRegime = 'DEFENSIVE_AKHZA';
    macroRegimeLabelFa = 'رژیم کنترل حباب V31.4 (تقویت سپر اخزا تا ۲۰٪ · حفظ کف ۴۵٪ شمش)';
    akhzaHubPct = 20;
    tacticalSectorPct = Math.max(
      0,
      100 - coreGoldAnchorPct - akhzaHubPct - leveragedSniperCapPct
    );
  }

  const macro: V31MacroSnapshot = {
    date: day.date,
    jDate: day.jDate,
    usdFreeToman: Math.round(usdFreeToman),
    usdOfficialToman: Math.round(usdOfficialToman),
    dualFxSpreadPct: Number(dualFxSpreadPct.toFixed(1)),
    dualFxAlarmActive,
    usdAnnualizedMomPct,
    akhzaAnnualPct,
    spreadAkhzaMinusUsdPct,
    isInflationaryMacro,
    isMarginSettlementWindow: isMarginWindow,
    underlyingBasket2dRetPct,
    goldThermometer,
    goldNavBubblePct,
    macroRegime,
    macroRegimeLabelFa,
    coreGoldAnchorPct,
    tacticalGoldPct,
    akhzaHubPct,
    tacticalSectorPct,
    leveragedSniperCapPct,
    drawdownBrakeStage: brakeStage,
    drawdownBrakeLabelFa: getDrawdownBrakeLabelFa(brakeStage),
    buySizeMultiplier,
    currentNavDrawdownPct,
    explanationFa: usdTarget.guidanceFa,
  };

  const signals: V31SignalRecord[] = [];
  const entrySignals: V31SignalRecord[] = [];
  const exitSignals: V31SignalRecord[] = [];
  const sniperSignals: V31SignalRecord[] = [];

  // V31.4 Gold-Home Strictly Round, Locked Economic Thresholds (multiples of 5 & 10, scaled ±10% only for sensitivity audit)
  const effectiveMinOrderFloor =
    options.minOrderFloorOverride && options.minOrderFloorOverride > 0
      ? options.minOrderFloorOverride
      : V31_MIN_ORDER_FLOOR_TOMAN;
  const sectorT1Thresh = clamp(35 * scale, 25, 45);
  const sectorT2Thresh = clamp(25 * scale, 15, 35);
  const sectorExitT1Thresh = clamp(75 / scale, 65, 85);
  const sectorExtremeTopThresh = clamp(85 / scale, 78, 92);
  const saffronEntryThresh = clamp(40 * scale, 30, 50);
  const saffronExitT1Thresh = clamp(70 / scale, 60, 80);
  const saffronExtremeTopThresh = clamp(85 / scale, 78, 92);
  const levEntryThresh = clamp(30 * scale, 20, 40);
  const levDeepOversoldThresh = clamp(20 * scale, 12, 28);
  const levExitT1Thresh = clamp(75 / scale, 65, 85);
  const levExitT2Thresh = clamp(80 / scale, 70, 90);
  const goldReplenishThresh = clamp(55 * scale, 45, 65);
  const saffronInSeasonToday = isSaffronHarvestSeason(day.jMonth);

  for (let sIdx = 0; sIdx < cache.symbols.length; sIdx++) {
    const sym = cache.symbols[sIdx];
    const rec = cache.bySymbol[sym];
    const pxBase = rec.price[idx];
    if (pxBase <= 0) continue;

    const liveQ = quoteBySym.get(sym);
    const priceToman = liveQ?.lastPriceToman && liveQ.lastPriceToman > 0 ? liveQ.lastPriceToman : pxBase;

    // Dual-Mode NAV: explicit uploaded NAV or live TSETMC pRedTran NAV overrides synthetic proxy
    let navDiscountPct = rec.navDiscountPct[idx];
    let navSource: V31SignalRecord['navSource'] =
      rec.navSourceCode[idx] === 2
        ? 'LIVE_NAV'
        : rec.navSourceCode[idx] === 1
          ? 'SYNTHETIC_BASKET'
          : 'INTRINSIC_GOLD';

    const explicitNav = options.explicitNavBySymbol?.[sym];
    if (explicitNav && explicitNav > 0) {
      const pct = ((priceToman - explicitNav) / explicitNav) * 100;
      if (Number.isFinite(pct) && Math.abs(pct) <= 65) {
        navDiscountPct = Number(pct.toFixed(2));
        navSource = 'LIVE_NAV';
      }
    } else if (liveQ?.navRial && liveQ.navRial > 0) {
      const liveNavToman = liveQ.navRial / 10;
      const pct = ((priceToman - liveNavToman) / liveNavToman) * 100;
      if (Number.isFinite(pct) && Math.abs(pct) <= 65) {
        navDiscountPct = Number(pct.toFixed(2));
        navSource = 'LIVE_NAV';
      }
    }

    const thermo = rec.thermometer[idx];
    const isSaffron = rec.cluster === 'SAFFRON_ETF' || SAFFRON_ETFS.has(sym);
    const isSilver = rec.cluster === 'SILVER_ETF' || isSilverSymbol(sym);
    const isLev = rec.bucket === 'LEVERAGED_SNIPER';
    const effectiveBottomRef = isSaffron || isSilver
      ? saffronEntryThresh
      : isLev
        ? levEntryThresh
        : rec.bucket === 'CORE_GOLD_SHIELD'
          ? goldReplenishThresh
          : sectorT1Thresh;
    const effectiveTopRef = isSaffron
      ? saffronExitT1Thresh
      : rec.bucket === 'CORE_GOLD_SHIELD'
        ? goldTopThreshold
        : sectorExitT1Thresh;

    const zone: V30Zone =
      thermo <= effectiveBottomRef
        ? 'BOTTOM_BUY'
        : thermo >= effectiveTopRef
          ? 'TOP_SELL'
          : 'NEUTRAL_HOLD';
    const zoneLabelFa =
      zone === 'BOTTOM_BUY'
        ? 'بازه کف (شکار)'
        : zone === 'TOP_SELL'
          ? 'بازه سقف (سیو سود)'
          : 'خنثی (نگهداری)';

    const hasValidOwn = rec.hasValidOwn[idx] === 1;
    const bpr3d = rec.bpr3d[idx];
    const iofi5dPct = rec.iofi5dPct[idx];
    const logVolZ60 = rec.logVolZ60[idx];
    const ema8 = rec.ema8[idx];
    const ema10 = rec.ema10[idx];
    const ema20 = rec.ema20[idx];
    const isLaggingGoldSma90 = rec.isLaggingGoldSma90[idx] === 1;
    const adtv20Toman = rec.adtv20Toman[idx];

    const qCode = rec.queueCode[idx];
    const queueStatus: V31QueueStatus =
      qCode === 1
        ? 'LIMIT_UP_LOCK'
        : qCode === 2
          ? 'LIMIT_DOWN_LOCK'
          : qCode === 3
            ? 'EOD_PUMP_TRAP'
            : 'NORMAL';
    const eodPumpTrap = rec.eodPumpTrap[idx] === 1;
    const queueLabelFa =
      queueStatus === 'LIMIT_UP_LOCK'
        ? 'قفل صف خرید'
        : queueStatus === 'LIMIT_DOWN_LOCK'
          ? 'قفل صف فروش'
          : queueStatus === 'EOD_PUMP_TRAP'
            ? 'تله پامپ پایانی'
            : 'صف عادی';

    const mjCode = rec.majmaCode[idx];
    const majmaStatus: V30MajmaStatus =
      mjCode === 1
        ? 'PRE_MAJMA_BLACKOUT'
        : mjCode === 2
          ? 'POST_MAJMA_LOCK'
          : 'CLEAR';
    const majmaLabelFa =
      majmaStatus === 'CLEAR'
        ? 'آزاد (بدون قفل مجمع)'
        : rec.majmaReasonByDate.get(day.date) ?? 'قفل مجمع فعال';

    // Held position state (from backtest heldPositionsMap or live vault)
    let heldShares = 0;
    let heldTranches = 0;
    let heldTranchesSold = 0;
    let heldAvgCost = 0;
    let heldPeak = priceToman;
    let heldEntryIdx = -1;
    let lastBuyIdx = -99;
    let initialPeakShares = 0;
    let exitTranche1Idx = -1;
    let partialBubbleExited = false;

    if (options.heldPositionsMap?.[sym]) {
      const hp = options.heldPositionsMap[sym];
      heldShares = hp.shares;
      heldTranches = hp.tranchesBought;
      heldTranchesSold = hp.tranchesSold;
      heldAvgCost = hp.avgCost;
      heldPeak = Math.max(hp.peakPrice, priceToman);
      heldEntryIdx = hp.entryIdx ?? hp.lastBuyIdx;
      lastBuyIdx = hp.lastBuyIdx;
      initialPeakShares = hp.initialPeakShares ?? hp.shares;
      exitTranche1Idx = hp.exitTranche1Idx ?? -1;
      partialBubbleExited = Boolean(hp.partialBubbleExited);
    } else if (options.vault?.positions[sym]) {
      const vp = options.vault.positions[sym];
      heldShares = vp.shares;
      heldTranches = vp.tranchesBought;
      heldTranchesSold = vp.partialExited ? 1 : 0;
      heldAvgCost = vp.avgCost;
      heldPeak = Math.max(vp.peakPrice, priceToman);
      heldEntryIdx = vp.entryIdx;
      lastBuyIdx = vp.entryIdx;
      initialPeakShares = vp.shares;
      exitTranche1Idx = vp.partialExited ? Math.max(0, idx - 3) : -1;
      partialBubbleExited = vp.partialExited;
    }
    const heldValueToman = heldShares * priceToman;
    const cooldownDaysRemaining =
      heldShares > 0 && lastBuyIdx >= 0 ? Math.max(0, 5 - (idx - lastBuyIdx)) : 0;

    // V31.4 Gold-Home Quality Whitelist:
    // - 4 Deep Sector ETFs (پالایش, پتروآگاه, استیل, متال)
    // - 5 Curated Export Leaders ON by default when enableIndividualStocks=true (فملی, فولاد, نوری, شپدیس, شپنا)
    // - Chronic laggards strictly excluded by default (کگل, فخوز, زاگرس, مارون, شاراک, پتروداریوش)
    const isExcludedLaggard = V314_EXCLUDED_LAGGARDS.has(sym);
    const isEliteSectorEtf = !isExcludedLaggard && rec.category === 'SECTOR_ETF' && V314_ELITE_SECTOR_ETFS.has(sym);
    const isCuratedExportLeader = !isExcludedLaggard && rec.isIndividualStock && V314_CURATED_EXPORT_LEADERS.has(sym);
    const isSmartStockFallbackActive = isCuratedExportLeader && checkboxes.enableIndividualStocks;

    // Determine whether symbol is enabled by active checkboxes & V31.4/V32.0 whitelist
    let enabledByCheckbox = true;
    if (rec.bucket === 'CORE_GOLD_SHIELD') {
      enabledByCheckbox = checkboxes.enableCoreBullionGold;
    } else if (rec.bucket === 'LEVERAGED_SNIPER') {
      enabledByCheckbox = checkboxes.enableLeveragedSniper;
    } else if (isSilver) {
      enabledByCheckbox = (checkboxes.enableSilverArbitrage ?? true) || heldShares > 0;
    } else if (isSaffron) {
      enabledByCheckbox = checkboxes.enableSaffronEtf;
    } else if (rec.isIndividualStock) {
      enabledByCheckbox = (checkboxes.enableIndividualStocks && isCuratedExportLeader) || heldShares > 0;
    } else if (rec.bucket === 'TACTICAL_ROTATION') {
      enabledByCheckbox = (checkboxes.enableSectorEtfs && isEliteSectorEtf) || heldShares > 0;
    }

    // 5 Mechanical Alarms -> Strictly Non-Blocking Confidence Score (0..100%)
    const activeAlarms: V31AlarmTag[] = [];
    let confidence =
      zone === 'BOTTOM_BUY'
        ? 54 + ((effectiveBottomRef - thermo) / Math.max(1, effectiveBottomRef)) * 18
        : zone === 'TOP_SELL'
          ? 56 + ((thermo - effectiveTopRef) / Math.max(1, 100 - effectiveTopRef)) * 20
          : 44;

    if (DEEP_SECTOR_ETF_LEADERS.has(sym)) {
      confidence += 4;
    }

    // Alarm 1: Intrinsic / Synthetic NAV Discount (<= -2.5% / <= -3.0%) or Bubble (>= +8.5%)
    if (checkboxes.enableNavDiscountAlarm) {
      if (isLev && navDiscountPct <= -2.5) {
        const boost = navDiscountPct <= -5.0 ? 18 : 15;
        confidence += boost;
        activeAlarms.push({
          id: 'NAV_DISCOUNT',
          labelFa: `تخفیف اهرمی ${navDiscountPct.toFixed(1)}٪ (تقویت ۵٪←۸٪)`,
          tone: 'positive',
          confidenceDelta: boost,
        });
      } else if (!isLev && navDiscountPct <= -3.0) {
        const boost = navDiscountPct <= -5.0 ? 18 : 13;
        confidence += boost;
        activeAlarms.push({
          id: 'NAV_DISCOUNT',
          labelFa: `تخفیف NAV ${navDiscountPct.toFixed(1)}٪`,
          tone: 'positive',
          confidenceDelta: boost,
        });
      } else if (navDiscountPct >= 8.5) {
        const delta = zone === 'TOP_SELL' ? 16 : -12;
        confidence += delta;
        activeAlarms.push({
          id: 'NAV_BUBBLE',
          labelFa: `حباب NAV +${navDiscountPct.toFixed(1)}٪`,
          tone: 'danger',
          confidenceDelta: delta,
        });
      }
    }

    // Alarm 2: Dual-FX Spread >= 35% (boosts export-driven Metals/Petro/Gold clusters)
    const isExportDriven =
      rec.cluster === 'EXPORT_METALS' ||
      rec.cluster === 'PETRO_REFINERY' ||
      rec.cluster === 'GOLD_FUNDS';
    if (dualFxAlarmActive && isExportDriven) {
      confidence += 10;
      activeAlarms.push({
        id: 'DUAL_FX_SPREAD',
        labelFa: `شکاف ارز ${dualFxSpreadPct.toFixed(0)}٪`,
        tone: 'info',
        confidenceDelta: 10,
      });
    }

    // Alarm 3: Quarterly Brokerage Margin Settlement Window
    if (isMarginWindow && (zone === 'BOTTOM_BUY' || thermo < 42)) {
      confidence += 9;
      activeAlarms.push({
        id: 'MARGIN_SETTLEMENT',
        labelFa: 'پنجره تسویه اعتبار کارگزاری',
        tone: 'info',
        confidenceDelta: 9,
      });
    }

    // Alarm 4: OWN Microstructure Alarms (Raw BPR >= 1.2 + Seller Exhaustion + Cluster Breadth >= 60% + Red-Day RS)
    if (checkboxes.enableOwnMicrostructureAlarms) {
      if (hasValidOwn && bpr3d >= 1.2 && zone === 'BOTTOM_BUY') {
        confidence += 10;
      }
      if (rec.sellerExhaustion[idx] === 1) {
        confidence += 12;
        activeAlarms.push({
          id: 'SELLER_EXHAUSTION',
          labelFa: 'خشک‌شدن فروشنده OWN',
          tone: 'positive',
          confidenceDelta: 12,
        });
      }
      const breadthPct = cache.clusterBreadthBelow40Pct[rec.cluster]?.[idx] ?? 0;
      if (breadthPct >= 60 && rec.bucket !== 'AKHZA_HUB') {
        confidence += 9;
        activeAlarms.push({
          id: 'CLUSTER_BREADTH',
          labelFa: `همگرایی خوشه ${breadthPct.toFixed(0)}٪`,
          tone: 'positive',
          confidenceDelta: 9,
        });
      }
      const redDayRs =
        marketBench1dRetPct <= -2.0 && rec.ret1dPct[idx] >= 0 && bpr3d >= 1.2;
      if (redDayRs && rec.bucket !== 'AKHZA_HUB') {
        confidence += 11;
        activeAlarms.push({
          id: 'RED_DAY_RS',
          labelFa: 'مقاومت در روز منفی بازار',
          tone: 'positive',
          confidenceDelta: 11,
        });
      }
    }

    // Protection Warning Tags
    if (checkboxes.enableProtectionsAndBrake) {
      if (queueStatus === 'LIMIT_UP_LOCK' || queueStatus === 'LIMIT_DOWN_LOCK') {
        activeAlarms.push({
          id: 'QUEUE_LOCK',
          labelFa: queueLabelFa,
          tone: 'danger',
          confidenceDelta: 0,
        });
      } else if (eodPumpTrap) {
        activeAlarms.push({
          id: 'EOD_PUMP_TRAP',
          labelFa: 'تله آخر وقت (+۲.۵٪)',
          tone: 'warning',
          confidenceDelta: 0,
        });
      }
      if (majmaStatus !== 'CLEAR') {
        activeAlarms.push({
          id: 'MAJMA_LOCK',
          labelFa: 'قفل مجمع',
          tone: 'danger',
          confidenceDelta: 0,
        });
      }
    }

    // V31.3 Bug Fix 3: Leveraged ETF Satellite (Max 10% Cap, Clean Round Gates)
    // Entry: (1) Thermometer <= 30 AND (2) rawBpr3D >= 1.0 AND (3) USD_FX 90D Momentum >= Akhza Yield (or deep oversold <= 20 override)
    const leveragedGate1DiscountOk = isLev && thermo <= levEntryThresh;
    const leveragedGate2AbsorptionOk = isLev && bpr3d >= 1.0;
    const leveragedGate3MacroOk =
      isLev && (usdMomDec >= akhzaDec || thermo <= levDeepOversoldThresh);
    const leveragedNavBoosterActive =
      isLev && checkboxes.enableNavDiscountAlarm && navDiscountPct <= -5.0;
    const leveragedSniperTrigger =
      isLev &&
      checkboxes.enableLeveragedSniper &&
      leveragedGate1DiscountOk &&
      leveragedGate2AbsorptionOk &&
      leveragedGate3MacroOk;

    if (leveragedSniperTrigger) {
      confidence = Math.max(confidence + (leveragedNavBoosterActive ? 20 : 12), 75);
      activeAlarms.push({
        id: 'LEVERAGED_SNIPER_READY',
        labelFa: leveragedNavBoosterActive
          ? 'شکار اهرمی کامل (تقویت ۱۰٪ با تخفیف NAV ≤ -۵٪)'
          : 'شکار اهرمی V31.3 (دماسنج ≤ ۳۰ + BPR ≥ ۱.۰)',
        tone: 'positive',
        confidenceDelta: leveragedNavBoosterActive ? 20 : 12,
      });
    }

    const confidencePct = Math.round(clamp(confidence, 5, 99));

    // Bucket sizing targets (V31.4/V32.0: Gold 60%, Curated Bourse 10%/slot, Silver 12% single / 15% cap, Saffron 10% cap, Optional Leveraged 5% cap)
    const levSlotWeight = 0.05;
    const targetWeight =
      rec.bucket === 'LEVERAGED_SNIPER'
        ? levSlotWeight
        : isSilver
          ? SILVER_SLEEVE_SINGLE_WEIGHT
          : isSaffron
            ? 0.1
            : rec.bucket === 'CORE_GOLD_SHIELD'
              ? 0.6
              : 0.1;
    const maxPosToman = totalEquity * targetWeight;

    // Determine Exact Action, Tranche Size, Asymmetric Trend-Riding Exit, and Persian Command
    let actionType: V31SignalRecord['actionType'] = 'HOLD';
    let recommendedTranche = 0;
    let recommendedPctOfTarget = 0;
    let recommendedToman = 0;
    let tranche1BoostApplied = false;
    let commandFa = 'نگهداری — سرمایه بیکار در خانه طلا (۶۰–۷۵٪)';
    let rationaleFa = `دماسنج ${thermo.toFixed(1)} در محدوده خنثی (${effectiveBottomRef.toFixed(0)} تا ${effectiveTopRef.toFixed(0)})؛ بدون اقدام عجولانه.`;
    let blockReasonFa: string | undefined;

    const protectionsOn = checkboxes.enableProtectionsAndBrake;

    if (rec.bucket === 'AKHZA_HUB') {
      actionType = 'HOLD';
      commandFa = 'سپر نقد اخزا V31.4 — هدف ۱۵٪ (کف ۱۰٪ · سقف نرم ۲۰٪)';
      rationaleFa = `نرخ موثر سالانه ${akhzaAnnualPct.toFixed(1)}٪؛ سپر نقد سبک برای مستمری و شکار اولیه و هدایت مازاد به خانه طلا.`;
    } else if (protectionsOn && majmaStatus === 'PRE_MAJMA_BLACKOUT' && heldShares > 0) {
      // Strictly enforce 5-day Pre-Majma Exit on held curated stocks
      if (queueStatus === 'LIMIT_DOWN_LOCK') {
        actionType = 'BLOCKED';
        blockReasonFa = 'قفل صف فروش پیش از مجمع — تلاش مجدد خروج کامل در جلسه بعد';
        commandFa = 'خروج اضطراری پیش از مجمع (معوق به‌علت صف فروش)';
        rationaleFa = blockReasonFa;
      } else {
        actionType = 'SELL_TRANCHE';
        recommendedTranche = 2;
        recommendedPctOfTarget = 100;
        recommendedToman = Math.round(heldValueToman);
        commandFa = 'خروج اجباری ۱۰۰٪ پیش از مجمع (قفل ۵ روزه) در T+1 ← اخزا/طلا';
        rationaleFa = `اجرای قفل ۵ روز پیش از مجمع (${majmaLabelFa}) برای جلوگیری از خواب سرمایه DPS و بلوکه‌شدن نماد.`;
      }
    } else if (!enabledByCheckbox && heldShares === 0) {
      actionType = 'HOLD';
      if (isExcludedLaggard || (rec.bucket === 'TACTICAL_ROTATION' && !isSaffron && !isSilver && !isEliteSectorEtf && !isCuratedExportLeader)) {
        commandFa = 'حذف‌شده در فیلتر کیفی V32.0 (خارج از لیست منتخب)';
        rationaleFa =
          'فقط ۴ صندوق بخشی پرعمق (پالایش، پتروآگاه، استیل، متال)، ۵ لیدر صادراتی (فملی، فولاد، نوری، شپدیس، شپنا)، زعفران فصلی و صندوق‌های نقره واقعی مجاز به ورود هستند.';
      } else {
        commandFa = 'غیرفعال با تیک کنترلی کاربر';
        rationaleFa = 'برای ورود سیگنال‌های این خوشه، تیک مربوطه را در پنل کنترلی بالا فعال کنید.';
      }
    } else if (protectionsOn && majmaStatus !== 'CLEAR') {
      actionType = 'BLOCKED';
      blockReasonFa = `مسدود توسط قفل خودکار مجمع (${majmaLabelFa})`;
      commandFa = 'ورود مسدود — قفل ۵ روز پیش / ۴ روز پس از مجمع';
      rationaleFa = blockReasonFa;
    } else if (isSilver) {
      // V32.0 Silver Arbitrage & GSR Sleeve (Max 15% cap, 12% single, strictly real uploaded Silver CSVs, ZERO initial stop-loss)
      const gsrRatioVal = rec.gsrRatio[idx];
      const gsrZVal = rec.gsrZScore[idx];
      const silverExtremeTopHit = heldShares > 0 && (gsrZVal <= -1.0 || thermo >= sectorExtremeTopThresh);
      const silverPostStep1Ema20Hit =
        heldShares > 0 && heldTranchesSold >= 1 && ema20 > 0 && priceToman < ema20;
      const silverTranche2ExitDue = silverExtremeTopHit || silverPostStep1Ema20Hit;
      const silverTranche1ExitDue =
        heldShares > 0 &&
        heldTranchesSold === 0 &&
        !silverExtremeTopHit &&
        (gsrZVal <= 0.0 || thermo >= sectorExitT1Thresh);

      if (silverTranche2ExitDue || silverTranche1ExitDue) {
        if (protectionsOn && queueStatus === 'LIMIT_DOWN_LOCK') {
          actionType = 'BLOCKED';
          blockReasonFa = 'قفل صف فروش نقره — تعویق و تلاش مجدد تا ۵ جلسه کاری';
          commandFa = 'خروج معوق نقره (قفل صف فروش)';
          rationaleFa = blockReasonFa;
        } else {
          const isStep2 = silverTranche2ExitDue;
          const basePeakShares = initialPeakShares > 0 ? initialPeakShares : heldShares;
          const step1Shares = Math.min(heldShares, Math.floor(basePeakShares * 0.5));
          const step1Val = step1Shares * priceToman;
          const remAfterStep1Val = Math.max(0, heldShares - step1Shares) * priceToman;
          const forceFullNoDust =
            isStep2 ||
            step1Val < effectiveMinOrderFloor ||
            remAfterStep1Val < effectiveMinOrderFloor;
          actionType = 'SELL_TRANCHE';
          recommendedTranche = forceFullNoDust ? 2 : 1;
          recommendedPctOfTarget = forceFullNoDust ? 100 : 50;
          recommendedToman = Math.round(forceFullNoDust ? heldValueToman : step1Val);
          commandFa = forceFullNoDust
            ? `خروج کامل اسلیو نقره (پله ۲ — GSR Z: ${gsrZVal.toFixed(2)} | دماسنج ${thermo.toFixed(0)}) در T+1 ← بازگشت به طلا`
            : `خروج پله ۱ اسلیو نقره (۵۰٪ — GSR Z: ${gsrZVal.toFixed(2)} یا دماسنج ≥ ۷۵) در T+1 ← اخزا/طلا`;
          rationaleFa = `بازگشت نسبت طلا به نقره (${gsrRatioVal.toFixed(2)} | Z=${gsrZVal.toFixed(2)})؛ ذخیره سود آرام بدون استاپ‌لاس و بازگشت سرمایه به خانه طلا.`;
        }
      } else if (enabledByCheckbox && gsrZVal >= 1.5 && thermo <= saffronEntryThresh) {
        if (protectionsOn && buySizeMultiplier <= 0) {
          actionType = 'BLOCKED';
          blockReasonFa = `توقف خرید توسط ترمز افت سرمایه (${macro.drawdownBrakeLabelFa})`;
          commandFa = 'خرید متوقف — ترمز افت سرمایه فعال';
          rationaleFa = blockReasonFa;
        } else if (protectionsOn && (queueStatus === 'LIMIT_UP_LOCK' || eodPumpTrap)) {
          actionType = 'BLOCKED';
          blockReasonFa =
            queueStatus === 'LIMIT_UP_LOCK'
              ? 'لغو ورود T+1 — قفل صف خرید نقره'
              : 'تاخیر به T+2 — تله پامپ آخر وقت (+۲.۵٪)';
          commandFa = blockReasonFa;
          rationaleFa = blockReasonFa;
        } else if (heldTranches > 0 && cooldownDaysRemaining > 0) {
          actionType = 'BLOCKED';
          blockReasonFa = `تایمر فاصله ۵ روزه پله نقره (${cooldownDaysRemaining} روز باقی‌مانده)`;
          commandFa = `انتظار ${cooldownDaysRemaining} روز کاری تا پله بعدی نقره`;
          rationaleFa = blockReasonFa;
        } else if (heldTranches >= 2) {
          actionType = 'HOLD';
          commandFa = 'نگهداری آرام اسلیو نقره (سقف تکمیل · بدون استاپ‌لاس)';
          rationaleFa = `نسبت GSR=${gsrRatioVal.toFixed(2)} (Z=${gsrZVal.toFixed(2)})؛ نگهداری آرام تا GSR Z ≤ 0 یا دماسنج ≥ ۷۵.`;
        } else {
          const nextT = Math.min(2, heldTranches + 1);
          const effectiveFrac = 0.5 * buySizeMultiplier;
          actionType = 'BUY_TRANCHE';
          recommendedTranche = nextT;
          recommendedPctOfTarget = Math.round(effectiveFrac * 100);
          recommendedToman = Math.round(maxPosToman * effectiveFrac);
          commandFa = `جمع‌آوری پله ${nextT} نقره (${recommendedPctOfTarget}٪ سهمیه · GSR Z=+${gsrZVal.toFixed(2)}) در T+1`;
          rationaleFa = `ارزانی تاریخی نقره نسبت به طلا (GSR Z=+${gsrZVal.toFixed(2)} ≥ +1.5) و دماسنج ${thermo.toFixed(1)} ≤ ۴۰؛ سقف اسلیو نقره ۱۵٪.`;
        }
      } else {
        actionType = 'HOLD';
        commandFa =
          heldShares > 0
            ? 'نگهداری آرام اسلیو نقره (بدون استاپ‌لاس · پایش GSR و آربیتراژ NAV)'
            : 'انتظار کف نقره (شرط GSR Z ≥ +1.5 و دماسنج ≤ ۴۰)';
        rationaleFa = `نسبت طلا به نقره ${gsrRatioVal > 0 ? gsrRatioVal.toFixed(2) : '—'} (Z=${gsrZVal.toFixed(2)}) | دماسنج ${thermo.toFixed(1)} | حباب NAV ${navDiscountPct >= 0 ? '+' : ''}${navDiscountPct.toFixed(1)}٪.`;
      }
    } else if (isLev) {
      // Bucket 5 Optional Leveraged ETF Satellite (5% Cap, OFF by default, 10% Trail, 30D Time-Stop ONLY here due to leverage decay)
      const holdSessions = heldEntryIdx >= 0 ? idx - heldEntryIdx : 0;
      const openGainPct =
        heldAvgCost > 0 ? ((priceToman - heldAvgCost) / heldAvgCost) * 100 : 0;
      const trailTriggered =
        heldShares > 0 && heldPeak > 0 && priceToman <= heldPeak * 0.9;
      const timeStopTriggered =
        heldShares > 0 && holdSessions >= 30 && openGainPct < 10.0;
      const fullTopOrBubble = heldShares > 0 && thermo >= levExitT2Thresh;
      const partialTopOrBubble =
        heldShares > 0 && !partialBubbleExited && thermo >= levExitT1Thresh;

      if (heldShares > 0 && (trailTriggered || timeStopTriggered || fullTopOrBubble)) {
        if (protectionsOn && queueStatus === 'LIMIT_DOWN_LOCK') {
          actionType = 'BLOCKED';
          blockReasonFa = 'قفل صف فروش اهرمی — تعویق خروج کامل به جلسه بعد';
          commandFa = 'خروج معوق اهرمی (قفل صف فروش)';
          rationaleFa = blockReasonFa;
        } else {
          actionType = 'SNIPER_BUBBLE_EXIT';
          recommendedTranche = 2;
          recommendedPctOfTarget = 100;
          recommendedToman = Math.round(heldValueToman);
          if (timeStopTriggered) {
            commandFa = 'حد زمان ۳۰ روزه اهرمی: خروج ۱۰۰٪ در T+1 ← بازگشت به طلا';
            rationaleFa = `نگهداری ${holdSessions} روز کاری بدون عبور از +۱۰٪ سود خالص (بازده فعلی ${openGainPct.toFixed(1)}٪)؛ خروج کامل و بازگشت وجه به اخزا/طلا.`;
          } else if (trailTriggered) {
            commandFa = 'خروج استاپ متحرک سخت ۱۰٪ اهرمی (۱۰۰٪) در T+1 ← بازگشت به طلا';
            rationaleFa = 'افت ۱۰٪ از سقف قیمتی معامله؛ بستن کامل پوزیشن اهرمی و هدایت وجه به اخزا ۱۵٪ و هسته طلا.';
          } else {
            commandFa = `خروج کامل سقف اهرمی (دماسنج ≥ ${levExitT2Thresh.toFixed(0)}) در T+1 ← بازگشت به طلا`;
            rationaleFa = `دماسنج ${thermo.toFixed(1)} ≥ ${levExitT2Thresh.toFixed(0)}؛ تسویه کامل ۱۰۰٪ باقی‌مانده و بازگشت به طلا.`;
          }
        }
      } else if (partialTopOrBubble) {
        if (protectionsOn && queueStatus === 'LIMIT_DOWN_LOCK') {
          actionType = 'BLOCKED';
          blockReasonFa = 'قفل صف فروش اهرمی — تعویق فروش ۵۰٪ به جلسه بعد';
          commandFa = 'خروج معوق اهرمی (قفل صف فروش)';
          rationaleFa = blockReasonFa;
        } else {
          const halfVal = heldValueToman * 0.5;
          const forceFullNoDust = halfVal < effectiveMinOrderFloor;
          actionType = 'SNIPER_BUBBLE_EXIT';
          recommendedTranche = forceFullNoDust ? 2 : 1;
          recommendedPctOfTarget = forceFullNoDust ? 100 : 50;
          recommendedToman = Math.round(forceFullNoDust ? heldValueToman : halfVal);
          commandFa = forceFullNoDust
            ? 'خروج کامل اهرمی (حذف خرده‌سفارش) در T+1 ← بازگشت به طلا'
            : `خروج پله ۱ اهرمی: فروش ۵۰٪ در T+1 (دماسنج ≥ ${levExitT1Thresh.toFixed(0)})`;
          rationaleFa = `دماسنج اهرمی ${thermo.toFixed(1)} ≥ ${levExitT1Thresh.toFixed(0)}؛ خروج ۵۰٪ سهمیه اولیه و بازگشت مازاد به طلا.`;
        }
      } else if (enabledByCheckbox && leveragedSniperTrigger && heldShares === 0) {
        if (protectionsOn && buySizeMultiplier <= 0) {
          actionType = 'BLOCKED';
          blockReasonFa = `توقف خرید توسط ترمز افت سرمایه (${macro.drawdownBrakeLabelFa})`;
          commandFa = 'مسدود توسط ترمز افت سرمایه';
          rationaleFa = blockReasonFa;
        } else if (protectionsOn && (queueStatus === 'LIMIT_UP_LOCK' || eodPumpTrap)) {
          actionType = 'BLOCKED';
          blockReasonFa =
            queueStatus === 'LIMIT_UP_LOCK'
              ? 'لغو ورود T+1 به دلیل قفل صف خرید'
              : 'تاخیر ورود به T+2 به دلیل تله پامپ آخر وقت (+۲.۵٪)';
          commandFa = blockReasonFa;
          rationaleFa = blockReasonFa;
        } else {
          actionType = 'SNIPER_BUY';
          recommendedTranche = 1;
          recommendedPctOfTarget = Math.round(100 * buySizeMultiplier);
          recommendedToman = Math.round(maxPosToman * buySizeMultiplier);
          tranche1BoostApplied = leveragedNavBoosterActive || confidencePct >= 80;
          commandFa = 'شکار اهرمی اختیاری V31.4 (سقف ۵٪ سبد) — اجرا در فردا T+1';
          rationaleFa = `دماسنج اهرمی ${thermo.toFixed(1)} ≤ ${levEntryThresh.toFixed(0)} + قدرت خریدار خام ${bpr3d.toFixed(2)} ≥ ۱.۰ + ${
            thermo <= levDeepOversoldThresh ? 'کف عمیق ≤ ۲۰' : 'رژیم دلاری ≥ اخزا'
          }.`;
        }
      } else {
        const missingGates: string[] = [];
        if (!leveragedGate1DiscountOk) missingGates.push(`دماسنج ≤ ${levEntryThresh.toFixed(0)} (فعلی ${thermo.toFixed(1)})`);
        if (!leveragedGate2AbsorptionOk) missingGates.push(`BPR خام ≥ ۱.۰ (فعلی ${bpr3d.toFixed(2)})`);
        if (!leveragedGate3MacroOk) missingGates.push('شتاب دلار ≥ اخزا یا دماسنج ≤ ۲۰');
        commandFa =
          heldShares > 0
            ? `نگهداری پوزیشن اهرمی (روز ${holdSessions} از ۳۰ · استاپ ۱۰٪)`
            : 'انتظار شکار اهرمی (سقف ۵٪ · دماسنج ≤ ۳۰ و BPR ≥ ۱.۰)';
        rationaleFa =
          heldShares > 0
            ? `سود باز ${openGainPct >= 0 ? '+' : ''}${openGainPct.toFixed(1)}٪ | استاپ سخت ۱۰٪ و حد زمان ۳۰ روز کاری فعال است.`
            : `شرایط منتظر: ${missingGates.join(' | ')}.`;
      }
    } else if (rec.bucket === 'CORE_GOLD_SHIELD') {
      // Bucket 1 — Bullion Gold Core (60% Target, 45% Hard Floor, 75% Upper Band / +12% Bubble -> 15% Trim max 1/60d, Auto-Replenish <= 55 & <= +5%)
      const coreBubbleExtreme = navDiscountPct >= 12.0;

      if (coreBubbleExtreme) {
        actionType = 'TRIM_BUBBLE';
        recommendedTranche = 1;
        recommendedPctOfTarget = 15;
        recommendedToman = Math.round(Math.max(heldValueToman, totalEquity * 0.6) * 0.15);
        commandFa = 'بازتوازن باندی ۱۵٪ هسته طلا (حباب ≥ +۱۲٪ یا وزن ≥ ۷۵٪ · کف سخت ۴۵٪) در T+1';
        rationaleFa = `حباب ذاتی طلا به +${navDiscountPct.toFixed(1)}٪ رسید؛ اصلاح کنترل‌شده ۱۵٪ حداکثر ۱ بار در ۶۰ جلسه کاری با حفظ کف سخت ۴۵٪.`;
      } else if (thermo <= goldReplenishThresh && navDiscountPct <= 5.0) {
        if (protectionsOn && buySizeMultiplier <= 0) {
          actionType = 'BLOCKED';
          blockReasonFa = `توقف خرید توسط ترمز افت سرمایه (${macro.drawdownBrakeLabelFa})`;
          commandFa = 'توقف خرید — حفظ کف ۴۵٪ هسته طلای شمش';
          rationaleFa = blockReasonFa;
        } else if (protectionsOn && (queueStatus === 'LIMIT_UP_LOCK' || eodPumpTrap)) {
          actionType = 'BLOCKED';
          blockReasonFa =
            queueStatus === 'LIMIT_UP_LOCK'
              ? 'قفل صف خرید — لغو ورود T+1'
              : 'تله پامپ پایانی (+۲.۵٪) — تاخیر به T+2';
          commandFa = blockReasonFa;
          rationaleFa = blockReasonFa;
        } else {
          actionType = 'BUY_TRANCHE';
          recommendedTranche = 1;
          recommendedPctOfTarget = Math.round(100 * buySizeMultiplier);
          recommendedToman = Math.round(totalEquity * 0.15 * buySizeMultiplier);
          commandFa = 'بازتکمیل هسته طلای شمش به سمت ۶۰٪ (از مازاد اخزا > ۱۵٪) در T+1';
          rationaleFa = `دماسنج طلا ${thermo.toFixed(1)} ≤ ${goldReplenishThresh.toFixed(0)} + حباب ${navDiscountPct.toFixed(1)}٪ ≤ +۵٪ (تجمیع هر ۵ جلسه).`;
        }
      } else {
        commandFa = 'خانه اصلی سرمایه: نگهداری هسته ۶۰–۷۵٪ طلای شمش (کف سخت ۴۵٪)';
        rationaleFa = `دماسنج طلا ${thermo.toFixed(1)} | حباب ${navDiscountPct >= 0 ? '+' : ''}${navDiscountPct.toFixed(1)}٪ (بازتوازن باندی ≥ ۷۵٪ یا حباب ≥ +۱۲٪ | بازتکمیل ≤ ۵۵ و حباب ≤ +۵٪).`;
      }
    } else if (isSaffron) {
      // Bucket 4 — Seasonal Saffron (Max 10% Cap During Mehr-Bahman Months 7-11, <= 40 Entry 50/50)
      // Calm Multi-Month Holding (ZERO Initial Stop-Loss & ZERO Trailing Stop-Loss):
      //   Step 1: 50% of initialPeakShares at T+1 when Thermometer >= 70
      //   Step 2: 100% remaining at T+1 on first of: (1) Extreme Top Zone (Thermometer >= 85) OR (2) Post-Step-1 EMA-20 Breakdown (step1Sold && adjFinal < EMA20)
      const saffronExtremeTopHit = heldShares > 0 && thermo >= saffronExtremeTopThresh;
      const saffronPostStep1Ema20Hit =
        heldShares > 0 && heldTranchesSold >= 1 && ema20 > 0 && priceToman < ema20;
      const saffronTranche2ExitDue = saffronExtremeTopHit || saffronPostStep1Ema20Hit;
      const saffronTranche1ExitDue =
        heldShares > 0 &&
        heldTranchesSold === 0 &&
        !saffronExtremeTopHit &&
        thermo >= saffronExitT1Thresh;

      if (saffronTranche2ExitDue || saffronTranche1ExitDue) {
        if (protectionsOn && queueStatus === 'LIMIT_DOWN_LOCK') {
          actionType = 'BLOCKED';
          blockReasonFa = 'قفل صف فروش زعفران — تعویق و تلاش مجدد تا ۵ جلسه کاری';
          commandFa = 'خروج معوق زعفران (قفل صف فروش)';
          rationaleFa = blockReasonFa;
        } else {
          const isStep2 = saffronTranche2ExitDue;
          const basePeakShares = initialPeakShares > 0 ? initialPeakShares : heldShares;
          const step1Shares = Math.min(heldShares, Math.floor(basePeakShares * 0.5));
          const step1Val = step1Shares * priceToman;
          const remAfterStep1Val = Math.max(0, heldShares - step1Shares) * priceToman;
          const forceFullNoDust =
            isStep2 ||
            step1Val < effectiveMinOrderFloor ||
            remAfterStep1Val < effectiveMinOrderFloor;
          actionType = 'SELL_TRANCHE';
          recommendedTranche = forceFullNoDust ? 2 : 1;
          recommendedPctOfTarget = forceFullNoDust ? 100 : 50;
          recommendedToman = Math.round(forceFullNoDust ? heldValueToman : step1Val);
          if (forceFullNoDust) {
            const exitTriggerReason = saffronExtremeTopHit
              ? `اوج هیجانی دماسنج ≥ ${saffronExtremeTopThresh.toFixed(0)}`
              : saffronPostStep1Ema20Hit
                ? 'شکست EMA-20 پس از ذخیره سود پله ۱'
                : 'حذف خرده‌سفارش زیر کف مجاز';
            commandFa = `خروج کامل زعفران (پله ۲ — ${exitTriggerReason}) در T+1 ← بازگشت به طلا`;
            rationaleFa = `تکمیل خروج آرام میان‌مدت زعفران (دماسنج ${thermo.toFixed(1)} | EMA-20: ${ema20.toFixed(0)}) و هدایت وجه به اخزا ۱۵٪ و بازگشت مستقیم به طلا.`;
          } else {
            commandFa = `خروج پله ۱ زعفران (۵۰٪ سهمیه اولیه — دماسنج ≥ ${saffronExitT1Thresh.toFixed(0)}) در T+1 ← اخزا/طلا`;
            rationaleFa = `دماسنج زعفران ${thermo.toFixed(1)} ≥ ${saffronExitT1Thresh.toFixed(0)}؛ فروش ۵۰٪ اول و نگهداری آرام ۵۰٪ دوم بدون استاپ‌لاس تا دماسنج ≥ ۸۵ یا شکست EMA-20.`;
          }
        }
      } else if (!saffronInSeasonToday || !enabledByCheckbox) {
        actionType = 'HOLD';
        commandFa =
          heldShares > 0
            ? 'نگهداری آرام میان‌مدت زعفران (بدون استاپ‌لاس · خروج در دماسنج ≥ ۷۰/۸۵ یا EMA-20 پس از پله ۱)'
            : 'خرید زعفران مسدود — خارج از پنجره فصلی مهر تا بهمن';
        rationaleFa = `فیلتر فصلی زعفران (ماه شمسی ${day.jMonth}): ورود جدید فقط در پنجره برداشت مهر تا بهمن (ماه‌های ۷ تا ۱۱) با دماسنج ≤ ۴۰ مجاز است.`;
      } else if (thermo <= saffronEntryThresh) {
        if (protectionsOn && buySizeMultiplier <= 0) {
          actionType = 'BLOCKED';
          blockReasonFa = `توقف خرید توسط ترمز افت سرمایه (${macro.drawdownBrakeLabelFa})`;
          commandFa = 'خرید متوقف — ترمز افت سرمایه فعال';
          rationaleFa = blockReasonFa;
        } else if (protectionsOn && (queueStatus === 'LIMIT_UP_LOCK' || eodPumpTrap)) {
          actionType = 'BLOCKED';
          blockReasonFa =
            queueStatus === 'LIMIT_UP_LOCK'
              ? 'لغو ورود T+1 — قفل صف خرید'
              : 'تاخیر به T+2 — تله پامپ آخر وقت (+۲.۵٪)';
          commandFa = blockReasonFa;
          rationaleFa = blockReasonFa;
        } else if (cooldownDaysRemaining > 0) {
          actionType = 'BLOCKED';
          blockReasonFa = `تایمر فاصله ۵ روزه پله زعفران (${cooldownDaysRemaining} روز باقی‌مانده)`;
          commandFa = `انتظار ${cooldownDaysRemaining} روز کاری تا پله بعدی`;
          rationaleFa = blockReasonFa;
        } else if (heldTranches >= 2) {
          actionType = 'HOLD';
          commandFa = 'نگهداری آرام میان‌مدت زعفران (سقف ۱۰٪ تکمیل · بدون استاپ‌لاس)';
          rationaleFa = 'سقف ۱۰٪ باکت زعفران تکمیل است؛ نگهداری آرام تا خروج پله ۱ در دماسنج ≥ ۷۰.';
        } else {
          const nextT = Math.min(2, heldTranches + 1);
          const effectiveFrac = 0.5 * buySizeMultiplier;
          actionType = 'BUY_TRANCHE';
          recommendedTranche = nextT;
          recommendedPctOfTarget = Math.round(effectiveFrac * 100);
          recommendedToman = Math.round(maxPosToman * effectiveFrac);
          commandFa = `جمع‌آوری فصلی زعفران پله ${nextT} (${recommendedPctOfTarget}٪ سهمیه · سقف ۱۰٪) در T+1`;
          rationaleFa = `پنجره برداشت مهر تا بهمن فعال + دماسنج زعفران ${thermo.toFixed(1)} ≤ ${saffronEntryThresh.toFixed(0)}${
            isLaggingGoldSma90 ? ' + جا‌مانده از طلا (مجاز به تامین از طلا > ۴۵٪)' : ''
          }.`;
        }
      } else if (heldShares > 0) {
        actionType = 'HOLD';
        commandFa =
          heldTranchesSold >= 1
            ? 'نگهداری آرام ۵۰٪ دوم زعفران (بدون استاپ‌لاس · خروج در EMA-20 یا دماسنج ≥ ۸۵)'
            : 'نگهداری آرام میان‌مدت زعفران (بدون استاپ‌لاس · خروج پله ۱ در دماسنج ≥ ۷۰)';
        rationaleFa =
          heldTranchesSold >= 1
            ? `پله ۱ خارج شده؛ نگهداری آرام ۵۰٪ باقی‌مانده تا شکست EMA-20 (${ema20.toFixed(0)}) یا دماسنج ≥ ۸۵.`
            : `نگهداری آرام بدون استاپ‌لاس تا ورود دماسنج به محدوده سقف ≥ ${saffronExitT1Thresh.toFixed(0)}.`;
      }
    } else {
      // Bucket 3 — Curated Elite Bourse Leaders (4 Deep Sector ETFs + 5 Curated Export Leaders, Max 25% Combined Cap)
      // 2-Tranche Entry: T1 (50%->60% @ Conf >= 80%) at <= 35; T2 (50% after 5d cooldown) at <= 25 (zero hard BPR blockers)
      // Calm Multi-Month Holding (ZERO Initial Stop-Loss & ZERO Trailing Stop-Loss):
      //   Step 1: 50% of initialPeakShares at T+1 when Thermometer >= 75
      //   Step 2: 100% remaining at T+1 on first of:
      //     (1) Extreme Top Zone: Thermometer >= 85
      //     (2) Post-Step-1 Trend Break: Step 1 already fired AND adjFinal < EMA20
      //     (3) Mandatory Calendar Guard (Single Stocks only): 5 trading days before annual Majma (handled above)
      const extremeTopHit = heldShares > 0 && thermo >= sectorExtremeTopThresh;
      const postStep1Ema20Hit =
        heldShares > 0 && heldTranchesSold >= 1 && ema20 > 0 && priceToman < ema20;
      const tranche2ExitDue = extremeTopHit || postStep1Ema20Hit;
      const tranche1ExitDue =
        heldShares > 0 &&
        heldTranchesSold === 0 &&
        !extremeTopHit &&
        thermo >= sectorExitT1Thresh;

      const canBuyT1 = enabledByCheckbox && heldTranches === 0 && thermo <= sectorT1Thresh;
      const canBuyT2 = enabledByCheckbox && heldTranches === 1 && thermo <= sectorT2Thresh;
      const entryEligible = canBuyT1 || canBuyT2;

      if (tranche2ExitDue || tranche1ExitDue) {
        if (protectionsOn && queueStatus === 'LIMIT_DOWN_LOCK') {
          actionType = 'BLOCKED';
          blockReasonFa = 'قفل صف فروش — تعویق و تلاش مجدد تا ۵ جلسه کاری';
          commandFa = 'خروج معوق (قفل صف فروش)';
          rationaleFa = blockReasonFa;
        } else {
          const isStep2 = tranche2ExitDue;
          const basePeakShares = initialPeakShares > 0 ? initialPeakShares : heldShares;
          const step1Shares = Math.min(heldShares, Math.floor(basePeakShares * 0.5));
          const step1Val = step1Shares * priceToman;
          const remAfterStep1Val = Math.max(0, heldShares - step1Shares) * priceToman;
          const forceFullNoDust =
            isStep2 ||
            step1Val < effectiveMinOrderFloor ||
            remAfterStep1Val < effectiveMinOrderFloor;

          actionType = 'SELL_TRANCHE';
          recommendedTranche = forceFullNoDust ? 2 : 1;
          recommendedPctOfTarget = forceFullNoDust ? 100 : 50;
          recommendedToman = Math.round(forceFullNoDust ? heldValueToman : step1Val);
          if (forceFullNoDust) {
            const exitTriggerReason = extremeTopHit
              ? `اوج هیجانی دماسنج ≥ ${sectorExtremeTopThresh.toFixed(0)}`
              : postStep1Ema20Hit
                ? 'شکست EMA-20 پس از ذخیره سود پله ۱'
                : 'حذف خرده‌سفارش زیر کف مجاز';
            commandFa = `خروج آرام پله ۲ (۱۰۰٪ باقی‌مانده — ${exitTriggerReason}) در T+1 ← بازگشت به طلا`;
            rationaleFa = `تکمیل خروج میان‌مدت (دماسنج ${thermo.toFixed(1)} | EMA-20: ${ema20.toFixed(0)}) و هدایت وجه به اخزا ۱۵٪ و بازگشت مستقیم به طلا.`;
          } else {
            commandFa = `خروج پله ۱ (۵۰٪ سهمیه اولیه — دماسنج ≥ ${sectorExitT1Thresh.toFixed(0)}) در T+1 ← اخزا/طلا`;
            rationaleFa = `دماسنج ${thermo.toFixed(1)} ≥ ${sectorExitT1Thresh.toFixed(0)}؛ ذخیره ۵۰٪ سود و نگهداری آرام ۵۰٪ باقی‌مانده بدون استاپ‌لاس تا شکست EMA-20 یا دماسنج ≥ ۸۵.`;
          }
        }
      } else if (entryEligible) {
        if (protectionsOn && buySizeMultiplier <= 0) {
          actionType = 'BLOCKED';
          blockReasonFa = `توقف خرید توسط ترمز افت سرمایه (${macro.drawdownBrakeLabelFa})`;
          commandFa = 'خرید متوقف — ترمز افت سرمایه فعال';
          rationaleFa = blockReasonFa;
        } else if (protectionsOn && (queueStatus === 'LIMIT_UP_LOCK' || eodPumpTrap)) {
          actionType = 'BLOCKED';
          blockReasonFa =
            queueStatus === 'LIMIT_UP_LOCK'
              ? 'لغو ورود T+1 — قفل صف خرید'
              : 'تاخیر به T+2 — تله پامپ آخر وقت (+۲.۵٪)';
          commandFa = blockReasonFa;
          rationaleFa = blockReasonFa;
        } else if (heldTranches > 0 && cooldownDaysRemaining > 0) {
          actionType = 'BLOCKED';
          blockReasonFa = `تایمر فاصله ۵ روزه پله‌ای فعال (${cooldownDaysRemaining} روز کاری تا پله ۲)`;
          commandFa = `انتظار ${cooldownDaysRemaining} روز کاری تا پله ۲`;
          rationaleFa = blockReasonFa;
        } else {
          const nextT = Math.min(2, heldTranches + 1);
          const isT1Boost = nextT === 1 && confidencePct >= 80;
          tranche1BoostApplied = isT1Boost;
          const baseFrac = nextT === 1 ? (isT1Boost ? 0.6 : 0.5) : 0.5;
          const effectiveFrac = baseFrac * buySizeMultiplier;
          actionType = 'BUY_TRANCHE';
          recommendedTranche = nextT;
          recommendedPctOfTarget = Math.round(effectiveFrac * 100);
          recommendedToman = Math.round(maxPosToman * effectiveFrac);
          const leaderBadge = rec.isIndividualStock ? ' [لیدر صادراتی منتخب]' : ' [صندوق بخشی منتخب]';
          commandFa = `خرید پله ${nextT} (${recommendedPctOfTarget}٪ سهمیه${
            isT1Boost ? ' — تقویت اطمینان ≥۸۰٪' : ''
          })${leaderBadge} | اجرا در فردا T+1`;
          rationaleFa = `دماسنج ${thermo.toFixed(1)} ≤ ${
            nextT === 1 ? sectorT1Thresh.toFixed(0) : sectorT2Thresh.toFixed(0)
          } | BPR خام ${bpr3d.toFixed(2)} | اطمینان ${confidencePct}٪${
            isLaggingGoldSma90 ? ' | جا‌مانده از طلا (مجاز به تامین مستقیم از مازاد طلا > ۴۵٪)' : ' | تامین فقط از اخزا > ۱۰٪'
          }.`;
        }
      } else if (heldShares > 0) {
        actionType = 'HOLD';
        commandFa =
          heldTranchesSold >= 1
            ? 'نگهداری آرام ۵۰٪ دوم (بدون استاپ‌لاس · خروج در EMA-20 یا دماسنج ≥ ۸۵)'
            : `نگهداری آرام میان‌مدت (بدون استاپ‌لاس · خروج پله ۱ در دماسنج ≥ ${sectorExitT1Thresh.toFixed(0)})`;
        rationaleFa =
          heldTranchesSold >= 1
            ? `پله ۱ خارج شده؛ ۵۰٪ باقی‌مانده به‌صورت آرام و بدون استاپ‌لاس تا شکست EMA-20 (${ema20.toFixed(0)}) یا دماسنج ≥ ۸۵ نگهداری می‌شود.`
            : `موقعیت فعال بدون استاپ‌لاس در برابر نوسانات عادی نگهداری می‌شود؛ پایش برای خروج پله ۱ در دماسنج ≥ ${sectorExitT1Thresh.toFixed(0)} و قفل ۵ روز پیش از مجمع.`;
      }
    }

    // V32.0 Homogeneous Silver-to-Silver NAV Arbitrage Switch check (only when held & real NAV exists)
    let silverNavSwitchTarget: string | null = null;
    let silverNavSwitchSpreadPct: number | null = null;
    if (isSilver && heldShares > 0 && navSource === 'LIVE_NAV' && (checkboxes.enableSilverArbitrage ?? true)) {
      const silverPeers: SilverPeerQuoteSnapshot[] = [];
      for (const sSym of cache.symbols) {
        const sRec = cache.bySymbol[sSym];
        if (!sRec || (sRec.cluster !== 'SILVER_ETF' && !isSilverSymbol(sSym))) continue;
        const sLiveQ = quoteBySym.get(sSym);
        const sPx =
          sLiveQ?.lastPriceToman && sLiveQ.lastPriceToman > 0
            ? sLiveQ.lastPriceToman
            : sRec.price[idx];
        if (!(sPx > 0)) continue;
        let sNavDisc = sRec.navDiscountPct[idx];
        let sHasRealNav = sRec.navSourceCode[idx] === 2;
        const sLiveNav =
          options.explicitNavBySymbol?.[sSym] ??
          (sLiveQ?.navRial && sLiveQ.navRial > 0 ? sLiveQ.navRial / 10 : undefined);
        if (sLiveNav && sLiveNav > 0) {
          const sPct = ((sPx - sLiveNav) / sLiveNav) * 100;
          if (Number.isFinite(sPct) && Math.abs(sPct) <= 65) {
            sNavDisc = Number(sPct.toFixed(2));
            sHasRealNav = true;
          }
        }
        silverPeers.push({
          symbol: sSym,
          priceToman: sPx,
          navDiscountPct: sNavDisc,
          hasRealNav: sHasRealNav,
          adtv20Toman: sRec.adtv20Toman[idx],
          isLimitUpLocked: sRec.queueCode[idx] === 1,
          isLimitDownLocked: sRec.queueCode[idx] === 2,
        });
      }
      const arbDecision = evaluateSilverNavArbitrageSwitch(
        sym,
        silverPeers,
        options.daysSinceLastSilverSwitch ?? SILVER_NAV_ARB_COOLDOWN_DAYS,
        0.24
      );
      if (arbDecision.shouldSwitch && arbDecision.toSymbol) {
        silverNavSwitchTarget = arbDecision.toSymbol;
        silverNavSwitchSpreadPct = arbDecision.netSpreadAfterFeesPct;
      }
    }

    // V32.0 Unified Signal Arbiter Score (0..100) + Hard Anti-Trap Veto
    const instNetFlowVal = rec.instNetFlowPct[idx];
    const hawkesVal = rec.hawkesExcitation[idx];
    const levyScoreVal = rec.levyGoldLeadScore[idx];
    const silverGsrRatioVal = isSilver && rec.gsrRatio[idx] > 0 ? rec.gsrRatio[idx] : null;
    const silverGsrZVal = isSilver && rec.gsrRatio[idx] > 0 ? rec.gsrZScore[idx] : null;

    const unifiedRes = computeUnifiedSignalScore({
      symbol: sym,
      thermometer: thermo,
      entryThreshold: effectiveBottomRef,
      isLaggingGoldSma90,
      isSilver,
      silverGsrZScore: silverGsrZVal,
      levyGoldLeadScore: levyScoreVal,
      hasValidOwn,
      bpr3d,
      iofi5dPct,
      sellerExhaustion: rec.sellerExhaustion[idx] === 1,
      instNetFlowPct: instNetFlowVal,
      hawkesExcitationScore: hawkesVal,
      queueStatus,
      navDiscountPct,
      actionType,
      isDeepLeader: DEEP_SECTOR_ETF_LEADERS.has(sym) || V314_CURATED_EXPORT_LEADERS.has(sym),
    });

    // Hard Anti-Trap Veto: explicitly block T+1 BUY if limit-up euphoria + heavy institutional dumping
    if (
      protectionsOn &&
      unifiedRes.breakdown.antiTrapVetoed &&
      (actionType === 'BUY_TRANCHE' || actionType === 'SNIPER_BUY')
    ) {
      actionType = 'BLOCKED';
      blockReasonFa = unifiedRes.breakdown.antiTrapReasonFa ?? 'تله صف خرید و تخلیه حقوقی — ورود T+1 مسدود شد';
      commandFa = 'تله صف خرید — ورود T+1 مسدود شد';
      rationaleFa = blockReasonFa;
      recommendedToman = 0;
      recommendedPctOfTarget = 0;
    }

    const row: V31SignalRecord = {
      symbol: sym,
      nameFa: rec.nameFa,
      cluster: rec.cluster,
      clusterLabelFa: CLUSTER_LABELS_FA[rec.cluster],
      bucket: rec.bucket,
      bucketLabelFa: BUCKET_LABELS_FA[rec.bucket],
      category: rec.category,
      date: day.date,
      jDate: day.jDate,
      priceToman,
      thermometer: thermo,
      zone,
      zoneLabelFa,
      confidencePct,
      activeAlarms,
      navDiscountPct,
      navSource,
      dualFxSpreadPct: Number(dualFxSpreadPct.toFixed(1)),
      hasValidOwn,
      bpr3d,
      logBpr3D: Number(rec.logBpr3d[idx].toFixed(4)),
      iofi5dPct,
      logVolZ60: Number(logVolZ60.toFixed(2)),
      ema8: Number(ema8.toFixed(0)),
      ema10: Number(ema10.toFixed(0)),
      ema20: Number(ema20.toFixed(0)),
      isLaggingGoldSma90,
      adtv20Toman,
      queueStatus,
      queueLabelFa,
      eodPumpTrap,
      majmaStatus,
      majmaLabelFa,
      leveragedGate1DiscountOk,
      leveragedGate2AbsorptionOk,
      leveragedGate3MacroOk,
      leveragedSniperTrigger,
      enabledByCheckbox,
      isSmartStockFallbackActive,
      saffronInSeason: isSaffron ? saffronInSeasonToday : undefined,
      heldShares,
      heldTranches,
      heldValueToman,
      cooldownDaysRemaining,
      buySizeMultiplier,
      tranche1BoostApplied,
      actionType,
      recommendedTranche,
      recommendedPctOfTarget,
      recommendedToman,
      commandFa,
      rationaleFa,
      blockReasonFa,
      unifiedScore: unifiedRes.unifiedScore,
      unifiedBreakdown: unifiedRes.breakdown,
      verdictBadgeFa: unifiedRes.verdictBadgeFa,
      antiTrapVetoed: unifiedRes.breakdown.antiTrapVetoed,
      antiTrapReasonFa: unifiedRes.breakdown.antiTrapReasonFa,
      instNetFlowPct: instNetFlowVal,
      hawkesExcitationScore: hawkesVal,
      levyGoldLeadScore: levyScoreVal,
      silverGsrRatio: silverGsrRatioVal,
      silverGsrZScore: silverGsrZVal,
      silverNavSwitchTarget,
      silverNavSwitchSpreadPct,
    };

    signals.push(row);
    if (actionType === 'BUY_TRANCHE' || actionType === 'SNIPER_BUY') {
      entrySignals.push(row);
    }
    if (
      actionType === 'SELL_TRANCHE' ||
      actionType === 'SNIPER_BUBBLE_EXIT' ||
      actionType === 'TRIM_BUBBLE'
    ) {
      exitSignals.push(row);
    }
    if (actionType === 'SNIPER_BUY' || actionType === 'SNIPER_BUBBLE_EXIT') {
      sniperSignals.push(row);
    }
  }

  // V32.0 Unified Signal Arbiter: rank ALL scarce-capital buy candidates strictly by unifiedScore DESC
  const rankedEntries = rankUnifiedBuyCandidates(entrySignals);
  entrySignals.length = 0;
  for (let rIdx = 0; rIdx < rankedEntries.length; rIdx++) {
    rankedEntries[rIdx].unifiedRank = rIdx + 1;
    entrySignals.push(rankedEntries[rIdx]);
  }

  const actionPriority = (r: V31SignalRecord): number => {
    if (r.actionType === 'SNIPER_BUY' || r.actionType === 'SNIPER_BUBBLE_EXIT') return 0;
    if (r.actionType === 'BUY_TRANCHE') return 1;
    if (r.actionType === 'SELL_TRANCHE' || r.actionType === 'TRIM_BUBBLE') return 2;
    if (r.actionType === 'BLOCKED') return 3;
    if (r.enabledByCheckbox) return 4;
    return 5;
  };
  signals.sort((a, b) => {
    const p = actionPriority(a) - actionPriority(b);
    if (p !== 0) return p;
    const sa = a.unifiedScore ?? a.confidencePct;
    const sb = b.unifiedScore ?? b.confidencePct;
    if (sb !== sa) return sb - sa;
    return a.thermometer - b.thermometer;
  });
  exitSignals.sort((a, b) => b.thermometer - a.thermometer);

  return {
    blocked: false,
    missingSeriesFa: [],
    dateIdx: idx,
    date: day.date,
    jDate: day.jDate,
    activeCheckboxes: checkboxes,
    macro,
    signals,
    entrySignals,
    exitSignals,
    sniperSignals,
  };
}

interface V31SimPosition {
  symbol: string;
  cluster: V30ClusterId;
  bucket: V31BucketId;
  category: AssetCategory;
  industry: IndustryGroup;
  shares: number;
  initialPeakShares: number;
  avgCost: number;
  tranchesBought: number;
  tranchesSold: number;
  entryDate: string;
  entryJDate: string;
  entryIdx: number;
  lastBuyIdx: number;
  exitTranche1Idx: number;
  lastSellIdx: number;
  peakPrice: number;
  troughPrice: number;
  troughJDate: string;
  partialBubbleExited: boolean;
  campaignInvestedToman: number;
  campaignRealizedPnlToman: number;
}

interface V31PendingOrder {
  symbol: string;
  cluster: V30ClusterId;
  bucket: V31BucketId;
  side: 'BUY' | 'SELL';
  orderKind:
    | 'EQUITY_BUY'
    | 'EQUITY_SELL'
    | 'SNIPER_BUY'
    | 'SNIPER_SELL'
    | 'GOLD_CORE_REPLENISH'
    | 'GOLD_RETURN_REINVEST'
    | 'GOLD_TACTICAL_BUY'
    | 'GOLD_TACTICAL_SELL'
    | 'GOLD_CORE_BUBBLE_TRIM'
    | 'DRAWDOWN_TRIM';
  tranche: number;
  targetCapital?: number;
  sellFraction?: number;
  allowGoldFunding?: boolean;
  reason: string;
  executeAfterIdx: number;
  attemptsLeft: number;
  deferredFrictionPenalty: number;
  signalIdx: number;
}

interface V31InternalSimOptions {
  startIdxOverride?: number;
  endIdxOverride?: number;
  thresholdScale?: number;
  skipSensitivity?: boolean;
  skipBlindOos?: boolean;
  skipV313GateProbes?: boolean;
  checkboxes?: V31Checkboxes;
}

function getOneWayFrictionRate(
  category: AssetCategory,
  flags: FeatureFlags,
  extraPenalty = 0,
  isSilver = false
): number {
  let base = 0.0025; // 0.50% round-trip honest baseline floor
  if (isSilver) base = 0.0012; // Verified TSE/IME Silver ETF ~0.12% each side (tax-exempt, ~0.24% RT)
  else if (category === 'GOLD_BENCHMARK') base = 0.0025;
  else if (category === 'FIXED_INCOME_ETF') base = 0.0012;
  else if (category === 'STOCK') base = 0.0055;
  else base = 0.0032; // SECTOR_ETF / LEVERAGED_ETF / COMMODITY_ETF

  if (flags.STRESS_BRUTAL_5PCT_RT) base = 0.025; // 5.0% brutal round-trip
  else if (flags.STRESS_PESSIMISTIC_3PCT_RT) base = 0.015; // 3.0% pessimistic round-trip

  return base + extraPenalty;
}

/**
 * Full Strictly Causal Banker Online V31 Backtest Engine:
 * - Calls `evaluateBankerV31Signals(ctx, i, checkboxes, ...)` at every day `i` (100% Live Parity!).
 * - Executes EVERY order (equities, leveraged sniper, tactical gold, bubble trims, drawdown brake) at T+1 (or T+2 on EOD pump trap).
 * - Implements all 3 Surgical Fixes:
 *   1) ADTV 10% Spillover to next eligible high-liquidity SECTOR_ETF in same cluster (or 2-session split)
 *   2) Inflation-Calibrated Tactical Gold Exit (> 85 AND (Bubble > +8.5% OR USD < Akhza))
 *   3) Fixed MAE on split/dividend-adjusted adjFinal with worst ticker & dates + ±10% sensitivity10Pct + Blind OOS 1404–1405
 */
export function runV31Backtest(
  ctx: PrecomputedMarket,
  flags: FeatureFlags,
  simOpts: V31InternalSimOptions = {}
): BacktestResult {
  const t0 = performance.now();
  const checkboxes: V31Checkboxes = {
    ...DEFAULT_V31_CHECKBOXES,
    ...(flags.v31Checkboxes ?? {}),
    ...(simOpts.checkboxes ?? {}),
  };

  if (ctx.blockedReason || ctx.calendar.length < 2 || !ctx.goldBenchmarkSymbol) {
    const emptyVault: VaultState = {
      initialCapital: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
      freeCash: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
      lockedTrancheReserve: 0,
      safeSkimVault: 0,
      goldShieldValue: 0,
      goldShieldUnits: 0,
      goldParkValue: 0,
      goldParkUnits: 0,
      totalPensionWithdrawn: 0,
      fixedIncomeInterestEarned: 0,
      lastAccrualDate: '',
      positions: {},
      dpsReceivables: [],
      pendingSettlements: [],
      cooldownUntilIdx: {},
      tradeHistory: [],
    };
    return {
      blocked: true,
      blockReason:
        ctx.blockedReason ??
        'توقف ایمن V31: فایل واقعی طلا و صندوق‌های بورس تهران بارگذاری نشده است.',
      goldBenchmarkSymbol: ctx.goldBenchmarkSymbol,
      overlapStartDate: ctx.overlapStartDate,
      overlapStartJDate: ctx.overlapStartJDate,
      overlapEndDate: ctx.overlapEndDate,
      overlapEndJDate: ctx.overlapEndJDate,
      auditRows: ctx.auditRows,
      cagrPct: 0,
      realCagrPct: 0,
      goldCagrPct: 0,
      realGoldCagrPct: 0,
      winRatePct: 0,
      maxDdPct: 0,
      goldMaxDdPct: 0,
      sharpeRatio: 0,
      totalTrades: 0,
      finalEquity: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
      finalRealEquity: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
      finalGoldBenchmark: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
      totalPensionPaid: 0,
      killSwitchTriggeredCount: 0,
      equityCurve: [],
      pnlAttribution: [],
      yearlyPerformance: [],
      trades: [],
      sensitivity: [],
      sanityReport: runPreExecutionSanityGuard(ctx.datasets),
      finalVault: emptyVault,
    };
  }

  const cache = getOrBuildV31Cache(ctx);
  const goldSym = ctx.goldBenchmarkSymbol;
  const preferredGoldSym = cache.preferredGoldSym;

  // Determine simulation range (Exclude 1399 rally by default unless overridden for Blind OOS)
  let startIdx = 0;
  if (typeof simOpts.startIdxOverride === 'number') {
    startIdx = clamp(simOpts.startIdxOverride, 0, cache.n - 2);
  } else if (flags.EXCLUDE_1399_RALLY) {
    const found = ctx.calendar.findIndex((c) => c.jYear >= 1400);
    startIdx = found >= 0 ? found : 0;
  }
  const endIdx =
    typeof simOpts.endIdxOverride === 'number'
      ? clamp(simOpts.endIdxOverride, startIdx + 1, cache.n - 1)
      : cache.n - 1;

  const baseCapital: number = ENGINE_CONFIG.BASE_CAPITAL_TOMAN; // 66B Toman
  const pensionVaultInit = 6_000_000_000; // 6B Safe Skim pension reserve
  const activeCap = baseCapital - pensionVaultInit; // 60B active portfolio

  // BUG FIX 2: Continuous real Gold Benchmark series (never 0% / never flat 66B!)
  const usePreferredGoldDirect = (cache.bySymbol[preferredGoldSym]?.price[startIdx] ?? 0) > 0;
  const getGoldUnitPx = (barIdx: number): number => {
    if (usePreferredGoldDirect) {
      const p = cache.bySymbol[preferredGoldSym]?.price[barIdx] ?? 0;
      if (p > 0) return p;
    }
    return cache.goldBenchSeries[barIdx] || 10_000;
  };
  const startGoldPx = getGoldUnitPx(startIdx);
  const startBenchGoldPx = cache.goldBenchSeries[startIdx] || startGoldPx;

  // V31.4 Gold-Home Capital Architecture:
  // Bucket 1: Bullion Gold Core (60% Target, floats naturally up to 75%, Hard 45% Floor; starts at 70% Gold / ~20.9% Akhza / 6B Pension Vault)
  // Bucket 2: Lean Akhza Cash Buffer (15% Target, 10% Hard Floor, 20% Soft Cap)
  let goldCoreAnchorUnits = checkboxes.enableCoreBullionGold
    ? (baseCapital * 0.7) / startGoldPx
    : 0;
  let tacticalGoldUnits = 0;
  let akhzaHubCash = Math.max(
    0,
    activeCap - goldCoreAnchorUnits * startGoldPx
  );
  let pensionVault = pensionVaultInit;

  // Passive 60/40 and 66/34 Gold-Akhza Benchmarks (wired to real chain-linked Gold Benchmark series)
  const p60GoldUnits = (baseCapital * 0.6) / startBenchGoldPx;
  let p60Cash = baseCapital * 0.4;
  const p66GoldUnits = (baseCapital * 0.66) / startBenchGoldPx;
  let p66Cash = baseCapital * 0.34;
  const gold100Units = baseCapital / startBenchGoldPx;

  const positions: Record<string, V31SimPosition> = {};
  const pendingOrders: V31PendingOrder[] = [];
  const trades: TradeRecord[] = [];
  const equityCurve: EquityPoint[] = [];

  // PnL Attribution ledgers (exact conservation to 100%)
  const realizedByBucket: Record<
    'GOLD_CORE_AND_TACTICAL' | 'SECTOR_ETF' | 'LEVERAGED_ETF' | 'SAFFRON_ETF' | 'SILVER_ETF' | 'STOCK' | 'AKHZA_HUB',
    { pnl: number; trades: number; wins: number }
  > = {
    GOLD_CORE_AND_TACTICAL: { pnl: 0, trades: 0, wins: 0 },
    SECTOR_ETF: { pnl: 0, trades: 0, wins: 0 },
    LEVERAGED_ETF: { pnl: 0, trades: 0, wins: 0 },
    SAFFRON_ETF: { pnl: 0, trades: 0, wins: 0 },
    SILVER_ETF: { pnl: 0, trades: 0, wins: 0 },
    STOCK: { pnl: 0, trades: 0, wins: 0 },
    AKHZA_HUB: { pnl: 0, trades: 0, wins: 0 },
  };
  let goldCostBasisToman = (goldCoreAnchorUnits + tacticalGoldUnits) * startGoldPx;
  let goldRealizedPnlToman = 0;
  let totalAkhzaInterestEarned = 0;
  let totalPensionPaid = 0;

  let brakeState: V31DrawdownBrakeState = createV31DrawdownBrakeState(baseCapital);
  let prevEquity = baseCapital;
  let peakEquity = baseCapital;
  let maxDdPct = 0;
  let peakGoldBench = baseCapital;
  let goldMaxDdPct = 0;

  // Fixed MAE tracker (strictly on valid positive split/dividend-adjusted adjFinal)
  let maxOpenMaePct = 0;
  let maeWorstTicker: string | null = null;
  let maeEntryJDate: string | null = null;
  let maeTroughJDate: string | null = null;

  // Audit counters (V31.4 Gold-Home Round Locked)
  let deferredLimitDownExits = 0;
  let adtv10CappedOrders = 0;
  let adtv10SpilloverOrders = 0;
  let tacticalGoldRotationsCount = 0;
  let coreGoldBubbleTrimsCount = 0;
  let coreGoldReplenishCount = 0;
  let goldToBourseFundingCount = 0;
  let bourseToGoldReturnCount = 0;
  let minCoreGoldWeightPct = checkboxes.enableCoreBullionGold ? 70 : 0;
  let sectorEtfTradesCount = 0;
  let saffronTradesCount = 0;
  let silverTradesCount = 0;
  let silverGsrEntriesCount = 0;
  let silverNavArbitrageSwitchesCount = 0;
  let lastSilverSwitchIdx = -999;
  let antiTrapVetoesCount = 0;
  let unifiedScoreSum = 0;
  let unifiedScoreSamples = 0;
  let leveragedSniperEntries = 0;
  let leveragedSniperBubbleExits = 0;
  let leveragedTimeStopExitsCount = 0;
  let dustOrdersEliminatedCount = 0;
  let duplicateSpilloverPreventedCount = 0;
  let smartStockFallbackTradesCount = 0;
  let tranche1BoostCount = 0;
  let eodPumpTrapsBlocked = 0;
  let lastCoreGoldTrimIdx = -999;
  let lastGoldReplenishIdx = -99;
  let lastPensionMonthKey = '';
  let nowruzMaxGapPct = 0;
  let totalSlippageCostToman = 0;
  let abortedOrdersCount = 0;

  // Closed campaign tracker (excluding dust entries < 100M Toman)
  const closedCampaigns: { holdDays: number; returnDec: number }[] = [];

  const dailyExcessReturns: number[] = [];
  const startCpi = cache.cpiSeries[startIdx] > 0 ? cache.cpiSeries[startIdx] : 100;

  const yearlyStats = new Map<
    number,
    {
      startEq: number;
      endEq: number;
      peakEq: number;
      maxDdPct: number;
      startGold: number;
      endGold: number;
      startCpi: number;
      endCpi: number;
      trades: number;
    }
  >();

  const getAttrKey = (pos: { category: AssetCategory; cluster: V30ClusterId }) => {
    if (pos.cluster === 'LEVERAGED_ETF' || pos.category === 'LEVERAGED_ETF') return 'LEVERAGED_ETF';
    if (pos.cluster === 'SILVER_ETF') return 'SILVER_ETF';
    if (pos.cluster === 'SAFFRON_ETF' || pos.category === 'COMMODITY_ETF') return 'SAFFRON_ETF';
    if (pos.category === 'SECTOR_ETF') return 'SECTOR_ETF';
    return 'STOCK';
  };

  // Exact cash-flow-adjusted 4-bucket risk attribution trackers (Bullion Gold, Akhza, Sector ETFs, Export Stocks + Other)
  const mapSymbolToRiskBucket = (
    symbol: string
  ): 'bullionGold' | 'sectorEtfs' | 'exportStocks' | 'other' => {
    const rec = cache.bySymbol[symbol];
    if (
      rec?.bucket === 'CORE_GOLD_SHIELD' ||
      rec?.category === 'GOLD_BENCHMARK' ||
      BULLION_GOLD_ETFS.has(symbol) ||
      symbol === preferredGoldSym
    ) {
      return 'bullionGold';
    }
    if (rec?.category === 'SECTOR_ETF') return 'sectorEtfs';
    if (rec?.category === 'STOCK') return 'exportStocks';
    return 'other';
  };

  let prevRiskBucketVals = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
    other: 0,
  };
  const cumRiskBucketPnl = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
    other: 0,
  };

  for (let i = startIdx; i <= endIdx; i++) {
    const tradesBeforeToday = trades.length;
    const day = ctx.calendar[i];
    const goldPx = getGoldUnitPx(i);
    const benchGoldPx = cache.goldBenchSeries[i] || startBenchGoldPx;
    const akhzaDaily = cache.akhzaDailyYield[i];
    const cpiNow = cache.cpiSeries[i] > 0 ? cache.cpiSeries[i] : startCpi;

    // 1. Daily compounding in Central Akhza Cash Hub + Passive Benchmarks
    if (i > startIdx) {
      const hubGain = Math.max(0, akhzaHubCash) * akhzaDaily;
      akhzaHubCash += hubGain;
      const penGain = Math.max(0, pensionVault) * akhzaDaily;
      pensionVault += penGain;
      totalAkhzaInterestEarned += hubGain + penGain;
      realizedByBucket.AKHZA_HUB.pnl += hubGain + penGain;

      p60Cash *= 1 + akhzaDaily;
      p66Cash *= 1 + akhzaDaily;
    }

    // Monthly inflation-adjusted Safe Skim pension payout (immune to Drawdown Brake)
    let pensionPaidToday = 0;
    const monthKey = `${day.jYear}-${day.jMonth}`;
    if (flags.Safe_Skim && i > startIdx && monthKey !== lastPensionMonthKey && day.jDay >= 25) {
      lastPensionMonthKey = monthKey;
      const inflationMult = Math.max(1, cpiNow / startCpi);
      const payout = Math.min(pensionVault, Math.round(110_000_000 * inflationMult));
      if (payout > 0) {
        pensionVault -= payout;
        totalPensionPaid += payout;
        pensionPaidToday = payout;
      }
    }

    // 2. Execute Pending T+1 / T+2 Orders Scheduled for Today (`executeAfterIdx <= i`)
    // FIX 2: Deduplicate & aggregate due orders strictly by unique `(symbol, side)` BEFORE execution,
    // track processed overflow sources once per session, and enforce cumulative 10% ADTV cap per symbol per day.
    const nextPending: V31PendingOrder[] = [];
    const dueOrdersMap = new Map<string, V31PendingOrder>();
    const dueOrderKeys: string[] = [];

    for (let p = 0; p < pendingOrders.length; p++) {
      const ord = pendingOrders[p];
      if (ord.executeAfterIdx > i) {
        nextPending.push(ord);
        continue;
      }
      const key = `${ord.symbol}:${ord.side}`;
      const existing = dueOrdersMap.get(key);
      if (!existing) {
        dueOrdersMap.set(key, { ...ord });
        dueOrderKeys.push(key);
      } else {
        duplicateSpilloverPreventedCount++;
        if (ord.side === 'BUY') {
          existing.targetCapital = (existing.targetCapital ?? 0) + (ord.targetCapital ?? 0);
          existing.tranche = Math.max(existing.tranche, ord.tranche);
          existing.attemptsLeft = Math.max(existing.attemptsLeft, ord.attemptsLeft);
          if (!existing.reason.includes(ord.reason)) {
            existing.reason = `${existing.reason} + ${ord.reason}`;
          }
        } else {
          existing.sellFraction = Math.max(existing.sellFraction ?? 0, ord.sellFraction ?? 0);
          existing.tranche = Math.max(existing.tranche, ord.tranche);
          existing.attemptsLeft = Math.max(existing.attemptsLeft, ord.attemptsLeft);
          if (ord.orderKind === 'SNIPER_SELL' || ord.orderKind === 'GOLD_CORE_BUBBLE_TRIM') {
            existing.orderKind = ord.orderKind;
          }
        }
      }
    }

    const processedOverflowSourceSyms = new Set<string>();
    const dailySpentBySymbol = new Map<string, number>();
    const adtvCappedSymbolsToday = new Set<string>();
    let exitedBourseProceedsToday = 0;

    // Execute due SELL orders before BUY orders on the same session so freed Akhza cash funds buys before touching excess Gold
    dueOrderKeys.sort((a, b) => {
      const sideA = dueOrdersMap.get(a)!.side === 'SELL' ? 0 : 1;
      const sideB = dueOrdersMap.get(b)!.side === 'SELL' ? 0 : 1;
      return sideA - sideB;
    });

    const mergeIntoNextPendingBuy = (newOrd: V31PendingOrder) => {
      const match = nextPending.find(
        (o) =>
          o.side === 'BUY' &&
          o.symbol === newOrd.symbol &&
          o.executeAfterIdx === newOrd.executeAfterIdx
      );
      if (match) {
        duplicateSpilloverPreventedCount++;
        match.targetCapital = (match.targetCapital ?? 0) + (newOrd.targetCapital ?? 0);
        match.allowGoldFunding = Boolean(match.allowGoldFunding || newOrd.allowGoldFunding);
        if (!match.reason.includes(newOrd.reason)) {
          match.reason = `${match.reason} + ${newOrd.reason}`;
        }
      } else {
        nextPending.push(newOrd);
      }
    };

    const computeLiveEquityForExec = (): number => {
      let heldValExec = 0;
      for (const hp of Object.values(positions)) {
        heldValExec += hp.shares * (cache.bySymbol[hp.symbol]?.price[i] || hp.avgCost);
      }
      return (
        akhzaHubCash +
        (goldCoreAnchorUnits + tacticalGoldUnits) * goldPx +
        pensionVault +
        heldValExec
      );
    };

    for (let dIdx = 0; dIdx < dueOrderKeys.length; dIdx++) {
      const ord = dueOrdersMap.get(dueOrderKeys[dIdx])!;
      const rec = cache.bySymbol[ord.symbol];
      const execPx = rec?.price[i] || 0;
      if (execPx <= 0) {
        if (ord.attemptsLeft > 1) {
          nextPending.push({ ...ord, executeAfterIdx: i + 1, attemptsLeft: ord.attemptsLeft - 1 });
        } else {
          abortedOrdersCount++;
        }
        continue;
      }

      const qCode = rec.queueCode[i];
      const isLimitUpToday = checkboxes.enableProtectionsAndBrake && qCode === 1;
      const isLimitDownToday = checkboxes.enableProtectionsAndBrake && qCode === 2;
      const latencyDays = Math.max(1, i - ord.signalIdx);

      // BUY orders
      if (ord.side === 'BUY') {
        if (isLimitUpToday) {
          abortedOrdersCount++;
          continue; // Skip buy on limit-up lock
        }

        const isGoldBuy =
          ord.orderKind === 'GOLD_TACTICAL_BUY' ||
          ord.orderKind === 'GOLD_CORE_REPLENISH' ||
          ord.orderKind === 'GOLD_RETURN_REINVEST';
        const cat = isGoldBuy ? 'GOLD_BENCHMARK' : rec.category;
        const isSilverBuy = rec.cluster === 'SILVER_ETF' || isSilverSymbol(ord.symbol);
        const oneWayFric = getOneWayFrictionRate(cat, flags, ord.deferredFrictionPenalty, isSilverBuy);

        const eqExecNow = computeLiveEquityForExec();
        const akhzaFloorNow = eqExecNow * 0.1; // Bucket 2 Hard 10% Floor
        const availAkhzaAboveFloor = Math.max(0, akhzaHubCash - akhzaFloorNow);

        // V31.4 Direct Gold -> Bourse Funding (strictly keeping Gold >= 45% floor & ONLY when lagging Gold SMA90)
        const goldRecExec = cache.bySymbol[preferredGoldSym];
        const isGoldLimitDown =
          checkboxes.enableProtectionsAndBrake && (goldRecExec?.queueCode[i] ?? 0) === 2;
        const goldFric = getOneWayFrictionRate('GOLD_BENCHMARK', flags, 0);
        const maxGoldSellGross =
          !isGoldBuy &&
          checkboxes.enableCoreBullionGold &&
          ord.allowGoldFunding &&
          !isGoldLimitDown
            ? Math.max(0, goldCoreAnchorUnits * goldPx - eqExecNow * 0.45)
            : 0;
        const maxNetFromGold =
          maxGoldSellGross >= V31_MIN_ORDER_FLOOR_TOMAN
            ? maxGoldSellGross * (1 - goldFric)
            : 0;

        const maxFundingBudget = isGoldBuy
          ? availAkhzaAboveFloor
          : availAkhzaAboveFloor + maxNetFromGold;
        const desiredCash = Math.min(ord.targetCapital ?? 0, maxFundingBudget);
        if (desiredCash < V31_MIN_ORDER_FLOOR_TOMAN) continue;

        // Strict Daily 10% ADTV Cap with Single-Pass Spillover (Zero Duplicates, strictly within V31.4 Curated Whitelist)
        const adtvCap = rec.adtv20Toman[i] > 0 ? rec.adtv20Toman[i] * 0.1 : desiredCash;
        const spentSoFarToday = dailySpentBySymbol.get(ord.symbol) ?? 0;
        const remainingAdtvBudget = Math.max(0, adtvCap - spentSoFarToday);
        let spendCash = desiredCash;

        if (desiredCash > remainingAdtvBudget && adtvCap > 0) {
          adtv10CappedOrders++;
          adtvCappedSymbolsToday.add(ord.symbol);
          spendCash = Math.min(desiredCash, remainingAdtvBudget);
          const spilloverCash = desiredCash - spendCash;

          if (
            !processedOverflowSourceSyms.has(ord.symbol) &&
            spilloverCash >= V31_MIN_ORDER_FLOOR_TOMAN * 1.15 &&
            ord.orderKind === 'EQUITY_BUY' &&
            rec.category === 'SECTOR_ETF'
          ) {
            processedOverflowSourceSyms.add(ord.symbol);
            // 1) Try next highest-liquidity whitelisted Elite Sector ETF in same cluster
            const peerSym = cache.symbols
              .filter(
                (s) =>
                  s !== ord.symbol &&
                  !adtvCappedSymbolsToday.has(s) &&
                  V314_ELITE_SECTOR_ETFS.has(s) &&
                  cache.bySymbol[s].cluster === ord.cluster &&
                  cache.bySymbol[s].category === 'SECTOR_ETF' &&
                  cache.bySymbol[s].price[i] > 0 &&
                  cache.bySymbol[s].queueCode[i] !== 1
              )
              .sort((a, b) => cache.bySymbol[b].adtv20Toman[i] - cache.bySymbol[a].adtv20Toman[i])[0];

            if (peerSym) {
              adtv10SpilloverOrders++;
              mergeIntoNextPendingBuy({
                ...ord,
                symbol: peerSym,
                targetCapital: spilloverCash,
                allowGoldFunding: cache.bySymbol[peerSym].isLaggingGoldSma90[i] === 1,
                reason: `سرریز ADTV 10% از «${ord.symbol}» به صندوق منتخب هم‌گروه «${peerSym}»`,
                executeAfterIdx: i + 1,
                attemptsLeft: 2,
                signalIdx: i,
              });
            } else if (checkboxes.enableIndividualStocks) {
              // 2) Route ADTV spillover to highest-liquidity Curated Export Leader (Majma-clear)
              const stockPeer = cache.symbols
                .filter(
                  (s) =>
                    V314_CURATED_EXPORT_LEADERS.has(s) &&
                    cache.bySymbol[s].cluster === ord.cluster &&
                    cache.bySymbol[s].price[i] > 0 &&
                    cache.bySymbol[s].queueCode[i] !== 1 &&
                    (!checkboxes.enableProtectionsAndBrake || cache.bySymbol[s].majmaCode[i] === 0)
                )
                .sort((a, b) => cache.bySymbol[b].adtv20Toman[i] - cache.bySymbol[a].adtv20Toman[i])[0];

              if (stockPeer) {
                adtv10SpilloverOrders++;
                mergeIntoNextPendingBuy({
                  ...ord,
                  symbol: stockPeer,
                  targetCapital: spilloverCash,
                  allowGoldFunding: cache.bySymbol[stockPeer].isLaggingGoldSma90[i] === 1,
                  reason: `سرریز ADTV 10% از «${ord.symbol}» به لیدر صادراتی منتخب «${stockPeer}»`,
                  executeAfterIdx: i + 1,
                  attemptsLeft: 2,
                  signalIdx: i,
                });
              } else if (ord.attemptsLeft > 1) {
                adtv10SpilloverOrders++;
                mergeIntoNextPendingBuy({
                  ...ord,
                  targetCapital: spilloverCash,
                  reason: `تقسیم ۲ جلسه‌ای سقف ADTV 10% برای «${ord.symbol}»`,
                  executeAfterIdx: i + 1,
                  attemptsLeft: 1,
                  signalIdx: i,
                });
              }
            } else if (ord.attemptsLeft > 1) {
              adtv10SpilloverOrders++;
              mergeIntoNextPendingBuy({
                ...ord,
                targetCapital: spilloverCash,
                reason: `تقسیم ۲ جلسه‌ای سقف ADTV 10% برای «${ord.symbol}»`,
                executeAfterIdx: i + 1,
                attemptsLeft: 1,
                signalIdx: i,
              });
            }
          }
        }

        // STRICT POST-ADTV-CAP & POST-SLIPPAGE ZERO-DUST FLOOR CHECK (100M Toman)
        const fee = spendCash * oneWayFric;
        const netInvested = spendCash - fee;
        if (netInvested < V31_MIN_ORDER_FLOOR_TOMAN) {
          dustOrdersEliminatedCount++;
          continue;
        }

        if (isGoldBuy) {
          if (spendCash > akhzaHubCash || spendCash < V31_MIN_ORDER_FLOOR_TOMAN) continue;
          const addedUnits = netInvested / goldPx;
          if (addedUnits * goldPx < V31_MIN_ORDER_FLOOR_TOMAN) {
            dustOrdersEliminatedCount++;
            continue;
          }
          akhzaHubCash -= spendCash;
          dailySpentBySymbol.set(ord.symbol, spentSoFarToday + spendCash);
          totalSlippageCostToman += fee;

          goldCoreAnchorUnits += addedUnits;
          if (ord.orderKind === 'GOLD_RETURN_REINVEST') {
            bourseToGoldReturnCount++;
          } else {
            coreGoldReplenishCount++;
            lastGoldReplenishIdx = i;
          }
          goldCostBasisToman += spendCash;
          tacticalGoldRotationsCount++;
          realizedByBucket.GOLD_CORE_AND_TACTICAL.trades++;
          trades.push({
            id: `v31-${trades.length + 1}`,
            date: day.date,
            jDate: day.jDate,
            symbol: ord.symbol,
            category: 'GOLD_BENCHMARK',
            side: 'BUY',
            shares: Math.round(addedUnits),
            price: goldPx,
            grossAmount: spendCash,
            feeAndSlippage: fee,
            realizedPnl: 0,
            reason: ord.reason,
            tranche: ord.tranche,
            slippageBps: Math.round(oneWayFric * 10_000),
            latencyDays,
          });
        } else {
          // Enforce strict post-cap, post-slippage, post-rounding floor (115M for fresh entries so even -10% stop stays >= 100M, 100M for add-ons)
          const existingPos = positions[ord.symbol];
          const minGrossRequired = existingPos
            ? V31_MIN_ORDER_FLOOR_TOMAN
            : V31_MIN_ORDER_FLOOR_TOMAN * 1.15;
          const sharesBought = Math.floor(netInvested / execPx);
          const actualGross = sharesBought * execPx;
          if (sharesBought <= 0 || actualGross < minGrossRequired) {
            dustOrdersEliminatedCount++;
            continue;
          }
          const actualFee = actualGross * oneWayFric;
          const actualSpent = actualGross + actualFee;

          // Fund shortfall directly from excess Bullion Gold (> 45% floor) if needed & allowed
          if (actualSpent > availAkhzaAboveFloor) {
            const cashShortfall = actualSpent - availAkhzaAboveFloor;
            const neededGoldGross = Math.max(
              V31_MIN_ORDER_FLOOR_TOMAN,
              cashShortfall / Math.max(0.5, 1 - goldFric)
            );
            if (neededGoldGross > maxGoldSellGross || maxGoldSellGross < V31_MIN_ORDER_FLOOR_TOMAN) {
              continue; // Insufficient Gold above 45% hard floor
            }
            const goldUnitsSold = Math.min(goldCoreAnchorUnits, neededGoldGross / goldPx);
            const actualGoldGross = goldUnitsSold * goldPx;
            if (actualGoldGross < V31_MIN_ORDER_FLOOR_TOMAN) continue;

            const goldSellFee = actualGoldGross * goldFric;
            const goldNetProceeds = actualGoldGross - goldSellFee;
            const totalUnitsBefore = Math.max(1e-9, goldCoreAnchorUnits + tacticalGoldUnits);
            const avgGoldCost = goldCostBasisToman / totalUnitsBefore;
            const soldGoldCost = goldUnitsSold * avgGoldCost;
            const goldPnl = goldNetProceeds - soldGoldCost;

            goldCoreAnchorUnits = Math.max(0, goldCoreAnchorUnits - goldUnitsSold);
            goldCostBasisToman = Math.max(0, goldCostBasisToman - soldGoldCost);
            goldRealizedPnlToman += goldPnl;
            akhzaHubCash += goldNetProceeds;
            totalSlippageCostToman += goldSellFee;
            goldToBourseFundingCount++;
            tacticalGoldRotationsCount++;
            realizedByBucket.GOLD_CORE_AND_TACTICAL.trades++;
            if (goldPnl > 0) realizedByBucket.GOLD_CORE_AND_TACTICAL.wins++;

            trades.push({
              id: `v31-${trades.length + 1}`,
              date: day.date,
              jDate: day.jDate,
              symbol: preferredGoldSym,
              category: 'GOLD_BENCHMARK',
              side: 'SELL',
              shares: Math.round(goldUnitsSold),
              price: goldPx,
              grossAmount: actualGoldGross,
              feeAndSlippage: goldSellFee,
              realizedPnl: goldPnl,
              reason: `تامین مستقیم از مازاد طلا (> ۴۵٪ کف سخت) برای شکار «${ord.symbol}» (جا‌مانده از SMA90 طلا)`,
              tranche: 1,
              slippageBps: Math.round(goldFric * 10_000),
              latencyDays: 1,
            });
          }

          if (actualSpent > akhzaHubCash) continue;
          akhzaHubCash -= actualSpent;
          dailySpentBySymbol.set(ord.symbol, spentSoFarToday + actualSpent);
          totalSlippageCostToman += actualFee;

          if (existingPos) {
            const totalShares = existingPos.shares + sharesBought;
            existingPos.avgCost =
              (existingPos.shares * existingPos.avgCost + actualSpent) / totalShares;
            existingPos.shares = totalShares;
            existingPos.initialPeakShares = Math.max(existingPos.initialPeakShares, totalShares);
            existingPos.tranchesBought = Math.min(3, existingPos.tranchesBought + 1);
            existingPos.lastBuyIdx = i;
            existingPos.peakPrice = Math.max(existingPos.peakPrice, execPx);
            existingPos.campaignInvestedToman += actualSpent;
          } else {
            positions[ord.symbol] = {
              symbol: ord.symbol,
              cluster: rec.cluster,
              bucket: rec.bucket,
              category: rec.category,
              industry: rec.industry,
              shares: sharesBought,
              initialPeakShares: sharesBought,
              avgCost: actualSpent / sharesBought,
              tranchesBought: 1,
              tranchesSold: 0,
              entryDate: day.date,
              entryJDate: day.jDate,
              entryIdx: i,
              lastBuyIdx: i,
              exitTranche1Idx: -1,
              lastSellIdx: -1,
              peakPrice: execPx,
              troughPrice: execPx,
              troughJDate: day.jDate,
              partialBubbleExited: false,
              campaignInvestedToman: actualSpent,
              campaignRealizedPnlToman: 0,
            };
          }

          if (ord.orderKind === 'SNIPER_BUY') leveragedSniperEntries++;
          if (rec.category === 'SECTOR_ETF') sectorEtfTradesCount++;
          if (rec.cluster === 'SILVER_ETF' || isSilverSymbol(ord.symbol)) {
            silverTradesCount++;
            if (ord.reason.includes('آربیتراژ همگن نقره')) {
              silverNavArbitrageSwitchesCount++;
              lastSilverSwitchIdx = i;
            } else {
              silverGsrEntriesCount++;
            }
          } else if (rec.cluster === 'SAFFRON_ETF' || rec.category === 'COMMODITY_ETF') {
            saffronTradesCount++;
          }
          if (rec.isIndividualStock) smartStockFallbackTradesCount++;
          trades.push({
            id: `v31-${trades.length + 1}`,
            date: day.date,
            jDate: day.jDate,
            symbol: ord.symbol,
            category: rec.category,
            side: 'BUY',
            shares: sharesBought,
            price: execPx,
            grossAmount: actualGross,
            feeAndSlippage: actualFee,
            realizedPnl: 0,
            reason: ord.reason,
            tranche: ord.tranche,
            slippageBps: Math.round(oneWayFric * 10_000),
            latencyDays,
          });
        }
        continue;
      }

      // SELL orders
      if (isLimitDownToday && ord.attemptsLeft > 1) {
        deferredLimitDownExits++;
        nextPending.push({
          ...ord,
          executeAfterIdx: i + 1,
          attemptsLeft: ord.attemptsLeft - 1,
          deferredFrictionPenalty: ord.deferredFrictionPenalty + 0.0025, // +25bps extra queue slippage penalty
        });
        continue;
      }

      if (
        ord.orderKind === 'GOLD_TACTICAL_SELL' ||
        ord.orderKind === 'GOLD_CORE_BUBBLE_TRIM' ||
        (ord.orderKind === 'DRAWDOWN_TRIM' && ord.bucket === 'CORE_GOLD_SHIELD')
      ) {
        const isCoreBandTrim = ord.orderKind === 'GOLD_CORE_BUBBLE_TRIM';
        if (goldCoreAnchorUnits <= 0) continue;

        // V31.4 Gold-Home Hard 45% Core Floor & Max 1x 15% Band Trim per 60 Trading Sessions
        if (isCoreBandTrim && i - lastCoreGoldTrimIdx < 60) continue;
        const eqBefore = computeLiveEquityForExec();
        const hardFloorUnits = (eqBefore * 0.45) / goldPx;
        const maxTrimmableUnits = Math.max(0, goldCoreAnchorUnits - hardFloorUnits);
        const trimFrac = isCoreBandTrim ? 0.15 : clamp(ord.sellFraction ?? 0.15, 0.1, 0.25);
        const unitsToSell = Math.min(goldCoreAnchorUnits * trimFrac, maxTrimmableUnits);
        if (unitsToSell * goldPx < V31_MIN_ORDER_FLOOR_TOMAN) continue;

        const oneWayFric = getOneWayFrictionRate('GOLD_BENCHMARK', flags, ord.deferredFrictionPenalty);
        const gross = unitsToSell * goldPx;
        const fee = gross * oneWayFric;
        const netProceeds = gross - fee;

        const totalUnitsBefore = Math.max(1e-9, goldCoreAnchorUnits + tacticalGoldUnits);
        const avgGoldCost = goldCostBasisToman / totalUnitsBefore;
        const soldCost = unitsToSell * avgGoldCost;
        const pnl = netProceeds - soldCost;

        goldCoreAnchorUnits = Math.max(0, goldCoreAnchorUnits - unitsToSell);
        if (isCoreBandTrim) {
          lastCoreGoldTrimIdx = i;
          coreGoldBubbleTrimsCount++;
        }
        goldCostBasisToman = Math.max(0, goldCostBasisToman - soldCost);
        goldRealizedPnlToman += pnl;

        akhzaHubCash += netProceeds;
        totalSlippageCostToman += fee;
        tacticalGoldRotationsCount++;
        realizedByBucket.GOLD_CORE_AND_TACTICAL.trades++;
        if (pnl > 0) realizedByBucket.GOLD_CORE_AND_TACTICAL.wins++;

        trades.push({
          id: `v31-${trades.length + 1}`,
          date: day.date,
          jDate: day.jDate,
          symbol: ord.symbol,
          category: 'GOLD_BENCHMARK',
          side: 'SELL',
          shares: Math.round(unitsToSell),
          price: goldPx,
          grossAmount: gross,
          feeAndSlippage: fee,
          realizedPnl: pnl,
          reason: ord.reason,
          tranche: ord.tranche,
          slippageBps: Math.round(oneWayFric * 10_000),
          latencyDays,
        });
        continue;
      }

      // Equity / Sector ETF / Saffron / Leveraged Sniper SELL (Zero Exponential Dust Liquidation)
      const pos = positions[ord.symbol];
      if (!pos || pos.shares <= 0) continue;

      const frac = clamp(ord.sellFraction ?? 1.0, 0.1, 1.0);
      let sharesToSell: number;
      if (frac >= 0.95 || pos.tranchesSold >= 1) {
        // Step 2 or full close: always liquidate 100% of remaining shares
        sharesToSell = pos.shares;
      } else {
        // Step 1: sell fraction of `initialPeakShares` (never repeated % of decaying remainder)
        if (pos.initialPeakShares <= 0) pos.initialPeakShares = pos.shares;
        sharesToSell = Math.min(pos.shares, Math.max(1, Math.floor(pos.initialPeakShares * frac)));
      }

      // Mandatory 100M Toman Minimum Order & Residual Liquidation Floor
      const orderValToman = sharesToSell * execPx;
      const remainingValToman = Math.max(0, pos.shares - sharesToSell) * execPx;
      if (
        sharesToSell < pos.shares &&
        (orderValToman < V31_MIN_ORDER_FLOOR_TOMAN || remainingValToman < V31_MIN_ORDER_FLOOR_TOMAN)
      ) {
        sharesToSell = pos.shares;
        dustOrdersEliminatedCount++;
      }

      const isSilverSell = pos.cluster === 'SILVER_ETF' || isSilverSymbol(ord.symbol);
      const oneWayFric = getOneWayFrictionRate(pos.category, flags, ord.deferredFrictionPenalty, isSilverSell);
      const gross = sharesToSell * execPx;
      const fee = gross * oneWayFric;
      const netProceeds = gross - fee;
      const costPart = sharesToSell * pos.avgCost;
      const pnl = netProceeds - costPart;

      akhzaHubCash += netProceeds;
      exitedBourseProceedsToday += netProceeds;
      totalSlippageCostToman += fee;

      const attrKey = getAttrKey(pos);
      realizedByBucket[attrKey].pnl += pnl;
      realizedByBucket[attrKey].trades++;
      if (pnl > 0) realizedByBucket[attrKey].wins++;

      if (ord.orderKind === 'SNIPER_SELL') {
        leveragedSniperBubbleExits++;
        if (ord.reason.includes('حد زمان ۳۰ روزه')) {
          leveragedTimeStopExitsCount++;
        }
      }
      if (isSilverSell) {
        silverTradesCount++;
      } else if (pos.cluster === 'SAFFRON_ETF' || pos.category === 'COMMODITY_ETF') {
        saffronTradesCount++;
      }

      pos.shares -= sharesToSell;
      pos.tranchesSold++;
      pos.lastSellIdx = i;
      pos.campaignRealizedPnlToman += pnl;
      if (pos.exitTranche1Idx < 0 && pos.shares > 0) {
        pos.exitTranche1Idx = i;
      }
      if (ord.orderKind === 'SNIPER_SELL' && pos.shares > 0) {
        pos.partialBubbleExited = true;
      }
      if (pos.shares <= 0) {
        if (pos.campaignInvestedToman >= V31_MIN_ORDER_FLOOR_TOMAN) {
          closedCampaigns.push({
            holdDays: Math.max(1, i - pos.entryIdx),
            returnDec: pos.campaignRealizedPnlToman / pos.campaignInvestedToman,
          });
        }
        delete positions[ord.symbol];
      }

      trades.push({
        id: `v31-${trades.length + 1}`,
        date: day.date,
        jDate: day.jDate,
        symbol: ord.symbol,
        category: pos.category,
        side: 'SELL',
        shares: sharesToSell,
        price: execPx,
        grossAmount: gross,
        feeAndSlippage: fee,
        realizedPnl: pnl,
        reason: ord.reason,
        tranche: ord.tranche,
        slippageBps: Math.round(oneWayFric * 10_000),
        latencyDays,
      });
    }
    pendingOrders.length = 0;
    for (let k = 0; k < nextPending.length; k++) pendingOrders.push(nextPending[k]);

    // Determine if all active Sector ETFs in a cluster hit their 10% ADTV cap today (for Smart Stock Fallback)
    const adtvCappedClustersToday = new Set<V30ClusterId>();
    if (adtvCappedSymbolsToday.size > 0) {
      for (const cid of ['EXPORT_METALS', 'PETRO_REFINERY'] as V30ClusterId[]) {
        const activeEtfs = cache.symbols.filter(
          (s) =>
            cache.bySymbol[s].cluster === cid &&
            cache.bySymbol[s].category === 'SECTOR_ETF' &&
            cache.bySymbol[s].price[i] > 0
        );
        if (activeEtfs.length > 0 && activeEtfs.every((s) => adtvCappedSymbolsToday.has(s))) {
          adtvCappedClustersToday.add(cid);
        }
      }
    }

    // 3. Mark-to-Market Positions & Compute Fixed MAE (strictly on valid split/dividend-adjusted adjFinal)
    let heldEquityVal = 0;
    let sectorEtfsValNow = 0;
    let exportStocksValNow = 0;
    let otherHeldValNow = 0;
    for (const pos of Object.values(positions)) {
      const barToday = ctx.barsBySymbolDate[pos.symbol]?.get(day.date);
      const px = cache.bySymbol[pos.symbol]?.price[i] || pos.avgCost;
      const posVal = pos.shares * px;
      heldEquityVal += posVal;
      const riskBucket = mapSymbolToRiskBucket(pos.symbol);
      if (riskBucket === 'sectorEtfs') sectorEtfsValNow += posVal;
      else if (riskBucket === 'exportStocks') exportStocksValNow += posVal;
      else if (riskBucket === 'other') otherHeldValNow += posVal;

      if (px > pos.peakPrice) pos.peakPrice = px;

      // Guard against unadjusted corporate action glitch bars when computing MAE
      const isCleanBar =
        px > 0 &&
        pos.avgCost > 0 &&
        (!barToday || !barToday.unadjustedJumpFlag) &&
        px >= pos.avgCost * 0.15; // ignore data corruption > 85% single-bar glitch
      if (isCleanBar && px < pos.troughPrice) {
        pos.troughPrice = px;
        pos.troughJDate = day.jDate;
      }
      if (isCleanBar) {
        const openAdversePct = Math.max(0, ((pos.avgCost - px) / pos.avgCost) * 100);
        if (openAdversePct > maxOpenMaePct) {
          maxOpenMaePct = openAdversePct;
          maeWorstTicker = pos.symbol;
          maeEntryJDate = pos.entryJDate;
          maeTroughJDate = day.jDate;
        }
      }
    }

    const coreGoldValNow = goldCoreAnchorUnits * goldPx;
    const tacticalGoldValNow = tacticalGoldUnits * goldPx;
    const totalGoldValNow = coreGoldValNow + tacticalGoldValNow;
    const totalEquityNow = akhzaHubCash + totalGoldValNow + pensionVault + heldEquityVal;

    // Exact cash-flow-adjusted daily bucket PnL (inter-bucket transfers sum to 0)
    const bucketValsToday = {
      bullionGold: totalGoldValNow,
      akhza: akhzaHubCash + pensionVault,
      sectorEtfs: sectorEtfsValNow,
      exportStocks: exportStocksValNow,
      other: otherHeldValNow,
    };
    if (i === startIdx) {
      prevRiskBucketVals = { ...bucketValsToday };
    } else {
      const flowToday = {
        bullionGold: 0,
        akhza: -pensionPaidToday,
        sectorEtfs: 0,
        exportStocks: 0,
        other: 0,
      };
      for (let tIdx = tradesBeforeToday; tIdx < trades.length; tIdx++) {
        const tr = trades[tIdx];
        const targetBucket = mapSymbolToRiskBucket(tr.symbol);
        if (tr.side === 'BUY') {
          const totalCashOut = tr.grossAmount + tr.feeAndSlippage;
          flowToday.akhza -= totalCashOut;
          flowToday[targetBucket] += totalCashOut;
        } else {
          const netCashIn = tr.grossAmount - tr.feeAndSlippage;
          flowToday.akhza += netCashIn;
          flowToday[targetBucket] -= netCashIn;
        }
      }
      cumRiskBucketPnl.bullionGold +=
        bucketValsToday.bullionGold - prevRiskBucketVals.bullionGold - flowToday.bullionGold;
      cumRiskBucketPnl.akhza +=
        bucketValsToday.akhza - prevRiskBucketVals.akhza - flowToday.akhza;
      cumRiskBucketPnl.sectorEtfs +=
        bucketValsToday.sectorEtfs - prevRiskBucketVals.sectorEtfs - flowToday.sectorEtfs;
      cumRiskBucketPnl.exportStocks +=
        bucketValsToday.exportStocks - prevRiskBucketVals.exportStocks - flowToday.exportStocks;
      cumRiskBucketPnl.other +=
        bucketValsToday.other - prevRiskBucketVals.other - flowToday.other;
      prevRiskBucketVals = { ...bucketValsToday };
    }
    const coreGoldWeightPctNow =
      totalEquityNow > 0 ? (coreGoldValNow / totalEquityNow) * 100 : 0;
    if (checkboxes.enableCoreBullionGold && coreGoldWeightPctNow < minCoreGoldWeightPct) {
      minCoreGoldWeightPct = coreGoldWeightPctNow;
    }

    // Nowruz continuity check (detect abnormal jumps across Esfand -> Farvardin)
    if (i > startIdx) {
      const prevDay = ctx.calendar[i - 1];
      if (prevDay.jMonth === 12 && day.jMonth === 1 && prevEquity > 0) {
        const gapPct = Math.abs((totalEquityNow - prevEquity) / prevEquity) * 100;
        if (gapPct > nowruzMaxGapPct) nowruzMaxGapPct = gapPct;
      }
    }

    // 4. Update V31.3 2-Stage Inflation-Safe Smart Drawdown Brake (TWR immune to Safe Skim pension)
    let triggerStage2Waterfall = false;
    let waterfallDirectives: V31DrawdownWaterfallDirectives | null = null;
    const gRecBrake = cache.bySymbol[preferredGoldSym];
    const gThermoBrake = gRecBrake ? gRecBrake.thermometer[i] : 50;
    const gBubbleBrake = gRecBrake ? gRecBrake.navDiscountPct[i] : 0;

    if (checkboxes.enableProtectionsAndBrake && i > startIdx) {
      const stepRes = stepDrawdownBrake(brakeState, {
        currentEquity: totalEquityNow,
        pensionPaidToday,
        prevEndOfDayEquity: prevEquity,
        goldThermometer: gThermoBrake,
        goldNavBubblePct: gBubbleBrake,
      });
      brakeState = stepRes.state;
      triggerStage2Waterfall = stepRes.triggerStage2Waterfall;
      waterfallDirectives = stepRes.waterfallDirectives;
    }

    // 4a. Stage 2 (-16%) One-Time-Per-Episode Protective Waterfall (Strictly T+1, respects 25% Core Gold floor)
    if (triggerStage2Waterfall) {
      const pendingSellKeys = new Set(
        pendingOrders.filter((o) => o.side === 'SELL').map((o) => `${o.symbol}:${o.orderKind}`)
      );

      for (const pos of Object.values(positions)) {
        if (pos.bucket === 'LEVERAGED_SNIPER' && !pendingSellKeys.has(`${pos.symbol}:SNIPER_SELL`)) {
          pendingOrders.push({
            symbol: pos.symbol,
            cluster: pos.cluster,
            bucket: pos.bucket,
            side: 'SELL',
            orderKind: 'SNIPER_SELL',
            tranche: 2,
            sellFraction: 1.0,
            reason: 'ترمز افت مرحله ۲ (-۱۶٪): خروج کامل باکت اهرمی در T+1 به اتاق اخزا',
            executeAfterIdx: i + 1,
            attemptsLeft: 5,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
          pendingSellKeys.add(`${pos.symbol}:SNIPER_SELL`);
        } else if (
          (pos.category === 'SECTOR_ETF' || pos.category === 'STOCK') &&
          !pendingSellKeys.has(`${pos.symbol}:DRAWDOWN_TRIM`)
        ) {
          pendingOrders.push({
            symbol: pos.symbol,
            cluster: pos.cluster,
            bucket: pos.bucket,
            side: 'SELL',
            orderKind: 'DRAWDOWN_TRIM',
            tranche: Math.min(2, pos.tranchesSold + 1),
            sellFraction: 0.3,
            reason: 'ترمز افت مرحله ۲ (-۱۶٪): کاهش ۳۰٪ صندوق بخشی/تک‌سهم در T+1 به اتاق اخزا',
            executeAfterIdx: i + 1,
            attemptsLeft: 5,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
          pendingSellKeys.add(`${pos.symbol}:DRAWDOWN_TRIM`);
        }
      }

      const allowGoldWaterfall =
        (waterfallDirectives ? waterfallDirectives.trimTacticalGoldPct > 0 : gThermoBrake >= 35 || gBubbleBrake >= 3.0);
      if (
        allowGoldWaterfall &&
        coreGoldWeightPctNow > 48.0 &&
        !pendingSellKeys.has(`${preferredGoldSym}:DRAWDOWN_TRIM`)
      ) {
        pendingOrders.push({
          symbol: preferredGoldSym,
          cluster: 'GOLD_FUNDS',
          bucket: 'CORE_GOLD_SHIELD',
          side: 'SELL',
          orderKind: 'DRAWDOWN_TRIM',
          tranche: 1,
          sellFraction: 0.15,
          reason: `ترمز افت مرحله ۲ (-۱۶٪): کاهش کنترل‌شده ۱۵٪ مازاد طلا در T+1 (دماسنج ${gThermoBrake.toFixed(0)} | حفظ کف سخت ۴۵٪ شمش)`,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
      }
    }

    // 5. CALL SINGLE SOURCE OF TRUTH: evaluateBankerV31Signals(ctx, i, checkboxes, ...)
    const heldMap: V31EvaluateOptions['heldPositionsMap'] = {};
    for (const [sym, p] of Object.entries(positions)) {
      heldMap[sym] = {
        shares: p.shares,
        tranchesBought: p.tranchesBought,
        tranchesSold: p.tranchesSold,
        avgCost: p.avgCost,
        peakPrice: p.peakPrice,
        entryIdx: p.entryIdx,
        lastBuyIdx: p.lastBuyIdx,
        initialPeakShares: p.initialPeakShares,
        exitTranche1Idx: p.exitTranche1Idx,
        lastSellIdx: p.lastSellIdx,
        partialBubbleExited: p.partialBubbleExited,
      };
    }

    const dayEval = evaluateBankerV31Signals(ctx, i, checkboxes, {
      drawdownBrakeState: brakeState,
      totalEquityOverride: totalEquityNow,
      thresholdScale: simOpts.thresholdScale ?? 1.0,
      adtvCappedClusters: adtvCappedClustersToday,
      heldPositionsMap: heldMap,
      daysSinceLastSilverSwitch: i - lastSilverSwitchIdx,
    });
    for (let sIdx = 0; sIdx < dayEval.signals.length; sIdx++) {
      if (dayEval.signals[sIdx].antiTrapVetoed && dayEval.signals[sIdx].actionType === 'BLOCKED') {
        antiTrapVetoesCount++;
      }
    }

    // 6. Translate Today's Causal Signals into Strictly T+1 (or T+2) Pending Orders
    if (i < endIdx) {
      const pendingBuySyms = new Set(
        pendingOrders.filter((o) => o.side === 'BUY').map((o) => o.symbol)
      );
      const pendingSellSyms = new Set(
        pendingOrders.filter((o) => o.side === 'SELL').map((o) => o.symbol)
      );

      // V31.4 Gold-Home Bucket 1 & Bucket 2 Management:
      // 1) Band Rebalancing (max 1x per 60 sessions): Gold weight >= 75% OR Gold NAV Bubble >= +12% -> trim 15% (Hard 45% Floor)
      // 2) Direct Return to Gold on Exit (T+1): exited Bourse/Saffron/Leveraged proceeds top up Akhza to 15% and reinvest ALL remaining directly into Gold if Bubble <= +8%
      // 3) Auto-Replenishment (consolidated once per 5 sessions): Gold < 60% AND Bubble <= +5% AND Thermo <= 55 AND Akhza > 15% -> replenish toward 60%
      const hasPendingGold = pendingOrders.some((o) => o.bucket === 'CORE_GOLD_SHIELD');
      if (checkboxes.enableCoreBullionGold && !hasPendingGold) {
        const bullionCandidates = dayEval.signals
          .filter((s) => s.bucket === 'CORE_GOLD_SHIELD' && BULLION_GOLD_ETFS.has(s.symbol))
          .sort((a, b) => a.navDiscountPct - b.navDiscountPct);
        const lowBubbleGoldSig =
          bullionCandidates[0] ?? dayEval.signals.find((s) => s.symbol === preferredGoldSym);
        const gSig = dayEval.signals.find((s) => s.symbol === preferredGoldSym) ?? lowBubbleGoldSig;

        if (gSig) {
          const bandTrimDue =
            (coreGoldWeightPctNow >= 75.0 || gSig.navDiscountPct >= 12.0) &&
            coreGoldWeightPctNow > 45.0 &&
            i - lastCoreGoldTrimIdx >= 60;

          if (bandTrimDue) {
            pendingOrders.push({
              symbol: preferredGoldSym,
              cluster: 'GOLD_FUNDS',
              bucket: 'CORE_GOLD_SHIELD',
              side: 'SELL',
              orderKind: 'GOLD_CORE_BUBBLE_TRIM',
              tranche: 1,
              sellFraction: 0.15,
              reason:
                gSig.navDiscountPct >= 12.0
                  ? `بازتوازن باندی ۱۵٪ هسته طلا (حباب +${gSig.navDiscountPct.toFixed(1)}٪ ≥ +۱۲٪ · کف سخت ۴۵٪) در T+1`
                  : `بازتوازن باندی ۱۵٪ هسته طلا (وزن ${coreGoldWeightPctNow.toFixed(1)}٪ ≥ ۷۵٪ · کف سخت ۴۵٪) در T+1`,
              executeAfterIdx: i + 1,
              attemptsLeft: 5,
              deferredFrictionPenalty: 0,
              signalIdx: i,
            });
          } else if (
            exitedBourseProceedsToday > 0 &&
            lowBubbleGoldSig &&
            lowBubbleGoldSig.navDiscountPct <= 8.0 &&
            akhzaHubCash > totalEquityNow * 0.15 &&
            coreGoldWeightPctNow < 74.0
          ) {
            // Direct Return to Gold on Exit (top up Akhza to 15%, route all remaining exit proceeds straight back to Gold at T+1)
            const excessAbove15 = Math.max(0, akhzaHubCash - totalEquityNow * 0.15);
            const roomBelow75 = Math.max(0, totalEquityNow * 0.74 - coreGoldValNow);
            const returnAmt = Math.min(exitedBourseProceedsToday, excessAbove15, roomBelow75);
            if (returnAmt >= V31_MIN_ORDER_FLOOR_TOMAN * 1.05) {
              pendingOrders.push({
                symbol: preferredGoldSym,
                cluster: 'GOLD_FUNDS',
                bucket: 'CORE_GOLD_SHIELD',
                side: 'BUY',
                orderKind: 'GOLD_RETURN_REINVEST',
                tranche: 1,
                targetCapital: returnAmt,
                reason: `بازگشت مستقیم وجه خروج بورس به خانه طلا (سپر اخزا ۱۵٪ تکمیل · حباب ${lowBubbleGoldSig.navDiscountPct.toFixed(1)}٪ ≤ +۸٪) در T+1`,
                executeAfterIdx: i + 1,
                attemptsLeft: 2,
                deferredFrictionPenalty: 0,
                signalIdx: i,
              });
            }
          } else if (
            lowBubbleGoldSig &&
            brakeState.buySizeMultiplier > 0 &&
            i - lastGoldReplenishIdx >= 5 &&
            coreGoldWeightPctNow < 60.0 &&
            lowBubbleGoldSig.navDiscountPct <= 5.0 &&
            lowBubbleGoldSig.thermometer <= 55 &&
            akhzaHubCash > totalEquityNow * 0.15
          ) {
            // Auto-Replenishment (consolidated once per 5 trading sessions) back toward 60%
            const needCoreVal = totalEquityNow * 0.6 - coreGoldValNow;
            const availHub = Math.max(0, akhzaHubCash - totalEquityNow * 0.15);
            const buyAmt = Math.min(needCoreVal, availHub) * brakeState.buySizeMultiplier;
            if (buyAmt >= V31_MIN_ORDER_FLOOR_TOMAN * 1.05) {
              const delay =
                checkboxes.enableProtectionsAndBrake && lowBubbleGoldSig.eodPumpTrap ? 2 : 1;
              pendingOrders.push({
                symbol: preferredGoldSym,
                cluster: 'GOLD_FUNDS',
                bucket: 'CORE_GOLD_SHIELD',
                side: 'BUY',
                orderKind: 'GOLD_CORE_REPLENISH',
                tranche: 1,
                targetCapital: buyAmt,
                reason: `بازتکمیل خودکار هسته ۶۰٪ طلای شمش (دماسنج ${lowBubbleGoldSig.thermometer.toFixed(0)} ≤ ۵۵ | حباب ${lowBubbleGoldSig.navDiscountPct.toFixed(1)}٪ ≤ +۵٪) در T+${delay}`,
                executeAfterIdx: i + delay,
                attemptsLeft: 2,
                deferredFrictionPenalty: 0,
                signalIdx: i,
              });
            }
          } else if (
            lowBubbleGoldSig &&
            brakeState.buySizeMultiplier > 0 &&
            i - lastGoldReplenishIdx >= 5 &&
            i - lastCoreGoldTrimIdx >= 20 &&
            akhzaHubCash > totalEquityNow * 0.2 &&
            coreGoldWeightPctNow < 72.0 &&
            lowBubbleGoldSig.navDiscountPct <= 8.0
          ) {
            // Soft 20% Akhza Cap Sweeper: keep idle cash above 20% from dragging returns (outside active bubble trims)
            const excessAbove15 = Math.max(0, akhzaHubCash - totalEquityNow * 0.15);
            const roomBelow72 = Math.max(0, totalEquityNow * 0.72 - coreGoldValNow);
            const sweepAmt = Math.min(excessAbove15, roomBelow72) * brakeState.buySizeMultiplier;
            if (sweepAmt >= V31_MIN_ORDER_FLOOR_TOMAN * 1.05) {
              pendingOrders.push({
                symbol: preferredGoldSym,
                cluster: 'GOLD_FUNDS',
                bucket: 'CORE_GOLD_SHIELD',
                side: 'BUY',
                orderKind: 'GOLD_CORE_REPLENISH',
                tranche: 1,
                targetCapital: sweepAmt,
                reason: `انتقال مازاد نقدینگی اخزا (> ۲۰٪ سقف نرم) به خانه طلا (حباب ${lowBubbleGoldSig.navDiscountPct.toFixed(1)}٪ ≤ +۸٪) در T+1`,
                executeAfterIdx: i + 1,
                attemptsLeft: 2,
                deferredFrictionPenalty: 0,
                signalIdx: i,
              });
            }
          }
        }
      }

      // Compute current bucket exposures to enforce strict isolated V31.4/V32.0 risk budgets
      let currentLevVal = 0;
      let currentSaffronVal = 0;
      let currentSilverVal = 0;
      let currentTacticalEqVal = 0;
      for (const pos of Object.values(positions)) {
        const v = pos.shares * (cache.bySymbol[pos.symbol]?.price[i] || pos.avgCost);
        if (pos.bucket === 'LEVERAGED_SNIPER') currentLevVal += v;
        else if (pos.cluster === 'SILVER_ETF') currentSilverVal += v;
        else if (pos.cluster === 'SAFFRON_ETF') currentSaffronVal += v;
        else currentTacticalEqVal += v;
      }

      // Process Exits FIRST (freeing cash to Akhza 15% -> Gold)
      for (let s = 0; s < dayEval.exitSignals.length; s++) {
        const sig = dayEval.exitSignals[s];
        if (sig.bucket === 'CORE_GOLD_SHIELD' || sig.bucket === 'AKHZA_HUB') continue;
        if (!positions[sig.symbol] || pendingSellSyms.has(sig.symbol)) continue;

        pendingOrders.push({
          symbol: sig.symbol,
          cluster: sig.cluster,
          bucket: sig.bucket,
          side: 'SELL',
          orderKind: sig.bucket === 'LEVERAGED_SNIPER' ? 'SNIPER_SELL' : 'EQUITY_SELL',
          tranche: sig.recommendedTranche || 1,
          sellFraction: clamp(sig.recommendedPctOfTarget / 100, 0.5, 1.0),
          reason: sig.commandFa,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
        pendingSellSyms.add(sig.symbol);
      }

      // V32.0 Homogeneous Silver-to-Silver NAV Arbitrage Switch (T+1, 10d cooldown, strictly real NAV)
      if ((checkboxes.enableSilverArbitrage ?? true) && i - lastSilverSwitchIdx >= SILVER_NAV_ARB_COOLDOWN_DAYS) {
        const switchSig = dayEval.signals.find(
          (s) =>
            s.cluster === 'SILVER_ETF' &&
            s.silverNavSwitchTarget &&
            positions[s.symbol] &&
            !pendingSellSyms.has(s.symbol) &&
            !pendingBuySyms.has(s.silverNavSwitchTarget)
        );
        if (switchSig && switchSig.silverNavSwitchTarget) {
          const posVal = positions[switchSig.symbol].shares * switchSig.priceToman;
          if (posVal >= V31_MIN_ORDER_FLOOR_TOMAN * 1.15) {
            pendingOrders.push({
              symbol: switchSig.symbol,
              cluster: 'SILVER_ETF',
              bucket: 'TACTICAL_ROTATION',
              side: 'SELL',
              orderKind: 'EQUITY_SELL',
              tranche: 2,
              sellFraction: 1.0,
              reason: `آربیتراژ همگن نقره: خروج از «${switchSig.symbol}» ← «${switchSig.silverNavSwitchTarget}» (اسپرد خالص +${(switchSig.silverNavSwitchSpreadPct ?? 0).toFixed(2)}٪)`,
              executeAfterIdx: i + 1,
              attemptsLeft: 3,
              deferredFrictionPenalty: 0,
              signalIdx: i,
            });
            pendingOrders.push({
              symbol: switchSig.silverNavSwitchTarget,
              cluster: 'SILVER_ETF',
              bucket: 'TACTICAL_ROTATION',
              side: 'BUY',
              orderKind: 'EQUITY_BUY',
              tranche: 1,
              targetCapital: posVal * 0.99,
              allowGoldFunding: false,
              reason: `آربیتراژ همگن نقره: ورود به «${switchSig.silverNavSwitchTarget}» از «${switchSig.symbol}» (اسپرد خالص +${(switchSig.silverNavSwitchSpreadPct ?? 0).toFixed(2)}٪)`,
              executeAfterIdx: i + 1,
              attemptsLeft: 2,
              deferredFrictionPenalty: 0,
              signalIdx: i,
            });
            pendingSellSyms.add(switchSig.symbol);
            pendingBuySyms.add(switchSig.silverNavSwitchTarget);
          }
        }
      }

      // Process Entries (V31.4/V32.0 Round Caps: Curated Bourse 25%, Silver 15%, Saffron 10%, Optional Leveraged 5%)
      // Scarce capital competition strictly ordered by Unified Signal Arbiter Score (0..100 DESC)
      const maxSniperCapVal = totalEquityNow * 0.05;
      const maxSaffronCapVal = totalEquityNow * 0.1;
      const maxSilverCapVal = totalEquityNow * SILVER_SLEEVE_MAX_WEIGHT;
      const maxTacticalCapVal = totalEquityNow * 0.25;
      let remainingAkhzaAbove10 = Math.max(0, akhzaHubCash - totalEquityNow * 0.1);
      let remainingGoldAbove45 = checkboxes.enableCoreBullionGold
        ? Math.max(0, coreGoldValNow - totalEquityNow * 0.45)
        : 0;

      for (let s = 0; s < dayEval.entrySignals.length; s++) {
        const sig = dayEval.entrySignals[s];
        if (sig.bucket === 'CORE_GOLD_SHIELD' || sig.bucket === 'AKHZA_HUB') continue;
        if (pendingBuySyms.has(sig.symbol)) continue;

        const isSilverEntry = sig.cluster === 'SILVER_ETF';
        const canUseGoldFunding = Boolean(
          checkboxes.enableCoreBullionGold &&
            (sig.isLaggingGoldSma90 || (isSilverEntry && (sig.silverGsrZScore ?? 0) >= 1.5))
        );
        const availableBudgetForSig =
          remainingAkhzaAbove10 + (canUseGoldFunding ? remainingGoldAbove45 : 0);
        if (availableBudgetForSig < 200_000_000) continue;

        let targetAmt = sig.recommendedToman;
        if (sig.bucket === 'LEVERAGED_SNIPER') {
          const room = Math.max(0, maxSniperCapVal - currentLevVal);
          targetAmt = Math.min(targetAmt, room);
          if (targetAmt < 200_000_000) continue;
        } else if (isSilverEntry) {
          const room = Math.max(0, maxSilverCapVal - currentSilverVal);
          targetAmt = Math.min(targetAmt, room);
          if (targetAmt < 200_000_000) continue;
        } else if (sig.cluster === 'SAFFRON_ETF') {
          const room = Math.max(0, maxSaffronCapVal - currentSaffronVal);
          targetAmt = Math.min(targetAmt, room);
          if (targetAmt < 200_000_000) continue;
        } else {
          const room = Math.max(0, maxTacticalCapVal - currentTacticalEqVal);
          targetAmt = Math.min(targetAmt, room);
          if (targetAmt < 200_000_000) continue;
        }

        const finalAmt = Math.min(targetAmt, availableBudgetForSig);
        if (finalAmt < 200_000_000) continue;

        if (sig.bucket === 'LEVERAGED_SNIPER') currentLevVal += finalAmt;
        else if (isSilverEntry) currentSilverVal += finalAmt;
        else if (sig.cluster === 'SAFFRON_ETF') currentSaffronVal += finalAmt;
        else currentTacticalEqVal += finalAmt;

        const usedFromAkhza = Math.min(remainingAkhzaAbove10, finalAmt);
        remainingAkhzaAbove10 -= usedFromAkhza;
        const usedFromGold = Math.max(0, finalAmt - usedFromAkhza);
        if (usedFromGold > 0) {
          remainingGoldAbove45 = Math.max(0, remainingGoldAbove45 - usedFromGold);
        }

        const delay = checkboxes.enableProtectionsAndBrake && sig.eodPumpTrap ? 2 : 1;
        if (delay === 2) eodPumpTrapsBlocked++;
        if (sig.tranche1BoostApplied) tranche1BoostCount++;
        if (typeof sig.unifiedScore === 'number') {
          unifiedScoreSum += sig.unifiedScore;
          unifiedScoreSamples++;
        }
        pendingOrders.push({
          symbol: sig.symbol,
          cluster: sig.cluster,
          bucket: sig.bucket,
          side: 'BUY',
          orderKind: sig.bucket === 'LEVERAGED_SNIPER' ? 'SNIPER_BUY' : 'EQUITY_BUY',
          tranche: sig.recommendedTranche || 1,
          targetCapital: finalAmt,
          allowGoldFunding: canUseGoldFunding,
          reason: sig.commandFa,
          executeAfterIdx: i + delay,
          attemptsLeft: 2,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
        pendingBuySyms.add(sig.symbol);
      }
    }

    // 7. Record Daily Curve, Drawdowns, True Risk-Free Excess Return & Yearly Stats
    const goldBenchNow = gold100Units * benchGoldPx;
    if (totalEquityNow > peakEquity) peakEquity = totalEquityNow;
    const ddNow = peakEquity > 0 ? ((peakEquity - totalEquityNow) / peakEquity) * 100 : 0;
    if (ddNow > maxDdPct) maxDdPct = ddNow;

    if (goldBenchNow > peakGoldBench) peakGoldBench = goldBenchNow;
    const goldDdNow = peakGoldBench > 0 ? ((peakGoldBench - goldBenchNow) / peakGoldBench) * 100 : 0;
    if (goldDdNow > goldMaxDdPct) goldMaxDdPct = goldDdNow;

    if (i > startIdx && prevEquity > 0) {
      const effectivePrev = Math.max(1, prevEquity - pensionPaidToday);
      const dailyStratRet = totalEquityNow / effectivePrev - 1;
      dailyExcessReturns.push(dailyStratRet - akhzaDaily);
    }
    prevEquity = totalEquityNow;

    const realFactor = startCpi / Math.max(1, cpiNow);
    equityCurve.push({
      date: day.date,
      jDate: day.jDate,
      totalEquity: Math.round(totalEquityNow),
      realEquity: Math.round(totalEquityNow * realFactor),
      goldBenchmark: Math.round(goldBenchNow),
      realGoldBenchmark: Math.round(goldBenchNow * realFactor),
      drawdownPct: Number(ddNow.toFixed(2)),
      freeCash: Math.round(akhzaHubCash),
      lockedReserve: 0,
      safeSkimVault: Math.round(pensionVault),
      goldShield: Math.round(totalGoldValNow),
      cpiIndex: Number(cpiNow.toFixed(2)),
      bucketValues: {
        bullionGold: Math.round(bucketValsToday.bullionGold),
        akhza: Math.round(bucketValsToday.akhza),
        sectorEtfs: Math.round(bucketValsToday.sectorEtfs),
        exportStocks: Math.round(bucketValsToday.exportStocks),
        other: Math.round(bucketValsToday.other),
      },
      bucketCumPnl: {
        bullionGold: Math.round(cumRiskBucketPnl.bullionGold),
        akhza: Math.round(cumRiskBucketPnl.akhza),
        sectorEtfs: Math.round(cumRiskBucketPnl.sectorEtfs),
        exportStocks: Math.round(cumRiskBucketPnl.exportStocks),
        other: Math.round(cumRiskBucketPnl.other),
      },
    });

    const yEntry = yearlyStats.get(day.jYear);
    if (!yEntry) {
      yearlyStats.set(day.jYear, {
        startEq: totalEquityNow,
        endEq: totalEquityNow,
        peakEq: totalEquityNow,
        maxDdPct: 0,
        startGold: goldBenchNow,
        endGold: goldBenchNow,
        startCpi: cpiNow,
        endCpi: cpiNow,
        trades: 0,
      });
    } else {
      yEntry.endEq = totalEquityNow;
      if (totalEquityNow > yEntry.peakEq) yEntry.peakEq = totalEquityNow;
      const yDd = yEntry.peakEq > 0 ? ((yEntry.peakEq - totalEquityNow) / yEntry.peakEq) * 100 : 0;
      if (yDd > yEntry.maxDdPct) yEntry.maxDdPct = yDd;
      yEntry.endGold = goldBenchNow;
      yEntry.endCpi = cpiNow;
    }
  }

  // Final metrics computation (wired to continuous real Gold Benchmark series)
  const lastDay = ctx.calendar[endIdx];
  const lastGoldPx = getGoldUnitPx(endIdx);
  const lastBenchGoldPx = cache.goldBenchSeries[endIdx] || startBenchGoldPx;
  const endCpi = cache.cpiSeries[endIdx] > 0 ? cache.cpiSeries[endIdx] : startCpi;

  const finalEq = equityCurve[equityCurve.length - 1]?.totalEquity ?? baseCapital;
  const finalRealEq = equityCurve[equityCurve.length - 1]?.realEquity ?? baseCapital;
  const finalGold = gold100Units * lastBenchGoldPx;
  const finalP60 = p60GoldUnits * lastBenchGoldPx + p60Cash;
  const finalP66 = p66GoldUnits * lastBenchGoldPx + p66Cash;

  const tradingDaysCount = Math.max(1, endIdx - startIdx);
  const years = Math.max(0.15, tradingDaysCount / 245);
  const cagrPct = (Math.pow(Math.max(0.01, (finalEq + totalPensionPaid) / baseCapital), 1 / years) - 1) * 100;
  const realCagrPct = (Math.pow(Math.max(0.01, finalRealEq / baseCapital), 1 / years) - 1) * 100;
  const goldCagrPct = (Math.pow(Math.max(0.01, finalGold / baseCapital), 1 / years) - 1) * 100;
  const realGoldCagrPct =
    (Math.pow(Math.max(0.01, (finalGold * (startCpi / endCpi)) / baseCapital), 1 / years) - 1) * 100;
  const passive6040CagrPct = (Math.pow(Math.max(0.01, finalP60 / baseCapital), 1 / years) - 1) * 100;
  const passive6634CagrPct = (Math.pow(Math.max(0.01, finalP66 / baseCapital), 1 / years) - 1) * 100;

  // True Risk-Free Akhza-Adjusted Sharpe Ratio
  let trueAkhzaSharpeRatio = 0;
  if (dailyExcessReturns.length >= 10) {
    const mean = dailyExcessReturns.reduce((a, b) => a + b, 0) / dailyExcessReturns.length;
    const variance =
      dailyExcessReturns.reduce((a, r) => a + (r - mean) ** 2, 0) /
      Math.max(1, dailyExcessReturns.length - 1);
    const std = Math.sqrt(variance);
    trueAkhzaSharpeRatio = std > 1e-8 ? (mean / std) * Math.sqrt(245) : 0;
  }

  // Exact 100% PnL Attribution (Realized + Unrealized across all buckets, balanced to Net Total PnL)
  const goldUnrealized = (goldCoreAnchorUnits + tacticalGoldUnits) * lastGoldPx - goldCostBasisToman;
  realizedByBucket.GOLD_CORE_AND_TACTICAL.pnl = goldRealizedPnlToman + goldUnrealized;

  for (const pos of Object.values(positions)) {
    const px = cache.bySymbol[pos.symbol]?.price[endIdx] || pos.avgCost;
    const unreal = pos.shares * (px - pos.avgCost);
    realizedByBucket[getAttrKey(pos)].pnl += unreal;
  }

  const totalNetPnl = finalEq + totalPensionPaid - baseCapital;
  const rawBucketsSum =
    realizedByBucket.GOLD_CORE_AND_TACTICAL.pnl +
    realizedByBucket.SECTOR_ETF.pnl +
    realizedByBucket.LEVERAGED_ETF.pnl +
    realizedByBucket.SAFFRON_ETF.pnl +
    realizedByBucket.SILVER_ETF.pnl +
    realizedByBucket.STOCK.pnl +
    realizedByBucket.AKHZA_HUB.pnl;
  const residual = totalNetPnl - rawBucketsSum;
  realizedByBucket.AKHZA_HUB.pnl += residual; // absorbs rounding / fee timing so sum === exact 100.0%

  const denomPnl = Math.abs(totalNetPnl) > 1_000 ? totalNetPnl : 1;
  const attrRowsRaw: {
    sourceKey: PnLAttributionRow['sourceKey'];
    source: string;
    bucketKey: keyof typeof realizedByBucket;
  }[] = [
    {
      sourceKey: 'GOLD_SHIELD',
      source: 'باکت ۱: هسته ۶۰–۷۵٪ طلای شمش (خانه پیش‌فرض سرمایه · کف ۴۵٪)',
      bucketKey: 'GOLD_CORE_AND_TACTICAL',
    },
    {
      sourceKey: 'FIXED_INCOME',
      source: 'باکت ۲: سپر نقد سبک اخزا (۱۵٪ هدف · ۱۰٪ کف)',
      bucketKey: 'AKHZA_HUB',
    },
    {
      sourceKey: 'SECTOR_ETF',
      source: 'باکت ۳: ۴ صندوق بخشی منتخب (پالایش، پتروآگاه، استیل، متال)',
      bucketKey: 'SECTOR_ETF',
    },
    {
      sourceKey: 'LEVERAGED_ETF',
      source: 'باکت ۵: صندوق‌های اهرمی اختیاری (سقف ۵٪ · پیش‌فرض خاموش)',
      bucketKey: 'LEVERAGED_ETF',
    },
    {
      sourceKey: 'COMMODITY_ETF',
      source: 'باکت ۴: زعفران فصلی مهر تا بهمن (سقف ۱۰٪)',
      bucketKey: 'SAFFRON_ETF',
    },
    ...(ctx.loadedSilverEtfs.length > 0 || silverTradesCount > 0
      ? [
          {
            sourceKey: 'SILVER_ETF' as PnLAttributionRow['sourceKey'],
            source: 'اسلیو نقره V32.0: صندوق‌های نقره و گواهی شمش (GSR + آربیتراژ NAV · سقف ۱۵٪)',
            bucketKey: 'SILVER_ETF' as keyof typeof realizedByBucket,
          },
        ]
      : []),
    {
      sourceKey: 'STOCK',
      source: 'باکت ۳: ۵ لیدر صادراتی منتخب (فملی، فولاد، نوری، شپدیس، شپنا)',
      bucketKey: 'STOCK',
    },
  ];

  const pnlAttribution: PnLAttributionRow[] = attrRowsRaw.map((row) => {
    const b = realizedByBucket[row.bucketKey];
    const share = (b.pnl / denomPnl) * 100;
    return {
      sourceKey: row.sourceKey,
      source: row.source,
      realizedAndUnrealizedPnl: Math.round(b.pnl),
      contributionPct: Number(share.toFixed(2)),
      tradesCount: b.trades,
      winRatePct: b.trades > 0 ? Number(((b.wins / b.trades) * 100).toFixed(1)) : 0,
    };
  });
  const pnlAttributionSumPct = Number(
    pnlAttribution.reduce((s, r) => s + r.contributionPct, 0).toFixed(2)
  );

  // Final strict deduplication safeguard: guarantee zero duplicate (date, symbol, side) rows
  const cleanTrades = deduplicateDailyTrades(trades);
  const sellTrades = cleanTrades.filter((t) => t.side === 'SELL');
  const winTrades = sellTrades.filter((t) => (t.realizedPnl ?? 0) > 0);
  const winRatePct =
    sellTrades.length > 0 ? (winTrades.length / sellTrades.length) * 100 : 0;

  // Trade counts per Jalali year
  for (const tr of cleanTrades) {
    const y = Number(tr.jDate.slice(0, 4));
    const entry = yearlyStats.get(y);
    if (entry) entry.trades++;
  }

  const yearlyPerformance: YearlyPerformanceRow[] = Array.from(yearlyStats.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([jYear, st]) => {
      const nomRet = st.startEq > 0 ? ((st.endEq - st.startEq) / st.startEq) * 100 : 0;
      const goldRet = st.startGold > 0 ? ((st.endGold - st.startGold) / st.startGold) * 100 : 0;
      const cpiInf = st.startCpi > 0 ? ((st.endCpi - st.startCpi) / st.startCpi) * 100 : 0;
      const realStratRet = ((1 + nomRet / 100) / Math.max(0.1, 1 + cpiInf / 100) - 1) * 100;
      const realGoldRet = ((1 + goldRet / 100) / Math.max(0.1, 1 + cpiInf / 100) - 1) * 100;
      return {
        jalaliYear: jYear,
        startEquity: Math.round(st.startEq),
        endEquity: Math.round(st.endEq),
        strategyReturnPct: Number(nomRet.toFixed(1)),
        goldReturnPct: Number(goldRet.toFixed(1)),
        cpiInflationPct: Number(cpiInf.toFixed(1)),
        realStrategyReturnPct: Number(realStratRet.toFixed(1)),
        realGoldReturnPct: Number(realGoldRet.toFixed(1)),
        maxDrawdownPct: Number(st.maxDdPct.toFixed(1)),
        tradesCount: st.trades,
      };
    });

  // Execution Diagnostics (slippage & latency)
  const slipVals = cleanTrades.map((t) => t.slippageBps ?? 25).sort((a, b) => a - b);
  const latVals = cleanTrades.map((t) => t.latencyDays ?? 1);
  const avgSlippageBps =
    slipVals.length > 0 ? slipVals.reduce((a, b) => a + b, 0) / slipVals.length : 0;
  const p95SlippageBps =
    slipVals.length > 0 ? slipVals[Math.min(slipVals.length - 1, Math.floor(slipVals.length * 0.95))] : 0;
  const maxSlippageBps = slipVals.length > 0 ? slipVals[slipVals.length - 1] : 0;
  const avgLatencyDays =
    latVals.length > 0 ? latVals.reduce((a, b) => a + b, 0) / latVals.length : 1;
  const maxLatencyDays = latVals.length > 0 ? Math.max(...latVals) : 1;

  // V31.2 Closed Campaign Audit Metrics (excluding dust)
  const totalClosedCampaigns = closedCampaigns.length;
  let medianCampaignHoldDays = 0;
  let annualizedCampaignReturnPct = 0;
  if (totalClosedCampaigns > 0) {
    const sortedHolds = closedCampaigns.map((c) => c.holdDays).sort((a, b) => a - b);
    const mid = Math.floor(sortedHolds.length / 2);
    medianCampaignHoldDays =
      sortedHolds.length % 2 === 1
        ? sortedHolds[mid]
        : (sortedHolds[mid - 1] + sortedHolds[mid]) / 2;

    const avgHold =
      closedCampaigns.reduce((s, c) => s + c.holdDays, 0) / totalClosedCampaigns;
    const avgRetDec =
      closedCampaigns.reduce((s, c) => s + c.returnDec, 0) / totalClosedCampaigns;
    const rawAnn =
      (Math.pow(1 + clamp(avgRetDec, -0.9, 8.0), 245 / Math.max(10, avgHold)) - 1) * 100;
    annualizedCampaignReturnPct = Number(clamp(rawAnn, -99, 500).toFixed(1));
  }

  // FIX #3A: Populate mandatory ±10% sensitivity10Pct for V31.2 (varying Thermometer bounds & thresholds by ±10%)
  const sensitivity: SensitivityResult[] = [];
  if (!simOpts.skipSensitivity && flags.PARAM_SENSITIVITY_10PCT) {
    const low = runV31Backtest(ctx, flags, {
      ...simOpts,
      thresholdScale: 0.9,
      skipSensitivity: true,
      skipBlindOos: true,
      skipV313GateProbes: true,
    });
    const high = runV31Backtest(ctx, flags, {
      ...simOpts,
      thresholdScale: 1.1,
      skipSensitivity: true,
      skipBlindOos: true,
      skipV313GateProbes: true,
    });
    sensitivity.push(
      {
        label: 'حساسیت -۱۰٪ آستانه‌های V31.4 (دماسنج و ترمز)',
        cagrPct: low.cagrPct,
        maxDdPct: low.maxDdPct,
        winRatePct: low.winRatePct,
        deltaCagrPct: Number((low.cagrPct - cagrPct).toFixed(2)),
      },
      {
        label: 'مبنای اصلی V31.4 طلا-محور (۱۰۰٪)',
        cagrPct: Number(cagrPct.toFixed(2)),
        maxDdPct: Number(maxDdPct.toFixed(2)),
        winRatePct: Number(winRatePct.toFixed(1)),
        deltaCagrPct: 0,
      },
      {
        label: 'حساسیت +۱۰٪ آستانه‌های V31.4 (دماسنج و ترمز)',
        cagrPct: high.cagrPct,
        maxDdPct: high.maxDdPct,
        winRatePct: high.winRatePct,
        deltaCagrPct: Number((high.cagrPct - cagrPct).toFixed(2)),
      }
    );
  }

  // Blind Out-of-Sample Validation (1404–1405 strictly, parameters locked from 1400–1403)
  let blindOos14041405: V31OosValidationSummary | undefined;
  if (!simOpts.skipBlindOos) {
    blindOos14041405 = runV31BlindOosValidation(ctx, checkboxes);
  }

  const sectorEtfExecTrades = cleanTrades.filter((t) => t.category === 'SECTOR_ETF').length;
  const stockFallbackExecTrades = cleanTrades.filter((t) => t.category === 'STOCK').length;
  const saffronExecTrades = cleanTrades.filter((t) => t.category === 'COMMODITY_ETF').length;
  const leveragedExecTrades = cleanTrades.filter((t) => t.category === 'LEVERAGED_ETF').length;
  const dustOrdersCount = cleanTrades.filter(
    (t) => t.grossAmount > 0 && t.grossAmount < V31_MIN_ORDER_FLOOR_TOMAN
  ).length;
  const seenKeys = new Set<string>();
  let duplicateOrderKeyCount = 0;
  for (let tIdx = 0; tIdx < cleanTrades.length; tIdx++) {
    const tr = cleanTrades[tIdx];
    const k = `${tr.date}|${tr.symbol}|${tr.side}`;
    if (seenKeys.has(k)) duplicateOrderKeyCount++;
    else seenKeys.add(k);
  }

  // Lightweight cached V31.4 Gate Probes (Stress-5% + 3 Distinct Ablations) when running full sensitivity baseline
  let probeStress5Result: BacktestResult | null = null;
  let probeAblations: { id: string; finalEquity: number }[] | undefined;
  if (
    !simOpts.skipV313GateProbes &&
    !simOpts.skipSensitivity &&
    flags.PARAM_SENSITIVITY_10PCT &&
    !flags.STRESS_BRUTAL_5PCT_RT &&
    !flags.STRESS_PESSIMISTIC_3PCT_RT
  ) {
    probeStress5Result = runV31Backtest(
      ctx,
      { ...flags, STRESS_BRUTAL_5PCT_RT: true, STRESS_PESSIMISTIC_3PCT_RT: false },
      {
        ...simOpts,
        skipSensitivity: true,
        skipBlindOos: true,
        skipV313GateProbes: true,
      }
    );
    const abToggleLev = runV31Backtest(ctx, flags, {
      ...simOpts,
      skipSensitivity: true,
      skipBlindOos: true,
      skipV313GateProbes: true,
      checkboxes: { ...checkboxes, enableLeveragedSniper: !checkboxes.enableLeveragedSniper },
    });
    const abNoStocks = runV31Backtest(ctx, flags, {
      ...simOpts,
      skipSensitivity: true,
      skipBlindOos: true,
      skipV313GateProbes: true,
      checkboxes: { ...checkboxes, enableIndividualStocks: false },
    });
    const abNoAlarms = runV31Backtest(ctx, flags, {
      ...simOpts,
      skipSensitivity: true,
      skipBlindOos: true,
      skipV313GateProbes: true,
      checkboxes: {
        ...checkboxes,
        enableNavDiscountAlarm: false,
        enableDualFxSpreadAlarm: false,
        enableMarginSettlementAlarm: false,
        enableOwnMicrostructureAlarms: false,
      },
    });
    probeAblations = [
      { id: 'v31_no_leveraged_sniper', finalEquity: abToggleLev.finalEquity },
      { id: 'v31_with_single_stocks', finalEquity: abNoStocks.finalEquity },
      { id: 'v31_no_mechanical_alarms', finalEquity: abNoAlarms.finalEquity },
    ];
  }

  const resolvedCuratedStockTrades = Math.max(smartStockFallbackTradesCount, stockFallbackExecTrades);
  const resolvedSaffronTrades = Math.max(saffronTradesCount, saffronExecTrades);

  const latestSilverGsrSym = ctx.loadedSilverEtfs[0] ?? null;
  const latestGsrRec = latestSilverGsrSym ? cache.bySymbol[latestSilverGsrSym] : null;
  const latestGsrRatio =
    latestGsrRec && latestGsrRec.gsrRatio[endIdx] > 0
      ? Number(latestGsrRec.gsrRatio[endIdx].toFixed(4))
      : null;
  const latestGsrZScore =
    latestGsrRec && latestGsrRec.gsrRatio[endIdx] > 0
      ? Number(latestGsrRec.gsrZScore[endIdx].toFixed(2))
      : null;

  const v31Audit: V31AuditMetadata = {
    engine: 'Banker Online V32.0 Unified Signal Arbiter (Strict Real-Data Mode)',
    engineVersion: 'V32.0_UNIFIED_ARBITER',
    trueAkhzaSharpeRatio: Number(trueAkhzaSharpeRatio.toFixed(2)),
    maxOpenDrawdownMaePct: Number(maxOpenMaePct.toFixed(1)),
    maeWorstTicker,
    maeEntryJDate,
    maeTroughJDate,
    passive6040CagrPct: Number(passive6040CagrPct.toFixed(2)),
    passive6040FinalEquity: Math.round(finalP60),
    passive6634CagrPct: Number(passive6634CagrPct.toFixed(2)),
    passive6634FinalEquity: Math.round(finalP66),
    nowruzContinuityVerified: nowruzMaxGapPct < 15.0,
    nowruzMaxGapPct: Number(nowruzMaxGapPct.toFixed(2)),
    deferredLimitDownExits,
    adtv10CappedOrders,
    adtv10SpilloverOrders,
    drawdownBrakeStage1Triggers: brakeState.stage1Triggers,
    drawdownBrakeStage2Triggers: brakeState.stage2Triggers,
    finalBrakeStage: brakeState.stage,
    finalBuySizeMultiplier: brakeState.buySizeMultiplier,
    tacticalGoldRotationsCount,
    coreGoldBubbleTrimsCount,
    coreGoldReplenishCount,
    minCoreGoldWeightPct: Number(minCoreGoldWeightPct.toFixed(1)),
    goldToBourseFundingCount,
    bourseToGoldReturnCount,
    sectorEtfTradesCount: Math.max(sectorEtfTradesCount, sectorEtfExecTrades),
    stockFallbackTradesCount: resolvedCuratedStockTrades,
    curatedStockTradesCount: resolvedCuratedStockTrades,
    saffronTradesCount: resolvedSaffronTrades,
    leveragedSniperEntries,
    leveragedSniperBubbleExits,
    leveragedSniperTradesCount: Math.max(
      leveragedSniperEntries + leveragedSniperBubbleExits,
      leveragedExecTrades
    ),
    leveragedTimeStopExitsCount,
    leveragedBucketStandalonePnlToman: Math.round(realizedByBucket.LEVERAGED_ETF.pnl),
    medianCampaignHoldDays: Number(medianCampaignHoldDays.toFixed(1)),
    annualizedCampaignReturnPct,
    totalClosedCampaigns,
    dustOrdersCount,
    duplicateOrderKeyCount,
    dustOrdersEliminatedCount,
    duplicateSpilloverPreventedCount,
    smartStockFallbackTradesCount: resolvedCuratedStockTrades,
    tranche1BoostCount,
    eodPumpTrapsBlocked,
    pnlAttributionSumPct,
    activeCheckboxes: checkboxes,
    oosValidation: blindOos14041405,
    blindOos14041405,
    silverStats: {
      loadedSilverSymbols: [...ctx.loadedSilverEtfs],
      hasRealSilverData: ctx.loadedSilverEtfs.length > 0,
      silverTradesCount,
      silverNavArbitrageSwitchesCount,
      silverGsrEntriesCount,
      silverBucketPnlToman: Math.round(realizedByBucket.SILVER_ETF.pnl),
      latestGsrRatio,
      latestGsrZScore,
      statusNoteFa:
        ctx.loadedSilverEtfs.length > 0
          ? `صندوق‌های نقره بارگذاری‌شده: ${ctx.loadedSilverEtfs.join('، ')} (${silverTradesCount} معامله، ${silverNavArbitrageSwitchesCount} آربیتراژ NAV)`
          : 'فایل واقعی صندوق نقره آپلود نشده است (باکت نقره غیرفعال بدون داده ساختگی)',
    },
    unifiedArbiterSummary: {
      totalScoredSignals: unifiedScoreSamples,
      antiTrapVetoesCount,
      avgExecutedUnifiedScore:
        unifiedScoreSamples > 0 ? Number((unifiedScoreSum / unifiedScoreSamples).toFixed(1)) : 0,
      capitalCompetitionRanksUsed: unifiedScoreSamples,
      topRankedSymbol: null,
      topRankedScore:
        unifiedScoreSamples > 0 ? Number((unifiedScoreSum / unifiedScoreSamples).toFixed(1)) : null,
      scoringWeights: {
        thermometerDepthMax: 50,
        goldRelativeLagMax: 20,
        levyAreaConfirmMax: 15,
        ownMicrostructureMax: 15,
      },
    },
  };

  // Final Vault Snapshot
  const finalPositions: VaultState['positions'] = {};
  for (const [sym, p] of Object.entries(positions)) {
    finalPositions[sym] = {
      symbol: sym,
      category: p.category,
      industry: p.industry,
      shares: p.shares,
      avgCost: p.avgCost,
      tranchesBought: p.tranchesBought,
      nextTrancheDueIdx: p.lastBuyIdx + 3,
      lastTradeDate: lastDay.date,
      entryDate: p.entryDate,
      entryIdx: p.entryIdx,
      peakPrice: p.peakPrice,
      partialExited: p.partialBubbleExited || p.tranchesSold > 0,
      pendingSplitsRemaining: 0,
    };
  }

  const finalVault: VaultState = {
    initialCapital: baseCapital,
    freeCash: Math.round(akhzaHubCash),
    lockedTrancheReserve: 0,
    safeSkimVault: Math.round(pensionVault),
    goldShieldValue: Math.round(goldCoreAnchorUnits * lastGoldPx),
    goldShieldUnits: Math.round(goldCoreAnchorUnits),
    goldParkValue: Math.round(tacticalGoldUnits * lastGoldPx),
    goldParkUnits: Math.round(tacticalGoldUnits),
    totalPensionWithdrawn: Math.round(totalPensionPaid),
    fixedIncomeInterestEarned: Math.round(totalAkhzaInterestEarned),
    lastAccrualDate: lastDay.date,
    positions: finalPositions,
    dpsReceivables: [],
    pendingSettlements: [],
    cooldownUntilIdx: {},
    tradeHistory: cleanTrades.slice(-200),
  };

  const engineComputeMs = Math.max(1, Math.round(performance.now() - t0));

  const result: BacktestResult = {
    blocked: false,
    goldBenchmarkSymbol: goldSym,
    overlapStartDate: ctx.calendar[startIdx].date,
    overlapStartJDate: ctx.calendar[startIdx].jDate,
    overlapEndDate: lastDay.date,
    overlapEndJDate: lastDay.jDate,
    auditRows: ctx.auditRows,
    cagrPct: Number(cagrPct.toFixed(2)),
    realCagrPct: Number(realCagrPct.toFixed(2)),
    goldCagrPct: Number(goldCagrPct.toFixed(2)),
    realGoldCagrPct: Number(realGoldCagrPct.toFixed(2)),
    winRatePct: Number(winRatePct.toFixed(1)),
    maxDdPct: Number(maxDdPct.toFixed(1)),
    goldMaxDdPct: Number(goldMaxDdPct.toFixed(1)),
    sharpeRatio: Number(trueAkhzaSharpeRatio.toFixed(2)),
    totalTrades: cleanTrades.length,
    finalEquity: Math.round(finalEq),
    finalRealEquity: Math.round(finalRealEq),
    finalGoldBenchmark: Math.round(finalGold),
    totalPensionPaid: Math.round(totalPensionPaid),
    killSwitchTriggeredCount: brakeState.stage1Triggers + brakeState.stage2Triggers,
    equityCurve,
    pnlAttribution,
    yearlyPerformance,
    trades: cleanTrades,
    sensitivity,
    sanityReport: runPreExecutionSanityGuard(ctx.datasets),
    finalVault,
    executionDiagnostics: {
      engineComputeMs,
      totalTradesAnalyzed: cleanTrades.length,
      avgSlippageBps: Number(avgSlippageBps.toFixed(1)),
      p95SlippageBps: Number(p95SlippageBps.toFixed(1)),
      maxSlippageBps: Number(maxSlippageBps.toFixed(1)),
      totalSlippageCostToman: Math.round(totalSlippageCostToman),
      avgLatencyDays: Number(avgLatencyDays.toFixed(2)),
      maxLatencyDays,
      abortedOrdersCount,
    },
    v30Audit: {
      trueAkhzaSharpeRatio: v31Audit.trueAkhzaSharpeRatio,
      maxOpenDrawdownMaePct: v31Audit.maxOpenDrawdownMaePct,
      passive6040CagrPct: v31Audit.passive6040CagrPct,
      passive6040FinalEquity: v31Audit.passive6040FinalEquity,
      passive6634CagrPct: v31Audit.passive6634CagrPct,
      passive6634FinalEquity: v31Audit.passive6634FinalEquity,
      nowruzContinuityVerified: v31Audit.nowruzContinuityVerified,
      nowruzMaxGapPct: v31Audit.nowruzMaxGapPct,
      deferredLimitDownExits: v31Audit.deferredLimitDownExits,
      adtv10CappedOrders: v31Audit.adtv10CappedOrders,
      drawdownBrakeStage1Triggers: v31Audit.drawdownBrakeStage1Triggers,
      drawdownBrakeStage2Triggers: v31Audit.drawdownBrakeStage2Triggers,
      finalBrakeStage: v31Audit.finalBrakeStage,
      finalBuySizeMultiplier: v31Audit.finalBuySizeMultiplier,
      tacticalGoldRotationsCount: v31Audit.tacticalGoldRotationsCount,
      pnlAttributionSumPct: v31Audit.pnlAttributionSumPct,
    },
    v31Audit,
  };

  const gateOptions = {
    stress5Result: probeStress5Result,
    ablationResults: probeAblations,
    sensitivity,
  };
  const gatesSummary = computeV314Gates(result, gateOptions);
  v31Audit.v320Gates = gatesSummary;
  v31Audit.v314Gates = gatesSummary;
  v31Audit.v313Gates = gatesSummary;
  v31Audit.realityCheck = evaluateV314RealityCheck(result, gateOptions);

  return result;
}

/**
 * Out-of-Sample Blind Validation (`آزمون کور خارج از نمونه ۱۴۰۴–۱۴۰۵`):
 * Evaluates V31 strictly on 1404–1405 (parameters locked from 1400–1403)
 * side-by-side against Passive 66/34 Gold-Akhza, 100% Gold, and V31 Brutal 5% Round-Trip Stress Test.
 */
export function runV31BlindOosValidation(
  ctx: PrecomputedMarket | null,
  checkboxes: V31Checkboxes = DEFAULT_V31_CHECKBOXES
): V31OosValidationSummary {
  const unavailable: V31OosValidationSummary = {
    available: false,
    windowStartJDate: '—',
    windowEndJDate: '—',
    isExact14041405Window: false,
    tradingDays: 0,
    v31CagrPct: 0,
    v31TotalReturnPct: 0,
    v31RealCagrPct: 0,
    v31MaxDdPct: 0,
    v31TrueSharpe: 0,
    v31FinalEquity: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
    v31Stress5CagrPct: 0,
    v31Stress5TotalReturnPct: 0,
    v31Stress5MaxDdPct: 0,
    v31Stress5FinalEquity: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
    passive6634CagrPct: 0,
    passive6634TotalReturnPct: 0,
    passive6634FinalEquity: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
    gold100CagrPct: 0,
    gold100TotalReturnPct: 0,
    gold100MaxDdPct: 0,
    gold100FinalEquity: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
    beatsPassive6634: false,
    beatsGold100: false,
    noteFa: 'برای اجرای آزمون کور خارج از نمونه ۱۴۰۴–۱۴۰۵ ابتدا فایل‌های واقعی بازار (شامل طلا) را بارگذاری کنید.',
  };

  if (!ctx || ctx.blockedReason || ctx.calendar.length < 30 || !ctx.goldBenchmarkSymbol) {
    return unavailable;
  }

  let oosStartIdx = ctx.calendar.findIndex((c) => c.jYear >= 1404);
  let isExact14041405Window = true;
  if (oosStartIdx < 0 || ctx.calendar.length - oosStartIdx < 15) {
    // Fallback to last 35% of uploaded real history if 1404-1405 is not yet present in dataset
    oosStartIdx = Math.max(10, Math.floor(ctx.calendar.length * 0.65));
    isExact14041405Window = false;
  }
  const endIdx = ctx.calendar.length - 1;
  const tradingDays = endIdx - oosStartIdx + 1;
  if (tradingDays < 10) return unavailable;

  const baseFlags: FeatureFlags = {
    ONLY_REAL_UPLOADED_DATA: true,
    KISS_CORE_ONLY: false,
    Microstructure_Hawkes_AS: false,
    IOFI_Radar: true,
    FourCorr_Suite: false,
    Macro_3Phase: true,
    Seasonal_Heatmap: false,
    Saffron_Module: checkboxes.enableSaffronEtf,
    Twin_Swap: true,
    Pre_Majma_Exit: checkboxes.enableProtectionsAndBrake,
    Anti_Zombie_185D: false,
    Safe_Skim: true,
    STRICT_T_PLUS_1: true,
    STRICT_DPS_120D_CASH_LOCK: true,
    USE_FIXED_INCOME_ETF: true,
    PORTFOLIO_KILLSWITCH: checkboxes.enableProtectionsAndBrake,
    EXCLUDE_1399_RALLY: true,
    PARAM_SENSITIVITY_10PCT: false,
    APPLES_TO_APPLES_GOLD: true,
    USE_RELATIVE_GOLD_ROTATION: false,
    USE_V28_1_HYBRID_KISS: false,
    USE_LEVERAGED_WAVE_SNIPER: checkboxes.enableLeveragedSniper,
    STRESS_PESSIMISTIC_3PCT_RT: false,
    STRESS_BRUTAL_5PCT_RT: false,
    USE_MARKOWITZ_AUTO_REBALANCE: false,
    USE_ADTV_SLIPPAGE_GUARD: true,
    USE_GOLD_NAV_BUBBLE_GUARD: checkboxes.enableNavDiscountAlarm,
    USE_LEVERAGED_BUBBLE_GUARD: checkboxes.enableNavDiscountAlarm,
    USE_QUEUE_AND_BAND_GUARD: checkboxes.enableProtectionsAndBrake,
    USE_FX_GAP_TRAP_FILTER: checkboxes.enableDualFxSpreadAlarm,
    USE_AKHZA_DYNAMIC_6040: true,
    USE_MARKET_FLOW_5D_CONFIRM: checkboxes.enableOwnMicrostructureAlarms,
    USE_BARBELL_80_20_GOLD: false,
    USE_V30_ZONE_THERMOMETER: false,
    USE_V31_MECHANICAL_ENGINE: true,
    v31Checkboxes: checkboxes,
  };

  const oosCore = runV31Backtest(ctx, baseFlags, {
    startIdxOverride: oosStartIdx,
    endIdxOverride: endIdx,
    skipSensitivity: true,
    skipBlindOos: true,
    checkboxes,
  });

  const oosStress5 = runV31Backtest(
    ctx,
    { ...baseFlags, STRESS_BRUTAL_5PCT_RT: true },
    {
      startIdxOverride: oosStartIdx,
      endIdxOverride: endIdx,
      skipSensitivity: true,
      skipBlindOos: true,
      checkboxes,
    }
  );

  const baseCap = ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  const p66Final = oosCore.v31Audit?.passive6634FinalEquity ?? baseCap;
  const p66Cagr = oosCore.v31Audit?.passive6634CagrPct ?? 0;

  const toTotRet = (eq: number) => Number((((eq - baseCap) / baseCap) * 100).toFixed(1));

  return {
    available: true,
    windowStartJDate: ctx.calendar[oosStartIdx].jDate,
    windowEndJDate: ctx.calendar[endIdx].jDate,
    isExact14041405Window,
    tradingDays,
    v31CagrPct: oosCore.cagrPct,
    v31TotalReturnPct: toTotRet(oosCore.finalEquity + oosCore.totalPensionPaid),
    v31RealCagrPct: oosCore.realCagrPct,
    v31MaxDdPct: oosCore.maxDdPct,
    v31TrueSharpe: oosCore.v31Audit?.trueAkhzaSharpeRatio ?? oosCore.sharpeRatio,
    v31FinalEquity: oosCore.finalEquity,
    v31Stress5CagrPct: oosStress5.cagrPct,
    v31Stress5TotalReturnPct: toTotRet(oosStress5.finalEquity + oosStress5.totalPensionPaid),
    v31Stress5MaxDdPct: oosStress5.maxDdPct,
    v31Stress5FinalEquity: oosStress5.finalEquity,
    passive6634CagrPct: p66Cagr,
    passive6634TotalReturnPct: toTotRet(p66Final),
    passive6634FinalEquity: p66Final,
    gold100CagrPct: oosCore.goldCagrPct,
    gold100TotalReturnPct: toTotRet(oosCore.finalGoldBenchmark),
    gold100MaxDdPct: oosCore.goldMaxDdPct,
    gold100FinalEquity: oosCore.finalGoldBenchmark,
    beatsPassive6634: oosCore.cagrPct >= p66Cagr,
    beatsGold100: oosCore.cagrPct >= oosCore.goldCagrPct,
    noteFa: isExact14041405Window
      ? `آزمون کور روی بازه خارج از نمونه ${ctx.calendar[oosStartIdx].jDate} تا ${ctx.calendar[endIdx].jDate} (${tradingDays} روز معاملاتی) با پارامترهای قفل‌شده از ۱۴۰۰–۱۴۰۳ اجرا شد.`
      : `بازه ۱۴۰۴–۱۴۰۵ در فایل فعلی کامل نبود؛ آزمون کور روی ۳۵٪ پایانی دیتای واقعی (${ctx.calendar[oosStartIdx].jDate} تا ${ctx.calendar[endIdx].jDate}) اجرا شد.`,
  };
}

export interface V313GateEvaluationOptions {
  stress5Result?: BacktestResult | null;
  ablationResults?: {
    id: string;
    finalEquity: number;
  }[];
  sensitivity?: SensitivityResult[];
}

/**
 * V31.4 Gold-Home Exported 5-Gate Audit Verifier (`computeV314Gates`):
 * Computes the exact boolean `v314Gates` (`v313Gates` alias) payload exported inside `v31Audit` and `banker_online_v31_audit_report.json`:
 * - `gate1BenchmarkIntegrity`: `goldCagrPct > 45 && passive6634CagrPct > 45`
 * - `gate2BucketsUnfrozen`: `sectorEtfTrades > 10 && curatedStockTrades > 5 && saffronTrades > 0 && dustOrdersCount === 0`
 * - `gate3AblationDistinct`: ablation scenarios (`v31_no_leveraged_sniper`, `v31_with_single_stocks`, `v31_no_mechanical_alarms`) produce distinct final equities
 * - `gate4RealisticRealCagr`: `(realCagrPct >= 10 && realCagrPct <= 15) || stress5CagrPct > passive6634CagrPct`
 * - `gate5SensitivityStable`: `sensitivity10Pct` CAGR spread `<= 4.0%` (strictly computed as `max(cagrPct) - min(cagrPct)`)
 */
export function computeV314Gates(
  primary: BacktestResult,
  options?: V313GateEvaluationOptions
): V314GatesSummary {
  const va = primary.v31Audit;
  const goldCagrPct = Number(primary.goldCagrPct.toFixed(2));
  const passive6634CagrPct = Number((va?.passive6634CagrPct ?? 0).toFixed(2));
  const sectorEtfTrades =
    va?.sectorEtfTradesCount ?? primary.trades.filter((t) => t.category === 'SECTOR_ETF').length;
  const curatedStockTrades =
    va?.curatedStockTradesCount ??
    va?.stockFallbackTradesCount ??
    primary.trades.filter((t) => t.category === 'STOCK').length;
  const saffronTrades =
    va?.saffronTradesCount ??
    primary.trades.filter((t) => t.category === 'COMMODITY_ETF').length;
  const leveragedTrades =
    va?.leveragedSniperTradesCount ??
    primary.trades.filter((t) => t.category === 'LEVERAGED_ETF').length;
  const dustOrdersCount =
    va?.dustOrdersCount ??
    primary.trades.filter((t) => t.grossAmount > 0 && t.grossAmount < V31_MIN_ORDER_FLOOR_TOMAN).length;

  const realCagrPct = Number(primary.realCagrPct.toFixed(2));
  const stress5CagrPct =
    options?.stress5Result && !options.stress5Result.blocked
      ? Number(options.stress5Result.cagrPct.toFixed(2))
      : null;

  const gate1BenchmarkIntegrity = goldCagrPct > 45 && passive6634CagrPct > 45;
  const gate2BucketsUnfrozen =
    sectorEtfTrades > 10 &&
    curatedStockTrades > 5 &&
    saffronTrades > 0 &&
    dustOrdersCount === 0;

  const ablationIds = new Set([
    'v31_no_leveraged_sniper',
    'v31_with_single_stocks',
    'v31_no_mechanical_alarms',
  ]);
  const relevantAblations = (options?.ablationResults ?? []).filter((a) => ablationIds.has(a.id));
  const distinctEqSet = new Set<number>([
    Math.round(primary.finalEquity / 1e6),
    ...relevantAblations.map((a) => Math.round(a.finalEquity / 1e6)),
  ]);
  const gate3AblationDistinct =
    relevantAblations.length >= 3
      ? distinctEqSet.size >= 3
      : relevantAblations.length > 0 && distinctEqSet.size > 1;

  const gate4RealisticRealCagr =
    (realCagrPct >= 10 && realCagrPct <= 15) ||
    (stress5CagrPct !== null && stress5CagrPct > passive6634CagrPct);

  const sensList =
    options?.sensitivity && options.sensitivity.length > 0
      ? options.sensitivity
      : primary.sensitivity ?? [];
  let sensitivitySpreadPct: number | null = null;
  let gate5SensitivityStable = false;
  if (sensList.length >= 3) {
    const cagrs = sensList.map((s) => s.cagrPct).filter((v) => Number.isFinite(v));
    if (cagrs.length >= 3) {
      sensitivitySpreadPct = Number((Math.max(...cagrs) - Math.min(...cagrs)).toFixed(2));
      gate5SensitivityStable = sensitivitySpreadPct <= 4.0;
    }
  }

  const passedCount = [
    gate1BenchmarkIntegrity,
    gate2BucketsUnfrozen,
    gate3AblationDistinct,
    gate4RealisticRealCagr,
    gate5SensitivityStable,
  ].filter(Boolean).length;

  return {
    gate1BenchmarkIntegrity,
    gate2BucketsUnfrozen,
    gate3AblationDistinct,
    gate4RealisticRealCagr,
    gate5SensitivityStable,
    passedCount,
    totalGates: 5,
    details: {
      goldCagrPct,
      passive6634CagrPct,
      sectorEtfTrades,
      stockFallbackTrades: curatedStockTrades,
      curatedStockTrades,
      saffronTrades,
      leveragedTrades,
      dustOrdersCount,
      distinctAblationEquities: distinctEqSet.size,
      realCagrPct,
      stress5CagrPct,
      sensitivitySpreadPct,
    },
  };
}

/** Backward-compatible alias for untouched UI & test callers */
export const computeV313Gates = computeV314Gates;

/**
 * MANDATORY REALITY-CHECK VERIFIER — V31.4 Gold-Home (Round Numbers · Zero Overfitting)
 * Checks the 5 hard non-overfitted sanity gates transparently for both Persian Audit Card & JSON export.
 */
export function evaluateV314RealityCheck(
  primary: BacktestResult,
  options?: V313GateEvaluationOptions
): V313RealityCheckVerdict {
  const summary = computeV314Gates(primary, options);
  const {
    goldCagrPct,
    passive6634CagrPct,
    sectorEtfTrades: sectorEtfTradesCount,
    curatedStockTrades: curatedStockTradesCount,
    saffronTrades: saffronTradesCount,
    leveragedTrades: leveragedTradesCount,
    dustOrdersCount,
    distinctAblationEquities,
    realCagrPct: baseRealCagrPct,
    stress5CagrPct,
    sensitivitySpreadPct,
  } = summary.details;

  const stress5RealCagrPct =
    options?.stress5Result && !options.stress5Result.blocked
      ? Number(options.stress5Result.realCagrPct.toFixed(2))
      : null;
  const beatsPassive6634 = primary.cagrPct > passive6634CagrPct;
  const distinctAblationsCount = Math.max(0, distinctAblationEquities - 1);

  const gates: V313RealityCheckGate[] = [
    {
      id: 'benchmark',
      titleFa: '۱. سلامت بنچمارک طلا و سبد تنبل ۶۶/۳۴',
      passed: summary.gate1BenchmarkIntegrity,
      statusLabelFa: summary.gate1BenchmarkIntegrity ? 'تأیید' : 'بررسی لازم',
      detailFa: `طلا ${goldCagrPct.toFixed(1)}% · ۶۶/۳۴ غیرفعال ${passive6634CagrPct.toFixed(1)}% (آستانه > ۴۵٪)`,
    },
    {
      id: 'buckets',
      titleFa: '۲. فعالیت باکت‌های اصلی V31.4 (بخشی، لیدر صادراتی، زعفران · ۰ خرده‌سفارش)',
      passed: summary.gate2BucketsUnfrozen,
      statusLabelFa: summary.gate2BucketsUnfrozen ? 'فعال' : 'ناکافی',
      detailFa: `بخشی: ${sectorEtfTradesCount} · لیدرهای صادراتی: ${curatedStockTradesCount} · زعفران: ${saffronTradesCount} · اهرمی اختیاری: ${leveragedTradesCount} · خرده‌سفارش: ${dustOrdersCount}`,
    },
    {
      id: 'ablations',
      titleFa: '۳. تفکیک واقعی سناریوهای ابلیشن تیک‌ها',
      passed: summary.gate3AblationDistinct,
      statusLabelFa: summary.gate3AblationDistinct ? 'متمایز' : 'نیاز به ماتریس',
      detailFa:
        distinctAblationEquities > 1
          ? `${distinctAblationEquities} خروجی متمایز میان سناریوهای ابلیشن`
          : 'در تب ماتریس سناریوها سنجش می‌شود',
    },
    {
      id: 'target_band',
      titleFa: '۴. بازده حقیقی هدف (+۱۰ تا +۱۵٪) یا شکست ۶۶/۳۴ در استرس ۵٪',
      passed: summary.gate4RealisticRealCagr,
      statusLabelFa: summary.gate4RealisticRealCagr ? 'در هدف' : 'خارج از باند',
      detailFa: `حقیقی پایه ${baseRealCagrPct >= 0 ? '+' : ''}${baseRealCagrPct.toFixed(1)}%${
        stress5CagrPct !== null ? ` · استرس ۵٪ اسمی ${stress5CagrPct.toFixed(1)}%` : ''
      } · ۶۶/۳۴: ${passive6634CagrPct.toFixed(1)}%`,
    },
    {
      id: 'stability',
      titleFa: '۵. پایداری حساسیت ±۱۰٪ (پراکندگی ≤ ۴٪)',
      passed: summary.gate5SensitivityStable,
      statusLabelFa: summary.gate5SensitivityStable ? 'پایدار' : 'ناپایدار / محاسبه‌نشده',
      detailFa:
        sensitivitySpreadPct !== null
          ? `دامنه پراکندگی CAGR در ±۱۰٪: ${sensitivitySpreadPct.toFixed(2)}%`
          : 'آزمون حساسیت ±۱۰٪ فعال نیست',
    },
  ];

  const passedCount = summary.passedCount;
  const overallStatus: V313RealityCheckVerdict['overallStatus'] =
    passedCount === gates.length ? 'PASS' : passedCount >= 3 ? 'PARTIAL' : 'FAIL';
  const overallLabelFa =
    overallStatus === 'PASS'
      ? `تأیید کامل واقع‌بینانه V32.0 (${passedCount}/${gates.length})`
      : overallStatus === 'PARTIAL'
        ? `تأیید نسبی V32.0 (${passedCount}/${gates.length})`
        : `هشدار ممیزی V32.0 (${passedCount}/${gates.length})`;

  return {
    engineVersion: 'V32.0_UNIFIED_ARBITER',
    passedCount,
    totalGates: gates.length,
    overallStatus,
    overallLabelFa,
    goldCagrPct,
    passive6634CagrPct,
    sectorEtfTradesCount,
    stockFallbackTradesCount: curatedStockTradesCount,
    curatedStockTradesCount,
    saffronTradesCount,
    leveragedTradesCount,
    distinctAblationsCount,
    baseRealCagrPct,
    stress5RealCagrPct,
    beatsPassive6634,
    sensitivitySpreadPct,
    gates,
  };
}

/** Backward-compatible alias for untouched UI & test callers */
export const evaluateV313RealityCheck = evaluateV314RealityCheck;



