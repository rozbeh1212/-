import { AssetCategory, SanitizedBar } from './types';

export type SizingBindingConstraint =
  | 'CATEGORY_CAP'
  | 'VOLATILITY_SCALED'
  | 'LIQUIDITY_WALL'
  | 'OWNERSHIP_CAP'
  | 'FUNDING_POOL';

export interface ScientificSizingInput {
  category: AssetCategory;
  /** Current mark-to-market total portfolio equity in Toman (NOT frozen initialCapital) */
  liveTotalEquityToman: number;
  /** Number of strategic entry tranches (2 or 3) */
  maxTranches: number;
  /** Immediately usable funding pool in Toman (e.g. freeCash or freeCash + eligible goldPark) */
  availableFundingToman: number;
  /** Real historical OHLCV bars for computing Median 20D turnover & 20D realized volatility */
  bars?: SanitizedBar[];
  /** Optional live/external 20D median turnover override in Toman */
  median20dValueOverrideToman?: number;
  /** Optional AUM (for ETFs) or Free-Float Market Cap (for stocks) in Toman for Predatory Trading cap */
  freeFloatOrAumToman?: number;
}

export interface SizingBreakdown {
  /** Mark-to-market equity used as sizing base */
  basisEquityToman: number;
  /** Base category ceiling (% of live equity, e.g. 20% Sector ETF, 12.5% Leveraged) */
  categoryCapPct: number;
  categoryCapToman: number;
  /** 20-day realized daily volatility (% e.g. 2.8) or null when insufficient history */
  realizedDailyVolPct: number | null;
  /** Bounded mild Inverse-Volatility multiplier (0.70 .. 1.15) — Moreira & Muir (2017) / ERC */
  volMultiplier: number;
  volAdjustedCapToman: number;
  /** Median 20-day daily trading value in Toman (robust against Iran block/code-to-code days) */
  median20dValueToman: number;
  /** Max total symbol position allowed by liquidity (40% of Median 20D turnover => ~3-day clean exit) */
  liquidityPositionCapToman: number | null;
  /** Single-day safe execution cap (12% of Median 20D turnover — Almgren-Chriss) */
  singleDaySafeCapToman: number | null;
  /** Final ceiling for the entire symbol across all tranches */
  totalSymbolCapToman: number;
  /** Target Toman per strategic tranche (before funding availability clamp) */
  perTrancheTargetToman: number;
  /** Actionable Toman for this tranche after clamping to available funding */
  trancheBudgetToman: number;
  /** Recommended trading days to spread this single tranche if market volume is seasonally quiet */
  recommendedExecutionDays: number;
  /** Which scientific constraint actually determined the final size */
  bindingConstraint: SizingBindingConstraint;
  bindingConstraintFa: string;
  /** Compact 1-line Persian rationale for Signal Cards */
  summaryFa: string;
}

/**
 * Target daily volatility benchmark for Iranian equity/ETF sleeves (~2.5% daily ≈ 39% annualized).
 * Bounds [0.70, 1.15] keep Inverse-Volatility scaling structural and anti-overfitting.
 */
const TARGET_DAILY_VOL = 0.025;
const MIN_VOL_MULT = 0.7;
const MAX_VOL_MULT = 1.15;

/** Almgren-Chriss / Frazzini-Israel-Moskowitz liquidity ratios calibrated for TSE price limits */
export const MAX_SINGLE_DAY_MEDIAN_ADV_PCT = 0.12; // 12% of Median 20D daily value per day
export const MAX_TOTAL_POSITION_MEDIAN_ADV_PCT = 0.4; // 40% of 1 normal day => clean exit in ~3 days
export const MAX_OWNERSHIP_FREE_FLOAT_PCT = 0.015; // 1.5% AUM / Free-float ceiling (Predatory Trading guard)

/**
 * Fractional-Kelly & Iran lock-in calibrated maximum symbol weight of Live Total Equity.
 * Replaces the old buggy 25/66 (37.88% = 8.33B/tranche) live sizing.
 */
export function getCategoryPositionCapPct(category: AssetCategory): number {
  switch (category) {
    case 'SECTOR_ETF':
      return 0.2; // 20% (~13.2B on 66B => ~4.4B per tranche across 3 tranches)
    case 'LEVERAGED_ETF':
      return 0.125; // 12.5% (~8.25B on 66B => ~2.75B per tranche — exact V28.1 parity)
    case 'STOCK':
      return 0.14; // 14% (~9.24B on 66B => ~3.08B per tranche — accounts for single-stock halt/majma risk)
    case 'COMMODITY_ETF':
      return 0.12; // 12% (~7.92B on 66B => ~2.64B per tranche — thinner saffron liquidity)
    case 'GOLD_BENCHMARK':
    case 'FIXED_INCOME_ETF':
      return 0.3;
    default:
      return 0.16;
  }
}

/**
 * Computes Median 20-day daily trading value (Toman) from real sanitized bars.
 * Using Median instead of Mean neutralizes Iranian block trades & code-to-code outlier spikes.
 */
export function computeMedian20dValueToman(bars?: SanitizedBar[]): number {
  if (!bars || bars.length === 0) return 0;
  const recent = bars.slice(-20);
  const values: number[] = [];
  for (const b of recent) {
    if (Number.isFinite(b.volume) && b.volume > 0 && Number.isFinite(b.adjFinal) && b.adjFinal > 0) {
      values.push(b.volume * b.adjFinal);
    }
  }
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 === 1
    ? values[mid]
    : (values[mid - 1] + values[mid]) / 2;
}

/**
 * Computes 20-day realized daily return volatility (sample std dev of daily returns).
 * Returns null if fewer than 10 valid return observations exist.
 */
export function computeRealizedDailyVol20(bars?: SanitizedBar[]): number | null {
  if (!bars || bars.length < 11) return null;
  const recent = bars.slice(-21);
  const returns: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const prev = recent[i - 1]?.adjFinal ?? 0;
    const cur = recent[i]?.adjFinal ?? 0;
    if (Number.isFinite(prev) && prev > 0 && Number.isFinite(cur) && cur > 0) {
      const r = cur / prev - 1;
      // Ignore extreme unadjusted corporate-action glitches > 25% daily
      if (Math.abs(r) <= 0.25) {
        returns.push(r);
      }
    }
  }
  if (returns.length < 10) return null;
  const mean = returns.reduce((acc, r) => acc + r, 0) / returns.length;
  const variance =
    returns.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) / (returns.length - 1);
  const std = Math.sqrt(Math.max(0, variance));
  return std > 1e-6 ? std : null;
}

function formatCompactTomanShort(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)}B`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(0)}M`;
  return Math.round(val).toLocaleString('en-US');
}

/**
 * Computes Iran-calibrated 4-Filter Scientific Position Sizing:
 * 1) Category Cap (% of Live Total Equity — compounds with growth, scales cleanly to 66M Practice Mode)
 * 2) Bounded Inverse-Volatility Scaling (0.70x .. 1.15x — Moreira & Muir / Risk Parity)
 * 3) Median 20D Liquidity Wall (40% total position cap, 12% single-day TWAP recommendation)
 * 4) Available Live Funding Pool
 */
export function computeScientificPositionSizing(
  input: ScientificSizingInput
): SizingBreakdown {
  const basisEquityToman = Math.max(0, input.liveTotalEquityToman || 0);
  const maxTranches = Math.max(1, Math.round(input.maxTranches || 3));
  const availableFunding = Math.max(0, input.availableFundingToman || 0);

  const categoryCapPct = getCategoryPositionCapPct(input.category);
  const categoryCapToman = Math.round(basisEquityToman * categoryCapPct);

  const realizedDailyVol = computeRealizedDailyVol20(input.bars);
  const rawVolMult =
    realizedDailyVol !== null && realizedDailyVol > 0
      ? TARGET_DAILY_VOL / realizedDailyVol
      : 1.0;
  const volMultiplier = Math.min(MAX_VOL_MULT, Math.max(MIN_VOL_MULT, rawVolMult));
  const volAdjustedCapToman = Math.round(categoryCapToman * volMultiplier);

  const computedMedian = computeMedian20dValueToman(input.bars);
  const median20dValueToman =
    input.median20dValueOverrideToman && input.median20dValueOverrideToman > 0
      ? input.median20dValueOverrideToman
      : computedMedian;

  const liquidityPositionCapToman =
    median20dValueToman > 0
      ? Math.round(median20dValueToman * MAX_TOTAL_POSITION_MEDIAN_ADV_PCT)
      : null;

  const singleDaySafeCapToman =
    median20dValueToman > 0
      ? Math.round(median20dValueToman * MAX_SINGLE_DAY_MEDIAN_ADV_PCT)
      : null;

  const ownershipCapToman =
    input.freeFloatOrAumToman && input.freeFloatOrAumToman > 0
      ? Math.round(input.freeFloatOrAumToman * MAX_OWNERSHIP_FREE_FLOAT_PCT)
      : null;

  let totalSymbolCapToman = volAdjustedCapToman;
  let bindingConstraint: SizingBindingConstraint =
    Math.abs(volMultiplier - 1.0) >= 0.03 ? 'VOLATILITY_SCALED' : 'CATEGORY_CAP';

  if (liquidityPositionCapToman !== null && liquidityPositionCapToman < totalSymbolCapToman) {
    totalSymbolCapToman = liquidityPositionCapToman;
    bindingConstraint = 'LIQUIDITY_WALL';
  }

  if (ownershipCapToman !== null && ownershipCapToman < totalSymbolCapToman) {
    totalSymbolCapToman = ownershipCapToman;
    bindingConstraint = 'OWNERSHIP_CAP';
  }

  const perTrancheTargetToman = Math.round(totalSymbolCapToman / maxTranches);

  let trancheBudgetToman = perTrancheTargetToman;
  if (availableFunding < trancheBudgetToman) {
    trancheBudgetToman = Math.round(availableFunding);
    bindingConstraint = 'FUNDING_POOL';
  }

  // In Iranian market troughs (low seasonal volume), DO NOT zero out a valid signal;
  // instead recommend multi-day TWAP splitting in the Execution Desk.
  const recommendedExecutionDays =
    singleDaySafeCapToman !== null &&
    singleDaySafeCapToman > 0 &&
    trancheBudgetToman > singleDaySafeCapToman
      ? Math.min(5, Math.ceil(trancheBudgetToman / singleDaySafeCapToman))
      : 1;

  const capPctText = `${(categoryCapPct * 100).toFixed(categoryCapPct === 0.125 ? 1 : 0)}٪`;
  let bindingConstraintFa: string;
  switch (bindingConstraint) {
    case 'LIQUIDITY_WALL':
      bindingConstraintFa = `دیوار نقدشوندگی (۴۰٪ میانه ۲۰ روزه: ${formatCompactTomanShort(
        median20dValueToman
      )} T)`;
      break;
    case 'OWNERSHIP_CAP':
      bindingConstraintFa = 'سقف تملک ۱.۵٪ شناور / AUM صندوق (ضد شکار فروشنده)';
      break;
    case 'VOLATILITY_SCALED':
      bindingConstraintFa =
        volMultiplier < 1
          ? `تعدیل نوسان معکوس (${volMultiplier.toFixed(2)}× به‌دلیل نوسان روزانه ${(
              (realizedDailyVol ?? 0) * 100
            ).toFixed(1)}٪)`
          : `تقویت ملایم نوسان آرام (${volMultiplier.toFixed(2)}×)`;
      break;
    case 'FUNDING_POOL':
      bindingConstraintFa = 'محدود به نقدینگی آماده فعلی در کیف‌پول شکار';
      break;
    case 'CATEGORY_CAP':
    default:
      bindingConstraintFa = `سقف علمی دسته دارایی (${capPctText} ارزش روز سبد در ${maxTranches} پله)`;
      break;
  }

  const spreadNote =
    recommendedExecutionDays > 1
      ? ` · پیشنهاد اجرا در ${recommendedExecutionDays} روز کاری (≤۱۲٪ میانه روزانه)`
      : '';

  const summaryFa = `مبنای سایزینگ: ${capPctText} ارزش روز سبد · قید حاکم: ${bindingConstraintFa}${spreadNote}`;

  return {
    basisEquityToman,
    categoryCapPct,
    categoryCapToman,
    realizedDailyVolPct: realizedDailyVol !== null ? realizedDailyVol * 100 : null,
    volMultiplier,
    volAdjustedCapToman,
    median20dValueToman,
    liquidityPositionCapToman,
    singleDaySafeCapToman,
    totalSymbolCapToman,
    perTrancheTargetToman,
    trancheBudgetToman,
    recommendedExecutionDays,
    bindingConstraint,
    bindingConstraintFa,
    summaryFa,
  };
}
