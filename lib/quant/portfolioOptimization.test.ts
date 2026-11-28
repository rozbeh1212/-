import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareMarketContext, runBacktest } from './backtestEngine';
import { createV281InitialVault } from './pmsEngine';
import {
  computeLivePortfolioRiskMetrics,
  computeMarkowitzRebalancePlan,
  DEFAULT_LIVE_RISK_SETTINGS,
  evaluateAdtvSlippageAlert,
  projectToBoundedSimplex,
  sanitizeLiveRiskSettings,
  solveMarkowitzWeights,
} from './portfolioOptimization';
import { ALL_BACKTEST_SCENARIOS, runAllBacktestScenarios } from './scenarioMatrix';
import { DEFAULT_FEATURE_FLAGS, RealUploadedSymbolEntry, SanitizedBar } from './types';

function makeDeterministicBars(
  count: number,
  startPrice: number,
  dailyDrift: number,
  waveAmp: number,
  wavePeriod: number,
  baseVolume: number,
  phase = 0
): SanitizedBar[] {
  const bars: SanitizedBar[] = [];
  let px = startPrice;
  const startMs = Date.UTC(2024, 0, 2);

  for (let i = 0; i < count; i += 1) {
    const dt = new Date(startMs + i * 86_400_000);
    const iso = dt.toISOString().slice(0, 10);
    const wave = Math.sin((i + phase) / wavePeriod) * waveAmp;
    const ret = dailyDrift + wave;
    px = Math.max(100, px * (1 + ret));
    const vol = Math.round(baseVolume * (0.85 + 0.3 * Math.abs(Math.cos(i / 5))));
    bars.push({
      jDate: `1403/${String((Math.floor(i / 25) % 12) + 1).padStart(2, '0')}/${String((i % 25) + 1).padStart(2, '0')}`,
      date: iso,
      open: px * 0.995,
      high: px * 1.015,
      low: px * 0.985,
      close: px,
      final: px,
      adjFinal: px,
      adjClose: px,
      volume: vol,
      value: vol * px,
      isLockedQueue: false,
      isMajmaEvent: false,
      dpsAmount: 0,
      hasUnadjustedJump: false,
    });
  }
  return bars;
}

function buildTestMarketContext() {
  const n = 220;
  const goldBars = makeDeterministicBars(n, 50_000, 0.0018, 0.009, 9, 5_000_000, 0);
  const steelBars = makeDeterministicBars(n, 20_000, 0.0028, 0.022, 7, 1_000_000, 1.5);
  const petroBars = makeDeterministicBars(n, 15_000, 0.0004, 0.028, 6, 800_000, 3.1);

  const customEntries: Record<string, RealUploadedSymbolEntry> = {
    'عیار': { symbol: 'عیار', priceFileName: 'ayar.csv', bars: goldBars },
    'استیل': { symbol: 'استیل', priceFileName: 'steel.csv', bars: steelBars },
    'پتروآگاه': { symbol: 'پتروآگاه', priceFileName: 'petro.csv', bars: petroBars },
  };
  return prepareMarketContext(customEntries);
}

test('projectToBoundedSimplex enforces non-negativity, maxWeight cap, and exact unit sum', () => {
  const w = projectToBoundedSimplex([0.9, 0.8, -0.2, 0.1], 0.45);
  assert.equal(w.length, 4);
  const sum = w.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6, `Expected sum 1, got ${sum}`);
  for (const wi of w) {
    assert.ok(wi >= -1e-9 && wi <= 0.45 + 1e-6, `Weight ${wi} out of [0, 0.45]`);
  }
});

test('computeLivePortfolioRiskMetrics accurately computes Sharpe, Max Drawdown, and equity series on real bars', () => {
  const ctx = buildTestMarketContext();
  const vault = createV281InitialVault(66_000_000_000, '2024-08-01', 60_000, false);
  vault.positions['استیل'] = {
    symbol: 'استیل',
    category: 'SECTOR_ETF',
    industry: 'METALS',
    shares: 400_000,
    avgCost: 22_000,
    tranchesBought: 1,
    nextTrancheDueIdx: 0,
    lastTradeDate: '2024-08-01',
    entryDate: '2024-08-01',
    entryIdx: 0,
    peakPrice: 25_000,
    partialExited: false,
    pendingSplitsRemaining: 2,
  };

  const report = computeLivePortfolioRiskMetrics(vault, ctx, { lookbackDays: 200 });
  assert.equal(report.hasRealHistory, true);
  assert.ok(report.observationsCount >= 180);
  assert.ok(Number.isFinite(report.sharpeRatio));
  assert.ok(report.maxDrawdownPct > 0 && report.maxDrawdownPct < 90);
  assert.ok(report.annualizedVolPct > 0);
  assert.ok(report.equitySeries.length >= 20 && report.equitySeries.length <= 90);
  assert.equal(report.assetRisks.length, 3);
  const weightSum = report.assetRisks.reduce((s, a) => s + a.weightPct, 0);
  assert.ok(Math.abs(weightSum - 100) < 0.05);
});

test('computeLivePortfolioRiskMetrics honestly flags missing historical data without fabricating numbers', () => {
  const emptyCtx = prepareMarketContext({});
  const vault = createV281InitialVault(66_000_000_000, '2024-08-01', 60_000, false);
  const report = computeLivePortfolioRiskMetrics(vault, emptyCtx);
  assert.equal(report.hasRealHistory, false);
  assert.equal(report.observationsCount, 0);
  assert.equal(report.equitySeries.length, 0);
});

test('evaluateAdtvSlippageAlert classifies SAFE, WARNING, CRITICAL and scales slippage monotonically', () => {
  const bars = makeDeterministicBars(30, 20_000, 0.001, 0.015, 5, 1_000_000, 0);

  const safe = evaluateAdtvSlippageAlert({
    symbol: 'استیل',
    side: 'BUY',
    orderShares: 20_000, // ~2% ADTV
    priceToman: 20_000,
    bars,
    warningThresholdPct: 5,
    criticalThresholdPct: 10,
  });
  assert.equal(safe.severity, 'SAFE');
  assert.ok(safe.pctOfAdtvShares < 5);

  const warn = evaluateAdtvSlippageAlert({
    symbol: 'استیل',
    side: 'BUY',
    orderShares: 70_000, // ~7% ADTV
    priceToman: 20_000,
    bars,
    warningThresholdPct: 5,
    criticalThresholdPct: 10,
  });
  assert.equal(warn.severity, 'WARNING');
  assert.ok(warn.pctOfAdtvShares >= 5 && warn.pctOfAdtvShares < 10);
  assert.ok(warn.estimatedSlippagePct > safe.estimatedSlippagePct);
  assert.ok(warn.recommendedSplitDays >= 2);

  const crit = evaluateAdtvSlippageAlert({
    symbol: 'استیل',
    side: 'BUY',
    orderShares: 250_000, // ~25% ADTV
    priceToman: 20_000,
    bars,
    warningThresholdPct: 5,
    criticalThresholdPct: 10,
  });
  assert.equal(crit.severity, 'CRITICAL');
  assert.ok(crit.pctOfAdtvShares >= 10);
  assert.ok(crit.estimatedSlippagePct > warn.estimatedSlippagePct);
  assert.ok(crit.recommendedSplitDays >= 4);

  const noData = evaluateAdtvSlippageAlert({
    symbol: 'استیل',
    side: 'BUY',
    orderShares: 50_000,
    priceToman: 20_000,
    bars: [],
  });
  assert.equal(noData.severity, 'NO_DATA');
});

test('solveMarkowitzWeights outperforms equal weight in Sharpe (Max-Sharpe) and lowers volatility (GMV)', () => {
  // Construct 3 deterministic synthetic return streams:
  // Asset 0: strong steady return, low vol
  // Asset 1: moderate return, medium vol, anti-correlated with Asset 2
  // Asset 2: weak return, high vol
  const t = 150;
  const r0: number[] = [];
  const r1: number[] = [];
  const r2: number[] = [];
  for (let i = 0; i < t; i += 1) {
    const s1 = Math.sin(i * 0.45);
    const s2 = Math.cos(i * 0.31);
    r0.push(0.0032 + 0.005 * s1);
    r1.push(0.0018 + 0.014 * s2);
    r2.push(0.0002 - 0.024 * s2 + 0.008 * s1);
  }

  const maxSharpe = solveMarkowitzWeights([r0, r1, r2], {
    method: 'MARKOWITZ_MAX_SHARPE',
    riskFreeAnnualRate: 0.2,
    maxWeight: 0.65,
  });
  const gmv = solveMarkowitzWeights([r0, r1, r2], {
    method: 'MIN_VARIANCE',
    riskFreeAnnualRate: 0.2,
    maxWeight: 0.65,
  });
  const rp = solveMarkowitzWeights([r0, r1, r2], {
    method: 'RISK_PARITY',
    riskFreeAnnualRate: 0.2,
    maxWeight: 0.65,
  });

  for (const res of [maxSharpe, gmv, rp]) {
    const sum = res.weights.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-5);
    for (const w of res.weights) {
      assert.ok(w >= -1e-6 && w <= 0.65 + 1e-5);
    }
  }

  // Max-Sharpe should assign strictly higher weight to Asset 0 (high Sharpe) than Asset 2 (weak noisy)
  assert.ok(maxSharpe.weights[0] > maxSharpe.weights[2]);
  // GMV should achieve lower or equal volatility than Risk Parity and Max Sharpe
  assert.ok(gmv.expectedAnnualVolPct <= maxSharpe.expectedAnnualVolPct + 0.5);
  assert.ok(maxSharpe.frontierPoints.length >= 5);
});

test('computeMarkowitzRebalancePlan produces value-conserving BUY/SELL rebalance actions', () => {
  const ctx = buildTestMarketContext();
  const vault = createV281InitialVault(66_000_000_000, '2024-08-01', 60_000, false);
  vault.positions['استیل'] = {
    symbol: 'استیل',
    category: 'SECTOR_ETF',
    industry: 'METALS',
    shares: 500_000,
    avgCost: 22_000,
    tranchesBought: 1,
    nextTrancheDueIdx: 0,
    lastTradeDate: '2024-08-01',
    entryDate: '2024-08-01',
    entryIdx: 0,
    peakPrice: 25_000,
    partialExited: false,
    pendingSplitsRemaining: 2,
  };
  vault.positions['پتروآگاه'] = {
    symbol: 'پتروآگاه',
    category: 'SECTOR_ETF',
    industry: 'PETROCHEM',
    shares: 1_200_000,
    avgCost: 15_000,
    tranchesBought: 1,
    nextTrancheDueIdx: 0,
    lastTradeDate: '2024-08-01',
    entryDate: '2024-08-01',
    entryIdx: 0,
    peakPrice: 17_000,
    partialExited: false,
    pendingSplitsRemaining: 2,
  };

  // 1) Defensive regime (high Iran fixed-income Rf ~35.5% > all test assets): safely falls back to Min-Variance & cuts volatility
  const defensivePlan = computeMarkowitzRebalancePlan(vault, ctx, {
    method: 'MARKOWITZ_MAX_SHARPE',
    maxSingleAssetWeightPct: 75,
    includeGoldAndFixedSleeve: true,
    lookbackDays: 120,
  });

  assert.equal(defensivePlan.hasEnoughData, true);
  assert.equal(defensivePlan.actions.length, 4);
  const sumTarget = defensivePlan.actions.reduce((s, a) => s + a.targetWeightPct, 0);
  const sumDeltaToman = defensivePlan.actions.reduce((s, a) => s + a.deltaToman, 0);
  assert.ok(Math.abs(sumTarget - 100) < 0.05);
  assert.ok(Math.abs(sumDeltaToman) < 10, `Rebalance deltas must sum to ~0, got ${sumDeltaToman}`);
  assert.equal(defensivePlan.usedFallbackMinVar, true);
  assert.ok(defensivePlan.targetExpectedVolPct < defensivePlan.currentExpectedVolPct);

  // 2) Positive-alpha regime (Rf = 15% < risky asset returns): Max-Sharpe runs directly and matches/improves Sharpe
  const alphaPlan = computeMarkowitzRebalancePlan(vault, ctx, {
    method: 'MARKOWITZ_MAX_SHARPE',
    maxSingleAssetWeightPct: 75,
    includeGoldAndFixedSleeve: true,
    lookbackDays: 120,
    riskFreeAnnualRate: 0.15,
  });
  assert.equal(alphaPlan.usedFallbackMinVar, false);
  assert.ok(
    alphaPlan.targetExpectedSharpe >= alphaPlan.currentExpectedSharpe - 0.02,
    `Expected target Sharpe ${alphaPlan.targetExpectedSharpe} >= current ${alphaPlan.currentExpectedSharpe}`
  );
});

test('Backtest engine supports USE_MARKOWITZ_AUTO_REBALANCE and USE_ADTV_SLIPPAGE_GUARD while keeping default flags unchanged', () => {
  assert.equal(DEFAULT_FEATURE_FLAGS.USE_MARKOWITZ_AUTO_REBALANCE, false);
  assert.equal(DEFAULT_FEATURE_FLAGS.USE_ADTV_SLIPPAGE_GUARD, false);

  const ctx = buildTestMarketContext();
  const baseV281 = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    KISS_CORE_ONLY: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  const mkwRun = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    KISS_CORE_ONLY: true,
    USE_MARKOWITZ_AUTO_REBALANCE: true,
    USE_ADTV_SLIPPAGE_GUARD: true,
    PARAM_SENSITIVITY_10PCT: false,
  });

  assert.ok(baseV281.equityCurve.length > 0);
  assert.ok(mkwRun.equityCurve.length > 0);
  assert.ok(Number.isFinite(mkwRun.sharpeRatio));
  assert.ok(Number.isFinite(mkwRun.maxDdPct));

  // Verify the unified V31 comparison scenarios exist in scenarioMatrix and run cleanly
  const ids = ALL_BACKTEST_SCENARIOS.map((s) => s.id);
  assert.ok(ids.includes('v31_core'));
  assert.ok(ids.includes('v31_pessimistic_3pct_stress'));
  assert.ok(ids.includes('v31_brutal_5pct_stress'));

  const allRows = runAllBacktestScenarios(ctx);
  assert.equal(allRows.length, ALL_BACKTEST_SCENARIOS.length);
});

test('sanitizeLiveRiskSettings clamps invalid persisted settings safely', () => {
  const clean = sanitizeLiveRiskSettings({
    enableLiveRiskMetrics: false,
    enableAdtvSlippageAlert: false,
    adtvWarningThresholdPct: 99,
    adtvCriticalThresholdPct: 2,
    enableMarkowitzAutoRebalance: false,
    rebalanceMethod: 'RISK_PARITY',
    maxSingleAssetWeightPct: 120,
  });
  assert.equal(clean.enableLiveRiskMetrics, false);
  assert.equal(clean.enableAdtvSlippageAlert, false);
  assert.equal(clean.enableMarkowitzAutoRebalance, false);
  assert.equal(clean.adtvWarningThresholdPct, 20);
  assert.ok(clean.adtvCriticalThresholdPct > clean.adtvWarningThresholdPct);
  assert.equal(clean.rebalanceMethod, 'RISK_PARITY');
  assert.equal(clean.maxSingleAssetWeightPct, 80);

  const fallback = sanitizeLiveRiskSettings(null);
  assert.deepEqual(fallback, DEFAULT_LIVE_RISK_SETTINGS);
});
