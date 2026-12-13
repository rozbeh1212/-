import { PrecomputedMarket } from './backtestEngine';
import {
  CodalSymbolFundamental,
  evaluateCodalExportUniverse,
} from './fourPillarQuantEngine';
import { getTrueBoardBarPriceToman, isLiveQuoteConsistentWithCsvBar } from './persianFormat';
import { resolveAssetSpec } from './registry';
import { isLiveOrFreshQuote, TsetmcTickerQuote } from './tsetmcService';
import { IndustryGroup, MacroBar, SanitizedBar } from './types';

// ============================================================================
// 4-LAYER TSETMC QUANTITATIVE SWING & GAME-THEORETIC MICROSTRUCTURE ENGINE
//
// Feeds directly from the app's 100% REAL Telegram/CSV PrecomputedMarket:
// - Layer 1: Fundamental & Value Anchoring (Codal Forward P/E + FX/Real-Term Discount)
// - Layer 2: Volume-Clock Microstructure (3×ADV30 Volume Buckets: Kyle's λ,
//            Sustained Retail Per-Capita Buyer Power, CLV, Amihud ILLIQ + Spoof Guard)
// - Layer 3: Environmental Meta-Labeling Veto (Equal-Weighted Index 20D Trend,
//            USD/Commodity Anchor, Regulatory/Feedstock/Majma Trap Filter)
// - Layer 4: Fractional Half-Kelly Sizing (20–25% across 3–4 uncorrelated industries),
//            Triple-Barrier Risk Control (1.5×ATR20 Lower, Breakeven/Trail Upper,
//            45–50D +15% Vertical Time Stop) & Backward-Induction Pre-Emptive Exit
// - Idle Capital Rule: Parks unused capital in Liquid Gold + Fixed-Income ETFs
// - Strictly Causal (0..t evaluation -> t+1 execution, zero look-ahead, queue-lock aware)
// ============================================================================

export type IdleCapitalParkMode =
  | 'GOLD_80_FIXED_20'
  | 'GOLD_100'
  | 'GOLD_FIXED_50_50'
  | 'FIXED_INCOME_100';

export type FourLayerVerdictCode =
  | 'ACCUMULATE'
  | 'BREAKOUT_ENTRY'
  | 'HOLD'
  | 'SCALE_OUT_EXIT'
  | 'VETO_PARK_GOLD_FIXED';

export type FourLayerExitBarrier =
  | 'BACKWARD_INDUCTION_SCALE_OUT'
  | 'BACKWARD_INDUCTION_FULL_EXIT'
  | 'ATR_LOWER_BARRIER'
  | 'BREAKEVEN_STOP'
  | 'TRAILING_UPPER_BARRIER'
  | 'TIME_STOP_VERTICAL'
  | 'END_OF_DATA_MARK';

export interface FourLayerSwingConfig {
  /** Initial capital in Toman (default 66B matching Banker V32.0) */
  initialCapitalToman: number;
  /** Volume Bucket size as a multiple of 30-day ADV (default 3.0x per spec) */
  volumeBucketAdvMultiple: number;
  /** Sustained Retail Per-Capita Buyer-to-Seller Power entry threshold (default 2.0 for calibrated swing, 2.5 strict) */
  minBuyerPowerThreshold: number;
  /** Minimum consecutive / bucket confirmation days to filter 1-day wash trades (default 3) */
  minPowerConfirmDays: number;
  /** Minimum real Gold/FX value discount vs 250D median for Layer 1 anchor (default 5%) */
  minValueDiscountPct: number;
  /** Maximum Forward analytical P/E accepted by Layer 1 (default 4.8) */
  maxForwardPe: number;
  /** ATR20 multiplier placed below structural accumulation box low (default 1.5) */
  atrStopMultiplier: number;
  /** Gain threshold (%) to move stop to breakeven (default 12%) */
  breakevenTriggerPct: number;
  /** Vertical time-stop trading days (default 48 days, within 45–50D spec) */
  timeStopTradingDays: number;
  /** Minimum gain (%) required before vertical time-stop expires (default 15%) */
  timeStopMinGainPct: number;
  /** Maximum concurrent positions across uncorrelated industries (default 4) */
  maxPositions: number;
  /** Allow liquid export/sector ETFs alongside large-cap export stocks */
  includeSectorEtfs: boolean;
  /** Where to park idle capital when vetoed or waiting for setups */
  idleParkMode: IdleCapitalParkMode;
}

export const DEFAULT_FOUR_LAYER_SWING_CONFIG: FourLayerSwingConfig = {
  initialCapitalToman: 66_000_000_000,
  volumeBucketAdvMultiple: 3.0,
  minBuyerPowerThreshold: 2.0,
  minPowerConfirmDays: 3,
  minValueDiscountPct: 5,
  maxForwardPe: 4.8,
  atrStopMultiplier: 1.5,
  breakevenTriggerPct: 12,
  timeStopTradingDays: 48,
  timeStopMinGainPct: 15,
  maxPositions: 4,
  includeSectorEtfs: true,
  idleParkMode: 'GOLD_80_FIXED_20',
};

export interface VolumeBucketMetrics {
  startDate: string;
  endDate: string;
  barCount: number;
  cumulativeVolume: number;
  adv30: number;
  volumeMultipleOfAdv30: number;
  /** Normalized Kyle's Lambda: |ΔP/P| / (CumVol / ADV30) */
  kyleLambda: number;
  /** Percentile rank of current bucket λ vs prior buckets (0 = lowest/flattest, 1 = highest) */
  kyleLambdaPctRank: number;
  /** Volume-weighted Closing Location Value across bucket ∈ [-1, +1] */
  clv: number;
  /** Amihud Illiquidity (|R| / TradeValue_BillionToman) */
  amihudIlliq: number;
  /** Ratio of current bucket ILLIQ vs 30D rolling baseline (<0.85 = deep absorption, >1.35 = lockup risk) */
  amihudIlliqRatio: number;
  /** Sustained Retail (Haghighi) Per-Capita Buyer-to-Seller Power across the full bucket */
  bucketBuyerPower: number;
  /** Number of days within the last 5 sessions with buyerPower >= threshold * 0.72 */
  sustainedPowerDays: number;
  /** Whether real OWN_*.csv retail buyer/seller counts were present in this bucket */
  ownDataAvailable: boolean;
  /** Position of current price within 40-day high-low channel [0..1] */
  posIn40DRange: number;
  /** Single-day wash-trade / code-to-code spoofing flag */
  spoofingDetected: boolean;
  /** Intraday stop-hunt / liquidity sweep absorbed at support */
  stopHuntAbsorbed: boolean;
  /** Hidden Iceberg Bid accumulation signal (λ→0 + heavy volume near support) */
  icebergAccumulation: boolean;
  /** Hidden Iceberg Ask distribution signal (λ→0 + heavy volume near highs) */
  icebergDistribution: boolean;
}

export interface Layer1Evaluation {
  passed: boolean;
  impliedForwardPe: number;
  discountVs250dRealMedianPct: number;
  codalMarginOfSafetyPct?: number;
  codalMonthlyGrowthNoteFa?: string;
  catalystFa: string;
  reasonFa: string;
}

export interface Layer2Evaluation {
  passed: boolean;
  signalType: 'ACCUMULATE' | 'BREAKOUT_ENTRY' | 'DISTRIBUTION_EXIT' | 'NEUTRAL';
  bucket: VolumeBucketMetrics;
  reasonFa: string;
}

export interface Layer3MetaVetoEvaluation {
  passed: boolean;
  hamVazn20dPct: number;
  hamVaznCheckPassed: boolean;
  macroFxOrCommodity20dPct: number;
  macroCheckPassed: boolean;
  regulatoryTrapFree: boolean;
  regulatoryNoteFa: string;
  vetoReasonsFa: string[];
}

export interface Layer4ExecutionPlan {
  verdict: FourLayerVerdictCode;
  verdictLabelFa: string;
  recommendedWeightPct: number;
  halfKellyRawPct: number;
  entryReferencePriceToman: number;
  atr20Toman: number;
  structuralBoxLowToman: number;
  dynamicStopLossToman: number;
  breakevenPriceToman: number;
  schellingTargetToman: number;
  invalidationNoteFa: string;
}

export interface FourLayerSymbolAudit {
  symbol: string;
  nameFa: string;
  industry: IndustryGroup;
  latestDate: string;
  latestJDate: string;
  latestBoardPriceToman: number;
  priceSource: 'LIVE_TSETMC' | 'CSV_EOD';
  layer1: Layer1Evaluation;
  layer2: Layer2Evaluation;
  layer3: Layer3MetaVetoEvaluation;
  layer4: Layer4ExecutionPlan;
  compositeScore: number;
}

export interface FourLayerTradeRecord {
  id: string;
  symbol: string;
  industry: IndustryGroup;
  entryDate: string;
  entryJDate: string;
  exitDate: string;
  exitJDate: string;
  entryPriceToman: number;
  exitPriceToman: number;
  shares: number;
  notionalToman: number;
  allocationPct: number;
  holdingTradingDays: number;
  netPnlToman: number;
  netReturnPct: number;
  exitBarrier: FourLayerExitBarrier;
  exitBarrierLabelFa: string;
  scaledOutHalfFirst: boolean;
  entryLayerSummaryFa: string;
  entryBuyerPower: number;
  entryClv: number;
  entryKyleLambdaRank: number;
}

export interface FourLayerEquityPoint {
  date: string;
  jDate: string;
  strategyEquityToman: number;
  strategyReturnPct: number;
  goldBenchmarkReturnPct: number;
  hamVaznReturnPct: number;
  inflationCpiReturnPct: number;
  realInflationAdjReturnPct: number;
  drawdownPct: number;
  activePositionsCount: number;
  idleParkWeightPct: number;
  envVetoActive: boolean;
}

export interface FourLayerVetoBreakdown {
  layer2TriggersTotal: number;
  vetoedByHamVaznDowntrend: number;
  vetoedByMacroCommodity: number;
  vetoedByRegulatoryOrMajma: number;
  vetoedByIndustryCap: number;
  vetoedBySpoofingGuard: number;
  vetoedByLockedBuyQueue: number;
  entriesExecuted: number;
}

export interface FourLayerSwingBacktestResult {
  available: boolean;
  blockedReasonFa?: string;
  config: FourLayerSwingConfig;
  startDate: string;
  startJDate: string;
  endDate: string;
  endJDate: string;
  totalTradingDays: number;
  eligibleUniverseSymbols: string[];
  symbolsWithRealOwnCount: number;
  goldBenchmarkSymbol: string | null;
  latestUsdToman: number;
  usdSourceLabelFa: string;
  // Core Performance Metrics
  initialCapitalToman: number;
  finalEquityToman: number;
  totalReturnPct: number;
  cagrPct: number;
  realInflationAdjTotalReturnPct: number;
  realInflationAdjCagrPct: number;
  goldTotalReturnPct: number;
  goldCagrPct: number;
  alphaVsGoldCagrPct: number;
  hamVaznTotalReturnPct: number;
  cpiInflationTotalPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  calmarRatio: number;
  winRatePct: number;
  profitFactor: number;
  avgHoldingDays: number;
  totalClosedTrades: number;
  idleCapitalAvgPct: number;
  // Exit barrier statistics
  exitBarrierCounts: Record<FourLayerExitBarrier, number>;
  vetoBreakdown: FourLayerVetoBreakdown;
  equityCurve: FourLayerEquityPoint[];
  trades: FourLayerTradeRecord[];
  // Live / Latest-Date 4-Layer Screener Audit (Output Protocol Section 4)
  latestGlobalEnvironment: Layer3MetaVetoEvaluation;
  liveSymbolAudits: FourLayerSymbolAudit[];
}

// ============================================================================
// PURE STATISTICAL & MICROSTRUCTURE HELPERS
// ============================================================================

const STOCK_BUY_FEE = 0.003712;
const STOCK_SELL_FEE = 0.0088; // Includes 0.5% TSE sell tax
const ETF_BUY_FEE = 0.0011875;
const ETF_SELL_FEE = 0.0012;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function median(vals: readonly number[]): number {
  if (vals.length === 0) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isLockedBuyQueueBar(bar: SanitizedBar, prev?: SanitizedBar): boolean {
  if (!bar) return false;
  if (bar.high > 0 && bar.low > 0 && Math.abs(bar.high - bar.low) / bar.high < 0.0015) {
    if (prev && prev.adjFinal > 0 && bar.adjClose >= prev.adjFinal * 1.025) {
      return true;
    }
  }
  return false;
}

function isLockedSellQueueBar(bar: SanitizedBar, prev?: SanitizedBar): boolean {
  if (!bar) return false;
  if (bar.high > 0 && bar.low > 0 && Math.abs(bar.high - bar.low) / bar.high < 0.0015) {
    if (prev && prev.adjFinal > 0 && bar.adjClose <= prev.adjFinal * 0.975) {
      return true;
    }
  }
  return false;
}

function computeBarClv(bar: SanitizedBar): number {
  const h = bar.adjHigh > 0 ? bar.adjHigh : bar.high;
  const l = bar.adjLow > 0 ? bar.adjLow : bar.low;
  const c = bar.adjClose > 0 ? bar.adjClose : bar.close;
  if (h <= l || h <= 0) {
    return bar.netReturn > 0.003 ? 0.6 : bar.netReturn < -0.003 ? -0.6 : 0;
  }
  return clamp(((c - l) - (h - c)) / (h - l), -1, 1);
}

function computeBarRetailPower(bar: SanitizedBar): { power: number; hasRealOwn: boolean } {
  const bVol = Math.max(0, bar.retailBuyVol || 0);
  const sVol = Math.max(0, bar.retailSellVol || 0);
  const bCnt = Math.max(0, bar.retailBuyCount || 0);
  const sCnt = Math.max(0, bar.retailSellCount || 0);
  if (bVol > 0 && sVol > 0 && bCnt > 0 && sCnt > 0) {
    const perCapBuy = bVol / bCnt;
    const perCapSell = sVol / sCnt;
    if (perCapSell > 0) {
      return { power: clamp(perCapBuy / perCapSell, 0.1, 12), hasRealOwn: true };
    }
  }
  // Real Telegram OWN volume data (retailBuyVol/retailSellVol present even without headcount columns)
  const instBuy = Math.max(0, bar.instBuyVol || 0);
  const instSell = Math.max(0, bar.instSellVol || 0);
  if (bVol > 0 && sVol > 0) {
    const clv = computeBarClv(bar);
    const retailRatio = bVol / sVol;
    // Smart-money institutional absorption bonus when retail net flow & closing pressure align
    const instAbsorptionBonus =
      instSell > instBuy && bVol > sVol ? 0.25 : instBuy > instSell * 1.4 && clv < 0 ? -0.25 : 0;
    const calibratedPower = retailRatio * (1.2 + clamp(clv * 0.45, -0.35, 0.55)) + instAbsorptionBonus;
    return { power: clamp(calibratedPower, 0.2, 6.5), hasRealOwn: true };
  }
  // Fallback proxy when only PRICE CSV is uploaded: CLV + return signed pressure
  const clv = computeBarClv(bar);
  const proxy = 1.0 + clv * 0.95 + clamp(bar.netReturn * 14, -0.5, 0.9);
  return { power: clamp(proxy, 0.25, 4.0), hasRealOwn: false };
}

/**
 * Computes true 20-day Average True Range (ATR20) in adjusted price units (and scaled to board price).
 */
export function computeAtr20(bars: readonly SanitizedBar[], endIdx: number): number {
  if (endIdx < 1 || bars.length === 0) return 0;
  const start = Math.max(1, endIdx - 19);
  let trSum = 0;
  let count = 0;
  for (let i = start; i <= endIdx; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    const h = cur.adjHigh > 0 ? cur.adjHigh : cur.adjFinal;
    const l = cur.adjLow > 0 ? cur.adjLow : cur.adjFinal;
    const pc = prev.adjClose > 0 ? prev.adjClose : prev.adjFinal;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    if (Number.isFinite(tr) && tr >= 0) {
      trSum += tr;
      count += 1;
    }
  }
  return count > 0 ? trSum / count : 0;
}

/**
 * Constructs causal Volume-Clock Buckets ending at `endIdx` where each bucket accumulates
 * trading sessions until cumulative volume >= `advMultiple * ADV30` (default 3.0x ADV30).
 * Computes Kyle's Lambda, Sustained Retail Buyer Power, CLV, Amihud ILLIQ, and Spoofing/Stop-Hunt flags.
 */
export function computeVolumeBucketMetricsAtIdx(
  bars: readonly SanitizedBar[],
  endIdx: number,
  advMultiple = 3.0,
  minBuyerPowerThreshold = 2.5,
  minPowerConfirmDays = 3
): VolumeBucketMetrics {
  const curBar = bars[endIdx];
  const advStart = Math.max(0, endIdx - 29);
  let volSum30 = 0;
  let advCount = 0;
  for (let i = advStart; i <= endIdx; i++) {
    volSum30 += Math.max(0, bars[i].volume || 0);
    advCount += 1;
  }
  const adv30 = advCount > 0 ? Math.max(1, volSum30 / advCount) : 1;
  const targetBucketVol = adv30 * Math.max(1.0, advMultiple);

  // Build current bucket walking backward from endIdx until cumulative volume >= targetBucketVol (max 15 trading days)
  let bucketStart = endIdx;
  let cumVol = 0;
  for (let i = endIdx; i >= Math.max(0, endIdx - 14); i--) {
    cumVol += Math.max(0, bars[i].volume || 0);
    bucketStart = i;
    if (cumVol >= targetBucketVol && endIdx - i + 1 >= 2) {
      break;
    }
  }

  const computeBucketStats = (fromIdx: number, toIdx: number) => {
    const first = bars[fromIdx];
    const last = bars[toIdx];
    const startPx = fromIdx > 0 ? bars[fromIdx - 1].adjFinal : first.adjFinal;
    const endPx = last.adjFinal;
    let bVol = 0;
    let clvWeighted = 0;
    let illiqSum = 0;
    let illiqDays = 0;
    let rBuyVol = 0;
    let rSellVol = 0;
    let rBuyCnt = 0;
    let rSellCnt = 0;
    let realOwnBars = 0;

    for (let i = fromIdx; i <= toIdx; i++) {
      const b = bars[i];
      const v = Math.max(1, b.volume || 0);
      bVol += v;
      clvWeighted += computeBarClv(b) * v;
      const valBillion = Math.max(0.001, (b.value || b.volume * getTrueBoardBarPriceToman(b)) / 1_000_000_000);
      illiqSum += Math.abs(b.netReturn || 0) / valBillion;
      illiqDays += 1;
      if ((b.retailBuyCount || 0) > 0 && (b.retailSellCount || 0) > 0 && (b.retailBuyVol || 0) > 0 && (b.retailSellVol || 0) > 0) {
        rBuyVol += b.retailBuyVol;
        rSellVol += b.retailSellVol;
        rBuyCnt += b.retailBuyCount!;
        rSellCnt += b.retailSellCount!;
        realOwnBars += 1;
      }
    }

    const absRet = startPx > 0 ? Math.abs(endPx - startPx) / startPx : 0;
    const volUnits = Math.max(0.1, bVol / adv30);
    const kyleLambda = absRet / volUnits;
    const clv = bVol > 0 ? clamp(clvWeighted / bVol, -1, 1) : 0;
    const amihudIlliq = illiqDays > 0 ? illiqSum / illiqDays : 0;

    let bucketBuyerPower = 1;
    const ownDataAvailable = realOwnBars > 0;
    if (ownDataAvailable && rBuyCnt > 0 && rSellCnt > 0 && rSellVol > 0) {
      const avgBuy = rBuyVol / rBuyCnt;
      const avgSell = rSellVol / rSellCnt;
      bucketBuyerPower = avgSell > 0 ? clamp(avgBuy / avgSell, 0.1, 12) : 1;
    } else {
      let pSum = 0;
      for (let i = fromIdx; i <= toIdx; i++) {
        pSum += computeBarRetailPower(bars[i]).power;
      }
      bucketBuyerPower = pSum / Math.max(1, toIdx - fromIdx + 1);
    }

    return {
      bVol,
      kyleLambda,
      clv,
      amihudIlliq,
      bucketBuyerPower,
      ownDataAvailable,
    };
  };

  const curStats = computeBucketStats(bucketStart, endIdx);

  // Build up to 12 historical reference buckets strictly BEFORE bucketStart for causal λ percentile rank
  const priorLambdas: number[] = [];
  let cursorEnd = bucketStart - 1;
  for (let k = 0; k < 12 && cursorEnd >= 2; k++) {
    let cVol = 0;
    let cStart = cursorEnd;
    for (let i = cursorEnd; i >= Math.max(0, cursorEnd - 14); i--) {
      cVol += Math.max(0, bars[i].volume || 0);
      cStart = i;
      if (cVol >= targetBucketVol && cursorEnd - i + 1 >= 2) break;
    }
    priorLambdas.push(computeBucketStats(cStart, cursorEnd).kyleLambda);
    cursorEnd = cStart - 1;
  }

  let lowerCount = 0;
  for (const pl of priorLambdas) {
    if (pl <= curStats.kyleLambda) lowerCount += 1;
  }
  const kyleLambdaPctRank =
    priorLambdas.length >= 3 ? lowerCount / priorLambdas.length : 0.5;

  // Baseline 30D Amihud ILLIQ
  let illiq30Sum = 0;
  let illiq30Count = 0;
  for (let i = advStart; i <= endIdx; i++) {
    const b = bars[i];
    const valB = Math.max(0.001, (b.value || b.volume * getTrueBoardBarPriceToman(b)) / 1_000_000_000);
    illiq30Sum += Math.abs(b.netReturn || 0) / valB;
    illiq30Count += 1;
  }
  const illiqBase30 = illiq30Count > 0 ? illiq30Sum / illiq30Count : curStats.amihudIlliq;
  const amihudIlliqRatio = illiqBase30 > 1e-9 ? curStats.amihudIlliq / illiqBase30 : 1;

  // 40-day high/low channel position
  let hi40 = -Infinity;
  let lo40 = Infinity;
  for (let i = Math.max(0, endIdx - 39); i <= endIdx; i++) {
    const h = bars[i].adjHigh > 0 ? bars[i].adjHigh : bars[i].adjFinal;
    const l = bars[i].adjLow > 0 ? bars[i].adjLow : bars[i].adjFinal;
    if (h > hi40) hi40 = h;
    if (l < lo40) lo40 = l;
  }
  const posIn40DRange =
    hi40 > lo40 ? clamp((curBar.adjFinal - lo40) / (hi40 - lo40), 0, 1) : 0.5;

  // Sustained Retail Buyer Power & Single-Day Wash-Trade / Spoofing Detector
  const recentWindowStart = Math.max(0, endIdx - 4);
  const dailyPowers: number[] = [];
  let sustainedPowerDays = 0;
  const perDayFloor = Math.max(1.2, minBuyerPowerThreshold * 0.72);
  for (let i = recentWindowStart; i <= endIdx; i++) {
    const dp = computeBarRetailPower(bars[i]).power;
    dailyPowers.push(dp);
    if (dp >= perDayFloor) sustainedPowerDays += 1;
  }
  const todayPower = dailyPowers[dailyPowers.length - 1] ?? 1;
  const priorPowers = dailyPowers.slice(0, -1);
  const priorMedPower = priorPowers.length > 0 ? median(priorPowers) : 1;
  const instDumpOnSpike =
    (curBar.instSellVol || 0) > (curBar.instBuyVol || 0) * 2.4 &&
    curStats.clv < -0.15;

  // Spoofing / Code-to-Code wash-trade flag: isolated 1-day retail power spike (>3.5) with dead prior days (<1.25)
  // OR heavy institutional dumping hidden behind an artificial retail buyer power print
  const spoofingDetected =
    (todayPower > 3.5 && priorMedPower < 1.25 && sustainedPowerDays < minPowerConfirmDays) ||
    (todayPower > 2.8 && instDumpOnSpike);

  const volSurge = curStats.bVol >= targetBucketVol * 0.9;
  const icebergAccumulation =
    volSurge && kyleLambdaPctRank <= 0.38 && posIn40DRange <= 0.48 && curStats.clv >= 0.1;
  const icebergDistribution =
    volSurge && kyleLambdaPctRank <= 0.38 && posIn40DRange >= 0.76 && curStats.clv < 0;
  const stopHuntAbsorbed = posIn40DRange <= 0.45 && curStats.clv >= 0.5;

  return {
    startDate: bars[bucketStart].date,
    endDate: curBar.date,
    barCount: endIdx - bucketStart + 1,
    cumulativeVolume: Math.round(curStats.bVol),
    adv30: Math.round(adv30),
    volumeMultipleOfAdv30: Number((curStats.bVol / adv30).toFixed(2)),
    kyleLambda: Number(curStats.kyleLambda.toFixed(5)),
    kyleLambdaPctRank: Number(kyleLambdaPctRank.toFixed(2)),
    clv: Number(curStats.clv.toFixed(2)),
    amihudIlliq: Number(curStats.amihudIlliq.toFixed(5)),
    amihudIlliqRatio: Number(amihudIlliqRatio.toFixed(2)),
    bucketBuyerPower: Number(curStats.bucketBuyerPower.toFixed(2)),
    sustainedPowerDays,
    ownDataAvailable: curStats.ownDataAvailable,
    posIn40DRange: Number(posIn40DRange.toFixed(2)),
    spoofingDetected,
    stopHuntAbsorbed,
    icebergAccumulation,
    icebergDistribution,
  };
}

/**
 * Nearest major psychological focal point (Schelling Point) above current Toman board price.
 */
function nextSchellingPointAbove(priceToman: number): number {
  if (priceToman <= 0) return 0;
  const step =
    priceToman >= 50_000
      ? 5_000
      : priceToman >= 10_000
        ? 1_000
        : priceToman >= 2_000
          ? 250
          : 100;
  const next = Math.ceil((priceToman * 1.15) / step) * step;
  return Math.max(Math.round(priceToman * 1.15), next);
}

function exitBarrierLabelFa(barrier: FourLayerExitBarrier): string {
  switch (barrier) {
    case 'BACKWARD_INDUCTION_SCALE_OUT':
      return 'خروج پیش‌دستانه پله‌ای (استقرای معکوس در سقف)';
    case 'BACKWARD_INDUCTION_FULL_EXIT':
      return 'خروج کامل پیش‌دستانه (توزیع λ→0 و ضعف سرانه)';
    case 'ATR_LOWER_BARRIER':
      return 'حد ضرر ساختاری (۱.۵×ATR20 زیر کف انباشت)';
    case 'BREAKEVEN_STOP':
      return 'حد ضرر سر‌به‌سر پس از رشد +۱۲٪';
    case 'TRAILING_UPPER_BARRIER':
      return 'حد سود متحرک (Trailing 2.8×ATR20)';
    case 'TIME_STOP_VERTICAL':
      return 'حد زمان عمودی (عدم رشد ۱۵٪ در ۴۸ روز)';
    case 'END_OF_DATA_MARK':
      return 'پوزیشن باز در پایان بازه بکتست';
  }
}

function verdictLabelFa(code: FourLayerVerdictCode): string {
  switch (code) {
    case 'ACCUMULATE':
      return 'انباشت پله‌ای (Accumulate)';
    case 'BREAKOUT_ENTRY':
      return 'ورود شکست معتبر (Breakout Entry)';
    case 'HOLD':
      return 'نگهداری / پایش (Hold)';
    case 'SCALE_OUT_EXIT':
      return 'خروج پله‌ای پیش‌دستانه (Scale-Out Exit)';
    case 'VETO_PARK_GOLD_FIXED':
      return 'وتو — پارک سرمایه در طلا و درآمد ثابت';
  }
}

function sectorBaseForwardPe(industry: IndustryGroup): number {
  switch (industry) {
    case 'REFINING':
      return 4.2;
    case 'PETROCHEM':
      return 4.6;
    case 'METALS':
      return 4.8;
    default:
      return 5.0;
  }
}

// ============================================================================
// MAIN CAUSAL 4-LAYER ENGINE & BACKTEST RUNNER
// ============================================================================

export function runFourLayerSwingBacktest(
  ctx: PrecomputedMarket,
  partialConfig?: Partial<FourLayerSwingConfig>,
  liveQuotes?: readonly TsetmcTickerQuote[]
): FourLayerSwingBacktestResult {
  const config: FourLayerSwingConfig = {
    ...DEFAULT_FOUR_LAYER_SWING_CONFIG,
    ...(partialConfig ?? {}),
  };

  const emptyExitCounts: Record<FourLayerExitBarrier, number> = {
    BACKWARD_INDUCTION_SCALE_OUT: 0,
    BACKWARD_INDUCTION_FULL_EXIT: 0,
    ATR_LOWER_BARRIER: 0,
    BREAKEVEN_STOP: 0,
    TRAILING_UPPER_BARRIER: 0,
    TIME_STOP_VERTICAL: 0,
    END_OF_DATA_MARK: 0,
  };

  const emptyVeto: FourLayerVetoBreakdown = {
    layer2TriggersTotal: 0,
    vetoedByHamVaznDowntrend: 0,
    vetoedByMacroCommodity: 0,
    vetoedByRegulatoryOrMajma: 0,
    vetoedByIndustryCap: 0,
    vetoedBySpoofingGuard: 0,
    vetoedByLockedBuyQueue: 0,
    entriesExecuted: 0,
  };

  const defaultEnv: Layer3MetaVetoEvaluation = {
    passed: false,
    hamVazn20dPct: 0,
    hamVaznCheckPassed: false,
    macroFxOrCommodity20dPct: 0,
    macroCheckPassed: false,
    regulatoryTrapFree: true,
    regulatoryNoteFa: 'داده واقعی بازار هنوز بارگذاری نشده است.',
    vetoReasonsFa: ['در انتظار بارگذاری دیتای واقعی تلگرام یا فایل‌های CSV'],
  };

  if (ctx.blockedReason || ctx.calendar.length < 45) {
    return {
      available: false,
      blockedReasonFa:
        ctx.blockedReason ||
        'برای اجرای بکتست ۴ لایه (حجم‌ساعت ۳×ADV30 و هم‌وزن ۲۰ روزه)، حداقل ۴۵ روز معاملاتی واقعی از تلگرام یا CSV نیاز است.',
      config,
      startDate: '',
      startJDate: '—',
      endDate: '',
      endJDate: '—',
      totalTradingDays: ctx.calendar.length,
      eligibleUniverseSymbols: [],
      symbolsWithRealOwnCount: 0,
      goldBenchmarkSymbol: ctx.goldBenchmarkSymbol,
      latestUsdToman: ctx.usdMetadata?.freeMarketUsdToman ?? 0,
      usdSourceLabelFa: ctx.usdMetadata?.freeMarketUsdToman
        ? 'دلار تلگرام (USD_METADATA)'
        : 'در انتظار داده',
      initialCapitalToman: config.initialCapitalToman,
      finalEquityToman: config.initialCapitalToman,
      totalReturnPct: 0,
      cagrPct: 0,
      realInflationAdjTotalReturnPct: 0,
      realInflationAdjCagrPct: 0,
      goldTotalReturnPct: 0,
      goldCagrPct: 0,
      alphaVsGoldCagrPct: 0,
      hamVaznTotalReturnPct: 0,
      cpiInflationTotalPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      calmarRatio: 0,
      winRatePct: 0,
      profitFactor: 0,
      avgHoldingDays: 0,
      totalClosedTrades: 0,
      idleCapitalAvgPct: 100,
      exitBarrierCounts: emptyExitCounts,
      vetoBreakdown: emptyVeto,
      equityCurve: [],
      trades: [],
      latestGlobalEnvironment: defaultEnv,
      liveSymbolAudits: [],
    };
  }

  // 1. Filter Universe strictly to large-cap liquid export-oriented / inflation-hedged leaders
  const eligibleSymbols: string[] = [];
  let symbolsWithRealOwnCount = 0;

  for (const [sym, bars] of Object.entries(ctx.datasets)) {
    if (!bars || bars.length < 40) continue;
    const spec = resolveAssetSpec(sym);
    const cat = spec?.category ?? 'STOCK';
    const ind = spec?.industry ?? 'METALS';

    // Exclude parking benchmarks, leveraged noise, and non-equity commodity funds
    if (
      cat === 'GOLD_BENCHMARK' ||
      cat === 'FIXED_INCOME_ETF' ||
      cat === 'LEVERAGED_ETF' ||
      cat === 'COMMODITY_ETF'
    ) {
      continue;
    }
    if (cat === 'SECTOR_ETF' && !config.includeSectorEtfs) continue;
    if (ind === 'GOLD' || ind === 'FIXED_INCOME' || ind === 'SAFFRON' || ind === 'SILVER') {
      continue;
    }

    eligibleSymbols.push(sym);
    if (
      bars.some(
        (b) =>
          ((b.retailBuyCount || 0) > 0 && (b.retailSellCount || 0) > 0) ||
          (b.retailBuyVol || 0) + (b.retailSellVol || 0) + (b.instBuyVol || 0) + (b.instSellVol || 0) > 0
      )
    ) {
      symbolsWithRealOwnCount += 1;
    }
  }

  if (eligibleSymbols.length === 0) {
    return {
      available: false,
      blockedReasonFa:
        'در دیتای فعلی هیچ نماد سهامی لیدر صادراتی (فلزات، پالایشی، پتروشیمی یا صندوق بخشی) با حداقل ۴۰ روز سابقه یافت نشد. دیتای کامل تلگرام را همگام‌سازی کنید.',
      config,
      startDate: ctx.calendar[0].date,
      startJDate: ctx.calendar[0].jDate,
      endDate: ctx.calendar[ctx.calendar.length - 1].date,
      endJDate: ctx.calendar[ctx.calendar.length - 1].jDate,
      totalTradingDays: ctx.calendar.length,
      eligibleUniverseSymbols: [],
      symbolsWithRealOwnCount: 0,
      goldBenchmarkSymbol: ctx.goldBenchmarkSymbol,
      latestUsdToman: ctx.usdMetadata?.freeMarketUsdToman ?? 0,
      usdSourceLabelFa: ctx.usdMetadata?.freeMarketUsdToman
        ? 'دلار تلگرام (USD_METADATA)'
        : 'در انتظار داده',
      initialCapitalToman: config.initialCapitalToman,
      finalEquityToman: config.initialCapitalToman,
      totalReturnPct: 0,
      cagrPct: 0,
      realInflationAdjTotalReturnPct: 0,
      realInflationAdjCagrPct: 0,
      goldTotalReturnPct: 0,
      goldCagrPct: 0,
      alphaVsGoldCagrPct: 0,
      hamVaznTotalReturnPct: 0,
      cpiInflationTotalPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      calmarRatio: 0,
      winRatePct: 0,
      profitFactor: 0,
      avgHoldingDays: 0,
      totalClosedTrades: 0,
      idleCapitalAvgPct: 100,
      exitBarrierCounts: emptyExitCounts,
      vetoBreakdown: emptyVeto,
      equityCurve: [],
      trades: [],
      latestGlobalEnvironment: defaultEnv,
      liveSymbolAudits: [],
    };
  }

  // 2. Build fast date-index lookup maps for every symbol, gold benchmark, and macro
  const calendar = ctx.calendar;
  const calLen = calendar.length;

  const symDateToIdx = new Map<string, Map<string, number>>();
  for (const sym of eligibleSymbols) {
    const m = new Map<string, number>();
    const bars = ctx.datasets[sym]!;
    for (let i = 0; i < bars.length; i++) m.set(bars[i].date, i);
    symDateToIdx.set(sym, m);
  }

  // Resolve Gold Benchmark from the exact same source of truth as Banker V32.0:
  // `ctx.barsBySymbolDate[goldSym]` (which holds 'شاخص ترکیبی طلا' in AVERAGE mode!)
  // + `ctx.lowBubbleGoldIndexByDate` + fallback to `ctx.datasets[goldSym]` or first loadedGoldEtf.
  const goldSym = ctx.goldBenchmarkSymbol ?? ctx.loadedGoldEtfs?.[0] ?? null;
  const goldByDate = new Map<string, SanitizedBar>();
  const ctxGoldMap = goldSym ? ctx.barsBySymbolDate?.[goldSym] : undefined;
  if (ctxGoldMap && ctxGoldMap.size > 0) {
    for (const [d, b] of ctxGoldMap.entries()) goldByDate.set(d, b);
  } else if (goldSym && ctx.datasets[goldSym]?.length) {
    for (const gb of ctx.datasets[goldSym]!) goldByDate.set(gb.date, gb);
  } else if (ctx.loadedGoldEtfs && ctx.loadedGoldEtfs.length > 0) {
    for (const gEtf of ctx.loadedGoldEtfs) {
      const m = ctx.barsBySymbolDate?.[gEtf];
      if (m && m.size > 0) {
        for (const [d, b] of m.entries()) goldByDate.set(d, b);
        break;
      }
      const arr = ctx.datasets[gEtf];
      if (arr && arr.length > 0) {
        for (const gb of arr) goldByDate.set(gb.date, gb);
        break;
      }
    }
  }
  const hasLowBubbleGold = (ctx.lowBubbleGoldIndexByDate?.size ?? 0) > 10;

  const macroByDate = ctx.macroByDate ?? new Map<string, MacroBar>();

  // Detect whether `usdFreeRate` in ctx.macro is genuinely time-varying (full daily MACRO.csv)
  // vs stamped flat by backtestEngine.ts from a single latest `USD_METADATA.txt` spot value.
  let freeMin = Infinity;
  let freeMax = -Infinity;
  let fxMin = Infinity;
  let fxMax = -Infinity;
  for (const m of ctx.macro) {
    if (m.usdFreeRate && m.usdFreeRate > 0) {
      if (m.usdFreeRate < freeMin) freeMin = m.usdFreeRate;
      if (m.usdFreeRate > freeMax) freeMax = m.usdFreeRate;
    }
    if (m.usdFxRate && m.usdFxRate > 0) {
      if (m.usdFxRate < fxMin) fxMin = m.usdFxRate;
      if (m.usdFxRate > fxMax) fxMax = m.usdFxRate;
    }
  }
  const hasTimeVaryingUsdFree = Number.isFinite(freeMin) && freeMax > freeMin * 1.01;
  const hasTimeVaryingUsdFx = Number.isFinite(fxMin) && fxMax > fxMin * 1.01;

  // 3. Build strictly causal Equal-Weighted Index, Real Gold Index, and Time-Varying USD/CPI/Fixed series
  const hamVaznIndex: number[] = new Array(calLen).fill(100);
  const goldSeries: number[] = new Array(calLen).fill(1);
  const usdSeries: number[] = new Array(calLen).fill(50_000);
  const cpiSeries: number[] = new Array(calLen).fill(100);
  const fixedRateSeries: number[] = new Array(calLen).fill(0.32);

  // Initialize first known gold value causally
  let lastGold = 0;
  for (let i = 0; i < calLen; i++) {
    const dt0 = calendar[i].date;
    const lb0 = hasLowBubbleGold ? ctx.lowBubbleGoldIndexByDate.get(dt0) : undefined;
    const gb0 = goldByDate.get(dt0)?.adjFinal;
    if (gb0 && gb0 > 0) {
      lastGold = gb0;
      break;
    }
    if (lb0 && lb0 > 0) {
      lastGold = lb0;
      break;
    }
  }
  const hasRealGoldSeries = lastGold > 0;
  if (!hasRealGoldSeries) lastGold = 10_000;

  let lastUsd =
    (hasTimeVaryingUsdFree
      ? ctx.macro[0]?.usdFreeRate
      : hasTimeVaryingUsdFx && ctx.macro[0]?.usdFxRate
        ? ctx.macro[0].usdFxRate * 1.25
        : ctx.macro[0]?.usdFreeRate || ctx.macro[0]?.usdFxRate) || 25_000;
  let lastCpi = ctx.macro[0]?.cpiIndex || 100;
  let lastFixed = ctx.macro[0]?.fixedIncomeEtfRate || ctx.macro[0]?.akhzaAnnualRate || 0.32;
  let prevGoldForUsd = lastGold;

  for (let t = 0; t < calLen; t++) {
    const dt = calendar[t].date;
    const gb = goldByDate.get(dt);
    const lbGold = hasLowBubbleGold ? ctx.lowBubbleGoldIndexByDate.get(dt) : undefined;
    if (gb && gb.adjFinal > 0) {
      lastGold = gb.adjFinal;
    } else if (lbGold && lbGold > 0) {
      lastGold = lbGold;
    }
    goldSeries[t] = lastGold;

    const mb = macroByDate.get(dt);
    if (mb) {
      if (hasTimeVaryingUsdFree && mb.usdFreeRate && mb.usdFreeRate > 0) {
        lastUsd = mb.usdFreeRate;
      } else if (hasTimeVaryingUsdFx && mb.usdFxRate && mb.usdFxRate > 0) {
        // Real historical NIMA/Commercial FX scaled by standard Iran free/official spread (exact v31Engine convention)
        lastUsd = mb.usdFxRate * 1.25;
      } else if (hasRealGoldSeries && t > 0 && prevGoldForUsd > 0) {
        // Strictly causal real-time FX proxy from Tehran Gold ETF drift when MACRO USD series is missing/flat
        const gStep = clamp(lastGold / prevGoldForUsd, 0.92, 1.08);
        lastUsd = lastUsd * gStep;
      }
      if (mb.cpiIndex > 0) lastCpi = mb.cpiIndex;
      if ((mb.fixedIncomeEtfRate || mb.akhzaAnnualRate) > 0) {
        lastFixed = mb.fixedIncomeEtfRate || mb.akhzaAnnualRate;
      }
    } else if (hasRealGoldSeries && t > 0 && prevGoldForUsd > 0) {
      const gStep = clamp(lastGold / prevGoldForUsd, 0.92, 1.08);
      lastUsd = lastUsd * gStep;
    }
    prevGoldForUsd = lastGold;
    usdSeries[t] = lastUsd;
    cpiSeries[t] = lastCpi;
    fixedRateSeries[t] = lastFixed;

    if (t > 0) {
      let retSum = 0;
      let retCount = 0;
      for (const sym of eligibleSymbols) {
        const idx = symDateToIdx.get(sym)?.get(dt);
        if (idx !== undefined && idx > 0) {
          const b = ctx.datasets[sym]![idx];
          if (Number.isFinite(b.netReturn) && Math.abs(b.netReturn) <= 0.25) {
            retSum += b.netReturn;
            retCount += 1;
          }
        }
      }
      const avgRet = retCount > 0 ? retSum / retCount : 0;
      hamVaznIndex[t] = hamVaznIndex[t - 1] * (1 + avgRet);
    }
  }

  // Live Telegram USD snapshot (used strictly for live Codal Forward P/E & header display, never stamped backward!)
  const telegramSpotUsd = ctx.usdMetadata?.freeMarketUsdToman;
  const latestUsd =
    telegramSpotUsd && telegramSpotUsd > 10_000
      ? telegramSpotUsd
      : usdSeries[calLen - 1] || 71_500;
  const usdSourceLabelFa =
    telegramSpotUsd && telegramSpotUsd > 10_000
      ? 'دلار آزاد تلگرام (USD_METADATA)'
      : hasTimeVaryingUsdFree
        ? 'دلار آزاد روزانه (MACRO.csv)'
        : hasTimeVaryingUsdFx
          ? 'دلار تاریخی کلان (REAL_MACRO) + طلا'
          : 'پروکسی تورمی/ارزی از شاخص طلا';

  const liveQuoteRecord: Record<string, TsetmcTickerQuote> = {};
  if (liveQuotes) {
    for (const q of liveQuotes) liveQuoteRecord[q.symbol] = q;
  }
  const codalBySymbol = new Map<string, CodalSymbolFundamental>();
  try {
    const codalSnap = evaluateCodalExportUniverse(latestUsd);
    for (const c of codalSnap) codalBySymbol.set(c.symbol, c);
  } catch {
    // Non-fatal fallback
  }

  // Causal date -> calendar index map for fast goldSeries / usdSeries deflation in Layer 1
  const dateToCalIdx = new Map<string, number>();
  for (let i = 0; i < calLen; i++) dateToCalIdx.set(calendar[i].date, i);

  // Causal Layer 1 Evaluator at bar index `barIdx` on calendar index `t`
  const evaluateLayer1At = (
    sym: string,
    bars: readonly SanitizedBar[],
    barIdx: number,
    calIdx: number,
    useLiveCodalEnrichment: boolean
  ): Layer1Evaluation => {
    const spec = resolveAssetSpec(sym);
    const industry: IndustryGroup = spec?.industry ?? 'METALS';
    const curGold = Math.max(1, goldSeries[calIdx]);
    const curUsd = Math.max(1, usdSeries[calIdx]);

    // Build strictly causal 250D Real-Term valuation series (Gold-deflated in Iran's high-inflation regime,
    // matching Banker V32.0's goldValuePct250, falling back to time-varying USD series).
    // Never divides by a flat constant USD!
    const startLookback = Math.max(0, barIdx - 249);
    const realVals: number[] = [];
    for (let i = startLookback; i <= barIdx; i++) {
      const b = bars[i];
      const ci = dateToCalIdx.get(b.date);
      const gAtI =
        hasRealGoldSeries
          ? ci !== undefined
            ? goldSeries[ci]
            : goldByDate.get(b.date)?.adjFinal || curGold
          : 0;
      const uAtI = ci !== undefined ? usdSeries[ci] : curUsd;
      const deflator = hasRealGoldSeries && gAtI > 0 ? gAtI : uAtI;
      if (b.adjFinal > 0 && deflator > 0) {
        realVals.push(b.adjFinal / deflator);
      }
    }
    const curReal = realVals[realVals.length - 1] ?? 1;
    const histMed = realVals.length >= 20 ? median(realVals) : curReal;
    const valRatio = histMed > 0 ? curReal / histMed : 1;
    const discountVs250dRealMedianPct = Number(((1 - valRatio) * 100).toFixed(1));

    const basePe = sectorBaseForwardPe(industry);
    let impliedForwardPe = Number(clamp(basePe * valRatio, 1.8, 12.0).toFixed(2));
    let codalMarginOfSafetyPct: number | undefined;
    let codalMonthlyGrowthNoteFa: string | undefined;

    if (useLiveCodalEnrichment) {
      const codal = codalBySymbol.get(sym);
      if (codal && Number.isFinite(codal.forwardPe) && codal.forwardPe > 0) {
        impliedForwardPe = Number(codal.forwardPe.toFixed(2));
        codalMarginOfSafetyPct = Number(codal.valuationMarginOfSafetyPct.toFixed(1));
        codalMonthlyGrowthNoteFa = `شگفتی فروش ماهانه کدال ${codal.revenueSurprisePct >= 0 ? '+' : ''}${codal.revenueSurprisePct.toFixed(1)}٪ · حاشیه سود ناخالص ${codal.grossMarginPct.toFixed(0)}٪ · حاشیه امنیت ${codalMarginOfSafetyPct >= 0 ? '+' : ''}${codalMarginOfSafetyPct}٪`;
      }
    }

    // Catalyst & Operating Momentum check (using real Gold/USD 20D trend)
    const idx20 = Math.max(0, calIdx - 20);
    const mb = macroByDate.get(calendar[calIdx].date);
    const mbPrev20 = macroByDate.get(calendar[idx20].date);
    const usd20Pct =
      usdSeries[idx20] > 0 ? ((usdSeries[calIdx] / usdSeries[idx20]) - 1) * 100 : 0;
    const gold20Pct =
      hasRealGoldSeries && goldSeries[idx20] > 0
        ? ((goldSeries[calIdx] / goldSeries[idx20]) - 1) * 100
        : usd20Pct;
    const fxOrGold20Pct = Math.abs(usd20Pct) > 0.05 ? usd20Pct : gold20Pct;

    let catalystFa = 'لنگر ارزشی دلاری/طلایی در محدوده انباشت';
    if (industry === 'REFINING') {
      const crackNow = mb?.crackSpreadUsd ?? 22;
      const crackPrev = mbPrev20?.crackSpreadUsd ?? crackNow;
      catalystFa =
        crackNow >= crackPrev * 0.96
          ? `ثبات/رشد کرک‌اسپرد پالایشی (${crackNow.toFixed(1)} دلار) + روند ارزی/طلا ${fxOrGold20Pct >= 0 ? '+' : ''}${fxOrGold20Pct.toFixed(1)}٪`
          : `فشار کرک‌اسپرد (${crackNow.toFixed(1)} دلار)`;
    } else if (industry === 'PETROCHEM') {
      const gasNow = mb?.gasFeedstockUsd ?? 0.14;
      catalystFa = `نرخ خوراک گاز ${gasNow.toFixed(3)} دلار · روند ارزی/طلا ${fxOrGold20Pct >= 0 ? '+' : ''}${fxOrGold20Pct.toFixed(1)}٪`;
    } else {
      catalystFa = `لیدر صادراتی فلزات/معدن · تخفیف واقعی (نسبت به طلا/ارز) ${discountVs250dRealMedianPct >= 0 ? '+' : ''}${discountVs250dRealMedianPct}٪`;
    }

    const passesValuation =
      impliedForwardPe <= config.maxForwardPe &&
      (discountVs250dRealMedianPct >= config.minValueDiscountPct ||
        (codalMarginOfSafetyPct !== undefined && codalMarginOfSafetyPct >= 15));

    return {
      passed: passesValuation,
      impliedForwardPe,
      discountVs250dRealMedianPct,
      codalMarginOfSafetyPct,
      codalMonthlyGrowthNoteFa,
      catalystFa,
      reasonFa: passesValuation
        ? `تأیید لایه ۱: P/E تحلیلی ${impliedForwardPe} (≤ ${config.maxForwardPe}) با ${discountVs250dRealMedianPct.toFixed(1)}٪ تخفیف واقعی نسبت به میانه ۲۵۰ روزه طلا/ارز`
        : `رد لایه ۱: P/E تحلیلی ${impliedForwardPe} یا تخفیف واقعی (${discountVs250dRealMedianPct.toFixed(1)}٪) کمتر از آستانه (${config.minValueDiscountPct}٪)`,
    };
  };

  // Causal Layer 3 Environmental Meta-Labeling Veto at calendar index `calIdx`
  const evaluateLayer3At = (
    calIdx: number,
    industry?: IndustryGroup,
    bars?: readonly SanitizedBar[],
    barIdx?: number,
    majmaMonth?: number
  ): Layer3MetaVetoEvaluation => {
    const vetoReasonsFa: string[] = [];

    // Check 1: Equal-Weighted Index (Shakhes Ham-Vazn) 20D trend is upward or flat
    const idx20 = Math.max(0, calIdx - 20);
    const hamVazn20dPct =
      hamVaznIndex[idx20] > 0
        ? ((hamVaznIndex[calIdx] / hamVaznIndex[idx20]) - 1) * 100
        : 0;
    let sma20Sum = 0;
    const smaStart = Math.max(0, calIdx - 19);
    for (let i = smaStart; i <= calIdx; i++) sma20Sum += hamVaznIndex[i];
    const hamVaznSma20 = sma20Sum / Math.max(1, calIdx - smaStart + 1);
    const hamVaznCheckPassed =
      hamVazn20dPct >= -2.5 && hamVaznIndex[calIdx] >= hamVaznSma20 * 0.985;
    if (!hamVaznCheckPassed) {
      vetoReasonsFa.push(
        `وتوی شاخص هم‌وزن: روند ۲۰ روزه نزولی (${hamVazn20dPct.toFixed(1)}٪) — مبارزه با ریزش کل بازار ممنوع`
      );
    }

    // Check 2: Free-market USD rate or Gold/underlying global commodity holding firm / rising
    const usd20dPct =
      usdSeries[idx20] > 0 ? ((usdSeries[calIdx] / usdSeries[idx20]) - 1) * 100 : 0;
    const gold20dPct =
      hasRealGoldSeries && goldSeries[idx20] > 0
        ? ((goldSeries[calIdx] / goldSeries[idx20]) - 1) * 100
        : usd20dPct;
    const mbNow = macroByDate.get(calendar[calIdx].date);
    const mbPrev = macroByDate.get(calendar[idx20].date);
    let commodity20dPct = hasRealGoldSeries ? Math.max(usd20dPct, gold20dPct) : usd20dPct;
    if (industry === 'REFINING' && mbNow?.crackSpreadUsd && mbPrev?.crackSpreadUsd) {
      const crack20 = ((mbNow.crackSpreadUsd / mbPrev.crackSpreadUsd) - 1) * 100;
      commodity20dPct = Math.max(commodity20dPct, crack20);
    }
    const macroFxOrCommodity20dPct = Number(Math.max(usd20dPct, commodity20dPct).toFixed(1));
    const macroCheckPassed = usd20dPct >= -2.5 || commodity20dPct >= -2.0;
    if (!macroCheckPassed) {
      vetoReasonsFa.push(
        `وتوی کلان/کالا: افت هم‌زمان دلار (${usd20dPct.toFixed(1)}٪) و کامودیتی/طلا (${commodity20dPct.toFixed(1)}٪)`
      );
    }

    // Check 3: Regulatory / Feedstock Decree / Imminent Majma / Unscheduled Halt Trap
    let regulatoryTrapFree = true;
    let regulatoryNoteFa = 'بدون تله تقویمی، رگولاتوری یا توقف غیرمنتظره';

    // 3a) Petrochem gas feedstock shock (overnight decree jump > +12% in 20D)
    if (
      industry === 'PETROCHEM' &&
      mbNow?.gasFeedstockUsd &&
      mbPrev?.gasFeedstockUsd &&
      mbNow.gasFeedstockUsd > mbPrev.gasFeedstockUsd * 1.12
    ) {
      regulatoryTrapFree = false;
      regulatoryNoteFa = 'هشدار رگولاتوری: جهش نرخ خوراک گاز پتروشیمی‌ها (>۱۲٪ در ۲۰ روز)';
      vetoReasonsFa.push(regulatoryNoteFa);
    }

    // 3b) Imminent Majma or unscheduled regulatory halt in recent 5 bars
    if (bars && barIdx !== undefined && barIdx >= 1) {
      const curB = bars[barIdx];
      const prevB = bars[barIdx - 1];
      const tCur = Date.parse(`${curB.date}T00:00:00Z`);
      const tPrev = Date.parse(`${prevB.date}T00:00:00Z`);
      const calGapDays =
        Number.isFinite(tCur) && Number.isFinite(tPrev)
          ? Math.round((tCur - tPrev) / 86_400_000)
          : 1;
      if (calGapDays >= 10 || curB.isMajmaEvent) {
        regulatoryTrapFree = false;
        regulatoryNoteFa = curB.isMajmaEvent
          ? 'تله مجمع فعال (بسته‌شدن نماد/تعدیل DPS)'
          : `توقف غیرمنتظره نماد (${calGapDays} روز تقویمی وقفه معاملاتی)`;
        vetoReasonsFa.push(regulatoryNoteFa);
      } else if (majmaMonth && curB.jDate) {
        const parts = curB.jDate.split(/[-/]/);
        const jM = Number(parts[1]);
        const jD = Number(parts[2]);
        if (jM === majmaMonth && jD >= 15 && jD <= 31) {
          regulatoryTrapFree = false;
          regulatoryNoteFa = `پنجره ریسک مجمع سالانه (ماه ${majmaMonth} شمسی) — ورود جدید مسدود`;
          vetoReasonsFa.push(regulatoryNoteFa);
        }
      }
    }

    const passed = hamVaznCheckPassed && macroCheckPassed && regulatoryTrapFree;
    return {
      passed,
      hamVazn20dPct: Number(hamVazn20dPct.toFixed(1)),
      hamVaznCheckPassed,
      macroFxOrCommodity20dPct,
      macroCheckPassed,
      regulatoryTrapFree,
      regulatoryNoteFa,
      vetoReasonsFa,
    };
  };

  // ============================================================================
  // CAUSAL DAY-BY-DAY BACKTEST LOOP (Warmup = 40 trading days -> Strict T+1 Execution)
  // ============================================================================

  interface ActiveSwingPos {
    symbol: string;
    industry: IndustryGroup;
    isEtf: boolean;
    shares: number;
    entryDate: string;
    entryJDate: string;
    entryCalIdx: number;
    entryAdjPrice: number;
    entryBoardPrice: number;
    allocationPct: number;
    notionalToman: number;
    stopAdjPrice: number;
    peakAdjPrice: number;
    breakevenArmed: boolean;
    scaledOutHalf: boolean;
    pendingExitReason?: FourLayerExitBarrier;
    pendingExitFraction?: number; // 0.5 for scale-out, 1.0 for full exit
    entryLayerSummaryFa: string;
    entryBuyerPower: number;
    entryClv: number;
    entryKyleLambdaRank: number;
  }

  interface PendingEntryOrder {
    symbol: string;
    industry: IndustryGroup;
    isEtf: boolean;
    targetWeight: number;
    structuralBoxLowAdj: number;
    atr20Adj: number;
    ttlDays: number;
    entryLayerSummaryFa: string;
    entryBuyerPower: number;
    entryClv: number;
    entryKyleLambdaRank: number;
  }

  const warmupIdx = Math.min(40, Math.max(25, Math.floor(calLen * 0.12)));
  let idleCashToman = config.initialCapitalToman;
  const activePositions = new Map<string, ActiveSwingPos>();
  let pendingEntries: PendingEntryOrder[] = [];

  const trades: FourLayerTradeRecord[] = [];
  const equityCurve: FourLayerEquityPoint[] = [];
  const dailyStrategyReturns: number[] = [];

  // Causal Kelly statistics tracker (Bayesian prior p0 = 0.55, b0 = 1.85)
  let closedWins = 0;
  let closedLosses = 0;
  let sumWinPct = 0;
  let sumLossPct = 0;

  const computeCausalHalfKellyWeight = (): number => {
    const priorN = 8;
    const p = (closedWins + priorN * 0.55) / (closedWins + closedLosses + priorN);
    const avgWin = closedWins > 0 ? sumWinPct / closedWins : 24;
    const avgLoss = closedLosses > 0 ? sumLossPct / closedLosses : 12.5;
    const b = Math.max(0.6, avgWin / Math.max(3, avgLoss));
    const fullKelly = (p * b - (1 - p)) / b;
    const halfKelly = 0.5 * fullKelly;
    return clamp(halfKelly, 0.20, 0.25);
  };

  let peakEquity = config.initialCapitalToman;
  let maxDdPct = 0;
  let idleWeightSum = 0;
  let idleWeightDays = 0;

  const baseGold = goldSeries[warmupIdx] || 1;
  const baseHamVazn = hamVaznIndex[warmupIdx] || 100;
  const baseCpi = cpiSeries[warmupIdx] || 100;

  // Helper: latest known adj price on or before calendar index `t`
  const lastKnownAdjPrice = new Map<string, number>();

  for (let t = warmupIdx; t < calLen; t++) {
    const day = calendar[t];
    const dt = day.date;

    // Update last known prices for all symbols trading on day `t`
    for (const sym of eligibleSymbols) {
      const idx = symDateToIdx.get(sym)?.get(dt);
      if (idx !== undefined) {
        const px = ctx.datasets[sym]![idx].adjFinal;
        if (px > 0) lastKnownAdjPrice.set(sym, px);
      }
    }

    // 1. Accrue Idle Capital Parking Return (Gold / Fixed-Income) from t-1 -> t
    if (t > warmupIdx && idleCashToman > 0) {
      const goldRet =
        goldSeries[t - 1] > 0 ? (goldSeries[t] / goldSeries[t - 1]) - 1 : 0;
      const dailyFixedRet = Math.pow(1 + fixedRateSeries[t], 1 / 252) - 1;
      let parkRet = 0;
      if (config.idleParkMode === 'GOLD_100') {
        parkRet = goldRet;
      } else if (config.idleParkMode === 'FIXED_INCOME_100') {
        parkRet = dailyFixedRet;
      } else if (config.idleParkMode === 'GOLD_80_FIXED_20') {
        parkRet = 0.8 * goldRet + 0.2 * dailyFixedRet;
      } else {
        parkRet = 0.5 * goldRet + 0.5 * dailyFixedRet;
      }
      idleCashToman = Math.max(0, idleCashToman * (1 + parkRet));
    }

    // 2. Execute T+1 Pending EXITS first (respecting locked sell queues!)
    for (const [sym, pos] of Array.from(activePositions.entries())) {
      if (!pos.pendingExitReason) continue;
      const barIdx = symDateToIdx.get(sym)?.get(dt);
      if (barIdx === undefined) continue;
      const bars = ctx.datasets[sym]!;
      const bar = bars[barIdx];
      const prevBar = barIdx > 0 ? bars[barIdx - 1] : undefined;

      // Iranian TSETMC realism: Cannot fill exit on a locked sell queue! Defer to next unlocked bar.
      if (isLockedSellQueueBar(bar, prevBar)) {
        continue;
      }

      const sellFee = pos.isEtf ? ETF_SELL_FEE : STOCK_SELL_FEE;
      const execAdjPx = bar.adjFinal;
      const execBoardPx = getTrueBoardBarPriceToman(bar) || execAdjPx;
      const frac = pos.pendingExitFraction ?? 1.0;
      const sharesToSell = frac < 0.99 ? Math.max(1, Math.floor(pos.shares * frac)) : pos.shares;
      const grossProceeds = sharesToSell * execAdjPx;
      const netProceeds = grossProceeds * (1 - sellFee);
      const buyFee = pos.isEtf ? ETF_BUY_FEE : STOCK_BUY_FEE;
      const costBasis = sharesToSell * pos.entryAdjPrice * (1 + buyFee);
      const netPnl = netProceeds - costBasis;
      const netRetPct = costBasis > 0 ? (netPnl / costBasis) * 100 : 0;

      idleCashToman += netProceeds;

      const barrier = pos.pendingExitReason;
      emptyExitCounts[barrier] += 1;

      trades.push({
        id: `4L-${trades.length + 1}-${sym}-${dt}`,
        symbol: sym,
        industry: pos.industry,
        entryDate: pos.entryDate,
        entryJDate: pos.entryJDate,
        exitDate: dt,
        exitJDate: day.jDate,
        entryPriceToman: Math.round(pos.entryBoardPrice),
        exitPriceToman: Math.round(execBoardPx),
        shares: Math.round(sharesToSell),
        notionalToman: Math.round(costBasis),
        allocationPct: Number((pos.allocationPct * 100).toFixed(1)),
        holdingTradingDays: Math.max(1, t - pos.entryCalIdx),
        netPnlToman: Math.round(netPnl),
        netReturnPct: Number(netRetPct.toFixed(2)),
        exitBarrier: barrier,
        exitBarrierLabelFa: exitBarrierLabelFa(barrier),
        scaledOutHalfFirst: pos.scaledOutHalf,
        entryLayerSummaryFa: pos.entryLayerSummaryFa,
        entryBuyerPower: pos.entryBuyerPower,
        entryClv: pos.entryClv,
        entryKyleLambdaRank: pos.entryKyleLambdaRank,
      });

      if (netRetPct >= 0) {
        closedWins += 1;
        sumWinPct += netRetPct;
      } else {
        closedLosses += 1;
        sumLossPct += Math.abs(netRetPct);
      }

      if (sharesToSell >= pos.shares) {
        activePositions.delete(sym);
      } else {
        pos.shares -= sharesToSell;
        pos.scaledOutHalf = true;
        pos.pendingExitReason = undefined;
        pos.pendingExitFraction = undefined;
        // Raise stop to breakeven on remaining runner half
        pos.stopAdjPrice = Math.max(pos.stopAdjPrice, pos.entryAdjPrice * 1.015);
        pos.breakevenArmed = true;
      }
    }

    // 3. Execute T+1 Pending ENTRIES (respecting locked buy queues & industry diversification)
    const computeCurrentEquity = (): number => {
      let eq = idleCashToman;
      for (const pos of activePositions.values()) {
        const px = lastKnownAdjPrice.get(pos.symbol) ?? pos.entryAdjPrice;
        eq += pos.shares * px;
      }
      return eq;
    };

    if (pendingEntries.length > 0) {
      const currentEquity = computeCurrentEquity();
      const carriedOverEntries: PendingEntryOrder[] = [];
      for (const ord of pendingEntries) {
        if (activePositions.size >= config.maxPositions) break;
        if (activePositions.has(ord.symbol)) continue;
        // Strict uncorrelated industry diversification: max 1 position per industry
        const industryOccupied = Array.from(activePositions.values()).some(
          (p) => p.industry === ord.industry
        );
        if (industryOccupied) {
          emptyVeto.vetoedByIndustryCap += 1;
          continue;
        }

        const barIdx = symDateToIdx.get(ord.symbol)?.get(dt);
        if (barIdx === undefined) continue;
        const bars = ctx.datasets[ord.symbol]!;
        const bar = bars[barIdx];
        const prevBar = barIdx > 0 ? bars[barIdx - 1] : undefined;

        if (isLockedBuyQueueBar(bar, prevBar) || bar.adjFinal <= 0) {
          emptyVeto.vetoedByLockedBuyQueue += 1;
          // TSETMC realism: carry valid breakout order for up to 3 sessions until Saf-e Kharid unlocks
          if (ord.ttlDays > 1) {
            carriedOverEntries.push({ ...ord, ttlDays: ord.ttlDays - 1 });
          }
          continue;
        }

        const buyFee = ord.isEtf ? ETF_BUY_FEE : STOCK_BUY_FEE;
        const targetBudget = Math.min(idleCashToman * 0.98, currentEquity * ord.targetWeight);
        if (targetBudget < currentEquity * 0.08) continue;

        const shares = targetBudget / (bar.adjFinal * (1 + buyFee));
        if (shares <= 0) continue;

        idleCashToman = Math.max(0, idleCashToman - targetBudget);
        const rawStop = ord.structuralBoxLowAdj - config.atrStopMultiplier * ord.atr20Adj;
        const safeStop = clamp(rawStop, bar.adjFinal * 0.72, bar.adjFinal * 0.94);

        activePositions.set(ord.symbol, {
          symbol: ord.symbol,
          industry: ord.industry,
          isEtf: ord.isEtf,
          shares,
          entryDate: dt,
          entryJDate: day.jDate,
          entryCalIdx: t,
          entryAdjPrice: bar.adjFinal,
          entryBoardPrice: getTrueBoardBarPriceToman(bar) || bar.adjFinal,
          allocationPct: targetBudget / Math.max(1, currentEquity),
          notionalToman: targetBudget,
          stopAdjPrice: safeStop,
          peakAdjPrice: bar.adjFinal,
          breakevenArmed: false,
          scaledOutHalf: false,
          entryLayerSummaryFa: ord.entryLayerSummaryFa,
          entryBuyerPower: ord.entryBuyerPower,
          entryClv: ord.entryClv,
          entryKyleLambdaRank: ord.entryKyleLambdaRank,
        });
        emptyVeto.entriesExecuted += 1;
      }
      pendingEntries = carriedOverEntries;
    }

    // 4. End-of-Day T Monitoring for Active Positions (Triple-Barrier + Backward Induction Pre-Emptive Exit)
    for (const pos of activePositions.values()) {
      if (pos.pendingExitReason) continue;
      const barIdx = symDateToIdx.get(pos.symbol)?.get(dt);
      if (barIdx === undefined || barIdx < 20) continue;
      const bars = ctx.datasets[pos.symbol]!;
      const bar = bars[barIdx];
      const curPx = bar.adjFinal;
      if (curPx > pos.peakAdjPrice) pos.peakAdjPrice = curPx;

      const gainPct = ((curPx / pos.entryAdjPrice) - 1) * 100;
      const atr20 = computeAtr20(bars, barIdx);

      // Upper / Trailing Barrier adjustment (Kaminski-Lo right-tail protection: wider 2.8xATR20 trail in high-inflation swings)
      if (!pos.breakevenArmed && gainPct >= config.breakevenTriggerPct) {
        pos.breakevenArmed = true;
        pos.stopAdjPrice = Math.max(pos.stopAdjPrice, pos.entryAdjPrice * 1.013);
      }
      if (gainPct >= 20 && atr20 > 0) {
        const trailingStop = pos.peakAdjPrice - 2.8 * atr20;
        if (trailingStop > pos.stopAdjPrice) {
          pos.stopAdjPrice = trailingStop;
        }
      }

      // Check A: Lower / Breakeven / Trailing Stop Barrier
      if (curPx <= pos.stopAdjPrice) {
        pos.pendingExitReason = pos.breakevenArmed
          ? curPx > pos.entryAdjPrice * 1.03
            ? 'TRAILING_UPPER_BARRIER'
            : 'BREAKEVEN_STOP'
          : 'ATR_LOWER_BARRIER';
        pos.pendingExitFraction = 1.0;
        continue;
      }

      // Check B: Vertical Time Stop (45-50 trading days without achieving >= 15% gain)
      const heldDays = t - pos.entryCalIdx;
      if (heldDays >= config.timeStopTradingDays && gainPct < config.timeStopMinGainPct) {
        pos.pendingExitReason = 'TIME_STOP_VERTICAL';
        pos.pendingExitFraction = 1.0;
        continue;
      }

      // Check C: Pre-Emptive Exit via Backward Induction (near highs / Schelling points:
      // λ→0 at highs + retail buyer power < 0.8 + negative CLV)
      if (gainPct >= 8 || pos.scaledOutHalf) {
        const bucket = computeVolumeBucketMetricsAtIdx(
          bars,
          barIdx,
          config.volumeBucketAdvMultiple,
          config.minBuyerPowerThreshold,
          config.minPowerConfirmDays
        );
        const backwardInductionTrigger =
          bucket.posIn40DRange >= 0.76 &&
          bucket.kyleLambdaPctRank <= 0.38 &&
          bucket.bucketBuyerPower < 0.8 &&
          bucket.clv < 0;

        if (backwardInductionTrigger) {
          if (!pos.scaledOutHalf) {
            pos.pendingExitReason = 'BACKWARD_INDUCTION_SCALE_OUT';
            pos.pendingExitFraction = 0.5;
          } else {
            pos.pendingExitReason = 'BACKWARD_INDUCTION_FULL_EXIT';
            pos.pendingExitFraction = 1.0;
          }
        }
      }
    }

    // 5. End-of-Day T Scanning for New 4-Layer Setups (Schedules T+1 entry)
    const globalEnv = evaluateLayer3At(t);
    if (t < calLen - 1 && activePositions.size < config.maxPositions) {
      const candidates: Array<{ score: number; order: PendingEntryOrder }> = [];
      const halfKellyW = computeCausalHalfKellyWeight();

      for (const sym of eligibleSymbols) {
        if (activePositions.has(sym)) continue;
        const barIdx = symDateToIdx.get(sym)?.get(dt);
        if (barIdx === undefined || barIdx < 35) continue;
        const bars = ctx.datasets[sym]!;
        const spec = resolveAssetSpec(sym);
        const industry: IndustryGroup = spec?.industry ?? 'METALS';
        const isEtf = spec?.category === 'SECTOR_ETF';

        // Layer 1: Fundamental & Value Anchoring
        const l1 = evaluateLayer1At(sym, bars, barIdx, t, false);
        if (!l1.passed) continue;

        // Layer 2: 3×ADV30 Volume-Bucket Microstructure & Game Theory
        const bucket = computeVolumeBucketMetricsAtIdx(
          bars,
          barIdx,
          config.volumeBucketAdvMultiple,
          config.minBuyerPowerThreshold,
          config.minPowerConfirmDays
        );

        const powerStrong = bucket.ownDataAvailable
          ? bucket.bucketBuyerPower >= config.minBuyerPowerThreshold &&
            bucket.sustainedPowerDays >= Math.min(config.minPowerConfirmDays, bucket.barCount)
          : bucket.bucketBuyerPower >= Math.max(1.35, config.minBuyerPowerThreshold * 0.62) &&
            bucket.clv >= 0.35;

        const absorptionOrBreakout =
          (bucket.icebergAccumulation && bucket.amihudIlliqRatio <= 1.05) ||
          (bucket.stopHuntAbsorbed && bucket.amihudIlliqRatio <= 1.15) ||
          (bucket.clv >= 0.35 && bucket.posIn40DRange <= 0.68 && bucket.volumeMultipleOfAdv30 >= config.volumeBucketAdvMultiple * 0.85);

        if (!powerStrong || !absorptionOrBreakout) continue;

        emptyVeto.layer2TriggersTotal += 1;

        if (bucket.spoofingDetected) {
          emptyVeto.vetoedBySpoofingGuard += 1;
          continue;
        }

        // Layer 3: Environmental Meta-Labeling Veto (ALL THREE checks must pass!)
        const l3 = evaluateLayer3At(t, industry, bars, barIdx, spec?.majmaMonth);
        if (!l3.passed) {
          if (!l3.hamVaznCheckPassed) emptyVeto.vetoedByHamVaznDowntrend += 1;
          else if (!l3.macroCheckPassed) emptyVeto.vetoedByMacroCommodity += 1;
          else if (!l3.regulatoryTrapFree) emptyVeto.vetoedByRegulatoryOrMajma += 1;
          continue;
        }

        // Compute Structural Box Low (20D low) & ATR20 for Layer 4
        let boxLow = Infinity;
        for (let i = Math.max(0, barIdx - 19); i <= barIdx; i++) {
          const l = bars[i].adjLow > 0 ? bars[i].adjLow : bars[i].adjFinal;
          if (l < boxLow) boxLow = l;
        }
        const atr20 = computeAtr20(bars, barIdx);

        const score =
          l1.discountVs250dRealMedianPct * 0.7 +
          bucket.bucketBuyerPower * 12 +
          bucket.clv * 20 +
          (bucket.icebergAccumulation ? 18 : 0) +
          (bucket.stopHuntAbsorbed ? 12 : 0) +
          (1 - bucket.amihudIlliqRatio) * 10;

        candidates.push({
          score,
          order: {
            symbol: sym,
            industry,
            isEtf,
            targetWeight: halfKellyW,
            structuralBoxLowAdj: Number.isFinite(boxLow) ? boxLow : bars[barIdx].adjFinal * 0.92,
            atr20Adj: atr20 > 0 ? atr20 : bars[barIdx].adjFinal * 0.03,
            ttlDays: 3,
            entryLayerSummaryFa: `P/E=${l1.impliedForwardPe} · تخفیف ${l1.discountVs250dRealMedianPct}٪ · قدرت ${bucket.bucketBuyerPower} · CLV ${bucket.clv >= 0 ? '+' : ''}${bucket.clv}`,
            entryBuyerPower: bucket.bucketBuyerPower,
            entryClv: bucket.clv,
            entryKyleLambdaRank: bucket.kyleLambdaPctRank,
          },
        });
      }

      candidates.sort((a, b) => b.score - a.score);
      const freshOrders = candidates.slice(0, config.maxPositions).map((c) => c.order);
      // Merge newly triggered orders with any still-valid queue-deferred entries (deduplicated by symbol)
      const existingSyms = new Set(freshOrders.map((o) => o.symbol));
      const keptDeferred = pendingEntries.filter((o) => !existingSyms.has(o.symbol));
      pendingEntries = [...freshOrders, ...keptDeferred].slice(0, config.maxPositions);
    }

    // 6. Mark-to-Market Equity Point for day `t`
    const totalEquity = computeCurrentEquity();
    if (equityCurve.length > 0) {
      const prevEq = equityCurve[equityCurve.length - 1].strategyEquityToman;
      dailyStrategyReturns.push(prevEq > 0 ? (totalEquity / prevEq) - 1 : 0);
    }
    if (totalEquity > peakEquity) peakEquity = totalEquity;
    const ddPct = peakEquity > 0 ? ((totalEquity - peakEquity) / peakEquity) * 100 : 0;
    if (Math.abs(ddPct) > maxDdPct) maxDdPct = Math.abs(ddPct);

    const idlePct = totalEquity > 0 ? clamp((idleCashToman / totalEquity) * 100, 0, 100) : 100;
    idleWeightSum += idlePct;
    idleWeightDays += 1;

    const stratRetPct = ((totalEquity / config.initialCapitalToman) - 1) * 100;
    const goldRetPct = baseGold > 0 ? ((goldSeries[t] / baseGold) - 1) * 100 : 0;
    const hamVaznRetPct = baseHamVazn > 0 ? ((hamVaznIndex[t] / baseHamVazn) - 1) * 100 : 0;
    const cpiRetPct = baseCpi > 0 ? ((cpiSeries[t] / baseCpi) - 1) * 100 : 0;
    const realRetPct =
      cpiSeries[t] > 0
        ? (((totalEquity / config.initialCapitalToman) / (cpiSeries[t] / baseCpi)) - 1) * 100
        : stratRetPct;

    equityCurve.push({
      date: dt,
      jDate: day.jDate,
      strategyEquityToman: Math.round(totalEquity),
      strategyReturnPct: Number(stratRetPct.toFixed(2)),
      goldBenchmarkReturnPct: Number(goldRetPct.toFixed(2)),
      hamVaznReturnPct: Number(hamVaznRetPct.toFixed(2)),
      inflationCpiReturnPct: Number(cpiRetPct.toFixed(2)),
      realInflationAdjReturnPct: Number(realRetPct.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(2)),
      activePositionsCount: activePositions.size,
      idleParkWeightPct: Number(idlePct.toFixed(1)),
      envVetoActive: !globalEnv.passed,
    });
  }

  // Record any still-open positions at end-of-data mark for full ledger visibility
  const finalDay = calendar[calLen - 1];
  for (const pos of activePositions.values()) {
    const curAdj = lastKnownAdjPrice.get(pos.symbol) ?? pos.entryAdjPrice;
    const bars = ctx.datasets[pos.symbol]!;
    const lastBar = bars[bars.length - 1];
    const buyFee = pos.isEtf ? ETF_BUY_FEE : STOCK_BUY_FEE;
    const cost = pos.shares * pos.entryAdjPrice * (1 + buyFee);
    const markVal = pos.shares * curAdj;
    const netPnl = markVal - cost;
    const netRetPct = cost > 0 ? (netPnl / cost) * 100 : 0;
    emptyExitCounts.END_OF_DATA_MARK += 1;
    trades.push({
      id: `4L-OPEN-${pos.symbol}-${finalDay.date}`,
      symbol: pos.symbol,
      industry: pos.industry,
      entryDate: pos.entryDate,
      entryJDate: pos.entryJDate,
      exitDate: finalDay.date,
      exitJDate: finalDay.jDate,
      entryPriceToman: Math.round(pos.entryBoardPrice),
      exitPriceToman: Math.round(getTrueBoardBarPriceToman(lastBar) || curAdj),
      shares: Math.round(pos.shares),
      notionalToman: Math.round(cost),
      allocationPct: Number((pos.allocationPct * 100).toFixed(1)),
      holdingTradingDays: Math.max(1, calLen - 1 - pos.entryCalIdx),
      netPnlToman: Math.round(netPnl),
      netReturnPct: Number(netRetPct.toFixed(2)),
      exitBarrier: 'END_OF_DATA_MARK',
      exitBarrierLabelFa: exitBarrierLabelFa('END_OF_DATA_MARK'),
      scaledOutHalfFirst: pos.scaledOutHalf,
      entryLayerSummaryFa: pos.entryLayerSummaryFa,
      entryBuyerPower: pos.entryBuyerPower,
      entryClv: pos.entryClv,
      entryKyleLambdaRank: pos.entryKyleLambdaRank,
    });
  }

  // Summary Performance Metrics
  const finalPoint = equityCurve[equityCurve.length - 1];
  const finalEquityToman = finalPoint?.strategyEquityToman ?? config.initialCapitalToman;
  const tradingDaysRun = Math.max(1, equityCurve.length - 1);
  const years = Math.max(1 / 252, tradingDaysRun / 252);

  const totalReturnPct = ((finalEquityToman / config.initialCapitalToman) - 1) * 100;
  const cagrPct = (Math.pow(Math.max(0.01, finalEquityToman / config.initialCapitalToman), 1 / years) - 1) * 100;

  const goldEndRatio = Math.max(0.01, (goldSeries[calLen - 1] || 1) / baseGold);
  const goldTotalReturnPct = (goldEndRatio - 1) * 100;
  const goldCagrPct = (Math.pow(goldEndRatio, 1 / years) - 1) * 100;

  const cpiEndRatio = Math.max(0.01, (cpiSeries[calLen - 1] || 100) / baseCpi);
  const cpiInflationTotalPct = (cpiEndRatio - 1) * 100;
  const realEndRatio = Math.max(0.01, (finalEquityToman / config.initialCapitalToman) / cpiEndRatio);
  const realInflationAdjTotalReturnPct = (realEndRatio - 1) * 100;
  const realInflationAdjCagrPct = (Math.pow(realEndRatio, 1 / years) - 1) * 100;

  const hamVaznTotalReturnPct = baseHamVazn > 0 ? ((hamVaznIndex[calLen - 1] / baseHamVazn) - 1) * 100 : 0;

  // Sharpe Ratio (vs 34% Risk-Free)
  let meanR = 0;
  for (const r of dailyStrategyReturns) meanR += r;
  meanR /= Math.max(1, dailyStrategyReturns.length);
  let varR = 0;
  for (const r of dailyStrategyReturns) {
    const d = r - meanR;
    varR += d * d;
  }
  const stdR = Math.sqrt(varR / Math.max(1, dailyStrategyReturns.length - 1));
  const dailyRf = Math.pow(1.34, 1 / 252) - 1;
  const sharpeRatio = stdR > 1e-9 ? ((meanR - dailyRf) / stdR) * Math.sqrt(252) : 0;
  const calmarRatio = maxDdPct > 0.5 ? cagrPct / maxDdPct : cagrPct;

  const closedOnly = trades.filter((tr) => tr.exitBarrier !== 'END_OF_DATA_MARK');
  const winTrades = closedOnly.filter((tr) => tr.netPnlToman > 0);
  const loseTrades = closedOnly.filter((tr) => tr.netPnlToman <= 0);
  const grossWin = winTrades.reduce((s, tr) => s + tr.netPnlToman, 0);
  const grossLoss = Math.abs(loseTrades.reduce((s, tr) => s + tr.netPnlToman, 0));
  const winRatePct = closedOnly.length > 0 ? (winTrades.length / closedOnly.length) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 0;
  const avgHoldingDays =
    closedOnly.length > 0
      ? closedOnly.reduce((s, tr) => s + tr.holdingTradingDays, 0) / closedOnly.length
      : 0;

  // ============================================================================
  // LIVE / LATEST-DATE 4-LAYER PROTOCOL AUDIT FOR EVERY ELIGIBLE LEADER
  // ============================================================================
  const lastCalIdx = calLen - 1;
  const latestGlobalEnvironment = evaluateLayer3At(lastCalIdx);
  const latestHalfKellyPct = Number((computeCausalHalfKellyWeight() * 100).toFixed(1));
  const liveSymbolAudits: FourLayerSymbolAudit[] = [];

  for (const sym of eligibleSymbols) {
    const bars = ctx.datasets[sym]!;
    const lastIdx = bars.length - 1;
    if (lastIdx < 25) continue;
    const lastBar = bars[lastIdx];
    const spec = resolveAssetSpec(sym);
    const industry: IndustryGroup = spec?.industry ?? 'METALS';

    // Resolve live TSETMC price with scale-consistency guard
    const csvBoardPx = getTrueBoardBarPriceToman(lastBar);
    const q = liveQuoteRecord[sym];
    const rawLivePx =
      q && isLiveOrFreshQuote(q)
        ? q.lastPriceToman > 0
          ? q.lastPriceToman
          : q.finalPriceToman
        : 0;
    const useLive = rawLivePx > 0 && isLiveQuoteConsistentWithCsvBar(rawLivePx, lastBar);
    const boardPx = useLive ? rawLivePx : csvBoardPx;

    const layer1 = evaluateLayer1At(sym, bars, lastIdx, lastCalIdx, true);
    const bucket = computeVolumeBucketMetricsAtIdx(
      bars,
      lastIdx,
      config.volumeBucketAdvMultiple,
      config.minBuyerPowerThreshold,
      config.minPowerConfirmDays
    );

    const powerStrong = bucket.ownDataAvailable
      ? bucket.bucketBuyerPower >= config.minBuyerPowerThreshold &&
        bucket.sustainedPowerDays >= Math.min(config.minPowerConfirmDays, bucket.barCount)
      : bucket.bucketBuyerPower >= Math.max(1.35, config.minBuyerPowerThreshold * 0.62) &&
        bucket.clv >= 0.35;

    let l2Type: Layer2Evaluation['signalType'] = 'NEUTRAL';
    let l2Passed = false;
    let l2ReasonFa = `حجم‌ساعت ${bucket.volumeMultipleOfAdv30}×ADV30 (${bucket.barCount} روز) — وضعیت خنثی بدون برتری خریدار`;

    if (bucket.icebergDistribution && bucket.bucketBuyerPower < 0.8 && bucket.clv < 0) {
      l2Type = 'DISTRIBUTION_EXIT';
      l2ReasonFa = `هشدار توزیع پنهان در سقف (Iceberg Ask): λ در صدک ${Math.round(bucket.kyleLambdaPctRank * 100)}٪، سرانه ${bucket.bucketBuyerPower} (<۰.۸) و CLV منفی (${bucket.clv})`;
    } else if (bucket.spoofingDetected) {
      l2ReasonFa = `هشدار کدبه‌کد / پول‌سازی تک‌روزه (Spoofing): جهش ناپایدار سرانه بدون تأیید ${config.minPowerConfirmDays} روزه — ورود مسدود`;
    } else if (powerStrong && (bucket.icebergAccumulation || bucket.stopHuntAbsorbed)) {
      l2Type = 'ACCUMULATE';
      l2Passed = true;
      l2ReasonFa = bucket.icebergAccumulation
        ? `انباشت پنهان (Iceberg Bid) در کف با λ پایین (صدک ${Math.round(bucket.kyleLambdaPctRank * 100)}٪)، سرانه پایدار ${bucket.bucketBuyerPower} و جذب نقدشوندگی (ILLIQ ${bucket.amihudIlliqRatio}×)`
        : `جذب شکار حدضرر (Stop-Hunt Sweep) با CLV=${bucket.clv >= 0 ? '+' : ''}${bucket.clv} و سرانه پایدار ${bucket.bucketBuyerPower}`;
    } else if (powerStrong && bucket.clv >= 0.35 && bucket.posIn40DRange <= 0.72) {
      l2Type = 'BREAKOUT_ENTRY';
      l2Passed = true;
      l2ReasonFa = `شکست معتبر حجم‌ساعت (${bucket.volumeMultipleOfAdv30}×ADV30) با سرانه پایدار ${bucket.bucketBuyerPower} و CLV=+${bucket.clv}`;
    }

    const layer2: Layer2Evaluation = {
      passed: l2Passed,
      signalType: l2Type,
      bucket,
      reasonFa: l2ReasonFa,
    };

    const layer3 = evaluateLayer3At(lastCalIdx, industry, bars, lastIdx, spec?.majmaMonth);

    // Compute board-scaled ATR20 and 20D structural accumulation box low
    const atr20Adj = computeAtr20(bars, lastIdx);
    const scaleToBoard = lastBar.adjFinal > 0 && csvBoardPx > 0 ? csvBoardPx / lastBar.adjFinal : 1;
    const atr20Toman = Math.max(1, Math.round(atr20Adj * scaleToBoard));

    let boxLowAdj = Infinity;
    for (let i = Math.max(0, lastIdx - 19); i <= lastIdx; i++) {
      const l = bars[i].adjLow > 0 ? bars[i].adjLow : bars[i].adjFinal;
      if (l < boxLowAdj) boxLowAdj = l;
    }
    const structuralBoxLowToman = Math.max(
      1,
      Math.round((Number.isFinite(boxLowAdj) ? boxLowAdj : lastBar.adjFinal * 0.92) * scaleToBoard)
    );
    const dynamicStopLossToman = Math.max(
      1,
      Math.round(
        clamp(
          structuralBoxLowToman - config.atrStopMultiplier * atr20Toman,
          boardPx * 0.72,
          boardPx * 0.94
        )
      )
    );
    const breakevenPriceToman = Math.round(boardPx * (1 + config.breakevenTriggerPct / 100));
    const schellingTargetToman = nextSchellingPointAbove(boardPx);

    let verdict: FourLayerVerdictCode = 'HOLD';
    let recommendedWeightPct = 0;
    let invalidationNoteFa = `حد ضرر ساختاری زیر ${dynamicStopLossToman.toLocaleString('en-US')} تومان یا افت قدرت خریدار زیر ۰.۸`;

    if (l2Type === 'DISTRIBUTION_EXIT') {
      verdict = 'SCALE_OUT_EXIT';
      invalidationNoteFa = `توزیع پنهان در سقف نزدیک نقطه شلینگ ${schellingTargetToman.toLocaleString('en-US')} تومان — خروج پله‌ای پیش از تشکیل صف فروش`;
    } else if (layer1.passed && layer2.passed && layer3.passed) {
      verdict = l2Type === 'ACCUMULATE' ? 'ACCUMULATE' : 'BREAKOUT_ENTRY';
      recommendedWeightPct = latestHalfKellyPct;
      invalidationNoteFa = `ابطال ستاپ در شکست ${dynamicStopLossToman.toLocaleString('en-US')} تومان (۱.۵×ATR20 زیر کف جعبه) یا عدم رشد ۱۵٪ تا ${config.timeStopTradingDays} روز کاری`;
    } else if (!layer3.passed || bucket.spoofingDetected) {
      verdict = 'VETO_PARK_GOLD_FIXED';
      invalidationNoteFa =
        layer3.vetoReasonsFa[0] ||
        'وتوی فیلتر ثانویه / کدبه‌کد — پارک سرمایه در صندوق طلا و درآمد ثابت';
    } else {
      verdict = 'HOLD';
      invalidationNoteFa = !layer1.passed
        ? layer1.reasonFa
        : 'در انتظار تکمیل حجم‌ساعت ۳×ADV30 و تأیید سرانه خریدار پایدار';
    }

    const compositeScore = Math.round(
      clamp(
        (layer1.passed ? 32 : 12) +
          (layer2.passed ? 36 : l2Type === 'DISTRIBUTION_EXIT' ? 5 : 14) +
          (layer3.passed ? 24 : 0) +
          clamp(bucket.bucketBuyerPower * 3, 0, 8),
        0,
        100
      )
    );

    liveSymbolAudits.push({
      symbol: sym,
      nameFa: spec?.nameFa ?? sym,
      industry,
      latestDate: lastBar.date,
      latestJDate: lastBar.jDate,
      latestBoardPriceToman: Math.round(boardPx),
      priceSource: useLive ? 'LIVE_TSETMC' : 'CSV_EOD',
      layer1,
      layer2,
      layer3,
      layer4: {
        verdict,
        verdictLabelFa: verdictLabelFa(verdict),
        recommendedWeightPct,
        halfKellyRawPct: latestHalfKellyPct,
        entryReferencePriceToman: Math.round(boardPx),
        atr20Toman,
        structuralBoxLowToman,
        dynamicStopLossToman,
        breakevenPriceToman,
        schellingTargetToman,
        invalidationNoteFa,
      },
      compositeScore,
    });
  }

  // Rank live audits: Actionable entries first, then Scale-Out warnings, then highest composite score
  const verdictOrder: Record<FourLayerVerdictCode, number> = {
    ACCUMULATE: 1,
    BREAKOUT_ENTRY: 2,
    SCALE_OUT_EXIT: 3,
    HOLD: 4,
    VETO_PARK_GOLD_FIXED: 5,
  };
  liveSymbolAudits.sort((a, b) => {
    const diff = verdictOrder[a.layer4.verdict] - verdictOrder[b.layer4.verdict];
    return diff !== 0 ? diff : b.compositeScore - a.compositeScore;
  });

  return {
    available: true,
    config,
    startDate: equityCurve[0]?.date ?? calendar[warmupIdx].date,
    startJDate: equityCurve[0]?.jDate ?? calendar[warmupIdx].jDate,
    endDate: finalDay.date,
    endJDate: finalDay.jDate,
    totalTradingDays: equityCurve.length,
    eligibleUniverseSymbols: eligibleSymbols,
    symbolsWithRealOwnCount,
    goldBenchmarkSymbol: goldSym,
    latestUsdToman: Math.round(latestUsd),
    usdSourceLabelFa,
    initialCapitalToman: config.initialCapitalToman,
    finalEquityToman: Math.round(finalEquityToman),
    totalReturnPct: Number(totalReturnPct.toFixed(2)),
    cagrPct: Number(cagrPct.toFixed(2)),
    realInflationAdjTotalReturnPct: Number(realInflationAdjTotalReturnPct.toFixed(2)),
    realInflationAdjCagrPct: Number(realInflationAdjCagrPct.toFixed(2)),
    goldTotalReturnPct: Number(goldTotalReturnPct.toFixed(2)),
    goldCagrPct: Number(goldCagrPct.toFixed(2)),
    alphaVsGoldCagrPct: Number((cagrPct - goldCagrPct).toFixed(2)),
    hamVaznTotalReturnPct: Number(hamVaznTotalReturnPct.toFixed(2)),
    cpiInflationTotalPct: Number(cpiInflationTotalPct.toFixed(2)),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    calmarRatio: Number(calmarRatio.toFixed(2)),
    winRatePct: Number(winRatePct.toFixed(1)),
    profitFactor: Number(profitFactor.toFixed(2)),
    avgHoldingDays: Number(avgHoldingDays.toFixed(1)),
    totalClosedTrades: closedOnly.length,
    idleCapitalAvgPct: Number((idleWeightSum / Math.max(1, idleWeightDays)).toFixed(1)),
    exitBarrierCounts: emptyExitCounts,
    vetoBreakdown: emptyVeto,
    equityCurve,
    trades: trades.reverse(), // Most recent first for ledger display
    latestGlobalEnvironment,
    liveSymbolAudits,
  };
}
