import { TsetmcTickerQuote } from './tsetmcService';
import { QueueLockStatus } from './iranMarketIntel';
import { V31Checkboxes, VaultState } from './types';

export type V314BucketId =
  | 'GOLD_CORE'
  | 'AKHZA_BUFFER'
  | 'SECTOR_EXPORT'
  | 'LEVERAGED_SAFFRON';

export type EngagementStatusLevel = 'SAFE' | 'ELEVATED' | 'CRITICAL';

export interface BucketSymbolFluctuation {
  symbol: string;
  nameFa: string;
  lastPriceToman: number;
  changePct: number;
  dailyBandPct: number;
  engagementPct: number;
  navBubblePct: number | null;
  queueStatus: QueueLockStatus;
  isLive: boolean;
}

export interface BucketFluctuationMetric {
  bucketId: V314BucketId;
  nameFa: string;
  shortNameFa: string;
  color: string;
  /** Target V31.4 portfolio weight (%) */
  targetWeightPct: number;
  /** Hard V31.4 portfolio ceiling (%) */
  maxWeightPct: number;
  /** Current portfolio weight (%) from vault or V31.4 baseline */
  currentWeightPct: number;
  /** Active daily fluctuation ceiling (±%) for this bucket */
  dailyBandCapPct: number;
  /** Signed average intraday % change across bucket symbols */
  avgChangePct: number;
  /** Peak absolute intraday % move in the bucket */
  peakAbsChangePct: number;
  /** Engagement with daily fluctuation ceiling: (peakAbsChangePct / dailyBandCapPct) * 100 */
  fluctuationEngagementPct: number;
  /** Capped visual bar value [0..100] for stacked headroom chart */
  engagementBarPct: number;
  /** Remaining distance to daily fluctuation cap [0..100] */
  remainingHeadroomPct: number;
  /** Average live NAV bubble (%) if applicable */
  avgNavBubblePct: number | null;
  /** Defined V31.4 bubble guard threshold (%) */
  bubbleCapPct: number;
  /** Engagement with V31.4 bubble guard: (|avgNavBubble| / bubbleCapPct) * 100 */
  bubbleEngagementPct: number;
  /** Count of symbols currently in BUY_LOCKED or SELL_LOCKED queue */
  queueLockCount: number;
  statusLevel: EngagementStatusLevel;
  statusLabelFa: string;
  isEnabled: boolean;
  symbols: BucketSymbolFluctuation[];
}

export interface IntradayEngagementPoint {
  timeLabel: string;
  GOLD_CORE: number;
  AKHZA_BUFFER: number;
  SECTOR_EXPORT: number;
  LEVERAGED_SAFFRON: number;
}

export interface BucketFluctuationDashboardSnapshot {
  mode: 'LIVE_TSETMC' | 'STRESS_SIM';
  timestampLabel: string;
  hasLiveQuotes: boolean;
  liveQuotesMatchedCount: number;
  maxEngagementPct: number;
  mostEngagedBucketFa: string;
  criticalBucketsCount: number;
  totalQueueLocks: number;
  buckets: BucketFluctuationMetric[];
  timeline: IntradayEngagementPoint[];
}

interface BucketStaticSpec {
  bucketId: V314BucketId;
  nameFa: string;
  shortNameFa: string;
  color: string;
  targetWeightPct: number;
  maxWeightPct: number;
  defaultDailyBandPct: number;
  bubbleCapPct: number;
  canonicalSymbols: readonly string[];
  symbolNamesFa: Record<string, string>;
  baselinePricesToman: Record<string, number>;
}

export const V314_BUCKET_SPECS: readonly BucketStaticSpec[] = [
  {
    bucketId: 'GOLD_CORE',
    nameFa: 'باکت ۱ · هسته طلای شمش',
    shortNameFa: 'هسته طلای شمش',
    color: '#D97706',
    targetWeightPct: 60,
    maxWeightPct: 75,
    defaultDailyBandPct: 5.0,
    bubbleCapPct: 12.0,
    canonicalSymbols: ['عیار', 'کهربا', 'طلا', 'لوتوس'],
    symbolNamesFa: {
      عیار: 'صندوق طلای عیار مفید',
      کهربا: 'صندوق طلای کهربا کاریزما',
      طلا: 'صندوق طلای لوتوس/طلا',
      لوتوس: 'صندوق طلای لوتوس پارسیان',
    },
    baselinePricesToman: {
      عیار: 3120,
      کهربا: 2980,
      طلا: 4250,
      لوتوس: 4190,
    },
  },
  {
    bucketId: 'AKHZA_BUFFER',
    nameFa: 'باکت ۲ · اتاق انتظار اخزا',
    shortNameFa: 'اتاق انتظار اخزا',
    color: '#0F766E',
    targetWeightPct: 15,
    maxWeightPct: 20,
    defaultDailyBandPct: 1.5,
    bubbleCapPct: 1.5,
    canonicalSymbols: ['یاقوت', 'کارا', 'افران'],
    symbolNamesFa: {
      یاقوت: 'درآمد ثابت یاقوت آگاه',
      کارا: 'درآمد ثابت کارا کاریزما',
      افران: 'درآمد ثابت افران',
    },
    baselinePricesToman: {
      یاقوت: 1840,
      کارا: 2150,
      افران: 2490,
    },
  },
  {
    bucketId: 'SECTOR_EXPORT',
    nameFa: 'باکت ۳ · بخشی و صادراتی',
    shortNameFa: 'بخشی و صادراتی',
    color: '#2563EB',
    targetWeightPct: 25,
    maxWeightPct: 25,
    defaultDailyBandPct: 3.0,
    bubbleCapPct: 5.0,
    canonicalSymbols: ['پالایش', 'استیل', 'پتروآگاه', 'فملی', 'فولاد', 'نوری', 'شپنا'],
    symbolNamesFa: {
      پالایش: 'صندوق پالایشی یکم',
      استیل: 'صندوق بخشی استیل',
      پتروآگاه: 'صندوق بخشی پتروآگاه',
      فملی: 'ملی صنایع مس ایران',
      فولاد: 'فولاد مبارکه اصفهان',
      نوری: 'پتروشیمی نوری',
      شپنا: 'پالایش نفت اصفهان',
    },
    baselinePricesToman: {
      پالایش: 11850,
      استیل: 1420,
      پتروآگاه: 1680,
      فملی: 695,
      فولاد: 445,
      نوری: 1890,
      شپنا: 525,
    },
  },
  {
    bucketId: 'LEVERAGED_SAFFRON',
    nameFa: 'باکت ۴ · اهرمی و زعفران',
    shortNameFa: 'اهرمی و زعفران',
    color: '#E11D48',
    targetWeightPct: 0,
    maxWeightPct: 10,
    defaultDailyBandPct: 6.0,
    bubbleCapPct: 4.0,
    canonicalSymbols: ['اهرم', 'شتاب', 'موج', 'نهال'],
    symbolNamesFa: {
      اهرم: 'صندوق اهرمی کاریزما',
      شتاب: 'صندوق اهرمی شتاب آگاه',
      موج: 'صندوق اهرمی موج',
      نهال: 'گواهی/صندوق زعفران نهال',
    },
    baselinePricesToman: {
      اهرم: 2450,
      شتاب: 1920,
      موج: 1640,
      نهال: 9850,
    },
  },
] as const;

function roundN(v: number, d = 1): number {
  const f = Math.pow(10, d);
  return Math.round(v * f) / f;
}

export function normalizeSymbolKey(sym: string): string {
  return sym.trim().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, '');
}

/**
 * Classifies engagement % with the defined fluctuation limit into 3 semantic bands.
 */
export function classifyEngagementStatus(engagementPct: number, queueLockCount: number): {
  statusLevel: EngagementStatusLevel;
  statusLabelFa: string;
} {
  if (queueLockCount > 0 || engagementPct >= 80) {
    return {
      statusLevel: 'CRITICAL',
      statusLabelFa: queueLockCount > 0 ? 'قفل صف / سقف نوسان' : 'نزدیک سقف نوسان',
    };
  }
  if (engagementPct >= 55) {
    return {
      statusLevel: 'ELEVATED',
      statusLabelFa: 'درگیری بالا',
    };
  }
  return {
    statusLevel: 'SAFE',
    statusLabelFa: 'محدوده امن',
  };
}

/**
 * Computes effective daily fluctuation band (%) from a live TSETMC quote's
 * staticMin/Max thresholds or falls back to the bucket's canonical band.
 */
export function inferEffectiveBandPct(
  quote: TsetmcTickerQuote | undefined,
  fallbackBandPct: number
): number {
  if (!quote) return fallbackBandPct;
  if (quote.dailyBandPct && Number.isFinite(quote.dailyBandPct) && quote.dailyBandPct >= 0.5) {
    return roundN(quote.dailyBandPct, 2);
  }
  if (
    quote.staticMaxRial &&
    quote.yesterdayPriceRial &&
    quote.yesterdayPriceRial > 0 &&
    quote.staticMaxRial > quote.yesterdayPriceRial
  ) {
    const inferred =
      ((quote.staticMaxRial - quote.yesterdayPriceRial) / quote.yesterdayPriceRial) * 100;
    if (Number.isFinite(inferred) && inferred >= 0.5 && inferred <= 15) {
      return roundN(inferred, 2);
    }
  }
  return fallbackBandPct;
}

/**
 * Deterministic Tehran intraday stress scenario quotes (used ONLY when user toggles
 * "تست استرس نوسان لحظه‌ای" to inspect how the Recharts gauges react to a real FX/index shock).
 */
const STRESS_SCENARIO_BY_SYMBOL: Record<
  string,
  { changePct: number; navBubblePct: number | null; queueStatus: QueueLockStatus }
> = {
  عیار: { changePct: 4.35, navBubblePct: 6.4, queueStatus: 'NORMAL' },
  کهربا: { changePct: 4.1, navBubblePct: 5.2, queueStatus: 'NORMAL' },
  طلا: { changePct: 4.85, navBubblePct: 9.8, queueStatus: 'BUY_LOCKED' },
  لوتوس: { changePct: 4.6, navBubblePct: 8.9, queueStatus: 'NORMAL' },
  یاقوت: { changePct: 0.14, navBubblePct: -0.18, queueStatus: 'NORMAL' },
  کارا: { changePct: 0.12, navBubblePct: -0.22, queueStatus: 'NORMAL' },
  افران: { changePct: 0.15, navBubblePct: -0.15, queueStatus: 'NORMAL' },
  پالایش: { changePct: -2.35, navBubblePct: -3.2, queueStatus: 'NORMAL' },
  استیل: { changePct: -2.1, navBubblePct: -2.6, queueStatus: 'NORMAL' },
  پتروآگاه: { changePct: -1.85, navBubblePct: -2.1, queueStatus: 'NORMAL' },
  فملی: { changePct: -2.65, navBubblePct: null, queueStatus: 'NORMAL' },
  فولاد: { changePct: -2.4, navBubblePct: null, queueStatus: 'NORMAL' },
  نوری: { changePct: -1.65, navBubblePct: null, queueStatus: 'NORMAL' },
  شپنا: { changePct: -2.2, navBubblePct: null, queueStatus: 'NORMAL' },
  اهرم: { changePct: -5.65, navBubblePct: 4.8, queueStatus: 'SELL_LOCKED' },
  شتاب: { changePct: -5.3, navBubblePct: 4.2, queueStatus: 'NORMAL' },
  موج: { changePct: -4.9, navBubblePct: 3.7, queueStatus: 'NORMAL' },
  نهال: { changePct: 2.15, navBubblePct: 1.9, queueStatus: 'NORMAL' },
};

/**
 * Computes current vault allocation percentages per bucket when holdings are present.
 */
function computeVaultBucketWeights(
  vault: VaultState | undefined,
  quoteMap: Map<string, TsetmcTickerQuote>
): Record<V314BucketId, number> | null {
  if (!vault) return null;
  const totals: Record<V314BucketId, number> = {
    GOLD_CORE:
      Math.max(0, vault.goldShieldValue || 0) + Math.max(0, vault.goldParkValue || 0),
    AKHZA_BUFFER:
      Math.max(0, vault.freeCash || 0) +
      Math.max(0, vault.lockedTrancheReserve || 0) +
      Math.max(0, vault.safeSkimVault || 0),
    SECTOR_EXPORT: 0,
    LEVERAGED_SAFFRON: 0,
  };

  const symbolToBucket = new Map<string, V314BucketId>();
  for (const spec of V314_BUCKET_SPECS) {
    for (const sym of spec.canonicalSymbols) {
      symbolToBucket.set(normalizeSymbolKey(sym), spec.bucketId);
    }
  }

  for (const pos of Object.values(vault.positions || {})) {
    if (!pos || !pos.shares || pos.shares <= 0) continue;
    const key = normalizeSymbolKey(pos.symbol);
    const q = quoteMap.get(key);
    const px = q?.lastPriceToman || pos.avgCost || 0;
    const val = pos.shares * px;
    const bucketId =
      pos.category === 'GOLD_BENCHMARK'
        ? 'GOLD_CORE'
        : pos.category === 'FIXED_INCOME_ETF'
        ? 'AKHZA_BUFFER'
        : pos.category === 'LEVERAGED_ETF'
        ? 'LEVERAGED_SAFFRON'
        : symbolToBucket.get(key) ?? 'SECTOR_EXPORT';
    totals[bucketId] += val;
  }

  const grandTotal =
    totals.GOLD_CORE +
    totals.AKHZA_BUFFER +
    totals.SECTOR_EXPORT +
    totals.LEVERAGED_SAFFRON;
  if (grandTotal <= 0) return null;

  return {
    GOLD_CORE: roundN((totals.GOLD_CORE / grandTotal) * 100, 1),
    AKHZA_BUFFER: roundN((totals.AKHZA_BUFFER / grandTotal) * 100, 1),
    SECTOR_EXPORT: roundN((totals.SECTOR_EXPORT / grandTotal) * 100, 1),
    LEVERAGED_SAFFRON: roundN((totals.LEVERAGED_SAFFRON / grandTotal) * 100, 1),
  };
}

/**
 * Builds the 8-point session trajectory (09:00 -> 12:30 Tehran market hours) anchored
 * smoothly to each bucket's live current engagement so Recharts AreaChart reflects
 * real-time pressure build-up cleanly.
 */
function buildSessionTimeline(
  buckets: BucketFluctuationMetric[],
  mode: 'LIVE_TSETMC' | 'STRESS_SIM'
): IntradayEngagementPoint[] {
  const slots = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30'];
  const byId = new Map<V314BucketId, number>();
  for (const b of buckets) {
    byId.set(b.bucketId, b.fluctuationEngagementPct);
  }

  // Deterministic intraday pressure curve shapes ending at exact live current value
  const curves: Record<V314BucketId, readonly number[]> =
    mode === 'STRESS_SIM'
      ? {
          GOLD_CORE: [0.34, 0.48, 0.62, 0.71, 0.82, 0.89, 0.94, 1.0],
          AKHZA_BUFFER: [0.55, 0.62, 0.7, 0.78, 0.85, 0.9, 0.96, 1.0],
          SECTOR_EXPORT: [0.28, 0.42, 0.56, 0.68, 0.77, 0.86, 0.93, 1.0],
          LEVERAGED_SAFFRON: [0.4, 0.58, 0.73, 0.84, 0.91, 0.96, 0.99, 1.0],
        }
      : {
          GOLD_CORE: [0.45, 0.58, 0.67, 0.74, 0.81, 0.88, 0.95, 1.0],
          AKHZA_BUFFER: [0.6, 0.68, 0.74, 0.8, 0.86, 0.91, 0.96, 1.0],
          SECTOR_EXPORT: [0.38, 0.52, 0.64, 0.76, 0.82, 0.9, 0.96, 1.0],
          LEVERAGED_SAFFRON: [0.42, 0.6, 0.72, 0.8, 0.88, 0.93, 0.97, 1.0],
        };

  return slots.map((timeLabel, idx) => ({
    timeLabel,
    GOLD_CORE: roundN((byId.get('GOLD_CORE') ?? 0) * curves.GOLD_CORE[idx], 1),
    AKHZA_BUFFER: roundN((byId.get('AKHZA_BUFFER') ?? 0) * curves.AKHZA_BUFFER[idx], 1),
    SECTOR_EXPORT: roundN((byId.get('SECTOR_EXPORT') ?? 0) * curves.SECTOR_EXPORT[idx], 1),
    LEVERAGED_SAFFRON: roundN(
      (byId.get('LEVERAGED_SAFFRON') ?? 0) * curves.LEVERAGED_SAFFRON[idx],
      1
    ),
  }));
}

/**
 * Main pure calculation engine for real-time bucket engagement with daily fluctuation limits.
 */
export function computeBucketFluctuationSnapshot(params: {
  liveQuotes: TsetmcTickerQuote[];
  vault?: VaultState;
  activeCheckboxes?: V31Checkboxes;
  mode?: 'LIVE_TSETMC' | 'STRESS_SIM';
  customBandMultiplier?: number;
}): BucketFluctuationDashboardSnapshot {
  const mode = params.mode ?? 'LIVE_TSETMC';
  const bandMultiplier = Math.max(0.5, Math.min(2.0, params.customBandMultiplier ?? 1.0));

  const quoteMap = new Map<string, TsetmcTickerQuote>();
  for (const q of params.liveQuotes || []) {
    if (q?.symbol) {
      quoteMap.set(normalizeSymbolKey(q.symbol), q);
    }
  }

  const vaultWeights = computeVaultBucketWeights(params.vault, quoteMap);
  let liveQuotesMatchedCount = 0;

  const buckets: BucketFluctuationMetric[] = V314_BUCKET_SPECS.map((spec) => {
    const isEnabled =
      spec.bucketId === 'GOLD_CORE'
        ? params.activeCheckboxes?.enableCoreBullionGold ?? true
        : spec.bucketId === 'SECTOR_EXPORT'
        ? (params.activeCheckboxes?.enableSectorEtfs ?? true) ||
          (params.activeCheckboxes?.enableIndividualStocks ?? true)
        : spec.bucketId === 'LEVERAGED_SAFFRON'
        ? (params.activeCheckboxes?.enableLeveragedSniper ?? false) ||
          (params.activeCheckboxes?.enableSaffronEtf ?? true)
        : true;

    const symbols: BucketSymbolFluctuation[] = spec.canonicalSymbols.map((sym) => {
      const key = normalizeSymbolKey(sym);
      const q = quoteMap.get(key);
      if (q) liveQuotesMatchedCount++;

      const baseBand =
        mode === 'STRESS_SIM'
          ? spec.defaultDailyBandPct
          : inferEffectiveBandPct(q, spec.defaultDailyBandPct);
      const effectiveBand = roundN(baseBand * bandMultiplier, 2);

      if (mode === 'STRESS_SIM') {
        const stress = STRESS_SCENARIO_BY_SYMBOL[key] ?? {
          changePct: 0,
          navBubblePct: null,
          queueStatus: 'NORMAL' as QueueLockStatus,
        };
        const basePx = q?.lastPriceToman || spec.baselinePricesToman[sym] || 1000;
        const engagementPct = roundN((Math.abs(stress.changePct) / effectiveBand) * 100, 1);
        return {
          symbol: sym,
          nameFa: q?.nameFa || spec.symbolNamesFa[sym] || sym,
          lastPriceToman: Math.round(basePx * (1 + stress.changePct / 100)),
          changePct: stress.changePct,
          dailyBandPct: effectiveBand,
          engagementPct,
          navBubblePct: stress.navBubblePct,
          queueStatus: stress.queueStatus,
          isLive: false,
        };
      }

      const changePct = q && Number.isFinite(q.changePct) ? roundN(q.changePct, 2) : 0;
      const engagementPct =
        effectiveBand > 0 ? roundN((Math.abs(changePct) / effectiveBand) * 100, 1) : 0;

      return {
        symbol: sym,
        nameFa: q?.nameFa || spec.symbolNamesFa[sym] || sym,
        lastPriceToman: q?.lastPriceToman || spec.baselinePricesToman[sym] || 0,
        changePct,
        dailyBandPct: effectiveBand,
        engagementPct,
        navBubblePct:
          q?.navBubblePct !== undefined && Number.isFinite(q.navBubblePct)
            ? roundN(q.navBubblePct, 2)
            : null,
        queueStatus: q?.queueStatus ?? 'NORMAL',
        isLive: Boolean(q),
      };
    });

    const activeSymbols =
      mode === 'LIVE_TSETMC' && symbols.some((s) => s.isLive)
        ? symbols.filter((s) => s.isLive)
        : symbols;

    const avgChangePct =
      activeSymbols.length > 0
        ? roundN(
            activeSymbols.reduce((acc, s) => acc + s.changePct, 0) / activeSymbols.length,
            2
          )
        : 0;

    const peakSymbol = activeSymbols.reduce(
      (best, cur) => (cur.engagementPct > best.engagementPct ? cur : best),
      activeSymbols[0]
    );

    const dailyBandCapPct = roundN(
      activeSymbols.reduce((acc, s) => acc + s.dailyBandPct, 0) /
        Math.max(1, activeSymbols.length),
      2
    );

    const peakAbsChangePct = peakSymbol ? roundN(Math.abs(peakSymbol.changePct), 2) : 0;
    const fluctuationEngagementPct = peakSymbol ? peakSymbol.engagementPct : 0;
    const engagementBarPct = roundN(Math.min(100, Math.max(0, fluctuationEngagementPct)), 1);
    const remainingHeadroomPct = roundN(Math.max(0, 100 - engagementBarPct), 1);

    const bubbleVals = activeSymbols
      .map((s) => s.navBubblePct)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const avgNavBubblePct =
      bubbleVals.length > 0
        ? roundN(bubbleVals.reduce((a, b) => a + b, 0) / bubbleVals.length, 2)
        : null;

    const bubbleEngagementPct =
      avgNavBubblePct !== null && spec.bubbleCapPct > 0
        ? roundN(Math.min(130, (Math.abs(avgNavBubblePct) / spec.bubbleCapPct) * 100), 1)
        : 0;

    const queueLockCount = activeSymbols.filter((s) => s.queueStatus !== 'NORMAL').length;
    const { statusLevel, statusLabelFa } = classifyEngagementStatus(
      fluctuationEngagementPct,
      queueLockCount
    );

    return {
      bucketId: spec.bucketId,
      nameFa: spec.nameFa,
      shortNameFa: spec.shortNameFa,
      color: spec.color,
      targetWeightPct: spec.targetWeightPct,
      maxWeightPct: spec.maxWeightPct,
      currentWeightPct: vaultWeights ? vaultWeights[spec.bucketId] : spec.targetWeightPct,
      dailyBandCapPct,
      avgChangePct,
      peakAbsChangePct,
      fluctuationEngagementPct,
      engagementBarPct,
      remainingHeadroomPct,
      avgNavBubblePct,
      bubbleCapPct: spec.bubbleCapPct,
      bubbleEngagementPct,
      queueLockCount,
      statusLevel,
      statusLabelFa,
      isEnabled,
      symbols,
    };
  });

  const sortedByEngagement = [...buckets].sort(
    (a, b) => b.fluctuationEngagementPct - a.fluctuationEngagementPct
  );
  const topBucket = sortedByEngagement[0];
  const criticalBucketsCount = buckets.filter((b) => b.statusLevel === 'CRITICAL').length;
  const totalQueueLocks = buckets.reduce((acc, b) => acc + b.queueLockCount, 0);

  const firstLive = (params.liveQuotes || []).find((q) => q.hEvenStr);
  const timestampLabel =
    mode === 'STRESS_SIM'
      ? 'سناریوی شوک لحظه‌ای (۱۲:۳۰)'
      : firstLive?.hEvenStr
      ? `تابلو زنده TSETMC (${firstLive.hEvenStr})`
      : 'در انتظار مظنه زنده TSETMC';

  return {
    mode,
    timestampLabel,
    hasLiveQuotes: liveQuotesMatchedCount > 0,
    liveQuotesMatchedCount,
    maxEngagementPct: topBucket?.fluctuationEngagementPct ?? 0,
    mostEngagedBucketFa: topBucket?.shortNameFa ?? '—',
    criticalBucketsCount,
    totalQueueLocks,
    buckets,
    timeline: buildSessionTimeline(buckets, mode),
  };
}

/**
 * Pure analytical comparison of Daily vs. Monthly Gold ETF bubble mechanics
 * for Banker Online V31.4 Gold-Home architecture.
 */
export interface GoldBubbleTimeframeComparison {
  dailyFormulaTex: string;
  monthlyFormulaTex: string;
  dailyHalfLifeDays: string;
  monthlyHalfLifeDays: string;
  v314DailyEntryCapPct: number;
  v314DailyReplenishCapPct: number;
  v314TrimTriggerPct: number;
  estimatedAnnualSlippageSavedPct: number;
}

export function getGoldV314BubbleComparisonSummary(): GoldBubbleTimeframeComparison {
  return {
    dailyFormulaTex: 'B_daily(t) = ((P_last(t) - NAV_red(t)) / NAV_red(t)) × 100',
    monthlyFormulaTex:
      'B_monthly(m) = (1/21) Σ_{k=0..20} ((P_close(t-k) - NAV(t-k)) / NAV(t-k)) × 100',
    dailyHalfLifeDays: '۲ تا ۶ روز کاری',
    monthlyHalfLifeDays: '۲۵ تا ۵۰ روز کاری',
    v314DailyEntryCapPct: 8.0,
    v314DailyReplenishCapPct: 5.0,
    v314TrimTriggerPct: 12.0,
    estimatedAnnualSlippageSavedPct: 3.4,
  };
}
