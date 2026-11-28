/**
 * Pure deterministic quantitative statistical validation module:
 * 1. Walk-Forward In-Sample (65%) vs Out-of-Sample (35%) split comparison
 * 2. Deflated Sharpe Ratio (DSR — Bailey & López de Prado, 2014)
 * 3. Deterministic Seeded Block-Bootstrap Monte Carlo (500 resamples, 5-day blocks)
 */

import { BacktestResult, EquityPoint } from './types';

export interface SplitPerformanceMetrics {
  startJDate: string;
  endJDate: string;
  days: number;
  cagrPct: number;
  annualizedSharpe: number;
  maxDrawdownPct: number;
  totalReturnPct: number;
}

export interface DeflatedSharpeMetrics {
  observedSharpe: number;
  expectedMaxSharpeNull: number;
  deflatedSharpeProbPct: number; // 0..100% probability true SR > 0 after selection bias
  skewness: number;
  excessKurtosis: number;
  trialsCount: number;
  verdict: 'ROBUST' | 'CAUTION' | 'OVERFIT_RISK';
  verdictLabelFa: string;
}

export interface MonteCarloBootstrapSummary {
  simulations: number;
  blockLengthDays: number;
  medianCagrPct: number;
  p05WorstCagrPct: number;
  p95BestCagrPct: number;
  medianMaxDdPct: number;
  p95WorstMaxDdPct: number;
}

export interface QuantValidationReport {
  available: boolean;
  reasonFa?: string;
  sampleDays: number;
  inSample: SplitPerformanceMetrics | null;
  outOfSample: SplitPerformanceMetrics | null;
  oosToIsSharpeRatio: number | null;
  dsr: DeflatedSharpeMetrics | null;
  monteCarlo: MonteCarloBootstrapSummary | null;
}

const EULER_MASCHERONI = 0.5772156649;
const TRADING_DAYS_PER_YEAR = 240; // Tehran Stock Exchange ~240 trading days/year

/** Abramowitz & Stegun approximation for standard normal CDF Φ(x) */
export function normalCdf(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
    t;
  const erf = 1 - poly * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

/** Acklam/Beasley-Springer approximation for inverse standard normal Φ⁻¹(p) */
function inverseNormalCdf(p: number): number {
  const clamped = Math.min(1 - 1e-9, Math.max(1e-9, p));
  const a1 = -39.6968302866538;
  const a2 = 220.946098424521;
  const a3 = -275.928510446969;
  const a4 = 138.357751867269;
  const a5 = -30.6647980661472;
  const a6 = 2.50662827745924;
  const b1 = -54.4760987982241;
  const b2 = 161.585836858041;
  const b3 = -155.698979859887;
  const b4 = 66.8013118877197;
  const b5 = -13.2806815528857;
  const c1 = -0.00778489400243029;
  const c2 = -0.322396458041136;
  const c3 = -2.40075827716184;
  const c4 = -2.54973253934373;
  const c5 = 4.37466414146497;
  const c6 = 2.93816398269878;
  const d1 = 0.00778469570904146;
  const d2 = 0.32246712907004;
  const d3 = 2.445134137143;
  const d4 = 3.75440866190742;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1);
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return (((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1);
}

function computeDailyReturns(curve: EquityPoint[]): number[] {
  const rets: number[] = [];
  for (let i = 1; i < curve.length; i += 1) {
    const prev = curve[i - 1]?.totalEquity ?? 0;
    const curr = curve[i]?.totalEquity ?? 0;
    if (prev > 0 && curr > 0) {
      rets.push((curr - prev) / prev);
    }
  }
  return rets;
}

function computeSliceMetrics(slice: EquityPoint[]): SplitPerformanceMetrics {
  const first = slice[0];
  const last = slice[slice.length - 1];
  const startEq = Math.max(1, first?.totalEquity ?? 1);
  const endEq = Math.max(1, last?.totalEquity ?? startEq);
  const totalReturn = endEq / startEq - 1;
  const years = Math.max(1 / TRADING_DAYS_PER_YEAR, slice.length / TRADING_DAYS_PER_YEAR);
  const cagrPct = (Math.pow(endEq / startEq, 1 / years) - 1) * 100;

  let peak = startEq;
  let maxDd = 0;
  for (const pt of slice) {
    if (pt.totalEquity > peak) peak = pt.totalEquity;
    const dd = peak > 0 ? (peak - pt.totalEquity) / peak : 0;
    if (dd > maxDd) maxDd = dd;
  }

  const rets = computeDailyReturns(slice);
  const mean =
    rets.length > 0 ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const variance =
    rets.length > 1
      ? rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (rets.length - 1)
      : 0;
  const std = Math.sqrt(Math.max(0, variance));
  const annualizedSharpe =
    std > 1e-12 ? (mean / std) * Math.sqrt(TRADING_DAYS_PER_YEAR) : 0;

  return {
    startJDate: first?.jDate ?? '',
    endJDate: last?.jDate ?? '',
    days: slice.length,
    cagrPct,
    annualizedSharpe,
    maxDrawdownPct: maxDd * 100,
    totalReturnPct: totalReturn * 100,
  };
}

/** Deterministic Mulberry32 PRNG for reproducible Monte Carlo bootstrap */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export function computeQuantValidationReport(
  result: BacktestResult,
  options?: { trialsCount?: number; simulations?: number; blockLengthDays?: number }
): QuantValidationReport {
  const curve = result.equityCurve ?? [];
  if (result.blocked || curve.length < 40) {
    return {
      available: false,
      reasonFa:
        'برای آزمون آماری Walk-Forward، نسبت شارپ تعدیل‌شده (DSR) و شبیه‌سازی مونت‌کارلو حداقل ۴۰ روز داده واقعی مورد نیاز است.',
      sampleDays: curve.length,
      inSample: null,
      outOfSample: null,
      oosToIsSharpeRatio: null,
      dsr: null,
      monteCarlo: null,
    };
  }

  // 1. Walk-Forward Split (65% In-Sample / 35% Out-of-Sample)
  const splitIdx = Math.max(20, Math.min(curve.length - 15, Math.floor(curve.length * 0.65)));
  const inSample = computeSliceMetrics(curve.slice(0, splitIdx));
  const outOfSample = computeSliceMetrics(curve.slice(splitIdx));
  const oosToIsSharpeRatio =
    Math.abs(inSample.annualizedSharpe) > 0.05
      ? outOfSample.annualizedSharpe / inSample.annualizedSharpe
      : null;

  // 2. Deflated Sharpe Ratio (Bailey & López de Prado, 2014)
  const rets = computeDailyReturns(curve);
  const n = Math.max(2, rets.length);
  const mean = rets.reduce((a, b) => a + b, 0) / n;
  const variance = rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (n - 1);
  const std = Math.sqrt(Math.max(1e-18, variance));
  const srDaily = mean / std;
  const observedSharpe = srDaily * Math.sqrt(TRADING_DAYS_PER_YEAR);

  let m3 = 0;
  let m4 = 0;
  for (const r of rets) {
    const z = (r - mean) / std;
    m3 += z ** 3;
    m4 += z ** 4;
  }
  const skewness = m3 / n;
  const kurtosis = m4 / n; // raw kurtosis (normal = 3)
  const excessKurtosis = kurtosis - 3;

  const trialsCount = Math.max(1, options?.trialsCount ?? 7);
  // Expected max Sharpe under null hypothesis across N tested trials (daily scale)
  const srTrialStdDaily = Math.sqrt(1 / Math.max(1, n - 1));
  const srStarDaily =
    trialsCount > 1
      ? srTrialStdDaily *
        ((1 - EULER_MASCHERONI) * inverseNormalCdf(1 - 1 / trialsCount) +
          EULER_MASCHERONI * inverseNormalCdf(1 - 1 / (trialsCount * Math.E)))
      : 0;
  const expectedMaxSharpeNull = srStarDaily * Math.sqrt(TRADING_DAYS_PER_YEAR);

  const srVarTerm = Math.max(
    1e-6,
    1 - skewness * srDaily + ((kurtosis - 1) / 4) * srDaily * srDaily
  );
  const zScore = ((srDaily - srStarDaily) * Math.sqrt(Math.max(1, n - 1))) / Math.sqrt(srVarTerm);
  const deflatedSharpeProbPct = normalCdf(zScore) * 100;

  let verdict: DeflatedSharpeMetrics['verdict'] = 'ROBUST';
  let verdictLabelFa = 'پایدار آماری (احتمال کم بیش‌برازش)';
  if (deflatedSharpeProbPct < 55 || (oosToIsSharpeRatio !== null && oosToIsSharpeRatio < 0.35)) {
    verdict = 'OVERFIT_RISK';
    verdictLabelFa = 'هشدار ریسک بیش‌برازش (نیازمند بررسی خارج‌از‌نمونه)';
  } else if (deflatedSharpeProbPct < 80 || (oosToIsSharpeRatio !== null && oosToIsSharpeRatio < 0.65)) {
    verdict = 'CAUTION';
    verdictLabelFa = 'قابل قبول با احتیاط (افت بخشی از عملکرد در دوره تست)';
  }

  // 3. Deterministic Seeded Block-Bootstrap Monte Carlo (500 paths)
  const simulations = Math.max(50, Math.min(1000, options?.simulations ?? 400));
  const blockLen = Math.max(2, Math.min(10, options?.blockLengthDays ?? 5));
  const rng = createSeededRng(281_1405 + curve.length * 31);
  const simCagrs: number[] = [];
  const simMaxDds: number[] = [];
  const years = Math.max(1 / TRADING_DAYS_PER_YEAR, rets.length / TRADING_DAYS_PER_YEAR);
  const maxStart = Math.max(1, rets.length - blockLen);

  for (let s = 0; s < simulations; s += 1) {
    let eq = 1;
    let peak = 1;
    let maxDd = 0;
    let steps = 0;
    while (steps < rets.length) {
      const start = Math.floor(rng() * maxStart);
      for (let b = 0; b < blockLen && steps < rets.length; b += 1) {
        const r = rets[start + b] ?? 0;
        eq *= Math.max(0.01, 1 + r);
        if (eq > peak) peak = eq;
        const dd = (peak - eq) / peak;
        if (dd > maxDd) maxDd = dd;
        steps += 1;
      }
    }
    simCagrs.push((Math.pow(eq, 1 / years) - 1) * 100);
    simMaxDds.push(maxDd * 100);
  }

  simCagrs.sort((a, b) => a - b);
  simMaxDds.sort((a, b) => a - b);

  return {
    available: true,
    sampleDays: curve.length,
    inSample,
    outOfSample,
    oosToIsSharpeRatio,
    dsr: {
      observedSharpe,
      expectedMaxSharpeNull,
      deflatedSharpeProbPct,
      skewness,
      excessKurtosis,
      trialsCount,
      verdict,
      verdictLabelFa,
    },
    monteCarlo: {
      simulations,
      blockLengthDays: blockLen,
      medianCagrPct: quantile(simCagrs, 0.5),
      p05WorstCagrPct: quantile(simCagrs, 0.05),
      p95BestCagrPct: quantile(simCagrs, 0.95),
      medianMaxDdPct: quantile(simMaxDds, 0.5),
      p95WorstMaxDdPct: quantile(simMaxDds, 0.95),
    },
  };
}
