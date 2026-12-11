import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AcademicBlindBacktestSummary,
  AcademicStrategyEquityPoint,
  AcademicStrategyId,
  AcademicStrategyReport,
} from './academicBlindBacktest';
import { prepareMarketContext } from './backtestEngine';
import { createV281InitialVault } from './pmsEngine';
import { BacktestResult, DailyPriceBar, RealUploadedSymbolEntry } from './types';
import {
  AcademicOverlayConfig,
  combineV32WithAcademicOverlay,
  computeCausalPriorityScore,
  computeTrancheExecutionPlan,
  DEFAULT_ACADEMIC_OVERLAY_CONFIG,
  evaluateAcademicOverlayLiveSignals,
  getActiveAcademicStrategyIds,
  getActiveFourPillarIds,
  getVaultHeldShares,
  normalizeCappedPriorityWeights,
  sanitizeAcademicOverlayConfig,
} from './unifiedAcademicOverlay';

function makeSyntheticCoreBacktest(days = 120): BacktestResult {
  const equityCurve: BacktestResult['equityCurve'] = [];
  let eq = 66_000_000_000;
  for (let i = 0; i < days; i++) {
    const dt = new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
    // Inject a realistic volatile drawdown dip between day 40..54 to verify V32.0 brake + 4-pillar sync
    const dailyRet = i >= 40 && i <= 54 ? (i % 2 === 0 ? -0.026 : -0.008) : 0.0022;
    if (i > 0) eq *= 1 + dailyRet;
    equityCurve.push({
      date: dt,
      jDate: `1403-${String(1 + Math.floor(i / 30)).padStart(2, '0')}-${String(1 + (i % 30)).padStart(2, '0')}`,
      totalEquity: Math.round(eq),
      realEquity: Math.round(eq),
      goldBenchmark: Math.round(66_000_000_000 * Math.pow(1.0015, i)),
      realGoldBenchmark: Math.round(66_000_000_000 * Math.pow(1.0015, i)),
      drawdownPct: 0,
      freeCash: 10_000_000_000,
      lockedReserve: 0,
      safeSkimVault: 0,
      goldShield: 40_000_000_000,
      cpiIndex: 100,
    });
  }
  return {
    blocked: false,
    cagrPct: 48.5,
    realCagrPct: 12.1,
    goldCagrPct: 39.2,
    winRatePct: 64.0,
    maxDdPct: 16.4,
    sharpeRatio: 1.42,
    finalEquity: equityCurve[equityCurve.length - 1].totalEquity,
    totalTrades: 18,
    equityCurve,
    trades: [],
    auditRows: [],
    pnlAttribution: [],
    yearlyPerformance: [],
    goldBenchmarkSymbol: 'عیار',
  };
}

function makeSyntheticAcademicSummary(days = 120): AcademicBlindBacktestSummary {
  const equityCurve: AcademicStrategyEquityPoint[] = [];
  let navCum = 0;
  let vrpCum = 0;
  let imeCum = 0;
  let capCum = 0;

  for (let i = 0; i < days; i++) {
    const dt = new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
    if (i > 0) {
      // VRP & NAV are high-win-rate smooth compounders; IME & CAP are noisier with drawdowns
      vrpCum += i % 9 === 0 ? -0.05 : 0.42;
      navCum += i % 7 === 0 ? -0.08 : 0.34;
      imeCum += i % 3 === 0 ? 0.55 : -0.22;
      capCum += i >= 50 && i <= 65 ? 0.45 : i % 4 === 0 ? -0.35 : 0.12;
    }
    const comb = (navCum + vrpCum + imeCum + capCum) / 4;
    equityCurve.push({
      date: dt,
      jDate: `1403-${String(1 + Math.floor(i / 30)).padStart(2, '0')}-${String(1 + (i % 30)).padStart(2, '0')}`,
      isBlindOos: i >= Math.floor(days * 0.65),
      portfolioValueToman: Math.round(70_000_000_000 * (1 + comb / 100)),
      portfolioReturnPct: Number(comb.toFixed(2)),
      riskFree34ReturnPct: Number((((Math.pow(1.34, i / 252) - 1) * 100)).toFixed(2)),
      goldBenchmarkReturnPct: Number((i * 0.14).toFixed(2)),
      drawdownPct: 0,
      navArbReturnPct: Number(navCum.toFixed(2)),
      vrpReturnPct: Number(vrpCum.toFixed(2)),
      imeLeadLagReturnPct: Number(imeCum.toFixed(2)),
      capitulationReturnPct: Number(capCum.toFixed(2)),
    });
  }

  const makeStrat = (
    id: AcademicStrategyId,
    fullRet: number,
    winRatePct: number,
    sharpeRatio: number,
    maxDrawdownPct: number
  ): AcademicStrategyReport => ({
    id,
    nameFa: id,
    citationFa: 'Test',
    formulaNoteFa: 'Test',
    capitalCapToman: 17_500_000_000,
    cashBufferPct: 10,
    participatingSymbols: ['عیار'],
    fullPeriodReturnPct: fullRet,
    fullPeriodCagrPct: fullRet,
    blindOosReturnPct: fullRet * 0.35,
    blindOosCagrPct: fullRet * 0.35,
    maxDrawdownPct,
    blindOosMaxDdPct: maxDrawdownPct * 0.5,
    sharpeRatio,
    winRatePct,
    profitFactor: 1.8,
    totalTrades: 12,
    blindOosTrades: 5,
    killSwitchTriggers: 0,
    killSwitchRuleFa: 'Test',
    activeStatusNoteFa: 'OK',
  });

  return {
    available: true,
    initialCapitalToman: 70_000_000_000,
    riskFreeRatePct: 34,
    equityRtCostPct: 1.25,
    etfRtCostPct: 0.24,
    totalTradingDays: days,
    inSampleDays: Math.floor(days * 0.65),
    blindOosDays: days - Math.floor(days * 0.65),
    inSampleStartJDate: '1403-01-01',
    inSampleEndJDate: '1403-03-18',
    blindOosStartJDate: '1403-03-19',
    blindOosEndJDate: '1403-04-30',
    blindOosSplitRatioPct: 35,
    goldBenchmarkSymbol: 'عیار',
    loadedSymbolsCount: 5,
    finalCapitalToman: equityCurve[equityCurve.length - 1].portfolioValueToman,
    fullPeriodReturnPct: equityCurve[equityCurve.length - 1].portfolioReturnPct,
    fullPeriodCagrPct: 55,
    blindOosReturnPct: 18,
    blindOosCagrPct: 49,
    blindOosGoldReturnPct: 12,
    blindOosRiskFree34ReturnPct: 11,
    blindOosAlphaVsRfPct: 7,
    maxDrawdownPct: 4.5,
    blindOosMaxDdPct: 2.3,
    sharpeRatio: 1.65,
    blindOosSharpeRatio: 1.52,
    totalTrades: 22,
    blindOosTrades: 8,
    totalKillSwitchBlocks: 1,
    strategies: [
      makeStrat('NAV_BUBBLE_ARB', navCum, 68, 1.8, 3.8),
      makeStrat('VRP_COVERED_CALL', vrpCum, 76, 2.2, 2.9),
      makeStrat('IME_COMMODITY_LEAD_LAG', imeCum, 52, 0.85, 11.4),
      makeStrat('RIGHTS_CAPITULATION_REVERSAL', capCum, 54, 0.72, 10.2),
    ],
    equityCurve,
    recentTrades: [],
  };
}

function makeBars(symbol: string, closeSeries: number[], volumes?: number[]): RealUploadedSymbolEntry {
  const bars: DailyPriceBar[] = closeSeries.map((c, idx) => {
    const dt = new Date(Date.UTC(2024, 0, 1 + idx)).toISOString().slice(0, 10);
    return {
      date: dt,
      jDate: `1403-${String(1 + Math.floor(idx / 30)).padStart(2, '0')}-${String(1 + (idx % 30)).padStart(2, '0')}`,
      open: c,
      high: c * 1.01,
      low: c * 0.99,
      close: c,
      final: c,
      adjFinal: c,
      volume: volumes ? volumes[idx] : 1_000_000,
      value: c * (volumes ? volumes[idx] : 1_000_000),
    };
  });
  return { bars, priceFileName: `PRICE_${symbol}.csv` };
}

test('sanitizeAcademicOverlayConfig clamps allocation strictly to 5..25% and preserves priorityWeightedMode default', () => {
  assert.deepEqual(sanitizeAcademicOverlayConfig(null), DEFAULT_ACADEMIC_OVERLAY_CONFIG);
  assert.equal(DEFAULT_ACADEMIC_OVERLAY_CONFIG.priorityWeightedMode, true);

  const clampedHigh = sanitizeAcademicOverlayConfig({
    enabled: true,
    fourPillarsEnabled: true,
    priorityWeightedMode: false,
    allocationPct: 90,
  });
  assert.equal(clampedHigh.allocationPct, 25);
  assert.equal(clampedHigh.enabled, true);
  assert.equal(clampedHigh.fourPillarsEnabled, true);
  assert.equal(clampedHigh.priorityWeightedMode, false);

  const clampedLow = sanitizeAcademicOverlayConfig({ enabled: true, allocationPct: 1 });
  assert.equal(clampedLow.allocationPct, 5);
  assert.equal(clampedLow.priorityWeightedMode, true);
});

test('computeCausalPriorityScore strictly favors higher win-rate, higher Sharpe, lower drawdown strategies', () => {
  const dailyRf = Math.pow(1.34, 1 / 252) - 1;
  const smoothWinner = Array.from({ length: 50 }, (_, i) => (i % 10 === 0 ? -0.001 : 0.0045));
  const noisyLoser = Array.from({ length: 50 }, (_, i) => (i % 2 === 0 ? 0.015 : -0.022));

  const highScore = computeCausalPriorityScore({
    id: 'VRP_COVERED_CALL',
    pastDailyReturns: smoothWinner,
    dailyRf,
  });
  const lowScore = computeCausalPriorityScore({
    id: 'IME_COMMODITY_LEAD_LAG',
    pastDailyReturns: noisyLoser,
    dailyRf,
  });

  assert.ok(highScore.winProb > lowScore.winProb, 'Smooth winner must have higher Bayesian winProb');
  assert.ok(highScore.rollingMaxDd < lowScore.rollingMaxDd, 'Smooth winner must have lower rollingMaxDd');
  assert.ok(highScore.rawScore > lowScore.rawScore * 2, 'Smooth winner must score significantly higher');
});

test('normalizeCappedPriorityWeights strictly sums to 1.0 and obeys concentration caps', () => {
  // 4 strategies with extreme score skew -> top strategy must be capped at <= 0.55
  const w4 = normalizeCappedPriorityWeights(
    { A: 100, B: 2, C: 1, D: 1 },
    ['A', 'B', 'C', 'D']
  );
  const sum4 = Object.values(w4).reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(sum4 - 1) < 1e-9, `Sum of 4 weights must be 1.0, got ${sum4}`);
  assert.ok(w4.A <= 0.55 + 1e-9, `Single weight cap violated: ${w4.A}`);
  assert.ok(w4.A > w4.B && w4.B > w4.C);

  // 2 strategies with extreme skew -> top capped at <= 0.65
  const w2 = normalizeCappedPriorityWeights({ A: 100, B: 1 }, ['A', 'B']);
  assert.ok(Math.abs(w2.A + w2.B - 1) < 1e-9);
  assert.ok(w2.A <= 0.65 + 1e-9);

  // 1 strategy -> exact 1.0
  const w1 = normalizeCappedPriorityWeights({ A: 5 }, ['A']);
  assert.equal(w1.A, 1);
});

test('computeTrancheExecutionPlan produces exact 1/2/3 tranche splits summing identically to recommendedToman', () => {
  const vault = 66_000_000_000;

  // Large or microstructure-vetoed ticket -> 3 tranches [40, 35, 25]
  const t3 = computeTrancheExecutionPlan({
    recommendedToman: 3_333_333_333,
    totalVaultToman: vault,
    hasMicroVeto: false,
  });
  assert.equal(t3.trancheCount, 3);
  assert.deepEqual(t3.trancheSplitsPct, [40, 35, 25]);
  assert.equal(
    t3.trancheAmountsToman.reduce((a, b) => a + b, 0),
    3_333_333_333
  );
  assert.ok(t3.portfolioPct > 5.0 && t3.portfolioPct < 5.1);

  // Microstructure veto forces 3 tranches even for small ticket
  const tVeto = computeTrancheExecutionPlan({
    recommendedToman: 500_000_000,
    totalVaultToman: vault,
    hasMicroVeto: true,
  });
  assert.equal(tVeto.trancheCount, 3);
  assert.equal(
    tVeto.trancheAmountsToman.reduce((a, b) => a + b, 0),
    500_000_000
  );

  // Medium ticket (1.5B, ~2.27% of vault) -> 2 tranches [50, 50]
  const t2 = computeTrancheExecutionPlan({
    recommendedToman: 1_500_000_001,
    totalVaultToman: vault,
  });
  assert.equal(t2.trancheCount, 2);
  assert.deepEqual(t2.trancheSplitsPct, [50, 50]);
  assert.equal(
    t2.trancheAmountsToman.reduce((a, b) => a + b, 0),
    1_500_000_001
  );

  // Small liquid ticket (600M, ~0.91% of vault) -> 1 tranche [100]
  const t1 = computeTrancheExecutionPlan({
    recommendedToman: 600_000_000,
    totalVaultToman: vault,
  });
  assert.equal(t1.trancheCount, 1);
  assert.deepEqual(t1.trancheSplitsPct, [100]);
  assert.equal(t1.trancheAmountsToman[0], 600_000_000);
});

test('combineV32WithAcademicOverlay is 100% bit-for-bit non-destructive when BOTH Master switches are OFF', () => {
  const core = makeSyntheticCoreBacktest(100);
  const academic = makeSyntheticAcademicSummary(100);
  const offConfig: AcademicOverlayConfig = {
    ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
    enabled: false,
    fourPillarsEnabled: false,
  };

  const res = combineV32WithAcademicOverlay(core, academic, offConfig);
  assert.equal(res.isOverlayActive, false);
  assert.equal(res.isAcademicActive, false);
  assert.equal(res.isFourPillarsActive, false);
  assert.equal(res.hasData, true);
  assert.equal(res.deltaCagrPct, 0);
  assert.equal(res.deltaSharpeRatio, 0);
  assert.equal(res.deltaMaxDdPct, 0);
  assert.equal(res.deltaFinalEquityToman, 0);
  assert.equal(res.combinedFinalEquityToman, Math.round(core.finalEquity));
  assert.equal(res.combinedCagrPct, Number(core.cagrPct.toFixed(2)));
  assert.equal(res.equityCurve.length, core.equityCurve.length);
  for (let i = 0; i < res.equityCurve.length; i++) {
    assert.equal(res.equityCurve[i].combinedEquityToman, res.equityCurve[i].coreEquityToman);
  }
});

test('combineV32WithAcademicOverlay supports Academic ON, 4-Pillar Quant ON, Both ON, and Priority-Weighted vs Equal-Weight', () => {
  const core = makeSyntheticCoreBacktest(120);
  const academic = makeSyntheticAcademicSummary(120);

  const priorityOn: AcademicOverlayConfig = {
    ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
    enabled: true,
    fourPillarsEnabled: false,
    priorityWeightedMode: true,
    allocationPct: 20,
  };
  const equalWeightOn: AcademicOverlayConfig = {
    ...priorityOn,
    priorityWeightedMode: false,
  };
  const onlyPillarsOn: AcademicOverlayConfig = {
    ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
    enabled: false,
    fourPillarsEnabled: true,
    allocationPct: 15,
  };
  const bothOn: AcademicOverlayConfig = {
    ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
    enabled: true,
    fourPillarsEnabled: true,
    priorityWeightedMode: true,
    allocationPct: 15,
  };
  const pillarsOnButAllFourDisabled: AcademicOverlayConfig = {
    ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
    enabled: false,
    fourPillarsEnabled: true,
    pillars: {
      PILLAR1_MICROSTRUCTURE: false,
      PILLAR2_HMM_KALMAN: false,
      PILLAR3_CODAL_NLP: false,
      PILLAR4_HRP_META_DSR: false,
    },
  };

  const resPriority = combineV32WithAcademicOverlay(core, academic, priorityOn);
  const resEqual = combineV32WithAcademicOverlay(core, academic, equalWeightOn);
  const resPil = combineV32WithAcademicOverlay(core, academic, onlyPillarsOn);
  const resBoth = combineV32WithAcademicOverlay(core, academic, bothOn);
  const resZero = combineV32WithAcademicOverlay(core, academic, pillarsOnButAllFourDisabled);

  assert.equal(resPriority.isOverlayActive, true);
  assert.equal(resPriority.priorityWeightedMode, true);
  assert.equal(resEqual.priorityWeightedMode, false);
  assert.ok(resPriority.brakeThrottleDays > 0);
  assert.ok(resPriority.blindOosSummary?.available === true);

  // Priority-Weighted mode must allocate strictly more weight to Priority #1 than Priority #4
  // and outperform equal weight when smooth winners (VRP/NAV) beat noisy strategies (IME/CAP)
  const rank1 = resPriority.strategyContributions[0];
  const rank4 = resPriority.strategyContributions[3];
  assert.equal(rank1.priorityRank, 1);
  assert.equal(rank4.priorityRank, 4);
  assert.ok(
    rank1.allocatedSharePct > rank4.allocatedSharePct,
    `Priority #1 share (${rank1.allocatedSharePct}%) must exceed Priority #4 share (${rank4.allocatedSharePct}%)`
  );
  const sumShares = resPriority.strategyContributions.reduce((acc, c) => acc + c.allocatedSharePct, 0);
  assert.ok(Math.abs(sumShares - 100) <= 0.5, `Active strategy shares must sum to ~100%, got ${sumShares}`);
  assert.ok(
    resPriority.combinedFinalEquityToman > resEqual.combinedFinalEquityToman,
    'Priority-weighted allocation should beat equal weight when higher-win-rate strategies have higher edge'
  );

  // Equal weight gives exact 25% each when all 4 are active
  for (const c of resEqual.strategyContributions) {
    assert.equal(c.allocatedSharePct, 25);
  }

  assert.equal(resPil.isOverlayActive, true);
  assert.equal(resPil.isFourPillarsActive, true);
  assert.ok(
    resPil.pillarContributions.some((p) => p.activeDays > 0),
    'Causal 4-pillar modifiers must engage during volatile drawdown dip'
  );
  assert.notEqual(resPil.combinedFinalEquityToman, resPil.coreFinalEquityToman);

  assert.equal(resBoth.isAcademicActive, true);
  assert.equal(resBoth.isFourPillarsActive, true);
  assert.notEqual(resBoth.combinedFinalEquityToman, resPriority.combinedFinalEquityToman);

  assert.equal(resZero.isOverlayActive, false);
  assert.equal(resZero.deltaFinalEquityToman, 0);
});

test('combineV32WithAcademicOverlay satisfies strict ZERO LOOK-AHEAD causal invariance', () => {
  const core = makeSyntheticCoreBacktest(100);
  const academicBase = makeSyntheticAcademicSummary(100);

  // Clone academic summary and massively shock future days 61..99 ONLY
  const academicShocked: AcademicBlindBacktestSummary = {
    ...academicBase,
    equityCurve: academicBase.equityCurve.map((pt, idx) =>
      idx > 60
        ? {
            ...pt,
            navArbReturnPct: pt.navArbReturnPct - 45,
            vrpReturnPct: pt.vrpReturnPct + 90,
            imeLeadLagReturnPct: pt.imeLeadLagReturnPct + 120,
            capitulationReturnPct: pt.capitulationReturnPct - 35,
          }
        : pt
    ),
  };

  const cfg: AcademicOverlayConfig = {
    ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
    enabled: true,
    fourPillarsEnabled: true,
    priorityWeightedMode: true,
    allocationPct: 20,
  };

  const resBase = combineV32WithAcademicOverlay(core, academicBase, cfg);
  const resShocked = combineV32WithAcademicOverlay(core, academicShocked, cfg);

  // Every single day 0..60 MUST be bit-for-bit identical despite future shock on days 61..99!
  for (let day = 0; day <= 60; day++) {
    assert.equal(
      resBase.equityCurve[day].combinedEquityToman,
      resShocked.equityCurve[day].combinedEquityToman,
      `Look-ahead leak detected at day ${day}!`
    );
  }
  // And day 99 must differ because the shock occurred after day 60
  assert.notEqual(
    resBase.equityCurve[99].combinedEquityToman,
    resShocked.equityCurve[99].combinedEquityToman
  );
});

test('evaluateAcademicOverlayLiveSignals respects ON/OFF switches and ranks unified T+1 queue by priority', () => {
  const n = 50;
  const ayarPrices = Array.from({ length: n }, (_, i) => 10_000 + i * 120 + (i >= n - 5 ? (i - (n - 6)) * 320 : 0));
  const talaPrices = Array.from({ length: n }, (_, i) => (10_000 + i * 120) * (i === n - 1 ? 0.88 : 1.0));
  const fooladPrices = Array.from({ length: n }, (_, i) => 1_000 + (i % 5) * 40 - (i === n - 1 ? 95 : 0));
  const fooladVols = Array.from({ length: n }, (_, i) => (i === n - 1 ? 5_000_000 : 1_000_000));
  const ahromPrices = Array.from({ length: n }, (_, i) => 2_500 * (1 + Math.sin(i * 0.5) * 0.04));

  const ctx = prepareMarketContext({
    'عیار': makeBars('عیار', ayarPrices),
    'طلا': makeBars('طلا', talaPrices),
    'فولاد': makeBars('فولاد', fooladPrices, fooladVols),
    'اهرم': makeBars('اهرم', ahromPrices),
  });
  const vault = createV281InitialVault(70_000_000_000, '2024-02-20', 16_000, false);
  const academicSummary = makeSyntheticAcademicSummary(100);

  // 1) Both OFF -> zero active signals, empty rankedUnifiedQueue, zero presets, zero clipboard lines!
  const offBundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    vault,
    [],
    {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
      enabled: false,
      fourPillarsEnabled: false,
    },
    academicSummary
  );
  assert.equal(offBundle.masterEnabled, false);
  assert.equal(offBundle.fourPillarsEnabled, false);
  assert.equal(offBundle.activeStrategyCount, 0);
  assert.equal(offBundle.activePillarCount, 0);
  assert.equal(offBundle.rankedUnifiedQueue.length, 0);
  assert.equal(offBundle.advisorPresets.length, 0);
  assert.equal(offBundle.clipboardSummaryLines.length, 0);
  assert.equal(offBundle.allSignals.length, 4);
  assert.equal(offBundle.allPillarSignals.length, 4);

  // 2) Both ON with priorityWeightedMode: true -> rankedUnifiedQueue is strictly sorted #1, #2, #3...
  const bothOnBundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    vault,
    [],
    {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
      enabled: true,
      fourPillarsEnabled: true,
      priorityWeightedMode: true,
      allocationPct: 15,
    },
    academicSummary
  );
  assert.equal(bothOnBundle.activeStrategyCount, 4);
  assert.equal(bothOnBundle.activePillarCount, 4);
  assert.ok(bothOnBundle.activeActionableSignals.length >= 1);
  assert.equal(bothOnBundle.advisorPresets.length, bothOnBundle.rankedUnifiedQueue.length);
  for (let i = 0; i < bothOnBundle.rankedUnifiedQueue.length; i++) {
    const item = bothOnBundle.rankedUnifiedQueue[i];
    assert.equal(item.priorityRank, i + 1);
    assert.ok(item.trancheCount >= 1 && item.trancheCount <= 3);
    assert.equal(
      item.trancheAmountsToman.reduce((a, b) => a + b, 0),
      Math.round(item.recommendedToman)
    );
    assert.ok(item.portfolioPct >= 0);
    assert.ok(item.rationaleFa.length > 5);
    if (i > 0) {
      assert.ok(
        bothOnBundle.rankedUnifiedQueue[i - 1].priorityScore >= item.priorityScore,
        'rankedUnifiedQueue must be sorted in descending priorityScore order'
      );
    }
  }

  // Verify Priority #1 strategy gets higher allocated share than Priority #4 in live signals
  assert.equal(bothOnBundle.allSignals[0].priorityRank, 1);
  assert.equal(bothOnBundle.allSignals[3].priorityRank, 4);
  assert.ok(
    bothOnBundle.allSignals[0].allocatedSharePct > bothOnBundle.allSignals[3].allocatedSharePct
  );

  // 3) Individual toggles strictly remove disabled items from live signals & ranked queue
  const disabledStratId = bothOnBundle.activeActionableSignals[0].strategyId;
  const selectiveConfig: AcademicOverlayConfig = {
    ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
    enabled: true,
    fourPillarsEnabled: true,
    strategies: {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG.strategies,
      [disabledStratId]: false,
    },
    pillars: {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG.pillars,
      PILLAR3_CODAL_NLP: false,
    },
  };
  assert.equal(getActiveAcademicStrategyIds(selectiveConfig).length, 3);
  assert.equal(getActiveFourPillarIds(selectiveConfig).length, 3);
  const selectiveBundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    vault,
    [],
    selectiveConfig,
    academicSummary
  );
  assert.equal(
    selectiveBundle.activeActionableSignals.some((s) => s.strategyId === disabledStratId),
    false,
    'Turning off an individual academic strategy must immediately remove it from live signals'
  );
  assert.equal(
    selectiveBundle.activeActionablePillarSignals.some((p) => p.pillarId === 'PILLAR3_CODAL_NLP'),
    false,
    'Turning off Pillar 3 must immediately remove it from live signals'
  );
});

test('STRICT OWNERSHIP GUARD: zero phantom SELL signals when vault.positions is empty', () => {
  const n = 50;
  // Smooth baseline عیار, massive positive bubble on طلا (+20% last day), high-vol اهرم, and surging فملی
  const ayarPrices = Array.from({ length: n }, (_, i) => 10_000 + i * 50);
  const talaPrices = Array.from({ length: n }, (_, i) =>
    (10_000 + i * 50) * (i === n - 1 ? 1.24 : 1.0)
  );
  const ahromPrices = Array.from({ length: n }, (_, i) =>
    2_500 * (1 + (i % 2 === 0 ? 0.065 : -0.055))
  );
  const femeliPrices = Array.from({ length: n }, (_, i) =>
    1_200 * (i >= n - 5 ? 1.18 : 1.0)
  );

  const ctx = prepareMarketContext({
    'عیار': makeBars('عیار', ayarPrices),
    'طلا': makeBars('طلا', talaPrices),
    'اهرم': makeBars('اهرم', ahromPrices),
    'فملی': makeBars('فملی', femeliPrices),
  });

  // Fresh initial vault -> vault.positions is {} (user has NOT bought any symbol!)
  const emptyVault = createV281InitialVault(70_000_000_000, '2024-02-20', 12_500, false);
  assert.equal(getVaultHeldShares(emptyVault, 'طلا'), 0);
  assert.equal(getVaultHeldShares(emptyVault, 'اهرم'), 0);
  assert.equal(getVaultHeldShares(emptyVault, 'فملی'), 0);

  const bundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    emptyVault,
    [],
    {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
      enabled: true,
      fourPillarsEnabled: true,
      priorityWeightedMode: true,
      allocationPct: 20,
    },
    makeSyntheticAcademicSummary(100)
  );

  // ZERO actionable SELL orders anywhere when vault.positions is empty!
  assert.equal(
    bundle.activeActionableSignals.some((s) => s.action === 'SELL'),
    false,
    'activeActionableSignals MUST NOT emit SELL on unowned symbols'
  );
  assert.equal(
    bundle.activeActionablePillarSignals.some((p) => p.action === 'SELL'),
    false,
    'activeActionablePillarSignals MUST NOT emit SELL on unowned symbols'
  );
  assert.equal(
    bundle.rankedUnifiedQueue.some((q) => q.action === 'SELL'),
    false,
    'rankedUnifiedQueue MUST NOT contain phantom SELL orders'
  );
  assert.equal(
    bundle.advisorPresets.some((p) => p.side === 'SELL'),
    false,
    'advisorPresets MUST NOT contain phantom SELL presets'
  );
});

test('STRICT OWNERSHIP GUARD: buying shares unlocks real SELL capped at <= heldShares', () => {
  const n = 50;
  const ayarPrices = Array.from({ length: n }, (_, i) => 10_000 + i * 50);
  const talaPrices = Array.from({ length: n }, (_, i) =>
    (10_000 + i * 50) * (i === n - 1 ? 1.26 : 1.0)
  );
  const ahromPrices = Array.from({ length: n }, (_, i) =>
    2_500 * (1 + (i % 2 === 0 ? 0.07 : -0.06))
  );

  const ctx = prepareMarketContext({
    'عیار': makeBars('عیار', ayarPrices),
    'طلا': makeBars('طلا', talaPrices),
    'اهرم': makeBars('اهرم', ahromPrices),
  });

  const vaultWithHoldings = createV281InitialVault(70_000_000_000, '2024-02-20', 12_500, false);
  vaultWithHoldings.positions['طلا'] = {
    symbol: 'طلا',
    shares: 1_200,
    avgCost: 11_000,
    boughtTranches: 1,
    boughtDate: '2024-01-15',
    peakPrice: 15_000,
    highWaterMark: 15_000,
    stopLossPrice: 9_000,
  };
  vaultWithHoldings.positions['اهرم'] = {
    symbol: 'اهرم',
    shares: 2_500,
    avgCost: 2_400,
    boughtTranches: 1,
    boughtDate: '2024-01-15',
    peakPrice: 2_800,
    highWaterMark: 2_800,
    stopLossPrice: 2_000,
  };

  assert.equal(getVaultHeldShares(vaultWithHoldings, 'طلا'), 1_200);
  assert.equal(getVaultHeldShares(vaultWithHoldings, 'اهرم'), 2_500);

  const bundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    vaultWithHoldings,
    [],
    {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
      enabled: true,
      fourPillarsEnabled: true,
      priorityWeightedMode: true,
      allocationPct: 20,
    },
    makeSyntheticAcademicSummary(100)
  );

  const sellItems = bundle.rankedUnifiedQueue.filter((q) => q.action === 'SELL');
  assert.ok(sellItems.length >= 1, 'Owned bubble/VRP symbols should unlock at least one SELL signal');
  for (const item of sellItems) {
    assert.ok(item.heldShares > 0, `SELL item ${item.symbol} must have heldShares > 0`);
    assert.ok(
      item.recommendedShares <= item.heldShares,
      `SELL shares (${item.recommendedShares}) must NEVER exceed heldShares (${item.heldShares})`
    );
  }
});

test('Silver ETF (نقران) participates directly in NAV_BUBBLE_ARB live discount detection', () => {
  const n = 50;
  const make2025Bars = (symbol: string, closeSeries: number[]): RealUploadedSymbolEntry => ({
    bars: closeSeries.map((c, idx) => ({
      date: new Date(Date.UTC(2025, 0, 1 + idx)).toISOString().slice(0, 10),
      jDate: `1403-${String(10 + Math.floor(idx / 30)).padStart(2, '0')}-${String(1 + (idx % 30)).padStart(2, '0')}`,
      open: c,
      high: c * 1.01,
      low: c * 0.99,
      close: c,
      final: c,
      adjFinal: c,
      volume: 1_000_000,
      value: c * 1_000_000,
    })),
    priceFileName: `PRICE_${symbol}.csv`,
  });

  const ayarPrices = Array.from({ length: n }, (_, i) => 10_000 + i * 40);
  const talaPrices = Array.from({ length: n }, (_, i) => 10_000 + i * 40);
  const ahromPrices = Array.from({ length: n }, (_, i) => 2_500 + i * 5);
  // نقران drops sharply on final day (-18% discount relative to its moving baseline)
  const noghranPrices = Array.from({ length: n }, (_, i) =>
    (8_000 + i * 30) * (i === n - 1 ? 0.82 : 1.0)
  );

  const ctx = prepareMarketContext({
    'عیار': make2025Bars('عیار', ayarPrices),
    'طلا': make2025Bars('طلا', talaPrices),
    'اهرم': make2025Bars('اهرم', ahromPrices),
    'نقران': make2025Bars('نقران', noghranPrices),
  });

  const emptyVault = createV281InitialVault(70_000_000_000, '2024-02-20', 12_000, false);
  const bundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    emptyVault,
    [],
    {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
      enabled: true,
      fourPillarsEnabled: false,
      priorityWeightedMode: true,
      allocationPct: 15,
    },
    makeSyntheticAcademicSummary(100)
  );

  const navSig = bundle.allSignals.find((s) => s.strategyId === 'NAV_BUBBLE_ARB');
  assert.ok(navSig, 'NAV_BUBBLE_ARB signal must exist');
  assert.equal(navSig.symbol, 'نقران', 'NAV_BUBBLE_ARB must detect Silver ETF نقران discount');
  assert.equal(navSig.action, 'BUY', 'Discounted Silver ETF نقران must emit BUY');
  assert.equal(navSig.actionable, true);
});

test('BUGFIX REGRESSION: NAV_BUBBLE_ARB uses real live navRial over rising 40D price trend', () => {
  const n = 50;
  // عیار is in a steady uptrend (so 40D self-price Z-score is > +1.5),
  // BUT its real live NAV is 10,330 while market trades at 10,000 (-3.19% discount below NAV)!
  const ayarPrices = Array.from({ length: n }, (_, i) => 9_000 + i * 20);
  const talaPrices = Array.from({ length: n }, (_, i) => 10_000 + i * 15);
  const ahromPrices = Array.from({ length: n }, (_, i) => 2_500 + i * 5);
  const ctx = prepareMarketContext({
    عیار: makeBars('عیار', ayarPrices),
    طلا: makeBars('طلا', talaPrices),
    اهرم: makeBars('اهرم', ahromPrices),
  });
  const emptyVault = createV281InitialVault(70_000_000_000, '2024-02-20', 10_000, false);

  const bundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    emptyVault,
    [
      {
        symbol: 'عیار',
        nameFa: 'صندوق طلای عیار',
        category: 'GOLD_BENCHMARK',
        lastPriceRial: 100_000, // 10,000 Toman
        finalPriceRial: 100_000,
        yesterdayPriceRial: 99_600,
        lastPriceToman: 10_000,
        finalPriceToman: 10_000,
        navRial: 103_300, // 10,330 Toman -> real -3.19% discount!
        changePct: 0.4,
        volume: 5_000_000,
        valueRial: 500_000_000_000,
        hEvenStr: '12:00:00',
        dEvenStr: '1405-09-09',
        isHalted: false,
        queueStatus: 'NORMAL',
        dailyBandPct: 5,
        isNarrowBandCrisis: false,
        fetchedAt: new Date().toISOString(),
        source: 'TSETMC_LIVE',
      },
    ],
    {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
      enabled: true,
      fourPillarsEnabled: false,
      priorityWeightedMode: true,
      allocationPct: 15,
    },
    makeSyntheticAcademicSummary(100)
  );

  const navSig = bundle.allSignals.find((s) => s.strategyId === 'NAV_BUBBLE_ARB');
  assert.ok(navSig);
  assert.equal(navSig.symbol, 'عیار');
  assert.equal(navSig.action, 'BUY', 'Real -3.19% NAV discount must trigger BUY even during price uptrend');
  assert.ok(
    navSig.metricValueText.includes('NAV -3.'),
    `Expected real NAV bubble text, got: ${navSig.metricValueText}`
  );
});

test('BUGFIX REGRESSION: NAV_BUBBLE_ARB Gold cross-ratio aligns by trade date when goldBars & candidate bars differ in start/halt days', () => {
  // Build 45 days for عیار (dates 0..44) and 50 days for کهربا (dates -5..44) with constant 1.0x parity ratio except dates matched by date
  const makeDatedBars = (dates: string[], priceFn: (d: string, idx: number) => number): RealUploadedSymbolEntry => ({
    bars: dates.map((date, idx) => {
      const p = priceFn(date, idx);
      return {
        date,
        jDate: `1403-11-${String(1 + (idx % 28)).padStart(2, '0')}`,
        open: p,
        high: p,
        low: p,
        close: p,
        final: p,
        adjFinal: p,
        volume: 1_000_000,
        value: p * 1_000_000,
      };
    }),
    priceFileName: 'test.csv',
  });

  const baseDates = Array.from({ length: 50 }, (_, i) =>
    new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10)
  );
  // Upward-sloping identical Gold prices across both ETFs on every matching calendar date -> 0% relative bubble!
  // Before the date-map fix, aligning last 45 bars of کهربا (shifted) vs 45 bars of عیار compared mismatched dates!
  const priceByDate = new Map(baseDates.map((d, i) => [d, 10_000 + i * 200]));
  const ayarDates = baseDates.slice(5); // 45 days ending at baseDates[49]
  const kahrobaDates = baseDates.slice(0, 45); // ends 5 days earlier, or compare with a 1-day gap on baseDates[25]
  const kahrobaWithGapDates = baseDates.filter((_, i) => i !== 25);

  const ctx = prepareMarketContext({
    عیار: makeDatedBars(ayarDates, (d) => priceByDate.get(d)!),
    کهربا: makeDatedBars(kahrobaWithGapDates, (d) => priceByDate.get(d)!),
    طلا: makeDatedBars(kahrobaDates, (d) => priceByDate.get(d)!),
    اهرم: makeDatedBars(baseDates, () => 2_500),
  });
  const emptyVault = createV281InitialVault(70_000_000_000, '2024-02-20', 19_800, false);

  const bundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    emptyVault,
    [],
    {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
      enabled: true,
      fourPillarsEnabled: false,
      priorityWeightedMode: true,
      allocationPct: 15,
    },
    makeSyntheticAcademicSummary(100)
  );

  const navSig = bundle.allSignals.find((s) => s.strategyId === 'NAV_BUBBLE_ARB');
  assert.ok(navSig);
  // Because عیار and کهربا have identical same-day prices, neither should report a false parity BUY/SELL skew from date offset!
  assert.notEqual(navSig.symbol, 'کهربا', 'Same-day identical Gold ETF prices must NOT emit false date-shifted arbitrage');
});



