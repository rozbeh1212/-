import { PrecomputedMarket } from './backtestEngine';
import { resolveVaultGoldValuesToman } from './pmsEngine';
import { normalizePersianSymbol } from './tsetmcService';
import { resolveAssetSpec } from './registry';
import { SanitizedBar, VaultState } from './types';

export type RebalanceMethod = 'MARKOWITZ_MAX_SHARPE' | 'MIN_VARIANCE' | 'RISK_PARITY';

export interface LiveRiskControlSettings {
  enableLiveRiskMetrics: boolean;
  enableAdtvSlippageAlert: boolean;
  adtvWarningThresholdPct: number;
  adtvCriticalThresholdPct: number;
  enableMarkowitzAutoRebalance: boolean;
  rebalanceMethod: RebalanceMethod;
  maxSingleAssetWeightPct: number;
  includeGoldAndFixedSleeve: boolean;
}

export const LIVE_RISK_CONTROLS_STORAGE_KEY = 'banker_online_v28_live_risk_controls';

export const DEFAULT_LIVE_RISK_SETTINGS: LiveRiskControlSettings = {
  enableLiveRiskMetrics: true,
  enableAdtvSlippageAlert: true,
  adtvWarningThresholdPct: 5,
  adtvCriticalThresholdPct: 10,
  enableMarkowitzAutoRebalance: true,
  rebalanceMethod: 'MARKOWITZ_MAX_SHARPE',
  maxSingleAssetWeightPct: 45,
  includeGoldAndFixedSleeve: true,
};

export function sanitizeLiveRiskSettings(
  raw: Partial<LiveRiskControlSettings> | null | undefined
): LiveRiskControlSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_LIVE_RISK_SETTINGS };
  const warn =
    typeof raw.adtvWarningThresholdPct === 'number' && Number.isFinite(raw.adtvWarningThresholdPct)
      ? Math.min(20, Math.max(1, raw.adtvWarningThresholdPct))
      : DEFAULT_LIVE_RISK_SETTINGS.adtvWarningThresholdPct;
  const critRaw =
    typeof raw.adtvCriticalThresholdPct === 'number' &&
    Number.isFinite(raw.adtvCriticalThresholdPct)
      ? raw.adtvCriticalThresholdPct
      : Math.max(warn * 2, DEFAULT_LIVE_RISK_SETTINGS.adtvCriticalThresholdPct);
  const crit = Math.min(40, Math.max(warn + 1, critRaw));
  const method: RebalanceMethod =
    raw.rebalanceMethod === 'MIN_VARIANCE' || raw.rebalanceMethod === 'RISK_PARITY'
      ? raw.rebalanceMethod
      : 'MARKOWITZ_MAX_SHARPE';
  const maxW =
    typeof raw.maxSingleAssetWeightPct === 'number' && Number.isFinite(raw.maxSingleAssetWeightPct)
      ? Math.min(80, Math.max(20, raw.maxSingleAssetWeightPct))
      : DEFAULT_LIVE_RISK_SETTINGS.maxSingleAssetWeightPct;

  return {
    enableLiveRiskMetrics:
      typeof raw.enableLiveRiskMetrics === 'boolean'
        ? raw.enableLiveRiskMetrics
        : DEFAULT_LIVE_RISK_SETTINGS.enableLiveRiskMetrics,
    enableAdtvSlippageAlert:
      typeof raw.enableAdtvSlippageAlert === 'boolean'
        ? raw.enableAdtvSlippageAlert
        : DEFAULT_LIVE_RISK_SETTINGS.enableAdtvSlippageAlert,
    adtvWarningThresholdPct: warn,
    adtvCriticalThresholdPct: crit,
    enableMarkowitzAutoRebalance:
      typeof raw.enableMarkowitzAutoRebalance === 'boolean'
        ? raw.enableMarkowitzAutoRebalance
        : DEFAULT_LIVE_RISK_SETTINGS.enableMarkowitzAutoRebalance,
    rebalanceMethod: method,
    maxSingleAssetWeightPct: maxW,
    includeGoldAndFixedSleeve:
      typeof raw.includeGoldAndFixedSleeve === 'boolean'
        ? raw.includeGoldAndFixedSleeve
        : DEFAULT_LIVE_RISK_SETTINGS.includeGoldAndFixedSleeve,
  };
}

export interface LivePortfolioEquityPoint {
  date: string;
  jDate: string;
  equityIndex: number;
  drawdownPct: number;
}

export interface LiveAssetRiskItem {
  id: string;
  symbol: string;
  labelFa: string;
  kind: 'POSITION' | 'GOLD' | 'FIXED_INCOME';
  valueToman: number;
  weightPct: number;
  annualizedVolPct: number;
  standaloneMaxDdPct: number;
  hasRealBars: boolean;
}

export interface LivePortfolioRiskReport {
  hasRealHistory: boolean;
  isCashOnlyPortfolio: boolean;
  observationsCount: number;
  totalPortfolioValueToman: number;
  riskFreeAnnualPct: number;
  sharpeRatio: number;
  rawReturnToVolRatio: number;
  sortinoRatio: number;
  maxDrawdownPct: number;
  currentDrawdownPct: number;
  annualizedReturnPct: number;
  annualizedVolPct: number;
  calmarRatio: number;
  peakJDate: string | null;
  troughJDate: string | null;
  sharpeGradeFa: string;
  riskSummaryFa: string;
  equitySeries: LivePortfolioEquityPoint[];
  assetRisks: LiveAssetRiskItem[];
}

export type AdtvSlippageSeverity = 'NO_DATA' | 'SAFE' | 'WARNING' | 'CRITICAL';

export interface AdtvSlippageAssessment {
  symbol: string;
  side: 'BUY' | 'SELL';
  severity: AdtvSlippageSeverity;
  orderShares: number;
  orderValueToman: number;
  adtvShares: number;
  adtvValueToman: number;
  median20Shares: number;
  median20ValueToman: number;
  pctOfAdtvShares: number;
  pctOfAdtvValue: number;
  pctOfMedianValue: number;
  estimatedSlippagePct: number;
  estimatedSlippageToman: number;
  dailyVolatilityPct: number;
  warningThresholdPct: number;
  criticalThresholdPct: number;
  recommendedMaxSingleDayShares: number;
  recommendedSplitDays: number;
  blockTradeOutlierDetected: boolean;
  headlineFa: string;
  detailFa: string;
}

export interface MarkowitzFrontierPoint {
  volPct: number;
  returnPct: number;
  sharpe: number;
}

export interface MarkowitzSolverResult {
  weights: number[];
  expectedAnnualReturnPct: number;
  expectedAnnualVolPct: number;
  expectedSharpe: number;
  usedFallbackMinVar: boolean;
  frontierPoints: MarkowitzFrontierPoint[];
}

export interface MarkowitzRebalanceAssetAction {
  id: string;
  symbol: string;
  labelFa: string;
  kind: 'POSITION' | 'GOLD' | 'FIXED_INCOME';
  currentValueToman: number;
  currentWeightPct: number;
  targetWeightPct: number;
  targetValueToman: number;
  deltaWeightPct: number;
  deltaToman: number;
  action: 'BUY' | 'SELL' | 'HOLD';
  latestPriceToman: number;
  suggestedShares: number;
  annualizedReturnPct: number;
  annualizedVolPct: number;
}

export interface MarkowitzRebalancePlan {
  hasEnoughData: boolean;
  reasonIfUnavailableFa?: string;
  method: RebalanceMethod;
  methodLabelFa: string;
  observationsCount: number;
  totalEvaluatedValueToman: number;
  riskFreeAnnualPct: number;
  usedFallbackMinVar: boolean;
  currentExpectedReturnPct: number;
  targetExpectedReturnPct: number;
  currentExpectedVolPct: number;
  targetExpectedVolPct: number;
  currentExpectedSharpe: number;
  targetExpectedSharpe: number;
  maxWeightDriftPct: number;
  needsRebalance: boolean;
  actions: MarkowitzRebalanceAssetAction[];
  frontierPoints: MarkowitzFrontierPoint[];
}

const TRADING_DAYS_PER_YEAR = 242;

function findBarsForSymbol(
  datasets: Record<string, SanitizedBar[]>,
  symbol: string
): SanitizedBar[] | undefined {
  if (datasets[symbol]?.length) return datasets[symbol];
  const norm = normalizePersianSymbol(symbol);
  for (const [k, bars] of Object.entries(datasets)) {
    if (normalizePersianSymbol(k) === norm && bars.length > 0) return bars;
  }
  return undefined;
}

function getLatestPriceFromBars(bars: SanitizedBar[] | undefined): number {
  if (!bars || bars.length === 0) return 0;
  for (let i = bars.length - 1; i >= 0; i -= 1) {
    const p = bars[i]?.adjFinal || bars[i]?.adjClose || 0;
    if (p > 0) return p;
  }
  return 0;
}

function medianOf(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Euclidean projection onto the bounded probability simplex:
 *   { w in R^n : 0 <= w_i <= cap, sum(w_i) = 1 }
 * Solved via exact bisection on the Lagrange multiplier tau such that
 *   sum_i clamp(v_i - tau, 0, cap) = 1.
 */
export function projectToBoundedSimplex(v: number[], maxWeight = 1): number[] {
  const n = v.length;
  if (n === 0) return [];
  const cap = Math.min(1, Math.max(1 / n, maxWeight));

  let lo = Math.min(...v) - cap - 1;
  let hi = Math.max(...v) + 1;

  for (let iter = 0; iter < 60; iter += 1) {
    const mid = (lo + hi) * 0.5;
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      const val = v[i] - mid;
      sum += val <= 0 ? 0 : val >= cap ? cap : val;
    }
    if (sum > 1) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const tau = (lo + hi) * 0.5;
  const out = v.map((x) => {
    const val = x - tau;
    return val <= 0 ? 0 : val >= cap ? cap : val;
  });
  const total = out.reduce((a, b) => a + b, 0);
  if (total <= 0) return Array(n).fill(1 / n);
  return out.map((x) => x / total);
}

function computeMeanAndShrunkCovariance(
  assetReturns: number[][],
  shrinkage = 0.25
): { mu: number[]; cov: number[][]; vols: number[] } {
  const n = assetReturns.length;
  const t = assetReturns[0]?.length ?? 0;
  const mu = new Array<number>(n).fill(0);

  if (n === 0 || t === 0) {
    return { mu, cov: [], vols: [] };
  }

  for (let i = 0; i < n; i += 1) {
    let s = 0;
    for (let k = 0; k < t; k += 1) s += assetReturns[i][k];
    mu[i] = s / t;
  }

  const denom = Math.max(1, t - 1);
  const sampleCov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i += 1) {
    for (let j = i; j < n; j += 1) {
      let s = 0;
      for (let k = 0; k < t; k += 1) {
        s += (assetReturns[i][k] - mu[i]) * (assetReturns[j][k] - mu[j]);
      }
      const c = s / denom;
      sampleCov[i][j] = c;
      sampleCov[j][i] = c;
    }
  }

  // Ledoit-Wolf shrinkage toward diagonal variance matrix + tiny ridge for guaranteed PD stability
  const lam = Math.min(0.85, Math.max(0, shrinkage));
  const cov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const vols = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      cov[i][j] =
        i === j
          ? Math.max(1e-8, sampleCov[i][i] + 1e-8)
          : (1 - lam) * sampleCov[i][j];
    }
    vols[i] = Math.sqrt(Math.max(1e-8, cov[i][i]));
  }

  return { mu, cov, vols };
}

function portfolioStats(
  w: number[],
  mu: number[],
  cov: number[][],
  riskFreeDaily: number
): { meanDaily: number; varDaily: number; volDaily: number; sharpeAnnual: number } {
  const n = w.length;
  let meanDaily = 0;
  let varDaily = 0;
  for (let i = 0; i < n; i += 1) {
    meanDaily += w[i] * mu[i];
    for (let j = 0; j < n; j += 1) {
      varDaily += w[i] * cov[i][j] * w[j];
    }
  }
  const safeVar = Math.max(1e-12, varDaily);
  const volDaily = Math.sqrt(safeVar);
  const sharpeAnnual = ((meanDaily - riskFreeDaily) / volDaily) * Math.sqrt(TRADING_DAYS_PER_YEAR);
  return { meanDaily, varDaily: safeVar, volDaily, sharpeAnnual };
}

function solveMinVarianceWeights(cov: number[][], maxWeight: number): number[] {
  const n = cov.length;
  if (n === 0) return [];
  if (n === 1) return [1];

  const invVar = cov.map((row, i) => 1 / Math.max(1e-8, row[i]));
  let w = projectToBoundedSimplex(invVar, maxWeight);

  // Projected gradient descent with normalized gradient + Armijo backtracking on f(w) = 0.5 * w^T Cov w
  for (let iter = 0; iter < 240; iter += 1) {
    const grad = new Array<number>(n).fill(0);
    let curObj = 0;
    let gradSq = 0;
    for (let i = 0; i < n; i += 1) {
      let g = 0;
      for (let j = 0; j < n; j += 1) g += cov[i][j] * w[j];
      grad[i] = g;
      curObj += 0.5 * w[i] * g;
      gradSq += g * g;
    }
    const gNorm = Math.sqrt(Math.max(1e-24, gradSq));

    let step = 0.35;
    let improved = false;
    for (let ls = 0; ls < 22; ls += 1) {
      const cand = projectToBoundedSimplex(
        w.map((wi, idx) => wi - (step * grad[idx]) / gNorm),
        maxWeight
      );
      let nextObj = 0;
      for (let i = 0; i < n; i += 1) {
        let g = 0;
        for (let j = 0; j < n; j += 1) g += cov[i][j] * cand[j];
        nextObj += 0.5 * cand[i] * g;
      }
      if (nextObj < curObj - 1e-14) {
        w = cand;
        improved = true;
        break;
      }
      step *= 0.5;
    }
    if (!improved) break;
  }
  return w;
}

function solveRiskParityWeights(cov: number[][], maxWeight: number): number[] {
  const n = cov.length;
  if (n === 0) return [];
  if (n === 1) return [1];

  // Start from inverse volatility
  const invVol = cov.map((row, i) => 1 / Math.sqrt(Math.max(1e-8, row[i])));
  const invSum = invVol.reduce((a, b) => a + b, 0);
  let w = invVol.map((x) => x / Math.max(1e-12, invSum));

  // Iterative Equal Risk Contribution (ERC) fixed-point update
  for (let iter = 0; iter < 80; iter += 1) {
    const mrc = new Array<number>(n).fill(0);
    let totalVar = 0;
    for (let i = 0; i < n; i += 1) {
      let s = 0;
      for (let j = 0; j < n; j += 1) s += cov[i][j] * w[j];
      mrc[i] = s;
      totalVar += w[i] * s;
    }
    const targetRc = totalVar / n;
    const next = w.map((wi, i) => {
      const rc = wi * mrc[i];
      if (rc <= 1e-14) return wi;
      const factor = Math.sqrt(targetRc / rc);
      return wi * Math.min(2.0, Math.max(0.5, factor));
    });
    const norm = next.reduce((a, b) => a + b, 0);
    w = next.map((x) => x / Math.max(1e-12, norm));
  }

  return projectToBoundedSimplex(w, maxWeight);
}

/**
 * Pure Classical Markowitz / Global Min-Variance / Risk-Parity Long-Only Solver.
 * Shared directly between the Live Auto-Rebalance UI and the Backtest Engine.
 */
export function solveMarkowitzWeights(
  assetReturns: number[][],
  options: {
    method?: RebalanceMethod;
    riskFreeAnnualRate?: number;
    maxWeight?: number;
    shrinkage?: number;
    seedWeights?: number[];
  } = {}
): MarkowitzSolverResult {
  const n = assetReturns.length;
  if (n === 0) {
    return {
      weights: [],
      expectedAnnualReturnPct: 0,
      expectedAnnualVolPct: 0,
      expectedSharpe: 0,
      usedFallbackMinVar: false,
      frontierPoints: [],
    };
  }

  const method = options.method ?? 'MARKOWITZ_MAX_SHARPE';
  const rfAnnual = options.riskFreeAnnualRate ?? 0.3;
  const rfDaily = rfAnnual / TRADING_DAYS_PER_YEAR;
  const maxWeight = Math.min(1, Math.max(1 / n, options.maxWeight ?? 0.45));
  const shrinkage = options.shrinkage ?? 0.25;

  const { mu, cov } = computeMeanAndShrunkCovariance(assetReturns, shrinkage);

  if (n === 1) {
    const stats = portfolioStats([1], mu, cov, rfDaily);
    return {
      weights: [1],
      expectedAnnualReturnPct: stats.meanDaily * TRADING_DAYS_PER_YEAR * 100,
      expectedAnnualVolPct: stats.volDaily * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100,
      expectedSharpe: stats.sharpeAnnual,
      usedFallbackMinVar: false,
      frontierPoints: [
        {
          volPct: stats.volDaily * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100,
          returnPct: stats.meanDaily * TRADING_DAYS_PER_YEAR * 100,
          sharpe: stats.sharpeAnnual,
        },
      ],
    };
  }

  const gmvWeights = solveMinVarianceWeights(cov, maxWeight);
  const rpWeights = solveRiskParityWeights(cov, maxWeight);
  const eqWeights = projectToBoundedSimplex(Array(n).fill(1 / n), maxWeight);

  // Build clean 9-point efficient frontier by sweeping risk-aversion gamma in max_w (w^T mu - 0.5 * gamma * w^T Cov w)
  const gammas = [0.25, 0.75, 1.5, 3, 6, 12, 25, 60, 200];
  const frontierPoints: MarkowitzFrontierPoint[] = [];
  let bestSharpeWeights = gmvWeights;
  let bestSharpeVal = portfolioStats(gmvWeights, mu, cov, rfDaily).sharpeAnnual;

  const evalAndKeep = (cand: number[]) => {
    const st = portfolioStats(cand, mu, cov, rfDaily);
    if (st.sharpeAnnual > bestSharpeVal) {
      bestSharpeVal = st.sharpeAnnual;
      bestSharpeWeights = cand;
    }
    return st;
  };
  evalAndKeep(rpWeights);
  evalAndKeep(eqWeights);
  if (options.seedWeights && options.seedWeights.length === n) {
    evalAndKeep(projectToBoundedSimplex(options.seedWeights, maxWeight));
  }
  // Evaluate each asset's feasible vertex so high-Sharpe risky sleeves aren't shadowed by a zero-vol cash sleeve
  for (let k = 0; k < n; k += 1) {
    const vertex = new Array<number>(n).fill(0);
    vertex[k] = 1;
    evalAndKeep(projectToBoundedSimplex(vertex, maxWeight));
  }

  for (const gamma of gammas) {
    let w = [...gmvWeights];
    for (let iter = 0; iter < 150; iter += 1) {
      const grad = new Array<number>(n).fill(0);
      let curObj = 0;
      let gradSq = 0;
      for (let i = 0; i < n; i += 1) {
        let covW = 0;
        for (let j = 0; j < n; j += 1) covW += cov[i][j] * w[j];
        grad[i] = mu[i] - gamma * covW;
        curObj += w[i] * mu[i] - 0.5 * gamma * w[i] * covW;
        gradSq += grad[i] * grad[i];
      }
      const gNorm = Math.sqrt(Math.max(1e-24, gradSq));
      let step = 0.3;
      let moved = false;
      for (let ls = 0; ls < 18; ls += 1) {
        const cand = projectToBoundedSimplex(
          w.map((wi, idx) => wi + (step * grad[idx]) / gNorm),
          maxWeight
        );
        let nextObj = 0;
        for (let i = 0; i < n; i += 1) {
          let covW = 0;
          for (let j = 0; j < n; j += 1) covW += cov[i][j] * cand[j];
          nextObj += cand[i] * mu[i] - 0.5 * gamma * cand[i] * covW;
        }
        if (nextObj > curObj + 1e-14) {
          w = cand;
          moved = true;
          break;
        }
        step *= 0.5;
      }
      if (!moved) break;
    }
    const st = evalAndKeep(w);
    frontierPoints.push({
      volPct: Number((st.volDaily * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100).toFixed(2)),
      returnPct: Number((st.meanDaily * TRADING_DAYS_PER_YEAR * 100).toFixed(2)),
      sharpe: Number(st.sharpeAnnual.toFixed(3)),
    });
  }

  let finalWeights = eqWeights;
  let usedFallbackMinVar = false;

  if (method === 'MIN_VARIANCE') {
    finalWeights = gmvWeights;
  } else if (method === 'RISK_PARITY') {
    finalWeights = rpWeights;
  } else {
    // MARKOWITZ_MAX_SHARPE: check if any asset exceeds risk-free rate
    const maxExcess = Math.max(...mu.map((m) => m - rfDaily));
    if (maxExcess <= 1e-9) {
      // Defensive regime: fall back to Global Minimum Variance instead of noisy negative Sharpe
      finalWeights = gmvWeights;
      usedFallbackMinVar = true;
    } else {
      // Direct projected gradient ascent on Sharpe ratio starting from best frontier seed
      let w = [...bestSharpeWeights];
      let curStats = portfolioStats(w, mu, cov, rfDaily);
      for (let iter = 0; iter < 180; iter += 1) {
        const excess = curStats.meanDaily - rfDaily;
        const covW = new Array<number>(n).fill(0);
        for (let i = 0; i < n; i += 1) {
          let s = 0;
          for (let j = 0; j < n; j += 1) s += cov[i][j] * w[j];
          covW[i] = s;
        }
        // d/dw [ (mu^T w - rf) / sqrt(w^T Cov w) ] = (mu * var - excess * Cov w) / vol^3
        const invVol3 = 1 / Math.max(1e-14, curStats.varDaily * curStats.volDaily);
        const grad = new Array<number>(n).fill(0);
        let gradNorm = 0;
        for (let i = 0; i < n; i += 1) {
          grad[i] = (mu[i] * curStats.varDaily - excess * covW[i]) * invVol3;
          gradNorm += grad[i] * grad[i];
        }
        const scale = Math.sqrt(Math.max(1e-18, gradNorm));
        let step = 0.25;
        let moved = false;
        for (let ls = 0; ls < 18; ls += 1) {
          const cand = projectToBoundedSimplex(
            w.map((wi, idx) => wi + (step * grad[idx]) / scale),
            maxWeight
          );
          const candStats = portfolioStats(cand, mu, cov, rfDaily);
          if (candStats.sharpeAnnual > curStats.sharpeAnnual + 1e-9) {
            w = cand;
            curStats = candStats;
            moved = true;
            break;
          }
          step *= 0.5;
        }
        if (!moved) break;
      }
      finalWeights = w;
    }
  }

  const finalStats = portfolioStats(finalWeights, mu, cov, rfDaily);
  frontierPoints.sort((a, b) => a.volPct - b.volPct);

  return {
    weights: finalWeights,
    expectedAnnualReturnPct: finalStats.meanDaily * TRADING_DAYS_PER_YEAR * 100,
    expectedAnnualVolPct: finalStats.volDaily * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100,
    expectedSharpe: finalStats.sharpeAnnual,
    usedFallbackMinVar,
    frontierPoints,
  };
}

/**
 * Computes live Sharpe Ratio, Maximum Drawdown, Sortino, Volatility, and reconstructed
 * equity/drawdown series strictly from the user's CURRENT active portfolio assets & real history.
 */
export function computeLivePortfolioRiskMetrics(
  vault: VaultState,
  ctx: PrecomputedMarket,
  options: { lookbackDays?: number; riskFreeAnnualRate?: number } = {}
): LivePortfolioRiskReport {
  const lookbackDays = options.lookbackDays ?? 250;
  const rfAnnual =
    options.riskFreeAnnualRate ??
    (ctx.fixedIncomeYieldSummary?.effectiveAnnualRatePct
      ? ctx.fixedIncomeYieldSummary.effectiveAnnualRatePct / 100
      : 0.3);
  const rfDaily = rfAnnual / TRADING_DAYS_PER_YEAR;

  const goldSymbol = ctx.goldBenchmarkSymbol || 'عیار';
  const goldBars = findBarsForSymbol(ctx.datasets, goldSymbol);

  interface SleeveDef {
    id: string;
    symbol: string;
    labelFa: string;
    kind: 'POSITION' | 'GOLD' | 'FIXED_INCOME';
    valueToman: number;
    bars?: SanitizedBar[];
    priceByDate?: Map<string, number>;
  }

  const sleeves: SleeveDef[] = [];

  for (const pos of Object.values(vault.positions)) {
    if (pos.shares <= 0) continue;
    const bars = findBarsForSymbol(ctx.datasets, pos.symbol);
    const latestPrice = getLatestPriceFromBars(bars) || pos.avgCost;
    const val = pos.shares * latestPrice;
    if (val <= 0) continue;
    const spec = resolveAssetSpec(pos.symbol);
    const priceByDate = new Map<string, number>();
    if (bars) {
      for (const b of bars) {
        const p = b.adjFinal || b.adjClose || 0;
        if (p > 0) priceByDate.set(b.date, p);
      }
    }
    sleeves.push({
      id: `pos:${pos.symbol}`,
      symbol: pos.symbol,
      labelFa: spec ? `${pos.symbol} (${spec.nameFa})` : pos.symbol,
      kind: 'POSITION',
      valueToman: val,
      bars,
      priceByDate,
    });
  }

  const latestGoldPrice = getLatestPriceFromBars(goldBars);
  const totalGoldVal = Math.max(
    0,
    resolveVaultGoldValuesToman(vault, latestGoldPrice).totalGoldToman
  );
  if (totalGoldVal > 0) {
    const priceByDate = new Map<string, number>();
    if (goldBars) {
      for (const b of goldBars) {
        const p = b.adjFinal || b.adjClose || 0;
        if (p > 0) priceByDate.set(b.date, p);
      }
    }
    sleeves.push({
      id: `gold:${goldSymbol}`,
      symbol: goldSymbol,
      labelFa: `سپر و پارک طلا (${goldSymbol})`,
      kind: 'GOLD',
      valueToman: totalGoldVal,
      bars: goldBars,
      priceByDate,
    });
  }

  const totalFixedVal = Math.max(
    0,
    (vault.freeCash || 0) + (vault.lockedTrancheReserve || 0) + (vault.safeSkimVault || 0)
  );
  if (totalFixedVal > 0) {
    sleeves.push({
      id: 'fixed:income',
      symbol: 'درآمد ثابت',
      labelFa: 'صندوق درآمد ثابت و ذخیره نقد',
      kind: 'FIXED_INCOME',
      valueToman: totalFixedVal,
    });
  }

  const totalPortfolioValueToman = sleeves.reduce((s, x) => s + x.valueToman, 0);
  if (totalPortfolioValueToman <= 0 || sleeves.length === 0) {
    return {
      hasRealHistory: false,
      isCashOnlyPortfolio: false,
      observationsCount: 0,
      totalPortfolioValueToman: 0,
      riskFreeAnnualPct: rfAnnual * 100,
      sharpeRatio: 0,
      rawReturnToVolRatio: 0,
      sortinoRatio: 0,
      maxDrawdownPct: 0,
      currentDrawdownPct: 0,
      annualizedReturnPct: 0,
      annualizedVolPct: 0,
      calmarRatio: 0,
      peakJDate: null,
      troughJDate: null,
      sharpeGradeFa: 'سبد خالی',
      riskSummaryFa: 'هنوز دارایی فعالی در دفتر حساب ثبت نشده است.',
      equitySeries: [],
      assetRisks: [],
    };
  }

  const riskySleeves = sleeves.filter((s) => s.kind !== 'FIXED_INCOME');
  const riskyWithBars = riskySleeves.filter((s) => s.priceByDate && s.priceByDate.size >= 10);

  if (ctx.calendar.length < 15 || (riskySleeves.length > 0 && riskyWithBars.length === 0)) {
    return {
      hasRealHistory: false,
      isCashOnlyPortfolio: riskySleeves.length === 0,
      observationsCount: 0,
      totalPortfolioValueToman,
      riskFreeAnnualPct: rfAnnual * 100,
      sharpeRatio: 0,
      rawReturnToVolRatio: 0,
      sortinoRatio: 0,
      maxDrawdownPct: 0,
      currentDrawdownPct: 0,
      annualizedReturnPct: riskySleeves.length === 0 ? rfAnnual * 100 : 0,
      annualizedVolPct: 0,
      calmarRatio: 0,
      peakJDate: null,
      troughJDate: null,
      sharpeGradeFa: riskySleeves.length === 0 ? '۱۰۰٪ درآمد ثابت (بدون نوسان)' : 'دیتای تاریخی ناکافی',
      riskSummaryFa:
        riskySleeves.length === 0
          ? 'کل دارایی فعلی در درآمد ثابت و نقد است؛ افت سرمایه (Drawdown) صفر و نوسان ناچیز است.'
          : 'برای محاسبه واقعی شارپ و حداکثر افت سرمایه، دیتای تاریخی واقعی نمادهای سبد را از تلگرام یا CSV وارد کنید.',
      equitySeries: [],
      assetRisks: sleeves.map((s) => ({
        id: s.id,
        symbol: s.symbol,
        labelFa: s.labelFa,
        kind: s.kind,
        valueToman: s.valueToman,
        weightPct: (s.valueToman / totalPortfolioValueToman) * 100,
        annualizedVolPct: 0,
        standaloneMaxDdPct: 0,
        hasRealBars: Boolean(s.priceByDate && s.priceByDate.size >= 10),
      })),
    };
  }

  const recentCalendar = ctx.calendar.slice(-Math.min(ctx.calendar.length, lookbackDays + 1));

  // Build aligned daily returns per sleeve using forward-filled last valid price (zero fabrication)
  const lastPriceById = new Map<string, number>();
  const sleeveDailyRets = new Map<string, number[]>();
  const sleeveIndices = new Map<string, number[]>();
  for (const s of sleeves) {
    sleeveDailyRets.set(s.id, []);
    sleeveIndices.set(s.id, [1]);
  }

  const validDays: { date: string; jDate: string }[] = [];
  const portDailyRets: number[] = [];
  const rawSeries: LivePortfolioEquityPoint[] = [];

  let equityIndex = 100;
  let peakEquity = 100;
  let peakJDate = recentCalendar[0]?.jDate ?? null;
  let maxDd = 0;
  let maxDdPeakJDate: string | null = null;
  let maxDdTroughJDate: string | null = null;
  let activePeakJDate = peakJDate;

  for (let dIdx = 0; dIdx < recentCalendar.length; dIdx += 1) {
    const day = recentCalendar[dIdx];
    let hasAllPrimary = true;
    for (const s of riskyWithBars) {
      const p = s.priceByDate?.get(day.date);
      if (p && p > 0) {
        lastPriceById.set(s.id, p);
      } else if (!lastPriceById.has(s.id)) {
        hasAllPrimary = false;
      }
    }
    if (!hasAllPrimary) continue;

    if (validDays.length === 0) {
      validDays.push(day);
      activePeakJDate = day.jDate;
      peakJDate = day.jDate;
      rawSeries.push({
        date: day.date,
        jDate: day.jDate,
        equityIndex: 100,
        drawdownPct: 0,
      });
      // Save initial prices as previous prices
      for (const s of riskyWithBars) {
        const p = s.priceByDate?.get(day.date) ?? lastPriceById.get(s.id)!;
        lastPriceById.set(`${s.id}:prev`, p);
      }
      continue;
    }

    let portRet = 0;
    for (const s of sleeves) {
      const w = s.valueToman / totalPortfolioValueToman;
      let r = 0;
      if (s.kind === 'FIXED_INCOME') {
        r = rfDaily;
      } else if (s.priceByDate && s.priceByDate.size >= 10) {
        const curP = s.priceByDate.get(day.date) ?? lastPriceById.get(s.id)!;
        const prevP = lastPriceById.get(`${s.id}:prev`) ?? curP;
        r = prevP > 0 ? curP / prevP - 1 : 0;
        lastPriceById.set(`${s.id}:prev`, curP);
      } else {
        r = 0;
      }
      portRet += w * r;
      sleeveDailyRets.get(s.id)!.push(r);
      const idxArr = sleeveIndices.get(s.id)!;
      idxArr.push(idxArr[idxArr.length - 1] * (1 + r));
    }

    validDays.push(day);
    portDailyRets.push(portRet);
    equityIndex = equityIndex * (1 + portRet);
    if (equityIndex > peakEquity) {
      peakEquity = equityIndex;
      activePeakJDate = day.jDate;
    }
    const dd = peakEquity > 0 ? (peakEquity - equityIndex) / peakEquity : 0;
    if (dd > maxDd) {
      maxDd = dd;
      maxDdPeakJDate = activePeakJDate;
      maxDdTroughJDate = day.jDate;
    }
    rawSeries.push({
      date: day.date,
      jDate: day.jDate,
      equityIndex: Number(equityIndex.toFixed(2)),
      drawdownPct: Number((-dd * 100).toFixed(2)),
    });
  }

  const obs = portDailyRets.length;
  if (obs < 10) {
    return {
      hasRealHistory: false,
      isCashOnlyPortfolio: riskyWithBars.length === 0,
      observationsCount: obs,
      totalPortfolioValueToman,
      riskFreeAnnualPct: rfAnnual * 100,
      sharpeRatio: 0,
      rawReturnToVolRatio: 0,
      sortinoRatio: 0,
      maxDrawdownPct: 0,
      currentDrawdownPct: 0,
      annualizedReturnPct: 0,
      annualizedVolPct: 0,
      calmarRatio: 0,
      peakJDate: null,
      troughJDate: null,
      sharpeGradeFa: 'همپوشانی تاریخی ناکافی',
      riskSummaryFa: `تعداد روزهای همپوشان واقعی سبد (${obs} روز) برای محاسبه پایدار شارپ کافی نیست.`,
      equitySeries: [],
      assetRisks: sleeves.map((s) => ({
        id: s.id,
        symbol: s.symbol,
        labelFa: s.labelFa,
        kind: s.kind,
        valueToman: s.valueToman,
        weightPct: (s.valueToman / totalPortfolioValueToman) * 100,
        annualizedVolPct: 0,
        standaloneMaxDdPct: 0,
        hasRealBars: Boolean(s.priceByDate && s.priceByDate.size >= 10),
      })),
    };
  }

  const meanDaily = portDailyRets.reduce((a, b) => a + b, 0) / obs;
  const variance =
    portDailyRets.reduce((s, r) => s + Math.pow(r - meanDaily, 2), 0) / Math.max(1, obs - 1);
  const dailyStd = Math.sqrt(Math.max(0, variance));
  const annualizedVolPct = dailyStd * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100;

  const totalGrowth = equityIndex / 100;
  const years = obs / TRADING_DAYS_PER_YEAR;
  const annualizedReturnPct =
    years > 0 && totalGrowth > 0 ? (Math.pow(totalGrowth, 1 / years) - 1) * 100 : meanDaily * TRADING_DAYS_PER_YEAR * 100;

  const isCashOnly = riskyWithBars.length === 0;
  const sharpeRatio =
    dailyStd > 1e-7
      ? ((meanDaily - rfDaily) / dailyStd) * Math.sqrt(TRADING_DAYS_PER_YEAR)
      : 0;
  const rawReturnToVolRatio =
    dailyStd > 1e-7 ? (meanDaily / dailyStd) * Math.sqrt(TRADING_DAYS_PER_YEAR) : 0;

  const downsideSq =
    portDailyRets.reduce((s, r) => {
      const diff = r - rfDaily;
      return diff < 0 ? s + diff * diff : s;
    }, 0) / Math.max(1, obs);
  const downsideStd = Math.sqrt(downsideSq);
  const sortinoRatio =
    downsideStd > 1e-7
      ? ((meanDaily - rfDaily) / downsideStd) * Math.sqrt(TRADING_DAYS_PER_YEAR)
      : sharpeRatio;

  const maxDrawdownPct = maxDd * 100;
  const currentDrawdownPct = peakEquity > 0 ? ((peakEquity - equityIndex) / peakEquity) * 100 : 0;
  const calmarRatio = maxDrawdownPct > 0.1 ? annualizedReturnPct / maxDrawdownPct : 0;

  // Downsample equitySeries cleanly to <= 90 points while preserving first & last
  const maxPts = 90;
  let equitySeries = rawSeries;
  if (rawSeries.length > maxPts) {
    const stride = (rawSeries.length - 1) / (maxPts - 1);
    const sampled: LivePortfolioEquityPoint[] = [];
    for (let k = 0; k < maxPts; k += 1) {
      sampled.push(rawSeries[Math.round(k * stride)]);
    }
    equitySeries = sampled;
  }

  const assetRisks: LiveAssetRiskItem[] = sleeves
    .map((s) => {
      const rets = sleeveDailyRets.get(s.id) ?? [];
      const idxArr = sleeveIndices.get(s.id) ?? [1];
      let aVol = 0;
      if (rets.length > 2) {
        const m = rets.reduce((a, b) => a + b, 0) / rets.length;
        const v = rets.reduce((acc, r) => acc + Math.pow(r - m, 2), 0) / Math.max(1, rets.length - 1);
        aVol = Math.sqrt(Math.max(0, v)) * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100;
      }
      let pPeak = idxArr[0] || 1;
      let aMaxDd = 0;
      for (const val of idxArr) {
        if (val > pPeak) pPeak = val;
        const d = pPeak > 0 ? (pPeak - val) / pPeak : 0;
        if (d > aMaxDd) aMaxDd = d;
      }
      return {
        id: s.id,
        symbol: s.symbol,
        labelFa: s.labelFa,
        kind: s.kind,
        valueToman: s.valueToman,
        weightPct: (s.valueToman / totalPortfolioValueToman) * 100,
        annualizedVolPct: aVol,
        standaloneMaxDdPct: aMaxDd * 100,
        hasRealBars: s.kind === 'FIXED_INCOME' || Boolean(s.priceByDate && s.priceByDate.size >= 10),
      };
    })
    .sort((a, b) => b.weightPct - a.weightPct);

  let sharpeGradeFa = 'متعادل';
  if (isCashOnly) sharpeGradeFa = '۱۰۰٪ درآمد ثابت';
  else if (sharpeRatio >= 1.5) sharpeGradeFa = 'عالی (بازده مازاد پرقدرت)';
  else if (sharpeRatio >= 0.8) sharpeGradeFa = 'خوب (بهینه نسبت به ریسک)';
  else if (sharpeRatio >= 0.2) sharpeGradeFa = 'متوسط (قابل بهبود با بازتوزیع)';
  else sharpeGradeFa = 'ضعیف (ریسک بالا نسبت به سود بدون‌ریسک)';

  const riskSummaryFa = isCashOnly
    ? 'سبد فعلی کاملاً در درآمد ثابت قرار دارد و ریسک نوسانی ندارد.'
    : `بر اساس ${obs} روز معاملاتی واقعی اخیر، نسبت شارپ مازاد ${sharpeRatio.toFixed(2)} و حداکثر افت سرمایه تاریخی ${maxDrawdownPct.toFixed(1)}٪ بوده است.`;

  return {
    hasRealHistory: true,
    isCashOnlyPortfolio: isCashOnly,
    observationsCount: obs,
    totalPortfolioValueToman,
    riskFreeAnnualPct: rfAnnual * 100,
    sharpeRatio,
    rawReturnToVolRatio,
    sortinoRatio,
    maxDrawdownPct,
    currentDrawdownPct,
    annualizedReturnPct,
    annualizedVolPct,
    calmarRatio,
    peakJDate: maxDdPeakJDate ?? peakJDate,
    troughJDate: maxDdTroughJDate,
    sharpeGradeFa,
    riskSummaryFa,
    equitySeries,
    assetRisks,
  };
}

/**
 * Evaluates ADTV participation & square-root market-impact slippage warning for a live order.
 */
export function evaluateAdtvSlippageAlert(params: {
  symbol: string;
  side: 'BUY' | 'SELL';
  orderShares: number;
  priceToman: number;
  bars?: SanitizedBar[];
  adtvSharesOverride?: number;
  warningThresholdPct?: number;
  criticalThresholdPct?: number;
}): AdtvSlippageAssessment {
  const {
    symbol,
    side,
    orderShares,
    priceToman,
    bars,
    adtvSharesOverride,
    warningThresholdPct = 5,
    criticalThresholdPct = 10,
  } = params;

  const cleanShares = Math.max(0, Number.isFinite(orderShares) ? orderShares : 0);
  const cleanPrice = Math.max(0, Number.isFinite(priceToman) ? priceToman : 0);
  const orderValueToman = cleanShares * cleanPrice;

  const activeBars = (bars ?? []).filter((b) => b.volume > 0).slice(-20);
  const computedAdtvShares =
    activeBars.length > 0
      ? activeBars.reduce((acc, b) => acc + b.volume, 0) / activeBars.length
      : 0;
  const adtvShares =
    adtvSharesOverride && adtvSharesOverride > 0 ? adtvSharesOverride : computedAdtvShares;

  const adtvValueToman =
    activeBars.length > 0
      ? activeBars.reduce(
          (acc, b) => acc + b.volume * (b.adjFinal || b.adjClose || cleanPrice),
          0
        ) / activeBars.length
      : adtvShares * cleanPrice;

  const median20Shares =
    activeBars.length > 0 ? medianOf(activeBars.map((b) => b.volume)) : adtvShares;
  const median20ValueToman =
    activeBars.length > 0
      ? medianOf(
          activeBars.map((b) => b.volume * (b.adjFinal || b.adjClose || cleanPrice))
        )
      : adtvValueToman;

  // Realized 20-day daily volatility (%) for Almgren-Chriss square-root impact model
  let dailyVolPct = 1.8;
  if (activeBars.length >= 5) {
    const rets: number[] = [];
    for (let i = 1; i < activeBars.length; i += 1) {
      const prev = activeBars[i - 1].adjFinal || activeBars[i - 1].adjClose || 0;
      const cur = activeBars[i].adjFinal || activeBars[i].adjClose || 0;
      if (prev > 0 && cur > 0) rets.push(cur / prev - 1);
    }
    if (rets.length >= 3) {
      const m = rets.reduce((a, b) => a + b, 0) / rets.length;
      const v = rets.reduce((s, r) => s + Math.pow(r - m, 2), 0) / Math.max(1, rets.length - 1);
      dailyVolPct = Math.max(1.0, Math.min(6.0, Math.sqrt(Math.max(0, v)) * 100));
    }
  }

  if (cleanShares <= 0 || adtvShares <= 0) {
    return {
      symbol,
      side,
      severity: 'NO_DATA',
      orderShares: cleanShares,
      orderValueToman,
      adtvShares: Math.round(adtvShares),
      adtvValueToman: Math.round(adtvValueToman),
      median20Shares: Math.round(median20Shares),
      median20ValueToman: Math.round(median20ValueToman),
      pctOfAdtvShares: 0,
      pctOfAdtvValue: 0,
      pctOfMedianValue: 0,
      estimatedSlippagePct: 0,
      estimatedSlippageToman: 0,
      dailyVolatilityPct: dailyVolPct,
      warningThresholdPct,
      criticalThresholdPct,
      recommendedMaxSingleDayShares: 0,
      recommendedSplitDays: 1,
      blockTradeOutlierDetected: false,
      headlineFa: 'داده حجم معاملات روزانه (ADTV) برای این نماد در دسترس نیست',
      detailFa:
        'برای فعال‌شدن سنجش خودکار لغزش قیمت (ADTV)، دیتای واقعی بازار این نماد را بارگذاری کنید.',
    };
  }

  const pctOfAdtvShares = (cleanShares / adtvShares) * 100;
  const pctOfAdtvValue = adtvValueToman > 0 ? (orderValueToman / adtvValueToman) * 100 : pctOfAdtvShares;
  const pctOfMedianValue =
    median20ValueToman > 0 ? (orderValueToman / median20ValueToman) * 100 : pctOfAdtvValue;
  const blockTradeOutlierDetected = adtvShares > median20Shares * 1.6 && median20Shares > 0;

  // Square-root market impact model: half-spread (0.12%) + 0.45 * dailyVol * sqrt(participation)
  const participationFrac = cleanShares / adtvShares;
  const estimatedSlippagePct = Math.min(
    8.5,
    0.12 + dailyVolPct * 0.45 * Math.sqrt(Math.max(0, participationFrac))
  );
  const estimatedSlippageToman = orderValueToman * (estimatedSlippagePct / 100);

  const recommendedMaxSingleDayShares = Math.max(
    1,
    Math.floor(adtvShares * (warningThresholdPct / 100))
  );
  const recommendedSplitDays = Math.max(
    1,
    Math.ceil(cleanShares / recommendedMaxSingleDayShares)
  );

  let severity: AdtvSlippageSeverity = 'SAFE';
  if (pctOfAdtvShares >= criticalThresholdPct) severity = 'CRITICAL';
  else if (pctOfAdtvShares >= warningThresholdPct) severity = 'WARNING';

  const sideVerb = side === 'BUY' ? 'خرید' : 'فروش';
  let headlineFa = `حجم ${sideVerb} در محدوده ایمن نقدشوندگی (${pctOfAdtvShares.toFixed(1)}٪ از ADTV)`;
  let detailFa = `سفارش شما کمتر از آستانه ${warningThresholdPct}٪ میانگین حجم روزانه ۲۰ روزه است و ریسک لغزش قیمت پایین ارزیابی می‌شود.`;

  if (severity === 'CRITICAL') {
    headlineFa = `اخطار بحرانی لغزش قیمت (Slippage): سفارش ${sideVerb} معادل ${pctOfAdtvShares.toFixed(1)}٪ حجم روزانه بازار (ADTV) است`;
    detailFa = `ارسال یکجای این سفارش در نماد «${symbol}» به احتمال زیاد باعث پرش قیمت (~${estimatedSlippagePct.toFixed(2)}٪ لغزش) و تشکیل صف می‌شود. پیشنهاد می‌شود سفارش را در حداقل ${recommendedSplitDays} روز کاری (سقف ${recommendedMaxSingleDayShares.toLocaleString('en-US')} سهم در روز) خرد کنید.`;
  } else if (severity === 'WARNING') {
    headlineFa = `هشدار لغزش قیمت: حجم ${sideVerb} معادل ${pctOfAdtvShares.toFixed(1)}٪ از ADTV روزانه «${symbol}» است`;
    detailFa = `برای جلوگیری از اثرگذاری روی اردربوک و لغزش تخمینی ~${estimatedSlippagePct.toFixed(2)}٪، سفارش را با قیمت محدود (Limit) و در ${recommendedSplitDays} پله زمانی اجرا کنید.`;
  }

  return {
    symbol,
    side,
    severity,
    orderShares: cleanShares,
    orderValueToman,
    adtvShares: Math.round(adtvShares),
    adtvValueToman: Math.round(adtvValueToman),
    median20Shares: Math.round(median20Shares),
    median20ValueToman: Math.round(median20ValueToman),
    pctOfAdtvShares,
    pctOfAdtvValue,
    pctOfMedianValue,
    estimatedSlippagePct,
    estimatedSlippageToman,
    dailyVolatilityPct: dailyVolPct,
    warningThresholdPct,
    criticalThresholdPct,
    recommendedMaxSingleDayShares,
    recommendedSplitDays,
    blockTradeOutlierDetected,
    headlineFa,
    detailFa,
  };
}

const METHOD_LABELS_FA: Record<RebalanceMethod, string> = {
  MARKOWITZ_MAX_SHARPE: 'مارکویتز کلاسیک (حداکثر نسبت شارپ)',
  MIN_VARIANCE: 'حداقل واریانس سراسری (Global Min-Variance)',
  RISK_PARITY: 'توازن ریسک برابر (Risk Parity / ERC)',
};

/**
 * Generates an actionable Classical Markowitz / Min-Variance / Risk-Parity
 * auto-rebalancing plan for the user's current active portfolio holdings.
 */
export function computeMarkowitzRebalancePlan(
  vault: VaultState,
  ctx: PrecomputedMarket,
  options: {
    method?: RebalanceMethod;
    maxSingleAssetWeightPct?: number;
    includeGoldAndFixedSleeve?: boolean;
    lookbackDays?: number;
    riskFreeAnnualRate?: number;
  } = {}
): MarkowitzRebalancePlan {
  const method = options.method ?? 'MARKOWITZ_MAX_SHARPE';
  const maxSingleAssetWeightPct = options.maxSingleAssetWeightPct ?? 45;
  const includeGoldAndFixedSleeve = options.includeGoldAndFixedSleeve ?? true;
  const lookbackDays = options.lookbackDays ?? 120;
  const rfAnnual =
    options.riskFreeAnnualRate ??
    (ctx.fixedIncomeYieldSummary?.effectiveAnnualRatePct
      ? ctx.fixedIncomeYieldSummary.effectiveAnnualRatePct / 100
      : 0.3);
  const rfDaily = rfAnnual / TRADING_DAYS_PER_YEAR;

  interface CandidateAsset {
    id: string;
    symbol: string;
    labelFa: string;
    kind: 'POSITION' | 'GOLD' | 'FIXED_INCOME';
    valueToman: number;
    latestPriceToman: number;
    priceByDate?: Map<string, number>;
  }

  const assets: CandidateAsset[] = [];

  for (const pos of Object.values(vault.positions)) {
    if (pos.shares <= 0) continue;
    const bars = findBarsForSymbol(ctx.datasets, pos.symbol);
    const latestPrice = getLatestPriceFromBars(bars) || pos.avgCost;
    const val = pos.shares * latestPrice;
    if (val <= 0) continue;
    const priceByDate = new Map<string, number>();
    if (bars) {
      for (const b of bars) {
        const p = b.adjFinal || b.adjClose || 0;
        if (p > 0) priceByDate.set(b.date, p);
      }
    }
    if (priceByDate.size < 20) continue;
    const spec = resolveAssetSpec(pos.symbol);
    assets.push({
      id: `pos:${pos.symbol}`,
      symbol: pos.symbol,
      labelFa: spec ? `${pos.symbol} (${spec.nameFa})` : pos.symbol,
      kind: 'POSITION',
      valueToman: val,
      latestPriceToman: latestPrice,
      priceByDate,
    });
  }

  if (includeGoldAndFixedSleeve) {
    const goldSymbol = ctx.goldBenchmarkSymbol || 'عیار';
    const goldBars = findBarsForSymbol(ctx.datasets, goldSymbol);
    const latestGoldPrice = getLatestPriceFromBars(goldBars);
    const goldVal = Math.max(
      0,
      resolveVaultGoldValuesToman(vault, latestGoldPrice).totalGoldToman
    );
    if (goldVal > 0 && goldBars && goldBars.length >= 20) {
      const priceByDate = new Map<string, number>();
      for (const b of goldBars) {
        const p = b.adjFinal || b.adjClose || 0;
        if (p > 0) priceByDate.set(b.date, p);
      }
      assets.push({
        id: `gold:${goldSymbol}`,
        symbol: goldSymbol,
        labelFa: `بخش طلا (${goldSymbol})`,
        kind: 'GOLD',
        valueToman: goldVal,
        latestPriceToman: getLatestPriceFromBars(goldBars) || 1,
        priceByDate,
      });
    }

    const fixedVal = Math.max(
      0,
      (vault.freeCash || 0) + (vault.lockedTrancheReserve || 0) + (vault.safeSkimVault || 0)
    );
    if (fixedVal > 0) {
      assets.push({
        id: 'fixed:income',
        symbol: 'درآمد ثابت',
        labelFa: 'درآمد ثابت و نقد',
        kind: 'FIXED_INCOME',
        valueToman: fixedVal,
        latestPriceToman: 1,
      });
    }
  }

  const totalEvaluatedValueToman = assets.reduce((s, a) => s + a.valueToman, 0);

  if (assets.length < 2 || totalEvaluatedValueToman <= 0 || ctx.calendar.length < 25) {
    return {
      hasEnoughData: false,
      reasonIfUnavailableFa:
        assets.length < 2
          ? 'برای اجرای بهینه‌سازی مارکویتز، حداقل ۲ دارایی با تاریخچه واقعی در سبد لازم است (می‌توانید تیک «لحاظ کردن طلا و درآمد ثابت» را روشن کنید یا چند نماد ثبت نمایید).'
          : 'دیتای تاریخی واقعی برای محاسبه ماتریس کوواریانس کافی نیست (حداقل ۲۵ روز معاملاتی لازم است).',
      method,
      methodLabelFa: METHOD_LABELS_FA[method],
      observationsCount: 0,
      totalEvaluatedValueToman,
      riskFreeAnnualPct: rfAnnual * 100,
      usedFallbackMinVar: false,
      currentExpectedReturnPct: 0,
      targetExpectedReturnPct: 0,
      currentExpectedVolPct: 0,
      targetExpectedVolPct: 0,
      currentExpectedSharpe: 0,
      targetExpectedSharpe: 0,
      maxWeightDriftPct: 0,
      needsRebalance: false,
      actions: [],
      frontierPoints: [],
    };
  }

  const recentCalendar = ctx.calendar.slice(-Math.min(ctx.calendar.length, lookbackDays + 1));
  const lastPrice = new Map<string, number>();
  const returnsMatrix: number[][] = assets.map(() => []);
  let started = false;

  for (const day of recentCalendar) {
    let ready = true;
    for (const a of assets) {
      if (a.kind === 'FIXED_INCOME') continue;
      const p = a.priceByDate?.get(day.date);
      if (p && p > 0) {
        lastPrice.set(a.id, p);
      } else if (!lastPrice.has(a.id)) {
        ready = false;
      }
    }
    if (!ready) continue;

    if (!started) {
      started = true;
      for (const a of assets) {
        if (a.kind !== 'FIXED_INCOME') {
          lastPrice.set(`${a.id}:prev`, lastPrice.get(a.id)!);
        }
      }
      continue;
    }

    for (let idx = 0; idx < assets.length; idx += 1) {
      const a = assets[idx];
      if (a.kind === 'FIXED_INCOME') {
        returnsMatrix[idx].push(rfDaily);
      } else {
        const curP = a.priceByDate?.get(day.date) ?? lastPrice.get(a.id)!;
        const prevP = lastPrice.get(`${a.id}:prev`) ?? curP;
        const r = prevP > 0 ? curP / prevP - 1 : 0;
        lastPrice.set(`${a.id}:prev`, curP);
        returnsMatrix[idx].push(r);
      }
    }
  }

  const obs = returnsMatrix[0]?.length ?? 0;
  if (obs < 18) {
    return {
      hasEnoughData: false,
      reasonIfUnavailableFa: `تعداد روزهای همپوشان واقعی بین دارایی‌های سبد (${obs} روز) کمتر از حداقل ۱۸ روز لازم برای برآورد کوواریانس است.`,
      method,
      methodLabelFa: METHOD_LABELS_FA[method],
      observationsCount: obs,
      totalEvaluatedValueToman,
      riskFreeAnnualPct: rfAnnual * 100,
      usedFallbackMinVar: false,
      currentExpectedReturnPct: 0,
      targetExpectedReturnPct: 0,
      currentExpectedVolPct: 0,
      targetExpectedVolPct: 0,
      currentExpectedSharpe: 0,
      targetExpectedSharpe: 0,
      maxWeightDriftPct: 0,
      needsRebalance: false,
      actions: [],
      frontierPoints: [],
    };
  }

  const currentWeights = assets.map((a) => a.valueToman / totalEvaluatedValueToman);
  const maxWeight = Math.min(1, Math.max(1 / assets.length, maxSingleAssetWeightPct / 100));
  const solved = solveMarkowitzWeights(returnsMatrix, {
    method,
    riskFreeAnnualRate: rfAnnual,
    maxWeight,
    shrinkage: 0.25,
    seedWeights: currentWeights,
  });

  const { mu, cov } = computeMeanAndShrunkCovariance(returnsMatrix, 0.25);
  const currentStats = portfolioStats(currentWeights, mu, cov, rfDaily);

  let maxWeightDriftPct = 0;
  const actions: MarkowitzRebalanceAssetAction[] = assets.map((a, idx) => {
    const currentWeightPct = currentWeights[idx] * 100;
    const targetWeightPct = (solved.weights[idx] ?? 0) * 100;
    const deltaWeightPct = targetWeightPct - currentWeightPct;
    if (Math.abs(deltaWeightPct) > maxWeightDriftPct) {
      maxWeightDriftPct = Math.abs(deltaWeightPct);
    }
    const targetValueToman = (targetWeightPct / 100) * totalEvaluatedValueToman;
    const deltaToman = targetValueToman - a.valueToman;
    const action: 'BUY' | 'SELL' | 'HOLD' =
      Math.abs(deltaWeightPct) < 1.5 ? 'HOLD' : deltaToman > 0 ? 'BUY' : 'SELL';
    const suggestedShares =
      a.latestPriceToman > 0 && action !== 'HOLD'
        ? Math.max(1, Math.round(Math.abs(deltaToman) / a.latestPriceToman))
        : 0;
    const assetVolPct = Math.sqrt(Math.max(0, cov[idx][idx])) * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100;
    const assetRetPct = mu[idx] * TRADING_DAYS_PER_YEAR * 100;

    return {
      id: a.id,
      symbol: a.symbol,
      labelFa: a.labelFa,
      kind: a.kind,
      currentValueToman: a.valueToman,
      currentWeightPct,
      targetWeightPct,
      targetValueToman,
      deltaWeightPct,
      deltaToman,
      action,
      latestPriceToman: a.latestPriceToman,
      suggestedShares,
      annualizedReturnPct: assetRetPct,
      annualizedVolPct: assetVolPct,
    };
  });

  return {
    hasEnoughData: true,
    method,
    methodLabelFa: METHOD_LABELS_FA[method],
    observationsCount: obs,
    totalEvaluatedValueToman,
    riskFreeAnnualPct: rfAnnual * 100,
    usedFallbackMinVar: solved.usedFallbackMinVar,
    currentExpectedReturnPct: currentStats.meanDaily * TRADING_DAYS_PER_YEAR * 100,
    targetExpectedReturnPct: solved.expectedAnnualReturnPct,
    currentExpectedVolPct: currentStats.volDaily * Math.sqrt(TRADING_DAYS_PER_YEAR) * 100,
    targetExpectedVolPct: solved.expectedAnnualVolPct,
    currentExpectedSharpe: currentStats.sharpeAnnual,
    targetExpectedSharpe: solved.expectedSharpe,
    maxWeightDriftPct,
    needsRebalance: maxWeightDriftPct >= 3.0,
    actions,
    frontierPoints: solved.frontierPoints,
  };
}
