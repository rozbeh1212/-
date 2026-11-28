import { PrecomputedMarket } from './backtestEngine';
import { normalizePersianText } from './csvParser';
import {
  parseNumericInput,
  validateNavVsMarketPrice,
} from './orderValidation';
import { tomanToRial } from './persianFormat';
import { ENGINE_CONFIG, LEVERAGED_ETF_SYMBOLS, REGISTRY_MAP } from './registry';

export const LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT = 15;
export const LEVERAGED_SPARKLINE_DAYS = 30;

export interface LeveragedSparkPoint {
  idx: number;
  date: string;
  jDate: string;
  priceToman: number;
  pctFromBase: number;
}

export type LeveragedNavBubbleStatus =
  | 'EMPTY'
  | 'INVALID_NAV'
  | 'MISSING_MARKET_PRICE'
  | 'BUBBLE_OVER_15'
  | 'POSITIVE_BELOW_15'
  | 'DISCOUNT';

export interface LeveragedNavEvaluation {
  hasNav: boolean;
  isInvalidNav: boolean;
  navRial: number;
  livePriceRial: number;
  deviationPct: number;
  premiumRial: number;
  isPositiveBubbleOver15: boolean;
  status: LeveragedNavBubbleStatus;
  unitMismatchWarning: string | null;
  message: string;
}

export interface LeveragedEtfRow {
  symbol: string;
  nameFa: string;
  hasData: boolean;
  barsCount: number;
  latestDate: string;
  latestJDate: string;
  latestPriceToman: number;
  latestPriceRial: number;
  sparklinePoints: LeveragedSparkPoint[];
  return30dPct: number | null;
  volatility30dPct: number | null;
  positiveDaysPct30d: number | null;
  reboundStabilityLabelFa: string;
  reboundStabilityTone: 'teal' | 'amber' | 'rose' | 'neutral';
  drawdownFromPeakPct: number | null;
  isDrawdownEligible: boolean;
  goldPct: number | null;
  vwma20: number | null;
  vwma20DeviationPct: number | null;
  iofi: number | null;
  navInputRaw: string;
  navStatus: LeveragedNavEvaluation;
}

export interface LeveragedPanelData {
  thresholdPct: number;
  rows: LeveragedEtfRow[];
  flaggedBubbleRows: LeveragedEtfRow[];
  loadedCount: number;
  eligibleDrawdownCount: number;
  navCheckedCount: number;
  latestBreadthGoldPct: number | null;
  breadthGateOpen: boolean;
  latestJDate: string;
}

/**
 * Evaluates Price-to-NAV percentage deviation for leveraged ETFs.
 * Live market price is converted from internal Tomans -> Rials once via tomanToRial()
 * and compared against the brokerage-standard Rial NAV input.
 */
export function evaluateLeveragedNavDeviation(
  livePriceToman: number,
  navInputRial: string | number,
  thresholdPct = LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT,
  livePriceRialOverride?: number | null
): LeveragedNavEvaluation {
  const effectiveLiveRial =
    livePriceRialOverride && Number.isFinite(livePriceRialOverride) && livePriceRialOverride > 0
      ? livePriceRialOverride
      : livePriceToman > 0
      ? tomanToRial(livePriceToman)
      : 0;

  const rawText = typeof navInputRial === 'string' ? navInputRial.trim() : String(navInputRial ?? '');
  if (!rawText) {
    return {
      hasNav: false,
      isInvalidNav: false,
      navRial: 0,
      livePriceRial: effectiveLiveRial,
      deviationPct: 0,
      premiumRial: 0,
      isPositiveBubbleOver15: false,
      status: 'EMPTY',
      unitMismatchWarning: null,
      message: '',
    };
  }

  const res = validateNavVsMarketPrice({
    navInput: rawText,
    liveMarketPriceRial: effectiveLiveRial,
    side: 'BUY',
    thresholdPct,
  });

  if (res.isInvalidNav) {
    return {
      hasNav: false,
      isInvalidNav: true,
      navRial: 0,
      livePriceRial: effectiveLiveRial,
      deviationPct: 0,
      premiumRial: 0,
      isPositiveBubbleOver15: false,
      status: 'INVALID_NAV',
      unitMismatchWarning: null,
      message: res.message,
    };
  }

  if (res.status === 'MISSING_MARKET_PRICE') {
    return {
      hasNav: true,
      isInvalidNav: false,
      navRial: res.navRial,
      livePriceRial: 0,
      deviationPct: 0,
      premiumRial: 0,
      isPositiveBubbleOver15: false,
      status: 'MISSING_MARKET_PRICE',
      unitMismatchWarning: null,
      message: 'برای محاسبه انحراف NAV، قیمت بازار (تابلو) به ریال لازم است.',
    };
  }

  const isPositiveBubbleOver15 = res.bubblePct > thresholdPct;
  let status: LeveragedNavBubbleStatus = 'POSITIVE_BELOW_15';
  if (isPositiveBubbleOver15) {
    status = 'BUBBLE_OVER_15';
  } else if (res.bubblePct < 0) {
    status = 'DISCOUNT';
  }

  return {
    hasNav: true,
    isInvalidNav: false,
    navRial: res.navRial,
    livePriceRial: effectiveLiveRial,
    deviationPct: res.bubblePct,
    premiumRial: res.premiumRial,
    isPositiveBubbleOver15,
    status,
    unitMismatchWarning: res.unitMismatchWarning,
    message: isPositiveBubbleOver15
      ? `هشدار حباب مثبت +${res.bubblePct.toFixed(1)}٪ (بیش از سقف ${thresholdPct}٪ NAV ابطال)`
      : res.bubblePct < 0
      ? `تخفیف ${Math.abs(res.bubblePct).toFixed(1)}٪ زیر NAV`
      : `انحراف +${res.bubblePct.toFixed(1)}٪ در محدوده مجاز (≤ ${thresholdPct}٪)`,
  };
}

function readMetadataNavString(
  ctx: PrecomputedMarket,
  symbol: string
): string {
  const raw = ctx.quantMetadata?.raw;
  if (!raw || typeof raw !== 'object') return '';

  const candidateDicts = [raw.navs, raw.leveraged_navs, raw.etf_navs, raw.nav_rial];
  const targetNorm = normalizePersianText(symbol);

  for (const dict of candidateDicts) {
    if (!dict || typeof dict !== 'object') continue;
    for (const [k, v] of Object.entries(dict as Record<string, unknown>)) {
      if (normalizePersianText(k) === targetNorm) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          return String(Math.round(v));
        }
        if (typeof v === 'string' && v.trim()) {
          return v.trim();
        }
      }
    }
  }
  return '';
}

function computeWindowVolatilityPct(prices: number[]): number | null {
  if (prices.length < 3) return null;
  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const prev = prices[i - 1];
    const curr = prices[i];
    if (prev > 0 && Number.isFinite(curr) && curr > 0) {
      returns.push((curr - prev) / prev);
    }
  }
  if (returns.length < 2) return null;
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance =
    returns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(Math.max(0, variance)) * Math.sqrt(245) * 100;
}

export function buildLeveragedPanelData(
  ctx: PrecomputedMarket,
  navInputsBySymbol: Record<string, string> = {},
  thresholdPct = LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT,
  marketPriceRialOverrides: Record<string, string> = {}
): LeveragedPanelData {
  const lastCal = ctx.calendar[ctx.calendar.length - 1];
  const latestBreadthRatio = lastCal
    ? ctx.marketBreadthGoldPctByDate.get(lastCal.date)
    : undefined;
  const latestBreadthGoldPct =
    typeof latestBreadthRatio === 'number' && Number.isFinite(latestBreadthRatio)
      ? latestBreadthRatio * 100
      : null;
  const breadthGateOpen =
    latestBreadthGoldPct !== null &&
    latestBreadthGoldPct < ENGINE_CONFIG.LEVERAGED_BREADTH_MAX_PCT * 100;

  const rows: LeveragedEtfRow[] = LEVERAGED_ETF_SYMBOLS.map((sym) => {
    const spec = REGISTRY_MAP[sym];
    const bars = ctx.datasets[sym] ?? [];
    const hasData = bars.length > 0;
    const lastBar = hasData ? bars[bars.length - 1] : undefined;
    const snap = lastBar
      ? ctx.indicatorsBySymbol[sym]?.get(lastBar.date)
      : undefined;

    const tail = bars.slice(-LEVERAGED_SPARKLINE_DAYS);
    const basePrice = tail[0]?.adjFinal ?? 0;
    const sparklinePoints: LeveragedSparkPoint[] = tail.map((b, i) => ({
      idx: i + 1,
      date: b.date,
      jDate: b.jDate,
      priceToman: Math.round(b.adjFinal),
      pctFromBase:
        basePrice > 0 ? Number((((b.adjFinal - basePrice) / basePrice) * 100).toFixed(2)) : 0,
    }));

    let return30dPct: number | null = null;
    let positiveDaysPct30d: number | null = null;
    if (tail.length >= 2 && basePrice > 0 && lastBar) {
      return30dPct = ((lastBar.adjFinal - basePrice) / basePrice) * 100;
      let upDays = 0;
      for (let i = 1; i < tail.length; i++) {
        if (tail[i].adjFinal >= tail[i - 1].adjFinal) upDays++;
      }
      positiveDaysPct30d = (upDays / (tail.length - 1)) * 100;
    }

    const volatility30dPct = computeWindowVolatilityPct(tail.map((t) => t.adjFinal));
    const latestPriceToman = lastBar?.adjFinal ?? 0;
    const latestPriceRial = latestPriceToman > 0 ? tomanToRial(latestPriceToman) : 0;

    const drawdownFromPeakPct = snap
      ? Math.max(0, -snap.drawdownFromPeak * 100)
      : null;
    const isDrawdownEligible =
      drawdownFromPeakPct !== null &&
      drawdownFromPeakPct >= ENGINE_CONFIG.LEVERAGED_MIN_DRAWDOWN_FROM_PEAK * 100;

    const vwma20 = snap && snap.vwma20 > 0 ? snap.vwma20 : null;
    const vwma20DeviationPct =
      vwma20 && latestPriceToman > 0
        ? ((latestPriceToman - vwma20) / vwma20) * 100
        : null;

    let reboundStabilityLabelFa = 'بدون داده';
    let reboundStabilityTone: LeveragedEtfRow['reboundStabilityTone'] = 'neutral';
    if (hasData && return30dPct !== null && positiveDaysPct30d !== null) {
      const aboveVwma = vwma20DeviationPct === null || vwma20DeviationPct >= 0;
      if (return30dPct > 5 && positiveDaysPct30d >= 52 && aboveVwma) {
        reboundStabilityLabelFa = 'موج صعودی پایدار';
        reboundStabilityTone = 'teal';
      } else if (return30dPct >= -3 && positiveDaysPct30d >= 44) {
        reboundStabilityLabelFa = 'تثبیت و نوسان خنثی';
        reboundStabilityTone = 'amber';
      } else {
        reboundStabilityLabelFa = 'فشار ریزشی / پرنوسان';
        reboundStabilityTone = 'rose';
      }
    }

    const metaNav = readMetadataNavString(ctx, sym);
    const manualNav = navInputsBySymbol[sym];
    const effectiveNavRaw =
      manualNav !== undefined && manualNav.trim() !== '' ? manualNav : metaNav;
    const priceOverrideParsed = parseNumericInput(marketPriceRialOverrides[sym]);

    const navStatus = evaluateLeveragedNavDeviation(
      latestPriceToman,
      effectiveNavRaw,
      thresholdPct,
      priceOverrideParsed
    );

    return {
      symbol: sym,
      nameFa: spec?.nameFa ?? sym,
      hasData,
      barsCount: bars.length,
      latestDate: lastBar?.date ?? '',
      latestJDate: lastBar?.jDate ?? '',
      latestPriceToman,
      latestPriceRial,
      sparklinePoints,
      return30dPct,
      volatility30dPct,
      positiveDaysPct30d,
      reboundStabilityLabelFa,
      reboundStabilityTone,
      drawdownFromPeakPct,
      isDrawdownEligible,
      goldPct: snap ? snap.goldCompositePct * 100 : null,
      vwma20,
      vwma20DeviationPct,
      iofi: snap ? snap.iofi : null,
      navInputRaw: effectiveNavRaw,
      navStatus,
    };
  });

  const flaggedBubbleRows = rows.filter((r) => r.navStatus.isPositiveBubbleOver15);

  return {
    thresholdPct,
    rows,
    flaggedBubbleRows,
    loadedCount: rows.filter((r) => r.hasData).length,
    eligibleDrawdownCount: rows.filter((r) => r.isDrawdownEligible).length,
    navCheckedCount: rows.filter((r) => r.navStatus.hasNav && !r.navStatus.isInvalidNav).length,
    latestBreadthGoldPct,
    breadthGateOpen,
    latestJDate: lastCal?.jDate ?? '-',
  };
}
