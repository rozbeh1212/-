import type { PrecomputedMarket } from './backtestEngine';
import { runPreExecutionSanityGuard } from './csvParser';
import {
  computeAkhzaDynamicUsdTarget,
  GOLD_ETF_BACKING_STYLE,
} from './iranMarketIntel';
import { isoDateToJalali } from './jalali';
import { interpolateRealMacro } from './macroLookup';
import { ENGINE_CONFIG, resolveAssetSpec } from './registry';
import { TsetmcTickerQuote } from './tsetmcService';
import {
  AssetCategory,
  BacktestResult,
  EquityPoint,
  FeatureFlags,
  IndustryGroup,
  MacroBar,
  PnLAttributionRow,
  SanitizedBar,
  TradeRecord,
  VaultState,
  YearlyPerformanceRow,
} from './types';

export type V30ClusterId =
  | 'EXPORT_METALS'
  | 'PETRO_REFINERY'
  | 'GOLD_FUNDS'
  | 'LEVERAGED_ETF'
  | 'SAFFRON_ETF'
  | 'SILVER_ETF'
  | 'FIXED_INCOME_HUB';

export interface V30ClusterMeta {
  id: V30ClusterId;
  code: string;
  labelFa: string;
  shortLabelFa: string;
  lookbackDays: number;
  maxPositionWeight: number;
  isIndividualStockDefault: boolean;
}

export const V30_CLUSTER_META: Record<V30ClusterId, V30ClusterMeta> = {
  EXPORT_METALS: {
    id: 'EXPORT_METALS',
    code: 'Cluster A',
    labelFa: 'گروه A — فلزات و معادن صادراتی',
    shortLabelFa: 'فلزات صادراتی',
    lookbackDays: 75,
    maxPositionWeight: 0.14,
    isIndividualStockDefault: false,
  },
  PETRO_REFINERY: {
    id: 'PETRO_REFINERY',
    code: 'Cluster B',
    labelFa: 'گروه B — پتروشیمی و پالایشی',
    shortLabelFa: 'پتروشیمی/پالایش',
    lookbackDays: 75,
    maxPositionWeight: 0.13,
    isIndividualStockDefault: true,
  },
  GOLD_FUNDS: {
    id: 'GOLD_FUNDS',
    code: 'Cluster C',
    labelFa: 'گروه C — صندوق‌های طلا',
    shortLabelFa: 'صندوق طلا',
    lookbackDays: 75,
    maxPositionWeight: 0.45,
    isIndividualStockDefault: false,
  },
  LEVERAGED_ETF: {
    id: 'LEVERAGED_ETF',
    code: 'Cluster D',
    labelFa: 'گروه D — صندوق‌های اهرمی سهامی',
    shortLabelFa: 'صندوق اهرمی',
    lookbackDays: 40,
    maxPositionWeight: 0.12,
    isIndividualStockDefault: false,
  },
  SAFFRON_ETF: {
    id: 'SAFFRON_ETF',
    code: 'Cluster E',
    labelFa: 'گروه E — صندوق‌های کالایی زعفران',
    shortLabelFa: 'زعفران',
    lookbackDays: 75,
    maxPositionWeight: 0.07,
    isIndividualStockDefault: false,
  },
  SILVER_ETF: {
    id: 'SILVER_ETF',
    code: 'Cluster F',
    labelFa: 'گروه F — صندوق‌های نقره و گواهی شمش نقره',
    shortLabelFa: 'نقره (GSR)',
    lookbackDays: 75,
    maxPositionWeight: 0.15,
    isIndividualStockDefault: false,
  },
  FIXED_INCOME_HUB: {
    id: 'FIXED_INCOME_HUB',
    code: 'Central Hub',
    labelFa: 'اتاق انتظار اخزا (درآمد ثابت)',
    shortLabelFa: 'اتاق انتظار اخزا',
    lookbackDays: 60,
    maxPositionWeight: 1.0,
    isIndividualStockDefault: false,
  },
};

const CLUSTER_A_SYMBOLS = new Set([
  'فملی',
  'فولاد',
  'فخوز',
  'کگل',
  'کچاد',
  'فلزفارابی',
  'متال',
  'آذرین',
  'استیل',
]);

const CLUSTER_B_SYMBOLS = new Set([
  'شپدیس',
  'زاگرس',
  'شاراک',
  'مارون',
  'نوری',
  'شپنا',
  'شبندر',
  'پالایش',
  'پتروآگاه',
  'پتروداریوش',
]);

const CLUSTER_C_SYMBOLS = new Set(['عیار', 'لوتوس', 'طلا', 'کهربا', 'گوهر']);

const CLUSTER_D_SYMBOLS = new Set(['اهرم', 'شتاب', 'موج', 'توان', 'جهش', 'بیدار']);

const CLUSTER_E_SYMBOLS = new Set(['نهال', 'سافرون']);

const CLUSTER_F_SILVER_SYMBOLS = new Set([
  'نقران',
  'سیلور',
  'نقرآبی',
  'نقرما',
  'نقراتی',
  'سیمین',
  'نقره',
  'ماه',
  'آرژان',
  'سیوان',
  'سپید',
  'ناب',
  'شمس',
  'SilverBar',
]);

const HUB_SYMBOLS = new Set(['افران', 'یاقوت', 'کمند', 'کارا', 'فیروزا', 'همای']);

export function classifyV30Cluster(symbol: string): V30ClusterId {
  if (CLUSTER_C_SYMBOLS.has(symbol)) return 'GOLD_FUNDS';
  if (HUB_SYMBOLS.has(symbol)) return 'FIXED_INCOME_HUB';
  if (CLUSTER_D_SYMBOLS.has(symbol)) return 'LEVERAGED_ETF';
  if (CLUSTER_F_SILVER_SYMBOLS.has(symbol)) return 'SILVER_ETF';
  if (CLUSTER_E_SYMBOLS.has(symbol)) return 'SAFFRON_ETF';
  if (CLUSTER_B_SYMBOLS.has(symbol)) return 'PETRO_REFINERY';
  if (CLUSTER_A_SYMBOLS.has(symbol)) return 'EXPORT_METALS';

  const spec = resolveAssetSpec(symbol);
  if (!spec) return 'EXPORT_METALS';
  if (spec.category === 'GOLD_BENCHMARK') return 'GOLD_FUNDS';
  if (spec.category === 'FIXED_INCOME_ETF') return 'FIXED_INCOME_HUB';
  if (spec.category === 'LEVERAGED_ETF') return 'LEVERAGED_ETF';
  if (spec.industry === 'SILVER') return 'SILVER_ETF';
  if (spec.category === 'COMMODITY_ETF') return 'SAFFRON_ETF';
  if (spec.industry === 'PETROCHEM' || spec.industry === 'REFINING') return 'PETRO_REFINERY';
  return 'EXPORT_METALS';
}

export type V30MajmaStatus = 'CLEAR' | 'PRE_MAJMA_BLACKOUT' | 'POST_MAJMA_LOCK';

export interface V30MajmaDayState {
  status: V30MajmaStatus;
  reasonFa: string;
}

export type V30Zone = 'BOTTOM_BUY' | 'NEUTRAL_HOLD' | 'TOP_SELL';

export type V30DrawdownBrakeStage =
  | 'NORMAL'
  | 'STAGE_1_FREEZE'
  | 'STAGE_2_PROTECTIVE'
  | 'STAGE_1_RECOVERY';

export interface V30DrawdownBrakeState {
  stage: V30DrawdownBrakeStage;
  buySizeMultiplier: number; // 1.0 | 0.5 | 0.0
  navIndex: number; // Time-weighted portfolio NAV (starts at 1.0, immune to external cash flows)
  peakNavIndex: number;
  troughNavIndex: number;
  navEma5: number;
  navEma15: number;
  currentNavDdPct: number; // <= 0 (e.g. -12.4 means 12.4% drawdown from peak NAV)
  consecutiveAboveEma15: number;
  sessionsSinceStage2Trim: number;
  stage2FiredForCurrentDip: boolean;
  stage1Triggers: number;
  stage2Triggers: number;
}

export interface V30ThermometerDay {
  date: string;
  jDate: string;
  thermometer: number; // 0..100
  zone: V30Zone;
  hasValidOwn: boolean; // true -> 45/35/20 weights, false -> 65/0/35 auto-reweight
  fxValComponent: number; // 0..100
  flowComponent: number; // 0..100
  bubbleStretchComponent: number; // 0..100
  pUsd: number;
  pUsdSmaRef: number;
  return5dPct: number;
  return15dPct: number;
  volumeZScore: number; // 60-day winsorized Log-Volume Z-Score
  bpr: number; // 3-day Laplace-smoothed Buyer Power Ratio (قدرت خریدار حقیقی ۳ روزه)
  smartMoney5dNetRatio: number; // -1..+1
  retailBuySharePct: number; // 0..100
  instNetFlowRatio: number; // -1..+1
  estimatedBubblePct: number; // Intrinsic / NAV proxy %
  ema10: number;
  atr14: number;
  eodPumpFlag: boolean; // Alias for eodPumpTrap (Last >= Final * 1.025)
  eodPumpTrap: boolean; // Last >= Final * 1.025 -> delays t+1 buy entry by 1 session
  instDumpCooldownActive: boolean; // 2-day pause after Log-Vol Z > 2.5 & heavy inst dump
  majmaStatus: V30MajmaStatus;
  majmaReasonFa: string;
}

export interface V30LiveSignalRow {
  symbol: string;
  nameFa: string;
  cluster: V30ClusterId;
  clusterLabelFa: string;
  category: AssetCategory;
  latestDate: string;
  latestJDate: string;
  latestPriceToman: number;
  thermometer: number;
  zone: V30Zone;
  zoneBadgeFa: string;
  hasValidOwn: boolean;
  bpr: number;
  smartMoney5dPct: number;
  volumeZScore: number;
  bubblePct: number;
  bubbleSource: 'LIVE_NAV' | 'INTRINSIC_PROXY';
  eodPumpTrap: boolean;
  majmaStatus: V30MajmaStatus;
  majmaLabelFa: string;
  heldShares: number;
  heldTranches: number;
  heldValueToman: number;
  cooldownDaysRemaining: number; // 0..5 trading days before next tranche
  buySizeMultiplier: number; // 1.0 | 0.5 | 0.0 from Drawdown Brake
  actionType: 'BUY_TRANCHE' | 'SELL_TRANCHE' | 'TRIM_BUBBLE' | 'FREEZE' | 'HOLD';
  recommendedTranche: number; // 1 | 2 | 3 | 0
  recommendedToman: number;
  commandFa: string;
  rationaleFa: string;
}

export interface V30MacroRotationSnapshot {
  asOfJDate: string;
  goldMomentum40dPct: number;
  equityMomentum40dPct: number;
  usdAnnualizedMomentumPct: number; // Observable 60D/90D Free-Market USD annualized return (zero lagged CPI!)
  spreadAkhzaMinusUsdPct: number;
  akhzaAnnualPct: number;
  akhza40dYieldPct: number;
  goldThermometer: number;
  macroRegime: 'BULLISH_INFLATIONARY' | 'DEFENSIVE_AKHZA' | 'BALANCED_ROTATION';
  macroRegimeLabelFa: string;
  recommendedGoldPct: number;
  coreGoldAnchorPct: number; // Permanent 35% Bullion Gold Anchor
  tacticalGoldLayerPct: number; // Dynamic rotational Gold layer
  recommendedAkhzaPct: number;
  recommendedSectorPct: number;
  drawdownBrakeStage: V30DrawdownBrakeStage;
  drawdownBrakeLabelFa: string;
  buySizeMultiplier: number;
  currentNavDrawdownPct: number;
  explanationFa: string;
}

export interface V30LiveRadarReport {
  blocked: boolean;
  blockReasonFa?: string;
  missingSeriesFa: string[];
  asOfDate: string;
  asOfJDate: string;
  rows: V30LiveSignalRow[];
  entrySignals: V30LiveSignalRow[];
  exitSignals: V30LiveSignalRow[];
  macroRotation: V30MacroRotationSnapshot;
}

export function createV30DrawdownBrakeState(): V30DrawdownBrakeState {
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
  };
}

export function getDrawdownBrakeLabelFa(stage: V30DrawdownBrakeStage): string {
  switch (stage) {
    case 'STAGE_1_FREEZE':
      return 'مرحله ۱ — توقف خرید جدید (افت ۱۲٪-)';
    case 'STAGE_2_PROTECTIVE':
      return 'مرحله ۲ — حفاظت هوشمند و سبک‌سازی (افت ۱۶٪-)';
    case 'STAGE_1_RECOVERY':
      return 'بازیابی پله‌ای (ضریب خرید ۵۰٪)';
    default:
      return 'عادی — ضریب خرید ۱۰۰٪';
  }
}

/**
 * 2-Stage Inflation-Safe Smart Drawdown Brake (pure causal state transition):
 * - Time-weighted `navIndex` adjusted for external cash flows (`externalOutflowToday`, e.g., pension payouts)
 *   so monthly pension withdrawals NEVER trigger false drawdown alarms.
 * - Stage 1 (DD <= -12%): freeze new tactical buys (`buySizeMultiplier = 0`).
 * - Stage 2 (DD <= -16%): fires one-time-per-dip `triggerStage2Waterfall = true` for T+1 protective trim.
 * - Stepped Recovery (Anti-Cash-Trap):
 *   STAGE_2_PROTECTIVE -> STAGE_1_RECOVERY (0.5x) after >= 5 sessions post-trim AND
 *     (DD > -9.5% OR (5 consecutive sessions above navEma15 AND +4% off trough)).
 *   STAGE_1_FREEZE / STAGE_1_RECOVERY -> NORMAL (1.0x) when
 *     (DD > -8.0% AND navIndex > navEma15) OR (10 consecutive sessions above navEma15 AND navEma5 > navEma15).
 */
export function stepV30DrawdownBrake(
  prevState: V30DrawdownBrakeState,
  prevTotalEquity: number,
  currentTotalEquity: number,
  externalOutflowToday = 0
): { state: V30DrawdownBrakeState; triggerStage2Waterfall: boolean } {
  const effectivePrev = Math.max(1, prevTotalEquity - Math.max(0, externalOutflowToday));
  const dailyRet = currentTotalEquity > 0 ? currentTotalEquity / effectivePrev - 1 : 0;
  const clampedRet = clamp(dailyRet, -0.35, 0.35);

  const navIndex = Math.max(0.05, prevState.navIndex * (1 + clampedRet));
  const peakNavIndex = Math.max(prevState.peakNavIndex, navIndex);
  const currentNavDdPct = peakNavIndex > 0 ? ((navIndex - peakNavIndex) / peakNavIndex) * 100 : 0;

  const alpha5 = 2 / (5 + 1);
  const alpha15 = 2 / (15 + 1);
  const navEma5 = alpha5 * navIndex + (1 - alpha5) * prevState.navEma5;
  const navEma15 = alpha15 * navIndex + (1 - alpha15) * prevState.navEma15;

  const consecutiveAboveEma15 = navIndex > navEma15 ? prevState.consecutiveAboveEma15 + 1 : 0;

  let stage: V30DrawdownBrakeStage = prevState.stage;
  let buySizeMultiplier = prevState.buySizeMultiplier;
  let troughNavIndex = prevState.troughNavIndex;
  let sessionsSinceStage2Trim = prevState.sessionsSinceStage2Trim;
  let stage2FiredForCurrentDip = prevState.stage2FiredForCurrentDip;
  let stage1Triggers = prevState.stage1Triggers;
  let stage2Triggers = prevState.stage2Triggers;
  let triggerStage2Waterfall = false;

  if (stage === 'STAGE_2_PROTECTIVE') {
    sessionsSinceStage2Trim++;
    troughNavIndex = Math.min(troughNavIndex, navIndex);
  }

  // Trigger checks (downside)
  if (currentNavDdPct <= -16.0 && !stage2FiredForCurrentDip) {
    stage = 'STAGE_2_PROTECTIVE';
    buySizeMultiplier = 0.0;
    stage2FiredForCurrentDip = true;
    sessionsSinceStage2Trim = 0;
    troughNavIndex = navIndex;
    stage2Triggers++;
    triggerStage2Waterfall = true;
  } else if (currentNavDdPct <= -12.0 && (stage === 'NORMAL' || stage === 'STAGE_1_RECOVERY')) {
    stage = 'STAGE_1_FREEZE';
    buySizeMultiplier = 0.0;
    stage1Triggers++;
  }

  // Stepped Recovery checks (Anti-Cash-Trap)
  if (stage === 'STAGE_2_PROTECTIVE' && !triggerStage2Waterfall) {
    const recoveredEnough =
      currentNavDdPct > -9.5 ||
      (consecutiveAboveEma15 >= 5 && troughNavIndex > 0 && navIndex >= troughNavIndex * 1.04);
    if (sessionsSinceStage2Trim >= 5 && recoveredEnough) {
      stage = 'STAGE_1_RECOVERY';
      buySizeMultiplier = 0.5;
    }
  } else if (stage === 'STAGE_1_FREEZE' || stage === 'STAGE_1_RECOVERY') {
    const fullRecovery =
      (currentNavDdPct > -8.0 && navIndex > navEma15) ||
      (consecutiveAboveEma15 >= 10 && navEma5 > navEma15);
    if (fullRecovery) {
      stage = 'NORMAL';
      buySizeMultiplier = 1.0;
      stage2FiredForCurrentDip = false;
      sessionsSinceStage2Trim = 0;
      troughNavIndex = navIndex;
    }
  }

  // Reset dip flag if we hit a fresh equity high
  if (navIndex >= peakNavIndex * 0.999) {
    stage2FiredForCurrentDip = false;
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
    },
    triggerStage2Waterfall,
  };
}

/**
 * Pure causal observable Free-Market USD_FX 60D/90D annualized momentum (decimal, e.g. 0.42 = +42%/yr).
 * Replaces lagged SCI CPI in all live/backtest V30 rules for 100% backtest-to-live parity.
 */
export function computeUsdAnnualizedMomentumDecimal(
  usdSeries: number[],
  idx: number
): number {
  if (idx <= 5 || usdSeries.length === 0) return 0.35;
  const cur = usdSeries[idx];
  if (!cur || cur <= 0) return 0.35;

  const w60 = Math.min(idx, 60);
  const w90 = Math.min(idx, 90);
  const p60 = usdSeries[idx - w60];
  const p90 = usdSeries[idx - w90];

  const ann60 =
    p60 > 0 && w60 >= 10 ? Math.pow(cur / p60, 242 / w60) - 1 : 0.35;
  const ann90 =
    p90 > 0 && w90 >= 15 ? Math.pow(cur / p90, 242 / w90) - 1 : ann60;

  return clamp(0.5 * ann60 + 0.5 * ann90, -0.45, 2.2);
}

/**
 * Builds a strictly causal Bullion-Preferred Gold ETF Index (`عیار`, `کهربا`, `گوهر`)
 * so Cluster 3 avoids coin-bubble distortion from coin-heavy Gold ETFs (`لوتوس`, `طلا`).
 */
export function buildLowBubbleBullionGoldIndex(
  ctx: PrecomputedMarket
): {
  bullionIndexByDate: Map<string, number>;
  bullionSymbolsUsed: string[];
  primaryBullionSymbol: string;
} {
  const bullionIndexByDate = new Map<string, number>();
  const goldSym = ctx.goldBenchmarkSymbol ?? '';
  const bullionSyms = ctx.loadedGoldEtfs.filter(
    (s) => GOLD_ETF_BACKING_STYLE[s]?.style === 'BULLION'
  );
  const activeSyms = bullionSyms.length > 0 ? bullionSyms : goldSym ? [goldSym] : [];
  const primaryBullionSymbol = bullionSyms[0] ?? goldSym;

  if (activeSyms.length === 0 || ctx.masterDates.length === 0) {
    return { bullionIndexByDate, bullionSymbolsUsed: activeSyms, primaryBullionSymbol };
  }

  let idxVal =
    ctx.barsBySymbolDate[primaryBullionSymbol]?.get(ctx.masterDates[0])?.adjFinal ||
    ctx.barsBySymbolDate[goldSym]?.get(ctx.masterDates[0])?.adjFinal ||
    10_000;
  const prevPx: Record<string, number> = {};
  for (const s of activeSyms) {
    const b0 = ctx.barsBySymbolDate[s]?.get(ctx.masterDates[0]);
    if (b0 && b0.adjFinal > 0) prevPx[s] = b0.adjFinal;
  }
  bullionIndexByDate.set(ctx.masterDates[0], idxVal);

  for (let i = 1; i < ctx.masterDates.length; i++) {
    const d = ctx.masterDates[i];
    let sumRet = 0;
    let cnt = 0;
    for (const s of activeSyms) {
      const b = ctx.barsBySymbolDate[s]?.get(d);
      const p = prevPx[s];
      if (b && b.adjFinal > 0) {
        if (p && p > 0) {
          const r = (b.adjFinal - p) / p;
          if (Math.abs(r) < 0.25) {
            sumRet += r;
            cnt++;
          }
        }
        prevPx[s] = b.adjFinal;
      }
    }
    if (cnt > 0) {
      idxVal = idxVal * (1 + sumRet / cnt);
    }
    bullionIndexByDate.set(d, idxVal);
  }

  return { bullionIndexByDate, bullionSymbolsUsed: activeSyms, primaryBullionSymbol };
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function calendarDaysBetween(d1: string, d2: string): number {
  const t1 = Date.parse(`${d1}T00:00:00Z`);
  const t2 = Date.parse(`${d2}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0;
  return Math.max(0, Math.round((t2 - t1) / 86_400_000));
}

function getJalaliMonth(jDate: string): number {
  const parts = jDate.split('-');
  const m = Number(parts[1]);
  return Number.isFinite(m) && m >= 1 && m <= 12 ? m : 1;
}

function getJalaliDayOfYear(jDate: string): number {
  const parts = jDate.split('-');
  const m = Number(parts[1]) || 1;
  const d = Number(parts[2]) || 1;
  return (m - 1) * 30 + d;
}

/**
 * Automatic Majma (AGM) Blackout Detector (Strictly Causal):
 * 1. Scans PRICE calendar gaps > 4 calendar days while benchmark ETFs traded -> 4 trading days POST_MAJMA_LOCK.
 * 2. Flags PRE_MAJMA_BLACKOUT 5 trading days before historical AGM anniversary dates (individual stocks),
 *    or during Khordad–Tir (months 3–4) when volume < 50% of 30D average & institutional buy share > 70%.
 */
export function detectV30MajmaBlackouts(
  symbol: string,
  bars: SanitizedBar[],
  benchmarkTradingDates: Set<string>,
  isIndividualStock: boolean
): Map<string, V30MajmaDayState> {
  const map = new Map<string, V30MajmaDayState>();
  if (bars.length === 0) return map;

  const sortedBench = Array.from(benchmarkTradingDates).sort();
  const knownAgmDayOfYears: number[] = [];
  let postMajmaLockRemaining = 0;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    let detectedHaltToday = false;

    if (i > 0) {
      const prevDate = bars[i - 1].date;
      const calGap = calendarDaysBetween(prevDate, b.date);
      if (calGap > 4) {
        // Confirm benchmark actually traded during the gap (i.e. NOT a national holiday like Nowruz)
        let benchTradedInGap = 0;
        for (let k = 0; k < sortedBench.length; k++) {
          const bd = sortedBench[k];
          if (bd > prevDate && bd < b.date) {
            benchTradedInGap++;
            if (benchTradedInGap >= 2) break;
          }
        }
        if (benchTradedInGap >= 2) {
          detectedHaltToday = true;
          postMajmaLockRemaining = 4; // Lock 4 trading sessions post-reopening
          if (isIndividualStock) {
            const doy = getJalaliDayOfYear(b.jDate || isoDateToJalali(b.date));
            knownAgmDayOfYears.push(doy);
          }
        }
      }
    }

    if (postMajmaLockRemaining > 0) {
      map.set(b.date, {
        status: 'POST_MAJMA_LOCK',
        reasonFa: detectedHaltToday
          ? 'بازگشایی پس از توقف مجمع/افزایش سرمایه (قفل ۴ روز کاری)'
          : `قفل پس از مجمع (${postMajmaLockRemaining} روز باقی‌مانده)`,
      });
      postMajmaLockRemaining--;
      continue;
    }

    // Pre-Majma check for individual stocks (Cluster A/B stocks)
    if (isIndividualStock) {
      const jDate = b.jDate || isoDateToJalali(b.date);
      const jMonth = getJalaliMonth(jDate);
      const doy = getJalaliDayOfYear(jDate);

      // 1) Anniversary window: within 5-8 days before a historical AGM halt date
      let nearHistoricalAgm = false;
      for (const agmDoy of knownAgmDayOfYears) {
        const diff = agmDoy - doy;
        if (diff >= 1 && diff <= 8) {
          nearHistoricalAgm = true;
          break;
        }
      }

      // 2) Khordad-Tir behavioral signature: volume < 50% of 30D avg & inst buy share > 70%
      let behavioralPreAgm = false;
      if ((jMonth === 3 || jMonth === 4) && i >= 30) {
        let volSum30 = 0;
        for (let k = i - 30; k < i; k++) volSum30 += bars[k].volume;
        const avgVol30 = volSum30 / 30;
        const totalBuyVol = b.retailBuyVol + b.instBuyVol;
        const instBuyShare = totalBuyVol > 0 ? b.instBuyVol / totalBuyVol : 0;
        if (avgVol30 > 0 && b.volume < avgVol30 * 0.5 && instBuyShare > 0.7) {
          behavioralPreAgm = true;
        }
      }

      if (nearHistoricalAgm || behavioralPreAgm) {
        map.set(b.date, {
          status: 'PRE_MAJMA_BLACKOUT',
          reasonFa: nearHistoricalAgm
            ? 'قفل پیش از مجمع (۵ روز مانده به سالگرد مجمع سالانه)'
            : 'قفل پیش از مجمع خرداد/تیر (افت حجم < ۵۰٪ + خرید حقوقی > ۷۰٪)',
        });
        continue;
      }
    }

    map.set(b.date, { status: 'CLEAR', reasonFa: 'مجاز (بدون محدودیت مجمع)' });
  }

  return map;
}

/**
 * Computes strictly causal daily V30 0–100 Zone Thermometer series for a single symbol.
 */
export function computeV30SymbolThermometerSeries(
  symbol: string,
  bars: SanitizedBar[],
  getMacro: (date: string, jDate: string) => MacroBar,
  benchmarkTradingDates: Set<string>,
  goldPeerMeanRatioByDate?: Map<string, number>,
  liveNavOverride?: { date: string; navToman: number }
): Map<string, V30ThermometerDay> {
  const out = new Map<string, V30ThermometerDay>();
  if (bars.length === 0) return out;

  const cluster = classifyV30Cluster(symbol);
  const spec = resolveAssetSpec(symbol);
  const isIndividualStock =
    spec?.category === 'STOCK' ||
    (cluster === 'PETRO_REFINERY' &&
      !['پالایش', 'پتروآگاه', 'پتروداریوش'].includes(symbol));
  const majmaMap = detectV30MajmaBlackouts(
    symbol,
    bars,
    benchmarkTradingDates,
    isIndividualStock
  );

  const pUsdArr: number[] = [];
  const logDevArr: number[] = [];
  const logVolArr: number[] = [];
  const retBuyVolArr: number[] = [];
  const retSellVolArr: number[] = [];
  const retBuyCntArr: number[] = [];
  const retSellCntArr: number[] = [];
  const smartNetArr: number[] = [];
  const trArr: number[] = [];

  let ema10 = bars[0].adjFinal;
  const emaAlpha = 2 / (10 + 1);
  let instDumpCooldownDays = 0;

  // Helper: zero-allocation causal rolling SMA reading strictly indices [start..arr.length-1]
  const calcSma = (arr: number[], win: number): number => {
    const len = arr.length;
    const start = Math.max(0, len - win);
    let s = 0;
    for (let k = start; k < len; k++) s += arr[k];
    return s / Math.max(1, len - start);
  };

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const jDate = b.jDate || isoDateToJalali(b.date);
    const macro = getMacro(b.date, jDate);
    const usdFree =
      macro.usdFreeRate && macro.usdFreeRate > 1_000
        ? macro.usdFreeRate
        : macro.usdFxRate > 1_000
        ? macro.usdFxRate * 1.25
        : 60_000;

    const px = Math.max(1, b.adjFinal);
    const pUsd = px / usdFree;
    pUsdArr.push(pUsd);
    logVolArr.push(Math.log1p(Math.max(0, b.volume)));
    retBuyVolArr.push(Math.max(0, b.retailBuyVol));
    retSellVolArr.push(Math.max(0, b.retailSellVol));
    retBuyCntArr.push(Math.max(0, b.retailBuyCount ?? 0));
    retSellCntArr.push(Math.max(0, b.retailSellCount ?? 0));

    if (i === 0) {
      ema10 = px;
      trArr.push(Math.max(0, b.adjHigh - b.adjLow));
    } else {
      ema10 = emaAlpha * px + (1 - emaAlpha) * ema10;
      const prevClose = bars[i - 1].adjFinal;
      const tr = Math.max(
        b.adjHigh - b.adjLow,
        Math.abs(b.adjHigh - prevClose),
        Math.abs(b.adjLow - prevClose)
      );
      trArr.push(Math.max(0, tr));
    }

    // 1. Volatility-Normalized FX Valuation (45% weight, or 65% if OWN missing)
    // Cluster-specific SMA: 40 for Leveraged, 90 for Gold/Saffron, 0.5*SMA60 + 0.5*SMA90 for Metals/Petro
    let pUsdSmaRef: number;
    if (cluster === 'LEVERAGED_ETF') {
      pUsdSmaRef = calcSma(pUsdArr, 40);
    } else if (cluster === 'GOLD_FUNDS' || cluster === 'SAFFRON_ETF') {
      pUsdSmaRef = calcSma(pUsdArr, 90);
    } else {
      pUsdSmaRef = 0.5 * calcSma(pUsdArr, 60) + 0.5 * calcSma(pUsdArr, 90);
    }

    const logDev = pUsdSmaRef > 0 && pUsd > 0 ? Math.log(pUsd / pUsdSmaRef) : 0;
    logDevArr.push(logDev);

    // Rolling 60-day volatility of log-deviation (floored to avoid division instability on calm ETFs)
    const volWinStart = Math.max(0, logDevArr.length - 60);
    const volWinLen = logDevArr.length - volWinStart;
    let devMean60 = 0;
    for (let k = volWinStart; k < logDevArr.length; k++) devMean60 += logDevArr[k];
    devMean60 /= Math.max(1, volWinLen);
    let devVar60 = 0;
    for (let k = volWinStart; k < logDevArr.length; k++) {
      const dd = logDevArr[k] - devMean60;
      devVar60 += dd * dd;
    }
    const sigma60 = Math.max(0.045, Math.sqrt(devVar60 / Math.max(1, volWinLen)));
    const normLogDev = logDev / sigma60;
    const tanhLogDevScore = 50 + 50 * Math.tanh(normLogDev / 1.55);

    // Rolling 250-day causal P_USD percentile rank
    const pctStart = Math.max(0, pUsdArr.length - 250);
    const pctLen = pUsdArr.length - pctStart;
    let belowCount = 0;
    for (let k = pctStart; k < pUsdArr.length; k++) {
      if (pUsdArr[k] <= pUsd) belowCount++;
    }
    const pctRank250 = (belowCount / Math.max(1, pctLen)) * 100;

    // Blend 60% volatility-normalized tanh log-deviation + 40% rolling 250D P_USD percentile rank
    const fxValComponent = clamp(0.6 * tanhLogDevScore + 0.4 * pctRank250, 0, 100);

    // 2. Smart Money & OWN Flow Confirmation (35% weight when OWN valid; auto-reweighted to 0% when absent)
    const lvStart = Math.max(0, logVolArr.length - 60);
    const lvLen = logVolArr.length - lvStart;
    let lvMean = 0;
    for (let k = lvStart; k < logVolArr.length; k++) lvMean += logVolArr[k];
    lvMean /= Math.max(1, lvLen);
    let lvVar = 0;
    for (let k = lvStart; k < logVolArr.length; k++) {
      const dlv = logVolArr[k] - lvMean;
      lvVar += dlv * dlv;
    }
    const lvStd = Math.sqrt(lvVar / Math.max(1, lvLen));
    const curLogVol = logVolArr[logVolArr.length - 1];
    // Winsorized 60-day Log-Volume Z-Score (resists single block-trade outliers)
    const volumeZScore = lvStd > 1e-5 ? clamp((curLogVol - lvMean) / lvStd, -3.0, 3.5) : 0;

    const totalFlowVol = b.retailBuyVol + b.instBuyVol + b.retailSellVol + b.instSellVol;
    const hasValidOwn = totalFlowVol > 0;

    // 3-day Laplace-smoothed logarithmic Buyer Power Ratio (BPR)
    const b3Start = Math.max(0, i - 2);
    let sum3RetBuyVol = 0;
    let sum3RetSellVol = 0;
    let sum3RetBuyCnt = 0;
    let sum3RetSellCnt = 0;
    for (let k = b3Start; k <= i; k++) {
      sum3RetBuyVol += retBuyVolArr[k];
      sum3RetSellVol += retSellVolArr[k];
      sum3RetBuyCnt += retBuyCntArr[k];
      sum3RetSellCnt += retSellCntArr[k];
    }
    let bpr = 1.0;
    if (sum3RetBuyCnt > 0 && sum3RetSellCnt > 0 && sum3RetBuyVol > 0 && sum3RetSellVol > 0) {
      const buyPerCap = (sum3RetBuyVol + 1) / (sum3RetBuyCnt + 1);
      const sellPerCap = (sum3RetSellVol + 1) / (sum3RetSellCnt + 1);
      bpr = clamp(buyPerCap / Math.max(1e-6, sellPerCap), 0.15, 5.0);
    } else if (sum3RetBuyVol > 0 && sum3RetSellVol > 0) {
      bpr = clamp((sum3RetBuyVol + 1) / (sum3RetSellVol + 1), 0.25, 4.0);
    }
    const logBpr = Math.log(Math.max(0.15, bpr));

    const totalBuy = b.retailBuyVol + b.instBuyVol;
    const retailBuySharePct = totalBuy > 0 ? (b.retailBuyVol / totalBuy) * 100 : 50;
    const netRetailFlow = hasValidOwn ? (b.retailBuyVol - b.retailSellVol) / (totalFlowVol * 0.5) : 0;
    const instNetFlowRatio = hasValidOwn ? (b.instBuyVol - b.instSellVol) / (totalFlowVol * 0.5) : 0;
    smartNetArr.push(netRetailFlow);

    let sum5Smart = 0;
    const s5Start = Math.max(0, smartNetArr.length - 5);
    for (let k = s5Start; k < smartNetArr.length; k++) sum5Smart += smartNetArr[k];
    const smartMoney5dNetRatio = sum5Smart / Math.max(1, smartNetArr.length - s5Start);

    const prev5Px = bars[Math.max(0, i - 5)].adjFinal;
    const prev15Px = bars[Math.max(0, i - 15)].adjFinal;
    const return5dPct = prev5Px > 0 ? (px / prev5Px - 1) * 100 : 0;
    const return15dPct = prev15Px > 0 ? (px / prev15Px - 1) * 100 : 0;

    // Smooth continuous Math.tanh flow mapping against 15-day price trend (zero brittle if/else cliffs)
    let flowComponent = 50;
    if (hasValidOwn) {
      const trendCtx = Math.tanh(return15dPct / 16); // -1 (deep dip) .. +1 (strong rally)
      const dipWeight = 0.5 * (1 - trendCtx); // high on dips
      const rallyWeight = 0.5 * (1 + trendCtx); // high on rallies

      // Smart accumulation during dips pulls score below 30
      const accumSignal =
        dipWeight *
        (Math.max(0, smartMoney5dNetRatio) * 2.1 +
          Math.max(0, logBpr) * 1.15 +
          Math.max(0, -logDev) * 1.1);

      // Institutional dumping + retail FOMO + high log-volume Z-score after rallies pushes score above 75
      const fomoShare = Math.max(0, (retailBuySharePct - 58) / 22);
      const instDump = Math.max(0, -instNetFlowRatio);
      const volSurge = Math.max(0, volumeZScore) * 0.28;
      const weakBprTop = Math.max(0, -logBpr) * 0.6;
      const distSignal =
        rallyWeight * (instDump * 2.2 + fomoShare * 0.95 + volSurge + weakBprTop);

      flowComponent = clamp(50 + 48 * Math.tanh(distSignal - accumSignal), 0, 100);
    }

    // 3. Intrinsic Bubble, Stretch & End-of-Day Pump Trap (20% weight, or 35% if OWN missing)
    const sma20Start = Math.max(0, i - 19);
    let sma20Sum = 0;
    for (let k = sma20Start; k <= i; k++) sma20Sum += bars[k].adjFinal;
    const sma20 = sma20Sum / Math.max(1, i - sma20Start + 1);

    const atrStart = Math.max(0, trArr.length - 14);
    let atrSum = 0;
    for (let k = atrStart; k < trArr.length; k++) atrSum += trArr[k];
    const atr14 = Math.max(px * 0.008, atrSum / Math.max(1, trArr.length - atrStart));
    const atrStretch = (px - sma20) / atr14;

    // Estimate intrinsic bubble % (exact live NAV if provided on latest bar, else causal proxy)
    let estimatedBubblePct = 0;
    if (liveNavOverride && liveNavOverride.date === b.date && liveNavOverride.navToman > 0) {
      estimatedBubblePct = ((b.close - liveNavOverride.navToman) / liveNavOverride.navToman) * 100;
    } else if (cluster === 'GOLD_FUNDS') {
      const intradayPrem = b.final > 0 ? ((b.close - b.final) / b.final) * 100 : 0;
      const sma20DevPct = sma20 > 0 ? ((px - sma20) / sma20) * 100 : 0;
      const peerMean = goldPeerMeanRatioByDate?.get(b.date) ?? 0;
      const peerRel = sma20DevPct - peerMean;
      estimatedBubblePct = clamp(
        peerRel * 0.65 + intradayPrem * 0.8 + Math.max(0, sma20DevPct - 10) * 0.35,
        -10,
        25
      );
    } else if (cluster === 'LEVERAGED_ETF') {
      const intradayPrem = b.final > 0 ? ((b.close - b.final) / b.final) * 100 : 0;
      const sma10Start = Math.max(0, i - 9);
      let s10 = 0;
      for (let k = sma10Start; k <= i; k++) s10 += bars[k].adjFinal;
      const sma10 = s10 / Math.max(1, i - sma10Start + 1);
      const shortStretch = sma10 > 0 ? ((px - sma10) / sma10) * 100 : 0;
      estimatedBubblePct = clamp(intradayPrem + Math.max(0, shortStretch - 8) * 0.35, -10, 25);
    } else {
      estimatedBubblePct = clamp(atrStretch * 1.2, -15, 25);
    }

    // Smooth Math.tanh mapping for Bubble / ATR Stretch
    let bubbleStretchComponent: number;
    if (cluster === 'GOLD_FUNDS') {
      bubbleStretchComponent = clamp(50 + 50 * Math.tanh((estimatedBubblePct - 2.0) / 5.2), 0, 100);
    } else if (cluster === 'LEVERAGED_ETF') {
      bubbleStretchComponent = clamp(
        50 + 50 * Math.tanh((estimatedBubblePct - 0.5) / 4.2 + atrStretch * 0.2),
        0,
        100
      );
    } else {
      bubbleStretchComponent = clamp(50 + 50 * Math.tanh(atrStretch / 2.2), 0, 100);
    }

    // Unified 0–100 Zone Thermometer (45/35/20 when OWN valid; auto-reweighted 65/0/35 when OWN missing)
    let thermometer = hasValidOwn
      ? clamp(
          0.45 * fxValComponent + 0.35 * flowComponent + 0.2 * bubbleStretchComponent,
          0,
          100
        )
      : clamp(0.65 * fxValComponent + 0.35 * bubbleStretchComponent, 0, 100);

    // Cluster E (Saffron) seasonal nudge: Harvest months Aban–Bahman (8..11) favor accumulation, Spring/Summer (1..6) favor trimming
    if (cluster === 'SAFFRON_ETF') {
      const m = getJalaliMonth(jDate);
      if (m >= 8 && m <= 11) thermometer = clamp(thermometer - 10, 0, 100);
      else if (m >= 1 && m <= 6) thermometer = clamp(thermometer + 10, 0, 100);
    }

    const zone: V30Zone =
      thermometer < 30 ? 'BOTTOM_BUY' : thermometer > 75 ? 'TOP_SELL' : 'NEUTRAL_HOLD';

    // End-of-Day Pump Trap (Last >= +2.5% above Final) & Gold Institutional Dump Cooldown (Log-Vol Z > 2.5)
    const eodPumpTrap = b.final > 0 && b.close >= b.final * 1.025;
    if (volumeZScore > 2.5 && instNetFlowRatio < -0.22) {
      instDumpCooldownDays = 2;
    }
    const instDumpCooldownActive = instDumpCooldownDays > 0;
    if (instDumpCooldownDays > 0) instDumpCooldownDays--;

    const majmaState = majmaMap.get(b.date) ?? {
      status: 'CLEAR' as V30MajmaStatus,
      reasonFa: 'مجاز (بدون محدودیت مجمع)',
    };

    out.set(b.date, {
      date: b.date,
      jDate,
      thermometer: Number(thermometer.toFixed(1)),
      zone,
      hasValidOwn,
      fxValComponent: Number(fxValComponent.toFixed(1)),
      flowComponent: Number(flowComponent.toFixed(1)),
      bubbleStretchComponent: Number(bubbleStretchComponent.toFixed(1)),
      pUsd,
      pUsdSmaRef,
      return5dPct: Number(return5dPct.toFixed(2)),
      return15dPct: Number(return15dPct.toFixed(2)),
      volumeZScore: Number(volumeZScore.toFixed(2)),
      bpr: Number(bpr.toFixed(2)),
      smartMoney5dNetRatio: Number(smartMoney5dNetRatio.toFixed(3)),
      retailBuySharePct: Number(retailBuySharePct.toFixed(1)),
      instNetFlowRatio: Number(instNetFlowRatio.toFixed(3)),
      estimatedBubblePct: Number(estimatedBubblePct.toFixed(2)),
      ema10,
      atr14,
      eodPumpFlag: eodPumpTrap,
      eodPumpTrap,
      instDumpCooldownActive,
      majmaStatus: majmaState.status,
      majmaReasonFa: majmaState.reasonFa,
    });
  }

  return out;
}

function buildGoldPeerMeanByDate(ctx: PrecomputedMarket): Map<string, number> {
  const out = new Map<string, number>();
  const goldSyms = ctx.loadedGoldEtfs;
  if (goldSyms.length === 0) return out;

  const devBySymDate: Record<string, Map<string, number>> = {};
  for (const sym of goldSyms) {
    const bars = ctx.datasets[sym] ?? [];
    const m = new Map<string, number>();
    for (let i = 0; i < bars.length; i++) {
      const s = Math.max(0, i - 19);
      let sum = 0;
      for (let k = s; k <= i; k++) sum += bars[k].adjFinal;
      const sma20 = sum / Math.max(1, i - s + 1);
      m.set(bars[i].date, sma20 > 0 ? ((bars[i].adjFinal - sma20) / sma20) * 100 : 0);
    }
    devBySymDate[sym] = m;
  }

  for (const d of ctx.masterDates) {
    let sum = 0;
    let cnt = 0;
    for (const sym of goldSyms) {
      const v = devBySymDate[sym]?.get(d);
      if (v !== undefined) {
        sum += v;
        cnt++;
      }
    }
    if (cnt > 0) out.set(d, sum / cnt);
  }
  return out;
}

interface V30ActivePosition {
  symbol: string;
  cluster: V30ClusterId;
  category: AssetCategory;
  industry: IndustryGroup;
  shares: number;
  avgCost: number;
  tranchesBought: number; // 1..3
  tranchesSold: number; // 0..3
  lastEntryIdx: number;
  lastExitIdx: number;
  entryDate: string;
  entryIdx: number;
  peakPrice: number;
  troughPrice: number; // for MAE (Max Open Drawdown)
}

type V30OrderKind =
  | 'EQUITY_BUY'
  | 'EQUITY_SELL'
  | 'GOLD_TACTICAL_BUY'
  | 'GOLD_TACTICAL_SELL'
  | 'GOLD_CORE_BUBBLE_TRIM'
  | 'DRAWDOWN_GOLD_TRIM';

interface V30PendingOrder {
  symbol: string;
  cluster: V30ClusterId;
  side: 'BUY' | 'SELL';
  orderKind: V30OrderKind;
  tranche: number;
  targetCapital?: number;
  sellFraction?: number;
  reason: string;
  executeAfterIdx: number; // Universal T+1 (or T+2 if EOD Pump Trap >= +2.5%)
  attemptsLeft: number; // Up to 5 sessions for limit-down sell retries
  deferredFrictionPenalty: number; // extra slippage penalty when deferred due to limit-down lock
  signalIdx: number;
}

function buildV30BlockedResult(ctx: PrecomputedMarket, reason: string): BacktestResult {
  const emptyVault: VaultState = {
    initialCapital: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
    freeCash: ENGINE_CONFIG.ARMY_CAPITAL_TOMAN,
    lockedTrancheReserve: 0,
    safeSkimVault: ENGINE_CONFIG.PENSION_VAULT_TOMAN,
    goldShieldValue: ENGINE_CONFIG.GOLD_SHIELD_TOMAN,
    goldShieldUnits: 0,
    lastAccrualDate: '',
    totalPensionWithdrawn: 0,
    fixedIncomeInterestEarned: 0,
    positions: {},
    dpsReceivables: [],
    cooldownUntilIdx: {},
    tradeHistory: [],
  };
  return {
    blocked: true,
    blockReason: reason,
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

/**
 * Full Strict Real-Data Backtest Engine for Banker Online V30:
 * - Zero Macro Look-Ahead Bias (Real-time Free-Market USD_FX Momentum vs Akhza; CPI used strictly post-hoc)
 * - Universal T+1 Execution for ALL signals including Gold tactical rotations, bubble trims, and Drawdown Brake trims
 * - 5 Behavioral Asset Clusters + Central Akhza Waiting Room Hub (20% base reserve)
 * - Core 35% Gold Inflation Anchor (protected; trims 30% only if bubble > +10%) + Tactical Rotational Gold Layer (up to 45%)
 * - Bullion-Preferred Low-Bubble Gold Execution (`عیار`/`کهربا` preferred over coin-backed funds)
 * - 2-Stage Inflation-Safe Smart Drawdown Brake on Time-Weighted NAV (immune to pension withdrawals)
 * - Honest Friction (0.5% baseline RT floor + 3.0% & 5.0% brutal stress tests), ADTV 10% cap, limit-up skip, 5-session limit-down deferral
 * - True Risk-Free Akhza-Adjusted Sharpe, Continuous Nowruz Accounting, MAE, Passive 60/40 & 66/34 Benchmarks, Exact 100% PnL Attribution
 */
export function runV30Backtest(
  ctx: PrecomputedMarket,
  flags: FeatureFlags
): BacktestResult {
  const perfStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  if (ctx.blockedReason || !ctx.goldBenchmarkSymbol || ctx.calendar.length < 25) {
    return buildV30BlockedResult(
      ctx,
      ctx.blockedReason ??
        'داده واقعی کافی برای اجرای موتور بنکدار آنلاین V30 وجود ندارد (فایل صندوق طلا و نمادهای واقعی را بارگذاری کنید).'
    );
  }

  const goldSym = ctx.goldBenchmarkSymbol;
  const effectiveStartDate = flags.EXCLUDE_1399_RALLY
    ? ctx.overlapStartDate > '2021-03-25'
      ? ctx.overlapStartDate
      : '2021-03-25'
    : ctx.overlapStartDate;

  const startIdx = ctx.calendar.findIndex((c) => c.date >= effectiveStartDate);
  if (startIdx < 0) {
    return buildV30BlockedResult(
      ctx,
      'بازه داده‌های واقعی آپلودشده پیش از تاریخ شروع فیلتر ۱۴۰۰ به پایان رسیده است.'
    );
  }

  const startDay = ctx.calendar[startIdx];
  const endDay = ctx.calendar[ctx.calendar.length - 1];
  const initialGoldBar = ctx.barsBySymbolDate[goldSym]?.get(startDay.date);
  if (!initialGoldBar || initialGoldBar.adjFinal <= 0) {
    return buildV30BlockedResult(
      ctx,
      `قیمت معتبر شاخص طلا (${goldSym}) در تاریخ شروع همپوشانی (${startDay.jDate}) یافت نشد.`
    );
  }

  const getMacro = (date: string, jDate: string): MacroBar =>
    ctx.macroByDate.get(date) ?? interpolateRealMacro(date, jDate);

  const benchmarkDatesSet = new Set<string>(ctx.masterDates);
  const goldPeerMeanByDate = buildGoldPeerMeanByDate(ctx);

  // Build causal Bullion-preferred low-bubble Gold index (عیار / کهربا preferred over coin funds)
  const lowBubbleGoldIndex = buildLowBubbleBullionGoldIndex(ctx);
  const preferredGoldExecSym =
    ctx.loadedGoldEtfs.find((s) => GOLD_ETF_BACKING_STYLE[s]?.style === 'BULLION') ?? goldSym;

  // Build strictly causal daily USD_FX series for real-time USD momentum vs Akhza (zero lagged CPI in rules)
  const usdFreeSeries: number[] = new Array(ctx.calendar.length);
  let lastUsd = 25_000;
  for (let k = 0; k < ctx.calendar.length; k++) {
    const m = getMacro(ctx.calendar[k].date, ctx.calendar[k].jDate);
    const freeUsd = m.usdFreeRate && m.usdFreeRate > 0 ? m.usdFreeRate : m.usdFxRate;
    if (freeUsd > 0) lastUsd = freeUsd;
    usdFreeSeries[k] = lastUsd;
  }

  // Precompute V30 Thermometer series for every uploaded real symbol
  const allSymbols = Object.keys(ctx.datasets).filter((s) => s !== goldSym);
  const thermometerBySymbol: Record<string, Map<string, V30ThermometerDay>> = {};
  for (const sym of allSymbols) {
    thermometerBySymbol[sym] = computeV30SymbolThermometerSeries(
      sym,
      ctx.datasets[sym] ?? [],
      getMacro,
      benchmarkDatesSet,
      goldPeerMeanByDate
    );
  }
  const goldBenchThermo = computeV30SymbolThermometerSeries(
    preferredGoldExecSym,
    ctx.datasets[preferredGoldExecSym] ?? ctx.datasets[goldSym] ?? [],
    getMacro,
    benchmarkDatesSet,
    goldPeerMeanByDate
  );

  const tradeableSymbols = allSymbols.filter((s) => {
    const cluster = classifyV30Cluster(s);
    return cluster !== 'FIXED_INCOME_HUB';
  });

  // Honest Friction: 0.5% baseline RT floor (0.25% one-way), plus mandatory 3.0% and 5.0% brutal stress tests
  const stressOneWay = flags.STRESS_BRUTAL_5PCT_RT
    ? 0.025
    : flags.STRESS_PESSIMISTIC_3PCT_RT
    ? 0.015
    : 0;
  const BASELINE_ONE_WAY_FLOOR = 0.0025; // 0.50% round-trip baseline floor

  const getGoldExecPrice = (date: string, fallbackPx: number): number => {
    const prefBar = ctx.barsBySymbolDate[preferredGoldExecSym]?.get(date);
    if (prefBar && prefBar.adjFinal > 0) return prefBar.adjFinal;
    const benchBar = ctx.barsBySymbolDate[goldSym]?.get(date);
    if (benchBar && benchBar.adjFinal > 0) return benchBar.adjFinal;
    return fallbackPx;
  };

  const initialBenchGoldPrice = initialGoldBar.adjFinal;
  const initialGoldExecPrice = getGoldExecPrice(startDay.date, initialBenchGoldPrice);
  const startMacro = getMacro(startDay.date, startDay.jDate);
  const startCpi = startMacro.cpiIndex > 0 ? startMacro.cpiIndex : 100;

  // V30 Capital Architecture (66B Total):
  // - 35.0% (23.1B): Core Gold Inflation Anchor (protected; trims 30% only if bubble > +10%)
  // - 35.9% (23.7B): Tactical Rotational Gold Layer (up to 45% cap; rotated via T+1 orders)
  // - 20.0% (13.2B): Central Akhza Fixed-Income Waiting Room Hub
  // -  9.1% ( 6.0B): Monthly Pension Vault
  const coreGoldInitToman = ENGINE_CONFIG.BASE_CAPITAL_TOMAN * 0.35; // 23.1B
  const akhzaHubInitToman = ENGINE_CONFIG.BASE_CAPITAL_TOMAN * 0.2; // 13.2B
  const pensionInitToman = ENGINE_CONFIG.PENSION_VAULT_TOMAN; // 6.0B
  const tacticalGoldInitToman =
    ENGINE_CONFIG.BASE_CAPITAL_TOMAN - coreGoldInitToman - akhzaHubInitToman - pensionInitToman; // 23.7B

  let goldCoreAnchorUnits = coreGoldInitToman / initialGoldExecPrice;
  let tacticalGoldUnits = tacticalGoldInitToman / initialGoldExecPrice;
  let akhzaHubCash = akhzaHubInitToman;
  let pensionVault = pensionInitToman;
  let totalPensionWithdrawn = 0;
  let fixedIncomeEarned = 0;

  // Benchmarks (100% Gold, Passive 60/40 Gold-Akhza, Passive 66/34 Gold-Akhza)
  const goldBenchUnits = ENGINE_CONFIG.BASE_CAPITAL_TOMAN / initialBenchGoldPrice;
  const passive60GoldUnits = (ENGINE_CONFIG.BASE_CAPITAL_TOMAN * 0.6) / initialBenchGoldPrice;
  let passive40AkhzaCash = ENGINE_CONFIG.BASE_CAPITAL_TOMAN * 0.4;
  const passive66GoldUnits = (ENGINE_CONFIG.BASE_CAPITAL_TOMAN * 0.66) / initialBenchGoldPrice;
  let passive34AkhzaCash = ENGINE_CONFIG.BASE_CAPITAL_TOMAN * 0.34;

  const positions: Record<string, V30ActivePosition> = {};
  let pendingOrders: V30PendingOrder[] = [];
  const tradeHistory: TradeRecord[] = [];
  const equityCurve: EquityPoint[] = [];

  const attributionMap: Record<
    'STOCK' | 'SECTOR_ETF' | 'LEVERAGED_ETF' | 'COMMODITY_ETF' | 'GOLD_SHIELD' | 'FIXED_INCOME',
    { pnl: number; trades: number; wins: number }
  > = {
    STOCK: { pnl: 0, trades: 0, wins: 0 },
    SECTOR_ETF: { pnl: 0, trades: 0, wins: 0 },
    LEVERAGED_ETF: { pnl: 0, trades: 0, wins: 0 },
    COMMODITY_ETF: { pnl: 0, trades: 0, wins: 0 },
    GOLD_SHIELD: { pnl: 0, trades: 0, wins: 0 },
    FIXED_INCOME: { pnl: 0, trades: 0, wins: 0 },
  };

  let peakEquity: number = ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  let maxDd = 0;
  let peakGold: number = ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  let goldMaxDd = 0;
  let maxOpenMaePct = 0;
  let closedTrades = 0;
  let winningTrades = 0;
  let tradeSeq = 1;
  let abortedOrdersCount = 0;
  let deferredLimitDownExits = 0;
  let adtv10CappedOrders = 0;
  let tacticalGoldRotationsCount = 0;
  const slippageSamplesBps: number[] = [];
  const latencySamplesDays: number[] = [];
  let totalSlippageCostToman = 0;

  // 2-Stage Inflation-Safe Smart Drawdown Brake State
  let brakeState = createV30DrawdownBrakeState();
  let drawdownBrakeStage1Triggers = 0;
  let drawdownBrakeStage2Triggers = 0;
  let lastGoldTrimIdx = -999;

  // True Risk-Free Akhza-Adjusted Excess Return samples
  const dailyExcessReturns: number[] = [];

  let lastKnownBenchGoldPrice = initialBenchGoldPrice;
  let lastKnownGoldExecPrice = initialGoldExecPrice;
  let prevDayGoldExecPrice = initialGoldExecPrice;
  let prevEquity: number = ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  let lastAccrualDate = startDay.date;
  let lastKnownCpi = startCpi;
  let lastKnownAkhza = startMacro.akhzaAnnualRate > 0 ? startMacro.akhzaAnnualRate : 0.3;
  let lastKnownFixedEtf = startMacro.fixedIncomeEtfRate > 0 ? startMacro.fixedIncomeEtfRate : 0.285;
  const lastPriceBySym: Record<string, number> = {};

  const getPrice = (sym: string, date: string): number => {
    const b = ctx.barsBySymbolDate[sym]?.get(date);
    return b && b.adjFinal > 0 ? b.adjFinal : 0;
  };

  const getHeldPositionsVal = (date: string): number => {
    let sum = 0;
    for (const p of Object.values(positions)) {
      const px = getPrice(p.symbol, date) || lastPriceBySym[p.symbol] || p.avgCost;
      sum += p.shares * px;
    }
    return sum;
  };

  const getCategoryForAttr = (
    cat: AssetCategory
  ): 'STOCK' | 'SECTOR_ETF' | 'LEVERAGED_ETF' | 'COMMODITY_ETF' | 'GOLD_SHIELD' => {
    if (cat === 'GOLD_BENCHMARK') return 'GOLD_SHIELD';
    if (cat === 'LEVERAGED_ETF') return 'LEVERAGED_ETF';
    if (cat === 'COMMODITY_ETF') return 'COMMODITY_ETF';
    if (cat === 'SECTOR_ETF') return 'SECTOR_ETF';
    return 'STOCK';
  };

  const isDayLimitUpLocked = (bar: SanitizedBar): boolean => {
    const rangeRatio = bar.low > 0 ? (bar.high - bar.low) / bar.low : 1;
    return bar.isLockedQueue || (bar.netReturn >= 0.028 && rangeRatio <= 0.003);
  };

  const isDayLimitDownLocked = (bar: SanitizedBar): boolean => {
    const rangeRatio = bar.low > 0 ? (bar.high - bar.low) / bar.low : 1;
    return bar.isLockedQueue || (bar.netReturn <= -0.025 && rangeRatio <= 0.003);
  };

  for (let i = startIdx; i < ctx.calendar.length; i++) {
    const day = ctx.calendar[i];
    const macro = getMacro(day.date, day.jDate);
    if (macro.cpiIndex > 0) lastKnownCpi = macro.cpiIndex;
    if (macro.akhzaAnnualRate > 0) lastKnownAkhza = macro.akhzaAnnualRate;
    if (macro.fixedIncomeEtfRate > 0) lastKnownFixedEtf = macro.fixedIncomeEtfRate;

    const gBenchBar = ctx.barsBySymbolDate[goldSym]?.get(day.date);
    const benchGoldPrice =
      gBenchBar && gBenchBar.adjFinal > 0 ? gBenchBar.adjFinal : lastKnownBenchGoldPrice;
    lastKnownBenchGoldPrice = benchGoldPrice;

    const goldExecPrice = getGoldExecPrice(day.date, lastKnownGoldExecPrice);
    lastKnownGoldExecPrice = goldExecPrice;

    for (const sym of tradeableSymbols) {
      const sb = ctx.barsBySymbolDate[sym]?.get(day.date);
      if (sb && sb.adjFinal > 0) lastPriceBySym[sym] = sb.adjFinal;
    }

    // 1. Accrue Central Akhza Waiting Room Hub + Pension Vault + Passive 60/40 & 66/34 Benchmarks
    const calDays = calendarDaysBetween(lastAccrualDate, day.date);
    const annualRfRate = flags.USE_FIXED_INCOME_ETF ? lastKnownFixedEtf : lastKnownAkhza;
    const periodRfFactor = calDays > 0 && annualRfRate > 0 ? (annualRfRate / 365) * calDays : 0;
    if (periodRfFactor > 0) {
      const hubInt = akhzaHubCash * periodRfFactor;
      const penInt = pensionVault * periodRfFactor * 0.85;
      akhzaHubCash += hubInt;
      pensionVault += penInt;
      fixedIncomeEarned += hubInt + penInt;
      attributionMap.FIXED_INCOME.pnl += hubInt + penInt;
      passive40AkhzaCash *= 1 + periodRfFactor;
      passive34AkhzaCash *= 1 + periodRfFactor;
    }
    lastAccrualDate = day.date;

    // Gold Core Anchor + Tactical Gold mark-to-market PnL attribution (exact daily delta)
    if (i > startIdx && prevDayGoldExecPrice > 0) {
      attributionMap.GOLD_SHIELD.pnl +=
        (goldCoreAnchorUnits + tacticalGoldUnits) * (goldExecPrice - prevDayGoldExecPrice);
    }
    prevDayGoldExecPrice = goldExecPrice;

    // Monthly inflation-adjusted pension withdrawal from 6B vault (tracked as external outflow for Time-Weighted NAV)
    let pensionPaidToday = 0;
    if (i > startIdx) {
      const prevM = ctx.calendar[i - 1].jDate.slice(0, 7);
      const curM = day.jDate.slice(0, 7);
      if (curM !== prevM) {
        const monthlyDraw = ENGINE_CONFIG.PENSION_MONTHLY_BASE_TOMAN * (lastKnownCpi / startCpi);
        const actualDraw = Math.min(pensionVault, monthlyDraw);
        pensionVault -= actualDraw;
        totalPensionWithdrawn += actualDraw;
        pensionPaidToday = actualDraw;
      }
    }

    // Helper: Execute T+1 Gold Tactical/Core/Drawdown Rotation Order with Honest Friction & Queue Realism
    const executeGoldRotationOrder = (ord: V30PendingOrder): boolean => {
      const gBar =
        ctx.barsBySymbolDate[preferredGoldExecSym]?.get(day.date) ??
        ctx.barsBySymbolDate[goldSym]?.get(day.date);
      if (!gBar || gBar.adjFinal <= 0 || gBar.volume <= 0) {
        if (ord.side === 'SELL') deferredLimitDownExits++;
        return false;
      }

      if (ord.side === 'BUY' && isDayLimitUpLocked(gBar)) {
        return false;
      }
      if (ord.side === 'SELL' && isDayLimitDownLocked(gBar) && ord.attemptsLeft > 1) {
        deferredLimitDownExits++;
        return false;
      }

      const snap = ctx.indicatorsBySymbol[preferredGoldExecSym]?.get(day.date);
      const adv20Toman =
        snap && snap.adv20 > 0
          ? snap.adv20 * gBar.adjFinal
          : Math.max(gBar.value, gBar.volume * gBar.adjFinal);
      const maxAdtvCap = adv20Toman > 0 ? adv20Toman * 0.1 : Infinity;
      const execBasePx = gBar.open > 0 ? 0.5 * gBar.open + 0.5 * gBar.adjFinal : gBar.adjFinal;

      if (ord.orderKind === 'GOLD_TACTICAL_BUY') {
        if (brakeState.buySizeMultiplier <= 0) return true; // Brake froze buys
        let targetCap = (ord.targetCapital ?? 0) * brakeState.buySizeMultiplier;
        if (Number.isFinite(maxAdtvCap) && targetCap > maxAdtvCap) {
          targetCap = maxAdtvCap;
          adtv10CappedOrders++;
        }
        targetCap = Math.min(targetCap, akhzaHubCash * 0.995);
        if (targetCap < 100_000_000) return true;

        const participation = adv20Toman > 0 ? targetCap / adv20Toman : 0.015;
        const naturalFriction =
          ENGINE_CONFIG.ETF_COMMISSION_BUY + clamp(0.0012 + participation * 0.03, 0.0012, 0.008);
        const totalFrictionRate =
          stressOneWay > 0 ? stressOneWay : Math.max(BASELINE_ONE_WAY_FLOOR, naturalFriction);

        const fillPrice = execBasePx * (1 + totalFrictionRate);
        const unitsBought = targetCap / fillPrice;
        const feeCost = targetCap * totalFrictionRate;

        akhzaHubCash = Math.max(0, akhzaHubCash - targetCap);
        tacticalGoldUnits += unitsBought;
        // Exact attribution adjustment: mark-to-market value at close minus cash spent
        attributionMap.GOLD_SHIELD.pnl += unitsBought * goldExecPrice - targetCap;
        attributionMap.GOLD_SHIELD.trades += 1;

        totalSlippageCostToman += feeCost;
        slippageSamplesBps.push(totalFrictionRate * 10_000);
        latencySamplesDays.push(Math.max(1, i - ord.signalIdx));
        tacticalGoldRotationsCount++;

        tradeHistory.push({
          id: `V30-${tradeSeq++}`,
          date: day.date,
          jDate: day.jDate,
          symbol: preferredGoldExecSym,
          category: 'GOLD_BENCHMARK',
          side: 'BUY',
          tranche: ord.tranche,
          shares: unitsBought,
          price: fillPrice,
          grossAmount: targetCap,
          feeAndSlippage: feeCost,
          slippageBps: Number((totalFrictionRate * 10_000).toFixed(1)),
          latencyDays: Math.max(1, i - ord.signalIdx),
          realizedPnl: 0,
          reason: ord.reason,
        });
        return true;
      }

      // Gold SELL kinds: GOLD_TACTICAL_SELL, GOLD_CORE_BUBBLE_TRIM, DRAWDOWN_GOLD_TRIM
      const isCoreTrim = ord.orderKind === 'GOLD_CORE_BUBBLE_TRIM';
      const availableUnits = isCoreTrim ? goldCoreAnchorUnits : tacticalGoldUnits;
      if (availableUnits <= 1e-6) return true;

      let unitsToSell = 0;
      if (ord.sellFraction !== undefined) {
        unitsToSell = availableUnits * clamp(ord.sellFraction, 0.05, 1.0);
      } else if (ord.targetCapital !== undefined && execBasePx > 0) {
        unitsToSell = Math.min(availableUnits, ord.targetCapital / execBasePx);
      }

      const maxUnitsByAdtv =
        Number.isFinite(maxAdtvCap) && execBasePx > 0 ? maxAdtvCap / execBasePx : Infinity;
      if (unitsToSell > maxUnitsByAdtv) {
        unitsToSell = maxUnitsByAdtv;
        adtv10CappedOrders++;
      }
      if (unitsToSell * execBasePx < 100_000_000) return true;

      const grossEst = unitsToSell * execBasePx;
      const participation = adv20Toman > 0 ? grossEst / adv20Toman : 0.015;
      const naturalFriction =
        ENGINE_CONFIG.ETF_COMMISSION_SELL +
        clamp(0.0012 + participation * 0.03 + ord.deferredFrictionPenalty, 0.0012, 0.015);
      const totalFrictionRate =
        stressOneWay > 0
          ? stressOneWay + ord.deferredFrictionPenalty
          : Math.max(BASELINE_ONE_WAY_FLOOR + ord.deferredFrictionPenalty, naturalFriction);

      const fillPrice = execBasePx * (1 - totalFrictionRate);
      const netProceeds = unitsToSell * fillPrice;
      const feeCost = grossEst - netProceeds;

      if (isCoreTrim) {
        goldCoreAnchorUnits = Math.max(0, goldCoreAnchorUnits - unitsToSell);
      } else {
        tacticalGoldUnits = Math.max(0, tacticalGoldUnits - unitsToSell);
      }
      akhzaHubCash += netProceeds;
      // Exact attribution adjustment: net proceeds minus EOD value removed
      attributionMap.GOLD_SHIELD.pnl += netProceeds - unitsToSell * goldExecPrice;
      attributionMap.GOLD_SHIELD.trades += 1;
      if (netProceeds > 0) attributionMap.GOLD_SHIELD.wins += 1;

      totalSlippageCostToman += feeCost;
      slippageSamplesBps.push(totalFrictionRate * 10_000);
      latencySamplesDays.push(Math.max(1, i - ord.signalIdx));
      tacticalGoldRotationsCount++;
      lastGoldTrimIdx = i;

      tradeHistory.push({
        id: `V30-${tradeSeq++}`,
        date: day.date,
        jDate: day.jDate,
        symbol: preferredGoldExecSym,
        category: 'GOLD_BENCHMARK',
        side: 'SELL',
        tranche: ord.tranche,
        shares: unitsToSell,
        price: fillPrice,
        grossAmount: grossEst,
        feeAndSlippage: feeCost,
        slippageBps: Number((totalFrictionRate * 10_000).toFixed(1)),
        latencyDays: Math.max(1, i - ord.signalIdx),
        realizedPnl: 0,
        reason: ord.reason,
      });
      return true;
    };

    // Helper: Execute Equity/ETF BUY with ADTV 10% capacity guard + strict Akhza funding + Drawdown Brake sizing
    const executeBuyOrder = (ord: V30PendingOrder): boolean => {
      if (brakeState.buySizeMultiplier <= 0) return true; // Frozen by Drawdown Brake

      const bar = ctx.barsBySymbolDate[ord.symbol]?.get(day.date);
      if (!bar || bar.adjFinal <= 0 || bar.volume <= 0) return false;
      if (isDayLimitUpLocked(bar)) return false;

      const spec = resolveAssetSpec(ord.symbol);
      const cat: AssetCategory =
        spec?.category ?? (ord.cluster === 'GOLD_FUNDS' ? 'GOLD_BENCHMARK' : 'SECTOR_ETF');
      const ind: IndustryGroup = spec?.industry ?? 'METALS';

      // ADTV 10% Capacity Guard (causal 20D average daily turnover in Toman)
      const snap = ctx.indicatorsBySymbol[ord.symbol]?.get(day.date);
      const adv20Toman =
        snap && snap.adv20 > 0
          ? snap.adv20 * bar.adjFinal
          : Math.max(bar.value, bar.volume * bar.adjFinal);
      const maxAdtvCap = adv20Toman > 0 ? adv20Toman * 0.1 : Infinity;
      let targetCap = (ord.targetCapital ?? 0) * brakeState.buySizeMultiplier;
      if (Number.isFinite(maxAdtvCap) && targetCap > maxAdtvCap) {
        targetCap = maxAdtvCap;
        adtv10CappedOrders++;
      }

      // Strictly funded from Central Akhza Waiting Room Hub (ZERO T+0 Gold selling!)
      targetCap = Math.min(targetCap, akhzaHubCash * 0.99);
      if (targetCap < 30_000_000) return false;

      const baseComm =
        cat === 'STOCK' ? ENGINE_CONFIG.STOCK_COMMISSION_BUY : ENGINE_CONFIG.ETF_COMMISSION_BUY;
      const participation = adv20Toman > 0 ? targetCap / adv20Toman : 0.02;
      const slipRate = clamp(0.0015 + participation * 0.035, 0.0015, 0.008);
      const totalFrictionRate =
        stressOneWay > 0 ? stressOneWay : Math.max(BASELINE_ONE_WAY_FLOOR, baseComm + slipRate);

      // T+1 execution price: blend of Open & VWAP/Final
      const execBasePx = bar.open > 0 ? 0.5 * bar.open + 0.5 * bar.adjFinal : bar.adjFinal;
      const fillPrice = execBasePx * (1 + totalFrictionRate);
      const shares = targetCap / fillPrice;
      const feeCost = targetCap * totalFrictionRate;

      akhzaHubCash = Math.max(0, akhzaHubCash - targetCap);
      totalSlippageCostToman += feeCost;
      slippageSamplesBps.push(totalFrictionRate * 10_000);
      latencySamplesDays.push(Math.max(1, i - ord.signalIdx));

      const existing = positions[ord.symbol];
      if (existing) {
        const newShares = existing.shares + shares;
        existing.avgCost = (existing.shares * existing.avgCost + shares * fillPrice) / newShares;
        existing.shares = newShares;
        existing.tranchesBought = Math.min(3, existing.tranchesBought + 1);
        existing.lastEntryIdx = i;
        existing.peakPrice = Math.max(existing.peakPrice, bar.adjFinal);
        existing.troughPrice = Math.min(existing.troughPrice, bar.adjFinal);
      } else {
        positions[ord.symbol] = {
          symbol: ord.symbol,
          cluster: ord.cluster,
          category: cat,
          industry: ind,
          shares,
          avgCost: fillPrice,
          tranchesBought: 1,
          tranchesSold: 0,
          lastEntryIdx: i,
          lastExitIdx: -999,
          entryDate: day.date,
          entryIdx: i,
          peakPrice: bar.adjFinal,
          troughPrice: bar.adjFinal,
        };
      }

      tradeHistory.push({
        id: `V30-${tradeSeq++}`,
        date: day.date,
        jDate: day.jDate,
        symbol: ord.symbol,
        category: cat,
        side: 'BUY',
        tranche: ord.tranche,
        shares,
        price: fillPrice,
        grossAmount: targetCap,
        feeAndSlippage: feeCost,
        slippageBps: Number((totalFrictionRate * 10_000).toFixed(1)),
        latencyDays: Math.max(1, i - ord.signalIdx),
        realizedPnl: 0,
        reason: ord.reason,
      });
      return true;
    };

    // Helper: Execute SELL with Limit-Down Queue Freeze deferral (up to 5 sessions) & routing back to Akhza Hub
    const executeSellOrder = (ord: V30PendingOrder): boolean => {
      const pos = positions[ord.symbol];
      if (!pos || pos.shares <= 0) return true; // already closed

      const bar = ctx.barsBySymbolDate[ord.symbol]?.get(day.date);
      if (!bar || bar.adjFinal <= 0 || bar.volume <= 0 || bar.isLockedQueue) {
        deferredLimitDownExits++;
        return false;
      }

      // Limit-Down Queue Freeze Simulation: dailyRet <= -2.5% with flat range <= 0.3%
      const isLimitDownFreeze = isDayLimitDownLocked(bar);
      if (isLimitDownFreeze && ord.attemptsLeft > 1) {
        deferredLimitDownExits++;
        return false;
      }

      const sellFrac = clamp(ord.sellFraction ?? 1, 0.05, 1.0);
      const sharesToSell = pos.shares * sellFrac;
      const execBasePx = bar.open > 0 ? 0.5 * bar.open + 0.5 * bar.adjFinal : bar.adjFinal;

      const baseComm =
        pos.category === 'STOCK' ? ENGINE_CONFIG.STOCK_COMMISSION_SELL : ENGINE_CONFIG.ETF_COMMISSION_SELL;
      const snap = ctx.indicatorsBySymbol[ord.symbol]?.get(day.date);
      const adv20Toman =
        snap && snap.adv20 > 0
          ? snap.adv20 * bar.adjFinal
          : Math.max(1, bar.value, bar.volume * bar.adjFinal);
      const grossEst = sharesToSell * execBasePx;
      const participation = grossEst / Math.max(1, adv20Toman);
      const slipRate = clamp(0.0015 + participation * 0.035 + ord.deferredFrictionPenalty, 0.0015, 0.015);
      const totalFrictionRate =
        stressOneWay > 0
          ? stressOneWay + ord.deferredFrictionPenalty
          : Math.max(BASELINE_ONE_WAY_FLOOR + ord.deferredFrictionPenalty, baseComm + slipRate);

      const fillPrice = execBasePx * (1 - totalFrictionRate);
      const grossProceeds = sharesToSell * execBasePx;
      const netProceeds = sharesToSell * fillPrice;
      const feeCost = grossProceeds - netProceeds;
      const costBasis = sharesToSell * pos.avgCost;
      const realizedPnl = netProceeds - costBasis;

      totalSlippageCostToman += feeCost;
      slippageSamplesBps.push(totalFrictionRate * 10_000);
      latencySamplesDays.push(Math.max(1, i - ord.signalIdx));

      // Safe Skim 5.5% of winning trade profit to Pension Vault; rest flows directly to Central Akhza Waiting Room Hub
      let toHub = netProceeds;
      if (flags.Safe_Skim && realizedPnl > 0) {
        const skim = realizedPnl * ENGINE_CONFIG.SAFE_SKIM_PCT;
        pensionVault += skim;
        toHub -= skim;
      }
      akhzaHubCash += toHub;

      const attrKey = getCategoryForAttr(pos.category);
      attributionMap[attrKey].pnl += realizedPnl;
      attributionMap[attrKey].trades += 1;
      if (realizedPnl > 0) attributionMap[attrKey].wins += 1;

      closedTrades++;
      if (realizedPnl > 0) winningTrades++;

      pos.shares -= sharesToSell;
      pos.tranchesSold = Math.min(3, pos.tranchesSold + 1);
      pos.lastExitIdx = i;
      if (pos.shares <= 1e-6 || sellFrac >= 0.99) {
        delete positions[ord.symbol];
      }

      tradeHistory.push({
        id: `V30-${tradeSeq++}`,
        date: day.date,
        jDate: day.jDate,
        symbol: ord.symbol,
        category: pos.category,
        side: 'SELL',
        tranche: ord.tranche,
        shares: sharesToSell,
        price: fillPrice,
        grossAmount: grossProceeds,
        feeAndSlippage: feeCost,
        slippageBps: Number((totalFrictionRate * 10_000).toFixed(1)),
        latencyDays: Math.max(1, i - ord.signalIdx),
        realizedPnl,
        reason: ord.reason,
      });
      return true;
    };

    // 2. Process Strictly Causal Universal T+1 Pending Orders
    const nextPending: V30PendingOrder[] = [];
    for (const ord of pendingOrders) {
      if (i < ord.executeAfterIdx) {
        nextPending.push(ord);
        continue;
      }
      const isGoldOrder =
        ord.orderKind === 'GOLD_TACTICAL_BUY' ||
        ord.orderKind === 'GOLD_TACTICAL_SELL' ||
        ord.orderKind === 'GOLD_CORE_BUBBLE_TRIM' ||
        ord.orderKind === 'DRAWDOWN_GOLD_TRIM';
      const done = isGoldOrder
        ? executeGoldRotationOrder(ord)
        : ord.side === 'BUY'
        ? executeBuyOrder(ord)
        : executeSellOrder(ord);
      if (!done) {
        if (ord.attemptsLeft > 1) {
          nextPending.push({
            ...ord,
            attemptsLeft: ord.attemptsLeft - 1,
            deferredFrictionPenalty:
              ord.side === 'SELL'
                ? Math.min(0.015, ord.deferredFrictionPenalty + 0.0025)
                : ord.deferredFrictionPenalty,
          });
        } else {
          abortedOrdersCount++;
        }
      }
    }
    pendingOrders = nextPending;

    // 3. Update Open Positions Peak/Trough & Compute MAE (Max Open Drawdown)
    for (const pos of Object.values(positions)) {
      const px = getPrice(pos.symbol, day.date) || lastPriceBySym[pos.symbol] || pos.avgCost;
      if (px > pos.peakPrice) pos.peakPrice = px;
      if (px < pos.troughPrice) pos.troughPrice = px;
      if (pos.avgCost > 0) {
        const openAdversePct = Math.max(0, ((pos.avgCost - px) / pos.avgCost) * 100);
        if (openAdversePct > maxOpenMaePct) maxOpenMaePct = openAdversePct;
      }
    }

    const heldValNow = getHeldPositionsVal(day.date);
    const coreGoldValNow = goldCoreAnchorUnits * goldExecPrice;
    const tacticalGoldValNow = tacticalGoldUnits * goldExecPrice;
    const totalGoldValNow = coreGoldValNow + tacticalGoldValNow;
    const totalEquityNow = akhzaHubCash + totalGoldValNow + pensionVault + heldValNow;

    // 4. Real-Time Anti-Bias Macro Regime Check (USD_FX 60D/90D Annualized Momentum vs Akhza — ZERO lagged CPI!)
    const usdMomDec = computeUsdAnnualizedMomentumDecimal(usdFreeSeries, i);
    const usdTarget = computeAkhzaDynamicUsdTarget(annualRfRate, usdMomDec, 80);
    const targetGoldDec = usdTarget.targetGrowthPct / 100;

    const prev40Idx = Math.max(startIdx, i - 40);
    const prev40Date = ctx.calendar[prev40Idx].date;
    const prev40GoldPx = getGoldExecPrice(prev40Date, goldExecPrice);
    const goldMom40Pct = prev40GoldPx > 0 ? (goldExecPrice / prev40GoldPx - 1) * 100 : 0;
    const akhza40Pct = ((annualRfRate * 40) / 250) * 100;
    const isBullishInflationaryMacro =
      usdMomDec > annualRfRate * 0.85 || goldMom40Pct > akhza40Pct * 0.9 || lastKnownAkhza < 0.34;
    void isBullishInflationaryMacro;

    const gThermoToday = goldBenchThermo.get(day.date);

    // 5. Update 2-Stage Inflation-Safe Smart Drawdown Brake (Time-Weighted NAV adjusted for pension payouts)
    const prevBrakeStage = brakeState.stage;
    const stepRes = stepV30DrawdownBrake(
      brakeState,
      prevEquity,
      totalEquityNow,
      pensionPaidToday
    );
    brakeState = stepRes.state;
    if (prevBrakeStage !== 'STAGE_1_FREEZE' && brakeState.stage === 'STAGE_1_FREEZE') {
      drawdownBrakeStage1Triggers++;
    }

    // 5a. Stage 2 (-16%) One-Time-Per-Dip Protective Waterfall (Strictly T+1!)
    if (stepRes.triggerStage2Waterfall) {
      drawdownBrakeStage2Triggers++;
      const pendingSellKeys = new Set(
        pendingOrders.filter((o) => o.side === 'SELL').map((o) => `${o.symbol}:${o.orderKind}`)
      );

      // (1) Exit 100% of LEVERAGED_ETF positions
      for (const pos of Object.values(positions)) {
        if (pos.cluster === 'LEVERAGED_ETF' && !pendingSellKeys.has(`${pos.symbol}:EQUITY_SELL`)) {
          pendingOrders.push({
            symbol: pos.symbol,
            cluster: pos.cluster,
            side: 'SELL',
            orderKind: 'EQUITY_SELL',
            tranche: 3,
            sellFraction: 1.0,
            reason: `ترمز افت مرحله ۲ (-۱۶٪): خروج کامل اهرمی در T+1 و انتقال به اخزا`,
            executeAfterIdx: i + 1,
            attemptsLeft: 5,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
          pendingSellKeys.add(`${pos.symbol}:EQUITY_SELL`);
        } else if (
          pos.category === 'SECTOR_ETF' &&
          !pendingSellKeys.has(`${pos.symbol}:EQUITY_SELL`)
        ) {
          // (2) Trim 30% of SECTOR_ETF positions
          pendingOrders.push({
            symbol: pos.symbol,
            cluster: pos.cluster,
            side: 'SELL',
            orderKind: 'EQUITY_SELL',
            tranche: Math.min(3, pos.tranchesSold + 1),
            sellFraction: 0.3,
            reason: `ترمز افت مرحله ۲ (-۱۶٪): کاهش ۳۰٪ صندوق بخشی در T+1 و انتقال به اخزا`,
            executeAfterIdx: i + 1,
            attemptsLeft: 5,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
          pendingSellKeys.add(`${pos.symbol}:EQUITY_SELL`);
        }
      }

      // (3) Trim 30% of Tactical Gold ONLY IF Gold Thermometer >= 35 or Bubble >= +3.0% (NEVER sell oversold Gold or Core 35% Anchor)
      const goldIsNotOversold =
        (gThermoToday?.thermometer ?? 50) >= 35 || (gThermoToday?.estimatedBubblePct ?? 0) >= 3.0;
      if (
        goldIsNotOversold &&
        tacticalGoldValNow > 500_000_000 &&
        !pendingSellKeys.has(`${preferredGoldExecSym}:DRAWDOWN_GOLD_TRIM`)
      ) {
        pendingOrders.push({
          symbol: preferredGoldExecSym,
          cluster: 'GOLD_FUNDS',
          side: 'SELL',
          orderKind: 'DRAWDOWN_GOLD_TRIM',
          tranche: 1,
          sellFraction: 0.3,
          reason: `ترمز افت مرحله ۲ (-۱۶٪): کاهش ۳۰٪ لایه تاکتیکی طلا در T+1 (دماسنج ${(gThermoToday?.thermometer ?? 50).toFixed(0)} | هسته ۳۵٪ دست‌نخورده)`,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
      }
    }

    // 6. Universal T+1 Gold Core Anchor & Tactical Rotational Layer Management (Bullion-Preferred)
    const hasPendingGoldOrder = pendingOrders.some(
      (o) =>
        o.orderKind === 'GOLD_TACTICAL_BUY' ||
        o.orderKind === 'GOLD_TACTICAL_SELL' ||
        o.orderKind === 'GOLD_CORE_BUBBLE_TRIM' ||
        o.orderKind === 'DRAWDOWN_GOLD_TRIM'
    );

    if (gThermoToday && !hasPendingGoldOrder && i - lastGoldTrimIdx >= 4) {
      const gBubble = gThermoToday.estimatedBubblePct;
      const gThermo = gThermoToday.thermometer;
      const gBarToday =
        ctx.barsBySymbolDate[preferredGoldExecSym]?.get(day.date) ??
        ctx.barsBySymbolDate[goldSym]?.get(day.date);

      // 6a. Core 35% Inflation Anchor: ONLY trims 30% if bubble > +10.0% (T+1)
      if (gBubble > 10.0 && coreGoldValNow > 1_000_000_000) {
        pendingOrders.push({
          symbol: preferredGoldExecSym,
          cluster: 'GOLD_FUNDS',
          side: 'SELL',
          orderKind: 'GOLD_CORE_BUBBLE_TRIM',
          tranche: 1,
          sellFraction: 0.3,
          reason: `سپر حباب شدید هسته طلا V30 (T+1): حباب +${gBubble.toFixed(1)}٪ > +۱۰٪ (کاهش ۳۰٪ هسته به اتاق اخزا)`,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
      } else if (gBubble > 9.0 && tacticalGoldValNow > 500_000_000) {
        // 6b. Tactical Gold Layer Anti-Trap Shield: Mandatory 30% Trim when Bubble > +9.0% (T+1)
        pendingOrders.push({
          symbol: preferredGoldExecSym,
          cluster: 'GOLD_FUNDS',
          side: 'SELL',
          orderKind: 'GOLD_TACTICAL_SELL',
          tranche: 1,
          sellFraction: 0.3,
          reason: `سپر ضدتله لایه تاکتیکی طلا V30 (T+1): حباب +${gBubble.toFixed(1)}٪ > +۹٪ (سیو سود ۳۰٪ به اتاق اخزا)`,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
      } else if (
        targetGoldDec < 0.70 &&
        gThermo > 68 &&
        tacticalGoldValNow > totalEquityNow * 0.15
      ) {
        // 6c. Real-time Akhza > USD_FX Spread Rotation: trim excess Tactical Gold to Akhza Hub at T+1
        const desiredTacticalVal = Math.max(0, totalEquityNow * Math.max(0.05, targetGoldDec - 0.35));
        const trimCash = Math.min(tacticalGoldValNow - desiredTacticalVal, tacticalGoldValNow * 0.35);
        if (trimCash > 400_000_000) {
          pendingOrders.push({
            symbol: preferredGoldExecSym,
            cluster: 'GOLD_FUNDS',
            side: 'SELL',
            orderKind: 'GOLD_TACTICAL_SELL',
            tranche: 1,
            targetCapital: trimCash,
            reason: `چرخش کلان اخزا > مومنتوم دلار (T+1): انتقال بخشی از لایه تاکتیکی طلا به اتاق انتظار اخزا`,
            executeAfterIdx: i + 1,
            attemptsLeft: 5,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
        }
      } else if (
        brakeState.buySizeMultiplier > 0 &&
        gBubble <= 5.0 &&
        !gThermoToday.instDumpCooldownActive &&
        gBarToday &&
        !isDayLimitUpLocked(gBarToday) &&
        akhzaHubCash > totalEquityNow * 0.23
      ) {
        // 6d. Tactical Gold Accumulation / Refill when Gold is unbubbled (<= +5%) & either Value Zone or Strong USD Momentum
        const maxTacticalCapVal = totalEquityNow * 0.45; // 45% tactical cap (35% core + 45% tactical <= 80% max)
        const targetTotalGoldPct = clamp(targetGoldDec, 0.45, 0.78);
        const desiredTacticalVal = Math.min(
          maxTacticalCapVal,
          Math.max(0, totalEquityNow * targetTotalGoldPct - coreGoldValNow)
        );
        const needGoldVal = desiredTacticalVal - tacticalGoldValNow;
        const canSpendFromHub = Math.max(0, akhzaHubCash - totalEquityNow * 0.2); // Keep 20% base liquidity reserve
        const buyCash = Math.min(needGoldVal, canSpendFromHub);
        const shouldBuyGold =
          buyCash > 350_000_000 &&
          (gThermo < 38 || (usdMomDec > annualRfRate * 1.1 && gThermo < 58));

        if (shouldBuyGold) {
          const delayDays = gThermoToday.eodPumpTrap ? 2 : 1;
          pendingOrders.push({
            symbol: preferredGoldExecSym,
            cluster: 'GOLD_FUNDS',
            side: 'BUY',
            orderKind: 'GOLD_TACTICAL_BUY',
            tranche: 1,
            targetCapital: buyCash,
            reason: `تقویت لایه تاکتیکی طلا V30 (${delayDays === 2 ? 'T+2 فیلتر پامپ پایانی' : 'T+1'} | دماسنج ${gThermo.toFixed(1)} | حباب ${gBubble.toFixed(1)}٪)`,
            executeAfterIdx: i + delayDays,
            attemptsLeft: 3,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
        }
      }
    }

    // 7. Position Management & 3-Tranche Staggered Exit (`30% / 30% / 40%` + EMA-10/ATR Trailing + Cluster Rules)
    const pendingSellSyms = new Set(
      pendingOrders.filter((o) => o.side === 'SELL' && o.orderKind === 'EQUITY_SELL').map((o) => o.symbol)
    );
    for (const pos of Object.values(positions)) {
      if (pendingSellSyms.has(pos.symbol)) continue;
      const th = thermometerBySymbol[pos.symbol]?.get(day.date);
      const bar = ctx.barsBySymbolDate[pos.symbol]?.get(day.date);
      if (!th || !bar) continue;

      // 7a. Pre-Majma Exit on individual stocks 3–5 trading days prior to AGM window
      if (pos.category === 'STOCK' && th.majmaStatus === 'PRE_MAJMA_BLACKOUT') {
        pendingOrders.push({
          symbol: pos.symbol,
          cluster: pos.cluster,
          side: 'SELL',
          orderKind: 'EQUITY_SELL',
          tranche: 3,
          sellFraction: 1.0,
          reason: `خروج پیش از مجمع V30 (${th.majmaReasonFa}) — انتقال به اتاق انتظار اخزا`,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
        continue;
      }

      // 7b. Cluster D (Leveraged ETF) Mandatory Hard Trailing Stop (8% from trade peak) + Retail Herding Exhaustion
      if (pos.cluster === 'LEVERAGED_ETF') {
        const ddFromPeak = pos.peakPrice > 0 ? (bar.adjFinal - pos.peakPrice) / pos.peakPrice : 0;
        if (ddFromPeak <= -0.08) {
          pendingOrders.push({
            symbol: pos.symbol,
            cluster: pos.cluster,
            side: 'SELL',
            orderKind: 'EQUITY_SELL',
            tranche: 3,
            sellFraction: 1.0,
            reason: `استاپ سخت ۸٪ اهرمی V30 (افت ${(ddFromPeak * 100).toFixed(1)}٪ از سقف معامله) — انتقال به اخزا`,
            executeAfterIdx: i + 1,
            attemptsLeft: 5,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
          continue;
        }
        if (th.retailBuySharePct > 85 && th.return15dPct > 25 && pos.tranchesSold < 2) {
          pendingOrders.push({
            symbol: pos.symbol,
            cluster: pos.cluster,
            side: 'SELL',
            orderKind: 'EQUITY_SELL',
            tranche: pos.tranchesSold + 1,
            sellFraction: 0.45,
            reason: `خروج زودهنگام اهرمی V30 (سهم خرید حقیقی ${th.retailBuySharePct.toFixed(0)}٪ پس از رالی +${th.return15dPct.toFixed(1)}٪)`,
            executeAfterIdx: i + 1,
            attemptsLeft: 5,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
          continue;
        }
      }

      // 7c. Cluster C (Gold ETF held as position) Mandatory 30% Profit Trim on Bubble > +9.0%
      if (pos.cluster === 'GOLD_FUNDS' && th.estimatedBubblePct > 9.0 && i - pos.lastExitIdx >= 3) {
        pendingOrders.push({
          symbol: pos.symbol,
          cluster: pos.cluster,
          side: 'SELL',
          orderKind: 'EQUITY_SELL',
          tranche: pos.tranchesSold + 1,
          sellFraction: 0.3,
          reason: `سپر ضدتله طلا V30: حباب +${th.estimatedBubblePct.toFixed(1)}٪ > +۹٪ (فروش ۳۰٪ به اتاق اخزا)`,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
        continue;
      }

      // 7d. Unified Top Zone (`Thermometer > 75`) 3-Tranche Staggered Exit (`30% / 30% / 40%`)
      if (pos.tranchesSold === 0 && th.thermometer > 75) {
        pendingOrders.push({
          symbol: pos.symbol,
          cluster: pos.cluster,
          side: 'SELL',
          orderKind: 'EQUITY_SELL',
          tranche: 1,
          sellFraction: 0.3,
          reason: `فروش پله ۱ V30 (۳۰٪ پوزیشن | دماسنج ${th.thermometer.toFixed(1)} > ۷۵) و انتقال به اتاق اخزا`,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
        continue;
      }
      if (pos.tranchesSold === 1 && th.thermometer > 80 && i - pos.lastExitIdx >= 4) {
        // 30% of original == 30 / 70 ≈ 43% of remaining
        pendingOrders.push({
          symbol: pos.symbol,
          cluster: pos.cluster,
          side: 'SELL',
          orderKind: 'EQUITY_SELL',
          tranche: 2,
          sellFraction: 0.43,
          reason: `فروش پله ۲ V30 (۳۰٪ اولیه | دماسنج ${th.thermometer.toFixed(1)} > ۸۰) و انتقال به اتاق اخزا`,
          executeAfterIdx: i + 1,
          attemptsLeft: 5,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
        continue;
      }
      if (pos.tranchesSold >= 2) {
        // Final Tranche 3 (40%): Dynamic EMA-10 / ATR Trailing Stop to capture runaway bubbles safely
        const trailStopLevel = Math.max(th.ema10 - 0.5 * th.atr14, pos.peakPrice - 2.0 * th.atr14);
        if (bar.adjFinal < trailStopLevel || th.thermometer >= 92) {
          pendingOrders.push({
            symbol: pos.symbol,
            cluster: pos.cluster,
            side: 'SELL',
            orderKind: 'EQUITY_SELL',
            tranche: 3,
            sellFraction: 1.0,
            reason: `خروج پله ۳ (۴۰٪ نهایی) با حد ضرر متحرک EMA-10/ATR V30 — انتقال به اتاق اخزا`,
            executeAfterIdx: i + 1,
            attemptsLeft: 5,
            deferredFrictionPenalty: 0,
            signalIdx: i,
          });
          continue;
        }
      }
    }

    // 8. Follow-Up Entry Tranches (`35% / 35% / 30%`) with 3–5 trading day cooldown while Thermometer < 40
    const pendingBuySyms = new Set(
      pendingOrders.filter((o) => o.side === 'BUY' && o.orderKind === 'EQUITY_BUY').map((o) => o.symbol)
    );
    if (brakeState.buySizeMultiplier > 0) {
      for (const pos of Object.values(positions)) {
        if (pos.tranchesBought >= 3 || pos.tranchesSold > 0 || pendingBuySyms.has(pos.symbol)) continue;
        if (i - pos.lastEntryIdx < 4) continue; // 3-5 trading day cooldown
        const th = thermometerBySymbol[pos.symbol]?.get(day.date);
        const bar = ctx.barsBySymbolDate[pos.symbol]?.get(day.date);
        if (!th || !bar || isDayLimitUpLocked(bar) || bar.volume <= 0) continue;
        if (th.thermometer >= 40 || th.majmaStatus !== 'CLEAR') continue;

        if (pos.cluster === 'GOLD_FUNDS' && (th.estimatedBubblePct > 5.0 || th.instDumpCooldownActive)) continue;
        if (pos.cluster === 'LEVERAGED_ETF' && (th.estimatedBubblePct > 2.0 || !isBullishInflationaryMacro)) continue;
        if (pos.cluster === 'PETRO_REFINERY' && th.return5dPct < -1.0) continue;

        const meta = V30_CLUSTER_META[pos.cluster];
        const nextTranche = pos.tranchesBought + 1;
        const trancheFrac = nextTranche === 2 ? 0.35 : 0.3;
        const maxPosToman = totalEquityNow * meta.maxPositionWeight;
        const delayDays = th.eodPumpTrap ? 2 : 1;

        pendingOrders.push({
          symbol: pos.symbol,
          cluster: pos.cluster,
          side: 'BUY',
          orderKind: 'EQUITY_BUY',
          tranche: nextTranche,
          targetCapital: maxPosToman * trancheFrac,
          reason: `خرید پله ${nextTranche} V30 (${Math.round(trancheFrac * 100)}٪ سهمیه | دماسنج ${th.thermometer.toFixed(1)} < ۴۰)`,
          executeAfterIdx: i + delayDays,
          attemptsLeft: 3,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
        pendingBuySyms.add(pos.symbol);
      }
    }

    // 9. Fresh Tranche 1 Entries (`Thermometer < 30`) across 5 Behavioral Asset Clusters with Twin_Swap Bonus
    const openCount = Object.keys(positions).length;
    if (brakeState.buySizeMultiplier > 0 && openCount < 7 && akhzaHubCash > 150_000_000) {
      const candidates: { sym: string; cluster: V30ClusterId; th: V30ThermometerDay; score: number }[] = [];

      // Check current Saffron total weight (strict cap 5%–8%)
      let saffronVal = 0;
      for (const p of Object.values(positions)) {
        if (p.cluster === 'SAFFRON_ETF') {
          saffronVal += p.shares * (getPrice(p.symbol, day.date) || p.avgCost);
        }
      }

      for (const sym of tradeableSymbols) {
        if (positions[sym] || pendingBuySyms.has(sym)) continue;
        const cluster = classifyV30Cluster(sym);
        if (cluster === 'GOLD_FUNDS') continue; // Gold Core + Tactical managed via T+1 Bullion-preferred engine

        const th = thermometerBySymbol[sym]?.get(day.date);
        const bar = ctx.barsBySymbolDate[sym]?.get(day.date);
        if (!th || !bar || isDayLimitUpLocked(bar) || bar.volume <= 0) continue;
        if (th.majmaStatus !== 'CLEAR') continue;
        if (th.thermometer >= 30) continue;

        // Cluster-specific clean anti-overfitting rules
        if (cluster === 'PETRO_REFINERY' && th.return5dPct < -1.0) continue; // Regulatory stabilization
        if (cluster === 'LEVERAGED_ETF') {
          if (th.estimatedBubblePct > 2.0 || !isBullishInflationaryMacro) continue;
        }
        if (cluster === 'SAFFRON_ETF') {
          const jMonth = getJalaliMonth(day.jDate);
          if (jMonth < 8 || jMonth > 11) continue; // Harvest window Aban–Bahman
          if (saffronVal >= totalEquityNow * 0.075) continue;
        }

        // Priority score: deeper thermometer + stronger BPR/smart money + Twin_Swap preference for SECTOR_ETF
        const spec = resolveAssetSpec(sym);
        const twinSwapBonus = spec?.category === 'SECTOR_ETF' ? 6.5 : 0;
        const score =
          35 -
          th.thermometer +
          twinSwapBonus +
          Math.max(0, th.bpr - 1.0) * 6 +
          Math.max(0, th.smartMoney5dNetRatio) * 15;
        candidates.push({ sym, cluster, th, score });
      }

      candidates.sort((a, b) => b.score - a.score);
      const slotsLeft = Math.max(0, 7 - openCount);
      for (const cand of candidates.slice(0, Math.min(2, slotsLeft))) {
        const meta = V30_CLUSTER_META[cand.cluster];
        const maxPosToman = totalEquityNow * meta.maxPositionWeight;
        const t1Cap = maxPosToman * 0.35; // Tranche 1 = 35%
        const delayDays = cand.th.eodPumpTrap ? 2 : 1;
        pendingOrders.push({
          symbol: cand.sym,
          cluster: cand.cluster,
          side: 'BUY',
          orderKind: 'EQUITY_BUY',
          tranche: 1,
          targetCapital: t1Cap,
          reason: `ورود پله ۱ V30 (۳۵٪ سهمیه | ${meta.shortLabelFa} | دماسنج ${cand.th.thermometer.toFixed(1)} | BPR=${cand.th.bpr.toFixed(2)})`,
          executeAfterIdx: i + delayDays,
          attemptsLeft: 3,
          deferredFrictionPenalty: 0,
          signalIdx: i,
        });
      }
    }

    // 10. Daily Mark-to-Market & Continuous Equity Recording
    const heldEndVal = getHeldPositionsVal(day.date);
    const totalGoldEndVal = (goldCoreAnchorUnits + tacticalGoldUnits) * goldExecPrice;
    const finalDayEquity = akhzaHubCash + totalGoldEndVal + pensionVault + heldEndVal;
    const goldBenchVal = goldBenchUnits * benchGoldPrice;

    if (finalDayEquity > peakEquity) peakEquity = finalDayEquity;
    const curDd = peakEquity > 0 ? ((peakEquity - finalDayEquity) / peakEquity) * 100 : 0;
    if (curDd > maxDd) maxDd = curDd;

    if (goldBenchVal > peakGold) peakGold = goldBenchVal;
    const curGoldDd = peakGold > 0 ? ((peakGold - goldBenchVal) / peakGold) * 100 : 0;
    if (curGoldDd > goldMaxDd) goldMaxDd = curGoldDd;

    if (i > startIdx && prevEquity > 0) {
      // Time-weighted daily return (adds back pension withdrawal so Sharpe isn't penalized by planned payouts)
      const stratDailyRet = (finalDayEquity + pensionPaidToday) / prevEquity - 1;
      // True Risk-Free Akhza-Adjusted Excess Return (never Rf = 0)
      dailyExcessReturns.push(stratDailyRet - periodRfFactor);
    }
    prevEquity = finalDayEquity;

    // Post-hoc CPI deflation ONLY for reporting Real CAGR (never used in trading rules!)
    const realEq = finalDayEquity * (startCpi / Math.max(1, lastKnownCpi));
    const realGold = goldBenchVal * (startCpi / Math.max(1, lastKnownCpi));

    equityCurve.push({
      date: day.date,
      jDate: day.jDate,
      totalEquity: finalDayEquity,
      realEquity: realEq,
      goldBenchmark: goldBenchVal,
      realGoldBenchmark: realGold,
      drawdownPct: curDd,
      freeCash: akhzaHubCash,
      lockedReserve: 0,
      safeSkimVault: pensionVault,
      goldShield: totalGoldEndVal,
      cpiIndex: lastKnownCpi,
    });
  }

  // Final metrics & Audit Integrity checks
  const lastPt = equityCurve[equityCurve.length - 1];
  const finalEquity = lastPt?.totalEquity ?? ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  const finalRealEquity = lastPt?.realEquity ?? ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  const finalGoldBenchmark = lastPt?.goldBenchmark ?? ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  const passive6040FinalEquity = passive60GoldUnits * lastKnownBenchGoldPrice + passive40AkhzaCash;
  const passive6634FinalEquity = passive66GoldUnits * lastKnownBenchGoldPrice + passive34AkhzaCash;

  const totalCalDays = Math.max(1, calendarDaysBetween(startDay.date, endDay.date));
  const years = Math.max(0.1, totalCalDays / 365.25);

  const calcCagr = (endVal: number, startVal: number): number => {
    if (endVal <= 0 || startVal <= 0) return -100;
    return (Math.pow(endVal / startVal, 1 / years) - 1) * 100;
  };

  const cagrPct = calcCagr(finalEquity, ENGINE_CONFIG.BASE_CAPITAL_TOMAN);
  const realCagrPct = calcCagr(finalRealEquity, ENGINE_CONFIG.BASE_CAPITAL_TOMAN);
  const goldCagrPct = calcCagr(finalGoldBenchmark, ENGINE_CONFIG.BASE_CAPITAL_TOMAN);
  const realGoldCagrPct = calcCagr(
    lastPt?.realGoldBenchmark ?? finalGoldBenchmark,
    ENGINE_CONFIG.BASE_CAPITAL_TOMAN
  );
  const passive6040CagrPct = calcCagr(passive6040FinalEquity, ENGINE_CONFIG.BASE_CAPITAL_TOMAN);
  const passive6634CagrPct = calcCagr(passive6634FinalEquity, ENGINE_CONFIG.BASE_CAPITAL_TOMAN);

  // True Risk-Free Akhza-Adjusted Sharpe Ratio (annualized over 242 TSE trading days)
  let trueAkhzaSharpe = 0;
  if (dailyExcessReturns.length > 5) {
    const meanEx = dailyExcessReturns.reduce((a, b) => a + b, 0) / dailyExcessReturns.length;
    const varEx =
      dailyExcessReturns.reduce((a, b) => a + (b - meanEx) * (b - meanEx), 0) /
      dailyExcessReturns.length;
    const stdEx = Math.sqrt(varEx);
    if (stdEx > 1e-8) {
      trueAkhzaSharpe = (meanEx / stdEx) * Math.sqrt(242);
    }
  }

  // Continuous Equity Curve & Yearly Performance (end of Esfand == start of Farvardin, zero artificial Nowruz drop)
  const yearlyMap = new Map<string, EquityPoint[]>();
  for (const pt of equityCurve) {
    const jy = pt.jDate.slice(0, 4);
    if (!yearlyMap.has(jy)) yearlyMap.set(jy, []);
    yearlyMap.get(jy)!.push(pt);
  }

  const tradesByYear = new Map<string, number>();
  for (const tr of tradeHistory) {
    const jy = tr.jDate.slice(0, 4);
    tradesByYear.set(jy, (tradesByYear.get(jy) ?? 0) + 1);
  }

  const yearlyPerformance: YearlyPerformanceRow[] = [];
  let prevYearEndPt: EquityPoint | null = null;
  let nowruzMaxGapPct = 0;

  for (const [jy, pts] of Array.from(yearlyMap.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    if (pts.length === 0) continue;
    const basePt = prevYearEndPt ?? pts[0];
    const endPt = pts[pts.length - 1];
    if (prevYearEndPt && prevYearEndPt.totalEquity > 0) {
      const firstOfNewYear = pts[0];
      const gapPct = Math.abs(firstOfNewYear.totalEquity / prevYearEndPt.totalEquity - 1) * 100;
      if (gapPct > nowruzMaxGapPct) nowruzMaxGapPct = gapPct;
    }

    const sRet = basePt.totalEquity > 0 ? (endPt.totalEquity / basePt.totalEquity - 1) * 100 : 0;
    const gRet = basePt.goldBenchmark > 0 ? (endPt.goldBenchmark / basePt.goldBenchmark - 1) * 100 : 0;
    const cpiInf = basePt.cpiIndex > 0 ? (endPt.cpiIndex / basePt.cpiIndex - 1) * 100 : 0;
    const realSRet = ((1 + sRet / 100) / Math.max(0.01, 1 + cpiInf / 100) - 1) * 100;
    const realGRet = ((1 + gRet / 100) / Math.max(0.01, 1 + cpiInf / 100) - 1) * 100;

    let yPeak = basePt.totalEquity;
    let yMaxDd = 0;
    for (const p of pts) {
      if (p.totalEquity > yPeak) yPeak = p.totalEquity;
      const d = yPeak > 0 ? ((yPeak - p.totalEquity) / yPeak) * 100 : 0;
      if (d > yMaxDd) yMaxDd = d;
    }

    yearlyPerformance.push({
      jalaliYear: Number(jy) || 1400,
      startEquity: basePt.totalEquity,
      endEquity: endPt.totalEquity,
      strategyReturnPct: sRet,
      goldReturnPct: gRet,
      cpiInflationPct: cpiInf,
      realStrategyReturnPct: realSRet,
      realGoldReturnPct: realGRet,
      maxDrawdownPct: yMaxDd,
      tradesCount: tradesByYear.get(jy) ?? 0,
    });
    prevYearEndPt = endPt;
  }

  // Add unrealized PnL for still-open positions to attribution so sum === exact Net PnL
  for (const pos of Object.values(positions)) {
    const px = lastPriceBySym[pos.symbol] || pos.avgCost;
    const unrl = (px - pos.avgCost) * pos.shares;
    attributionMap[getCategoryForAttr(pos.category)].pnl += unrl;
  }

  const totalPnlSum = Object.values(attributionMap).reduce((s, a) => s + a.pnl, 0);
  const pnlLabels: Record<keyof typeof attributionMap, string> = {
    STOCK: 'سهام صادراتی و پتروشیمی (خوشه A و B)',
    SECTOR_ETF: 'صندوق‌های بخشی (خوشه A و B — اولویت Twin-Swap)',
    LEVERAGED_ETF: 'صندوق‌های اهرمی (خوشه D با استاپ ۸٪)',
    COMMODITY_ETF: 'صندوق‌های زعفران (خوشه E — سقف ۷٪)',
    GOLD_SHIELD: 'هسته ۳۵٪ + لایه تاکتیکی طلا (خوشه C با سپر حباب T+1)',
    FIXED_INCOME: 'اتاق انتظار اخزا / درآمد ثابت (Hub)',
  };

  const pnlAttribution: PnLAttributionRow[] = (
    Object.keys(attributionMap) as (keyof typeof attributionMap)[]
  ).map((k) => {
    const row = attributionMap[k];
    return {
      source: pnlLabels[k],
      sourceKey: k,
      realizedAndUnrealizedPnl: row.pnl,
      contributionPct: Math.abs(totalPnlSum) > 1 ? (row.pnl / totalPnlSum) * 100 : 0,
      tradesCount: row.trades,
      winRatePct: row.trades > 0 ? (row.wins / row.trades) * 100 : 0,
    };
  });
  const pnlAttributionSumPct = Number(
    pnlAttribution.reduce((s, r) => s + r.contributionPct, 0).toFixed(1)
  );

  const sortedSlip = [...slippageSamplesBps].sort((a, b) => a - b);
  const avgSlip =
    sortedSlip.length > 0 ? sortedSlip.reduce((a, b) => a + b, 0) / sortedSlip.length : 0;
  const p95Slip =
    sortedSlip.length > 0
      ? sortedSlip[Math.min(sortedSlip.length - 1, Math.floor(sortedSlip.length * 0.95))]
      : 0;
  const maxSlip = sortedSlip.length > 0 ? sortedSlip[sortedSlip.length - 1] : 0;
  const avgLat =
    latencySamplesDays.length > 0
      ? latencySamplesDays.reduce((a, b) => a + b, 0) / latencySamplesDays.length
      : 1;
  const maxLat = latencySamplesDays.length > 0 ? Math.max(...latencySamplesDays) : 1;

  const finalVaultPositions: VaultState['positions'] = {};
  for (const [sym, p] of Object.entries(positions)) {
    finalVaultPositions[sym] = {
      symbol: sym,
      category: p.category,
      industry: p.industry,
      shares: p.shares,
      avgCost: p.avgCost,
      tranchesBought: p.tranchesBought,
      nextTrancheDueIdx: p.lastEntryIdx + 4,
      lastTradeDate: endDay.date,
      entryDate: p.entryDate,
      entryIdx: p.entryIdx,
      peakPrice: p.peakPrice,
      partialExited: p.tranchesSold > 0,
      pendingSplitsRemaining: Math.max(0, 3 - p.tranchesBought),
    };
  }

  // Keep reference to lowBubbleGoldIndex used in construction (ensures bullion-index readiness)
  void lowBubbleGoldIndex;

  return {
    blocked: false,
    goldBenchmarkSymbol: goldSym,
    overlapStartDate: startDay.date,
    overlapStartJDate: startDay.jDate,
    overlapEndDate: endDay.date,
    overlapEndJDate: endDay.jDate,
    auditRows: ctx.auditRows,
    cagrPct,
    realCagrPct,
    goldCagrPct,
    realGoldCagrPct,
    winRatePct: closedTrades > 0 ? (winningTrades / closedTrades) * 100 : 0,
    maxDdPct: maxDd,
    goldMaxDdPct: goldMaxDd,
    sharpeRatio: trueAkhzaSharpe,
    totalTrades: tradeHistory.length,
    finalEquity,
    finalRealEquity,
    finalGoldBenchmark,
    totalPensionPaid: totalPensionWithdrawn,
    killSwitchTriggeredCount: drawdownBrakeStage2Triggers,
    equityCurve,
    pnlAttribution,
    yearlyPerformance,
    trades: tradeHistory,
    sensitivity: [],
    sanityReport: runPreExecutionSanityGuard(ctx.datasets),
    finalVault: {
      initialCapital: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
      freeCash: akhzaHubCash,
      lockedTrancheReserve: 0,
      safeSkimVault: pensionVault,
      goldShieldValue: (goldCoreAnchorUnits + tacticalGoldUnits) * lastKnownGoldExecPrice,
      goldShieldUnits: goldCoreAnchorUnits + tacticalGoldUnits,
      lastAccrualDate: endDay.date,
      totalPensionWithdrawn,
      fixedIncomeInterestEarned: fixedIncomeEarned,
      positions: finalVaultPositions,
      dpsReceivables: [],
      cooldownUntilIdx: {},
      tradeHistory,
    },
    executionDiagnostics: {
      engineComputeMs: Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - perfStartMs)
      ),
      totalTradesAnalyzed: tradeHistory.length,
      avgSlippageBps: Number(avgSlip.toFixed(1)),
      p95SlippageBps: Number(p95Slip.toFixed(1)),
      maxSlippageBps: Number(maxSlip.toFixed(1)),
      totalSlippageCostToman,
      avgLatencyDays: Number(avgLat.toFixed(2)),
      maxLatencyDays: maxLat,
      abortedOrdersCount,
    },
    v30Audit: {
      trueAkhzaSharpeRatio: Number(trueAkhzaSharpe.toFixed(2)),
      maxOpenDrawdownMaePct: Number(maxOpenMaePct.toFixed(1)),
      passive6040CagrPct: Number(passive6040CagrPct.toFixed(1)),
      passive6040FinalEquity,
      passive6634CagrPct: Number(passive6634CagrPct.toFixed(1)),
      passive6634FinalEquity,
      nowruzContinuityVerified: nowruzMaxGapPct < 15,
      nowruzMaxGapPct: Number(nowruzMaxGapPct.toFixed(2)),
      deferredLimitDownExits,
      adtv10CappedOrders,
      drawdownBrakeStage1Triggers,
      drawdownBrakeStage2Triggers,
      finalBrakeStage: brakeState.stage,
      finalBuySizeMultiplier: brakeState.buySizeMultiplier,
      tacticalGoldRotationsCount,
      pnlAttributionSumPct,
    },
  };
}

/**
 * Evaluates live/latest Banker Online V30 Signal Radar & Macro Rotation across all uploaded real symbols.
 * Strictly enforces ONLY_REAL_UPLOADED_DATA = True (halts cleanly if Gold or Fixed-Income data is missing)
 * and 100% Backtest-to-Live Parity (uses real-time Free-Market USD_FX Momentum vs Akhza — zero lagged CPI).
 */
export function evaluateV30LiveRadar(
  ctx: PrecomputedMarket | null,
  vault: VaultState,
  liveQuotes: TsetmcTickerQuote[] = [],
  liveNavDrawdownPct?: number
): V30LiveRadarReport {
  const missing: string[] = [];
  if (!ctx || ctx.blockedReason || !ctx.goldBenchmarkSymbol || ctx.masterDates.length === 0) {
    missing.push('فایل واقعی صندوق‌های طلا (عیار / لوتوس / طلا / کهربا)');
  }
  const hasRealFixedIncome = Boolean(
    ctx && (ctx.fixedIncomeYieldSummary.loadedSymbols.length > 0 || ctx.macroAvailability.akhza)
  );
  if (!hasRealFixedIncome) {
    missing.push('فایل واقعی درآمد ثابت / نرخ اخزا (افران / یاقوت / کارا / کمند)');
  }

  const defaultMacro: V30MacroRotationSnapshot = {
    asOfJDate: ctx?.overlapEndJDate || '—',
    goldMomentum40dPct: 0,
    equityMomentum40dPct: 0,
    usdAnnualizedMomentumPct: 0,
    akhzaAnnualPct: 35,
    akhza40dYieldPct: 5.6,
    spreadAkhzaMinusUsdPct: 35,
    goldThermometer: 50,
    macroRegime: 'BALANCED_ROTATION',
    macroRegimeLabelFa: 'در انتظار فایل‌های واقعی بازار',
    recommendedGoldPct: 50,
    coreGoldAnchorPct: 35,
    tacticalGoldLayerPct: 15,
    recommendedAkhzaPct: 35,
    recommendedSectorPct: 15,
    drawdownBrakeStage: 'NORMAL',
    drawdownBrakeLabelFa: getDrawdownBrakeLabelFa('NORMAL'),
    buySizeMultiplier: 1.0,
    currentNavDrawdownPct: 0,
    explanationFa: 'برای محاسبه دماسنج کلان V30 ابتدا فایل‌های واقعی PRICE و OWN را بارگذاری کنید.',
  };

  if (missing.length > 0 || !ctx || !ctx.goldBenchmarkSymbol) {
    return {
      blocked: true,
      blockReasonFa:
        'حالت سخت‌گیرانه داده واقعی فعال است (ONLY_REAL_UPLOADED_DATA = True)؛ داده‌های مرجع زیر هنوز بارگذاری نشده‌اند.',
      missingSeriesFa: missing,
      asOfDate: ctx?.overlapEndDate || '',
      asOfJDate: ctx?.overlapEndJDate || '—',
      rows: [],
      entrySignals: [],
      exitSignals: [],
      macroRotation: defaultMacro,
    };
  }

  const quoteBySym = new Map<string, TsetmcTickerQuote>();
  for (const q of liveQuotes) quoteBySym.set(q.symbol, q);

  const getMacro = (date: string, jDate: string): MacroBar =>
    ctx.macroByDate.get(date) ?? interpolateRealMacro(date, jDate);

  const benchmarkDatesSet = new Set<string>(ctx.masterDates);
  const goldPeerMeanByDate = buildGoldPeerMeanByDate(ctx);

  const asOfDate = ctx.masterDates[ctx.masterDates.length - 1];
  const asOfJDate = ctx.calendar[ctx.calendar.length - 1]?.jDate || isoDateToJalali(asOfDate);
  const latestMacro = getMacro(asOfDate, asOfJDate);
  const akhzaAnnualDec = latestMacro.akhzaAnnualRate > 0 ? latestMacro.akhzaAnnualRate : 0.35;
  const akhzaAnnualPct = akhzaAnnualDec * 100;
  const akhza40dYieldPct = (akhzaAnnualPct * 40) / 250;

  // Real-time Free-Market USD_FX Annualized Momentum (60D/90D blend — zero lagged CPI!)
  const usdSeries: number[] = new Array(ctx.calendar.length);
  let lastUsd = 25_000;
  for (let k = 0; k < ctx.calendar.length; k++) {
    const m = getMacro(ctx.calendar[k].date, ctx.calendar[k].jDate);
    const freeUsd = m.usdFreeRate && m.usdFreeRate > 0 ? m.usdFreeRate : m.usdFxRate;
    if (freeUsd > 0) lastUsd = freeUsd;
    usdSeries[k] = lastUsd;
  }
  const usdMomDec = computeUsdAnnualizedMomentumDecimal(usdSeries, Math.max(0, usdSeries.length - 1));
  const usdAnnualizedMomentumPct = usdMomDec * 100;
  const spreadAkhzaMinusUsdPct = akhzaAnnualPct - usdAnnualizedMomentumPct;
  const usdTarget = computeAkhzaDynamicUsdTarget(akhzaAnnualDec, usdMomDec, 80);

  // Estimate live portfolio total equity for exact Toman tranche sizing
  const goldSym = ctx.goldBenchmarkSymbol;
  const latestGoldPx = ctx.barsBySymbolDate[goldSym]?.get(asOfDate)?.adjFinal || 4_500;
  const liveHeldTotal = Object.values(vault.positions).reduce((s, p) => {
    const px =
      quoteBySym.get(p.symbol)?.lastPriceToman ||
      ctx.barsBySymbolDate[p.symbol]?.get(asOfDate)?.adjFinal ||
      p.avgCost;
    return s + p.shares * px;
  }, 0);
  const totalEquity = Math.max(
    1_000_000,
    vault.freeCash +
      vault.safeSkimVault +
      vault.goldShieldValue +
      (vault.goldParkValue ?? 0) +
      liveHeldTotal
  );

  // Evaluate live 2-Stage Drawdown Brake state (using supplied Time-Weighted NAV DD or pension-adjusted vault check)
  const inferredDdPct =
    typeof liveNavDrawdownPct === 'number' && Number.isFinite(liveNavDrawdownPct)
      ? Math.min(0, liveNavDrawdownPct)
      : Math.min(
          0,
          ((totalEquity + vault.totalPensionWithdrawn - Math.max(vault.initialCapital, ENGINE_CONFIG.BASE_CAPITAL_TOMAN)) /
            Math.max(1, vault.initialCapital, ENGINE_CONFIG.BASE_CAPITAL_TOMAN)) *
            100
        );
  let drawdownBrakeStage: V30DrawdownBrakeStage = 'NORMAL';
  let buySizeMultiplier = 1.0;
  if (inferredDdPct <= -16) {
    drawdownBrakeStage = 'STAGE_2_PROTECTIVE';
    buySizeMultiplier = 0.0;
  } else if (inferredDdPct <= -12) {
    drawdownBrakeStage = 'STAGE_1_FREEZE';
    buySizeMultiplier = 0.0;
  } else if (inferredDdPct <= -8) {
    drawdownBrakeStage = 'STAGE_1_RECOVERY';
    buySizeMultiplier = 0.5;
  }
  const drawdownBrakeLabelFa = getDrawdownBrakeLabelFa(drawdownBrakeStage);

  // Macro 40D Gold & Equity Momentum
  const prev40Idx = Math.max(0, ctx.masterDates.length - 41);
  const prev40Date = ctx.masterDates[prev40Idx];
  const prev40GoldPx = ctx.barsBySymbolDate[goldSym]?.get(prev40Date)?.adjFinal || latestGoldPx;
  const goldMomentum40dPct = prev40GoldPx > 0 ? (latestGoldPx / prev40GoldPx - 1) * 100 : 0;

  const goldBenchThermoSeries = computeV30SymbolThermometerSeries(
    goldSym,
    ctx.datasets[goldSym] ?? [],
    getMacro,
    benchmarkDatesSet,
    goldPeerMeanByDate
  );
  const goldThermometer = goldBenchThermoSeries.get(asOfDate)?.thermometer ?? 50;

  const currentCalendarIdx = Math.max(0, ctx.calendar.length - 1);
  const eqMomSamples: number[] = [];
  const symbols = Object.keys(ctx.datasets).filter((s) => s !== 'شاخص ترکیبی طلا');
  const rows: V30LiveSignalRow[] = [];

  for (const sym of symbols) {
    const bars = ctx.datasets[sym] ?? [];
    if (bars.length < 15) continue;
    const lastBar = bars[bars.length - 1];
    const cluster = classifyV30Cluster(sym);
    const meta = V30_CLUSTER_META[cluster];
    const spec = resolveAssetSpec(sym);
    const liveQ = quoteBySym.get(sym);

    if (cluster === 'EXPORT_METALS' || cluster === 'PETRO_REFINERY') {
      const b40 = bars[Math.max(0, bars.length - 41)];
      if (b40 && b40.adjFinal > 0) {
        eqMomSamples.push((lastBar.adjFinal / b40.adjFinal - 1) * 100);
      }
    }

    const navOverride =
      liveQ && liveQ.navRial && liveQ.navRial > 0
        ? { date: lastBar.date, navToman: liveQ.navRial / 10 }
        : undefined;
    const series = computeV30SymbolThermometerSeries(
      sym,
      bars,
      getMacro,
      benchmarkDatesSet,
      goldPeerMeanByDate,
      navOverride
    );
    const th = series.get(lastBar.date);
    if (!th) continue;

    const bubblePct =
      liveQ && typeof liveQ.navBubblePct === 'number' && Number.isFinite(liveQ.navBubblePct)
        ? liveQ.navBubblePct
        : th.estimatedBubblePct;
    const bubbleSource: 'LIVE_NAV' | 'INTRINSIC_PROXY' =
      liveQ && typeof liveQ.navBubblePct === 'number' ? 'LIVE_NAV' : 'INTRINSIC_PROXY';

    const latestPriceToman =
      liveQ && liveQ.lastPriceToman > 0 ? liveQ.lastPriceToman : lastBar.adjFinal;
    const heldPos = vault.positions[sym];
    const heldShares = heldPos?.shares ?? 0;
    const heldTranches = heldPos?.tranchesBought ?? 0;
    const heldValueToman = heldShares * latestPriceToman;
    const cooldownDaysRemaining =
      heldPos && typeof heldPos.nextTrancheDueIdx === 'number'
        ? Math.max(0, heldPos.nextTrancheDueIdx - currentCalendarIdx)
        : 0;

    const maxPosToman = totalEquity * meta.maxPositionWeight;
    const isBullishMacro =
      usdMomDec > akhzaAnnualDec * 0.85 || goldMomentum40dPct > akhza40dYieldPct * 0.9 || akhzaAnnualPct < 34;

    // Determine exact Persian command & actionType
    let actionType: V30LiveSignalRow['actionType'] = 'HOLD';
    let recommendedTranche = 0;
    let recommendedToman = 0;
    let commandFa = 'نگهداری و صبر (منطقه خنثی)';
    let rationaleFa = `دماسنج ${th.thermometer.toFixed(1)} در محدوده تعادلی ۳۰ تا ۷۵ است؛ معامله اضافه ممنوع.`;

    if (cluster === 'FIXED_INCOME_HUB') {
      actionType = 'HOLD';
      commandFa = 'اتاق انتظار اخزا (پارک نقدینگی بدون ریسک)';
      rationaleFa = `محل نگهداری سودهای سیوشده و ذخیره پایه ۲۰٪ با بازده مؤثر ~${akhzaAnnualPct.toFixed(1)}٪ سالانه.`;
    } else if (th.majmaStatus === 'PRE_MAJMA_BLACKOUT') {
      if (heldShares > 0) {
        actionType = 'SELL_TRANCHE';
        recommendedTranche = 3;
        recommendedToman = heldValueToman;
        commandFa = 'خروج کامل پیش از مجمع و انتقال به افران';
        rationaleFa = th.majmaReasonFa;
      } else {
        actionType = 'FREEZE';
        commandFa = 'توقف خرید — قفل پیش از مجمع';
        rationaleFa = th.majmaReasonFa;
      }
    } else if (th.majmaStatus === 'POST_MAJMA_LOCK') {
      actionType = 'FREEZE';
      commandFa = 'توقف معامله — قفل ۴ روزه پس از مجمع';
      rationaleFa = th.majmaReasonFa;
    } else if (cluster === 'GOLD_FUNDS') {
      if (bubblePct > 10.0) {
        actionType = 'TRIM_BUBBLE';
        recommendedTranche = 1;
        recommendedToman = Math.round((heldValueToman > 0 ? heldValueToman : totalEquity * 0.35) * 0.3);
        commandFa = `سیو سود اجباری ۳۰٪ (هسته + تاکتیکی) — حباب +${bubblePct.toFixed(1)}٪ > +۱۰٪`;
        rationaleFa = 'حباب صندوق طلا از مرز +۱۰٪ عبور کرده است؛ کاهش ۳۰٪ و انتقال به اتاق اخزا در T+1 الزامی است.';
      } else if (bubblePct > 9.0) {
        actionType = 'TRIM_BUBBLE';
        recommendedTranche = 1;
        recommendedToman = Math.round((heldValueToman > 0 ? heldValueToman : totalEquity * 0.25) * 0.3);
        commandFa = `سیو سود اجباری ۳۰٪ لایه تاکتیکی — حباب +${bubblePct.toFixed(1)}٪ و انتقال به افران`;
        rationaleFa = 'حباب صندوق طلا از سقف بحرانی +۹٪ عبور کرده است؛ لایه تاکتیکی ۳۰٪ کاهش می‌یابد (هسته ۳۵٪ دست‌نخورده).';
      } else if (bubblePct > 7.5) {
        actionType = 'FREEZE';
        commandFa = `توقف خرید به دلیل حباب +${bubblePct.toFixed(1)}٪`;
        rationaleFa = 'حباب بالای +۷.۵٪ است؛ خرید جدید تا تخلیه حباب متوقف می‌ماند.';
      } else if (th.instDumpCooldownActive) {
        actionType = 'FREEZE';
        commandFa = 'مکث ۲ روزه (فروش سنگین حقوقی با حجم Z > 2.5)';
        rationaleFa = `حجم Z=${th.volumeZScore.toFixed(1)} همراه با خالص حقوقی منفی؛ سپر خنک‌سازی فعال است.`;
      } else if (th.eodPumpTrap && th.thermometer < 35) {
        actionType = 'FREEZE';
        commandFa = 'تاخیر به T+2 (فیلتر پامپ پایانی > +۲.۵٪)';
        rationaleFa = 'قیمت معامله پایانی بیش از ۲.۵٪ بالاتر از قیمت پایانی بسته شده است.';
      } else if (th.thermometer < 30 && bubblePct <= 5.0) {
        if (buySizeMultiplier <= 0) {
          actionType = 'FREEZE';
          commandFa = `توقف خرید (${drawdownBrakeLabelFa})`;
          rationaleFa = 'ترمز افت هوشمند فعال است؛ خرید جدید تا بازگشت منحنی سرمایه به حالت بازیابی متوقف می‌ماند.';
        } else {
          const nextT = Math.min(3, heldTranches + 1);
          const frac = nextT === 1 ? 0.35 : nextT === 2 ? 0.35 : 0.3;
          actionType = 'BUY_TRANCHE';
          recommendedTranche = nextT;
          recommendedToman = Math.round(maxPosToman * frac * buySizeMultiplier);
          commandFa = `خرید پله ${nextT} (${Math.round(frac * 100 * buySizeMultiplier)}٪ سهمیه طلا)`;
          rationaleFa = `دماسنج ${th.thermometer.toFixed(1)} در بازه کف + حباب مجاز (${bubblePct.toFixed(1)}٪ ≤ ۵٪)${
            GOLD_ETF_BACKING_STYLE[sym]?.style === 'BULLION' ? ' | اولویت پشتوانه شمش' : ''
          }.`;
        }
      }
    } else if (heldShares > 0 && th.thermometer > 75) {
      const nextSellT = th.thermometer > 85 ? 2 : 1;
      const sellPct = 30;
      actionType = 'SELL_TRANCHE';
      recommendedTranche = nextSellT;
      recommendedToman = Math.round(heldValueToman * (sellPct / 100));
      commandFa = `فروش پله ${nextSellT} (${sellPct}٪ پوزیشن) و انتقال به افران`;
      rationaleFa = `دماسنج ${th.thermometer.toFixed(1)} در بازه سقف (> ۷۵)؛ تخلیه پله‌ای روی نقدشوندگی صف خرید در T+1.`;
    } else if (
      cluster === 'LEVERAGED_ETF' &&
      heldShares > 0 &&
      th.retailBuySharePct > 85 &&
      th.return15dPct > 25
    ) {
      actionType = 'SELL_TRANCHE';
      recommendedTranche = 1;
      recommendedToman = Math.round(heldValueToman * 0.4);
      commandFa = 'خروج زودهنگام پله ۱ اهرمی و انتقال به افران';
      rationaleFa = `سهم خرید حقیقی ${th.retailBuySharePct.toFixed(0)}٪ > ۸۵٪ پس از رالی ۱۵ روزه +${th.return15dPct.toFixed(1)}٪ (اشباع هیجان).`;
    } else if (th.thermometer > 75 && heldShares === 0) {
      actionType = 'FREEZE';
      commandFa = `ممنوعیت ورود (بازه سقف — دماسنج ${th.thermometer.toFixed(1)})`;
      rationaleFa = 'دارایی در ناحیه اشباع سقف قرار دارد؛ منتظر بازگشت به زیر ۳۰ بمانید.';
    } else if (th.thermometer < 30 || (heldShares > 0 && heldTranches < 3 && th.thermometer < 40)) {
      if (buySizeMultiplier <= 0) {
        actionType = 'FREEZE';
        commandFa = `توقف خرید (${drawdownBrakeLabelFa})`;
        rationaleFa = 'ترمز افت ۲ مرحله‌ای فعال است؛ ابتدا حفاظت از سرمایه و سپس ورود پله‌ای نیم‌حجم در فاز بازیابی.';
      } else if (cooldownDaysRemaining > 0 && heldShares > 0) {
        actionType = 'FREEZE';
        commandFa = `دوره انتظار پله بعدی (${cooldownDaysRemaining} روز معاملاتی باقی‌مانده)`;
        rationaleFa = 'طبق قانون فاصله ۳ تا ۵ روز معاملاتی میان پله‌های خرید، هنوز زمان پله بعدی نرسیده است.';
      } else if (th.eodPumpTrap) {
        actionType = 'FREEZE';
        commandFa = 'تاخیر خرید به T+2 (تله پامپ پایانی > +۲.۵٪)';
        rationaleFa = 'آخرین معامله بیش از ۲.۵٪ بالاتر از قیمت پایانی است؛ خرید تا نشست بعدی به تعویق می‌افتد.';
      } else if (cluster === 'PETRO_REFINERY' && th.return5dPct < -1.0) {
        actionType = 'FREEZE';
        commandFa = `انتظار تثبیت ۵ روزه (بازده ۵ روزه ${th.return5dPct.toFixed(1)}٪ < -۱٪)`;
        rationaleFa = 'قانون گروه B (پتروشیمی/پالایش): پیش از تثبیت بازده ۵ روزه وارد ریزش شوک دستوری نمی‌شویم.';
      } else if (cluster === 'LEVERAGED_ETF' && (bubblePct > 2.0 || !isBullishMacro)) {
        actionType = 'FREEZE';
        commandFa =
          bubblePct > 2.0
            ? `توقف خرید اهرمی (حباب +${bubblePct.toFixed(1)}٪ > +۲٪)`
            : 'توقف خرید اهرمی (رژیم کلان صعودی نیست)';
        rationaleFa = 'قانون گروه D: ورود به اهرمی فقط با حباب ≤ +۲٪ در رژیم کلان صعودی/تورمی و با استاپ سخت ۸٪ مجاز است.';
      } else if (
        cluster === 'SAFFRON_ETF' &&
        (getJalaliMonth(asOfJDate) < 8 || getJalaliMonth(asOfJDate) > 11)
      ) {
        actionType = 'FREEZE';
        commandFa = 'خارج از فصل برداشت زعفران (آبان تا بهمن)';
        rationaleFa = 'قانون گروه E: انباشت زعفران در ماه‌های برداشت آبان تا بهمن با سقف وزن ۷٪ انجام می‌شود.';
      } else {
        const nextT = Math.min(3, heldTranches + 1);
        const frac = nextT === 1 ? 0.35 : nextT === 2 ? 0.35 : 0.3;
        actionType = 'BUY_TRANCHE';
        recommendedTranche = nextT;
        recommendedToman = Math.round(maxPosToman * frac * buySizeMultiplier);
        commandFa = `خرید پله ${nextT} (${Math.round(frac * 100 * buySizeMultiplier)}٪ سهمیه)`;
        rationaleFa = th.hasValidOwn
          ? `دماسنج ${th.thermometer.toFixed(1)} در بازه ارزش + قدرت خریدار BPR=${th.bpr.toFixed(2)} + خالص ۵ روزه ${(th.smartMoney5dNetRatio * 100).toFixed(1)}٪.`
          : `دماسنج ${th.thermometer.toFixed(1)} (وزن‌دهی خودکار ۶۵٪ ارزشی / ۳۵٪ کشیدگی بدون فایل OWN).`;
      }
    }

    const zoneBadgeFa =
      th.zone === 'BOTTOM_BUY'
        ? 'بازه کف / خرید پله‌ای'
        : th.zone === 'TOP_SELL'
        ? 'بازه سقف / فروش پله‌ای'
        : 'منطقه خنثی / نگهداری';

    rows.push({
      symbol: sym,
      nameFa: spec?.nameFa ?? sym,
      cluster,
      clusterLabelFa: meta.shortLabelFa,
      category: spec?.category ?? 'SECTOR_ETF',
      latestDate: lastBar.date,
      latestJDate: lastBar.jDate || isoDateToJalali(lastBar.date),
      latestPriceToman,
      thermometer: th.thermometer,
      zone: th.zone,
      zoneBadgeFa,
      hasValidOwn: th.hasValidOwn,
      bpr: th.bpr,
      smartMoney5dPct: Number((th.smartMoney5dNetRatio * 100).toFixed(1)),
      volumeZScore: th.volumeZScore,
      bubblePct: Number(bubblePct.toFixed(2)),
      bubbleSource,
      eodPumpTrap: th.eodPumpTrap,
      cooldownDaysRemaining,
      buySizeMultiplier,
      majmaStatus: th.majmaStatus,
      majmaLabelFa:
        th.majmaStatus === 'CLEAR'
          ? 'مجاز'
          : th.majmaStatus === 'PRE_MAJMA_BLACKOUT'
          ? 'قفل پیش از مجمع'
          : 'قفل پس از مجمع',
      heldShares,
      heldTranches,
      heldValueToman,
      actionType,
      recommendedTranche,
      recommendedToman,
      commandFa,
      rationaleFa,
    });
  }

  // Sort: Actionable sells/trims first, then actionable buys, then lowest thermometer
  rows.sort((a, b) => {
    const prio = (x: V30LiveSignalRow) =>
      x.actionType === 'SELL_TRANCHE' || x.actionType === 'TRIM_BUBBLE'
        ? 0
        : x.actionType === 'BUY_TRANCHE'
        ? 1
        : x.cluster === 'FIXED_INCOME_HUB'
        ? 3
        : 2;
    const d = prio(a) - prio(b);
    return d !== 0 ? d : a.thermometer - b.thermometer;
  });

  const equityMomentum40dPct =
    eqMomSamples.length > 0 ? eqMomSamples.reduce((a, b) => a + b, 0) / eqMomSamples.length : 0;

  // Macro rotation recommendation driven strictly by real-time observable USD_FX Momentum vs Akhza Yield (zero lagged CPI!)
  const coreGoldAnchorPct = 35;
  let macroRegime: V30MacroRotationSnapshot['macroRegime'] = 'BALANCED_ROTATION';
  let macroRegimeLabelFa = 'چرخش متعادل (هسته ۳۵٪ طلا + لایه تاکتیکی + اتاق اخزا)';
  let recommendedGoldPct = Math.round(clamp(usdTarget.targetGrowthPct, 35, 75));
  let recommendedSectorPct = 20;
  let recommendedAkhzaPct = Math.max(20, 100 - recommendedGoldPct - recommendedSectorPct);
  recommendedGoldPct = 100 - recommendedAkhzaPct - recommendedSectorPct;
  let explanationFa = `مومنتوم سالانه‌شده دلار آزاد (${usdAnnualizedMomentumPct.toFixed(1)}٪) در تعادل با نرخ اخزا (${akhzaAnnualPct.toFixed(1)}٪) قرار دارد؛ هسته ۳۵٪ طلا حفظ و نقدینگی پایه ۲۰٪ در اتاق اخزا فعال است.`;

  if (
    (usdAnnualizedMomentumPct > akhzaAnnualPct + 5 || goldMomentum40dPct > akhza40dYieldPct * 1.25) &&
    goldThermometer <= 72
  ) {
    macroRegime = 'BULLISH_INFLATIONARY';
    macroRegimeLabelFa = 'رژیم صعودی / تورمی (غلبه مومنتوم دلار و طلا بر اخزا)';
    recommendedGoldPct = equityMomentum40dPct > goldMomentum40dPct ? 50 : 60;
    recommendedSectorPct = equityMomentum40dPct > akhza40dYieldPct ? 25 : 20;
    recommendedAkhzaPct = 100 - recommendedGoldPct - recommendedSectorPct;
    explanationFa = `مومنتوم لحظه‌ای دلار آزاد (${usdAnnualizedMomentumPct.toFixed(1)}٪ سالانه) از نرخ اخزا (${akhzaAnnualPct.toFixed(1)}٪) پیشی گرفته و دماسنج طلا (${goldThermometer.toFixed(1)}) در سقف حبابی نیست؛ لایه تاکتیکی طلا و صادراتی‌ها فعال است.`;
  } else if (
    spreadAkhzaMinusUsdPct > 10 ||
    goldThermometer > 78 ||
    drawdownBrakeStage === 'STAGE_1_FREEZE' ||
    drawdownBrakeStage === 'STAGE_2_PROTECTIVE'
  ) {
    macroRegime = 'DEFENSIVE_AKHZA';
    macroRegimeLabelFa = 'رژیم تدافعی (تقویت اتاق انتظار اخزا + حفظ هسته ۳۵٪ طلا)';
    recommendedGoldPct = goldThermometer > 78 ? 35 : 42;
    recommendedSectorPct = drawdownBrakeStage === 'NORMAL' ? 13 : 8;
    recommendedAkhzaPct = 100 - recommendedGoldPct - recommendedSectorPct;
    explanationFa =
      goldThermometer > 78
        ? `دماسنج طلا (${goldThermometer.toFixed(1)}) در بازه سقف قرار دارد؛ هسته ۳۵٪ طلا حفظ و سودهای لایه تاکتیکی در اتاق انتظار اخزا (~${akhzaAnnualPct.toFixed(1)}٪) پارک می‌شوند.`
        : `نرخ اخزا (${akhzaAnnualPct.toFixed(1)}٪) به میزان +${spreadAkhzaMinusUsdPct.toFixed(1)}٪ بالاتر از مومنتوم دلار آزاد (${usdAnnualizedMomentumPct.toFixed(1)}٪) است؛ نقدینگی تا شکل‌گیری بازه کف زیر ۳۰ در اخزا سود می‌سازد.`;
  }

  const tacticalGoldLayerPct = Math.max(0, recommendedGoldPct - coreGoldAnchorPct);

  const entrySignals = rows.filter(
    (r) =>
      r.actionType === 'BUY_TRANCHE' &&
      r.thermometer < 30 &&
      r.majmaStatus === 'CLEAR'
  );
  const exitSignals = rows.filter(
    (r) =>
      r.actionType === 'SELL_TRANCHE' ||
      r.actionType === 'TRIM_BUBBLE' ||
      (r.heldShares > 0 && (r.thermometer > 75 || r.majmaStatus === 'PRE_MAJMA_BLACKOUT'))
  );

  return {
    blocked: false,
    missingSeriesFa: [],
    asOfDate,
    asOfJDate,
    rows,
    entrySignals,
    exitSignals,
    macroRotation: {
      asOfJDate,
      goldMomentum40dPct: Number(goldMomentum40dPct.toFixed(1)),
      equityMomentum40dPct: Number(equityMomentum40dPct.toFixed(1)),
      usdAnnualizedMomentumPct: Number(usdAnnualizedMomentumPct.toFixed(1)),
      akhzaAnnualPct: Number(akhzaAnnualPct.toFixed(1)),
      akhza40dYieldPct: Number(akhza40dYieldPct.toFixed(1)),
      spreadAkhzaMinusUsdPct: Number(spreadAkhzaMinusUsdPct.toFixed(1)),
      goldThermometer: Number(goldThermometer.toFixed(1)),
      macroRegime,
      macroRegimeLabelFa,
      recommendedGoldPct,
      coreGoldAnchorPct,
      tacticalGoldLayerPct,
      recommendedAkhzaPct,
      recommendedSectorPct,
      drawdownBrakeStage,
      drawdownBrakeLabelFa,
      buySizeMultiplier,
      currentNavDrawdownPct: Number(inferredDdPct.toFixed(1)),
      explanationFa,
    },
  };
}

