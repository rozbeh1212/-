import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeEtfNavBubble,
  computeGoldIntrinsicBubble,
  computeLeveragedEtfBubble,
  computeStockValuationBubble,
  estimateBubbleHalfLife,
  evaluateBubbleCadenceProfitability,
} from './bubbleMath';

test('Bubble Math #1: Exact ETF NAV bubble, intraday spread, net edge after fee, and Z-score', () => {
  const res = computeEtfNavBubble({
    symbol: 'عیار',
    lastPriceToman: 52_500,
    finalPriceToman: 51_000,
    redemptionNavToman: 50_000,
    roundTripCostPct: 0.48,
    historicalBubblesPct: [0.2, 0.5, 0.4, 0.6, 0.3, 0.8, 0.5, 0.7],
  });

  // (52500 - 50000) / 50000 = +5.00%
  assert.equal(res.lastNavBubblePct, 5.0);
  // (51000 - 50000) / 50000 = +2.00%
  assert.equal(res.finalNavBubblePct, 2.0);
  // Intraday spread = 5.0 - 2.0 = +3.0%
  assert.equal(res.intradaySpreadPct, 3.0);
  // Net exploitable edge = 5.0 - 0.48 = 4.52%
  assert.equal(res.netExploitableEdgePct, 4.52);
  assert.equal(res.isEconomicallyActionable, true);
  assert.ok(res.zScore !== null && res.zScore > 5, 'Z-score should flag extreme spike');
  assert.equal(res.signalTone, 'danger');

  // Guard: tiny bubble below round-trip fee must NOT be actionable
  const tiny = computeEtfNavBubble({
    symbol: 'پالایش',
    lastPriceToman: 10_040,
    redemptionNavToman: 10_000,
    roundTripCostPct: 0.75,
  });
  assert.equal(tiny.lastNavBubblePct, 0.4);
  assert.equal(tiny.netExploitableEdgePct, 0);
  assert.equal(tiny.isEconomicallyActionable, false);
});

test('Bubble Math #2: Two-layer Gold ETF & Emami coin bubble decomposition (Bullion vs Coin)', () => {
  const common = {
    ounceUsd: 2_650,
    usdFreeToman: 70_000,
    emamiCoinMarketToman: 53_000_000,
    etfLastPriceToman: 51_500,
    etfNavToman: 50_000, // +3.0% ETF over NAV
    coinMintFeeToman: 80_000,
  };

  const bullion = computeGoldIntrinsicBubble({ ...common, coinWeightInFund: 0.15 });
  const coinHeavy = computeGoldIntrinsicBubble({ ...common, coinWeightInFund: 0.65 });

  // Verify exact 18K gram parity: (2650 * 70000 / 31.1034768) * 0.75 ≈ 4,473,000 Toman
  assert.ok(
    Math.abs(bullion.fair18kGramToman - 4_473_000) < 5_000,
    `Unexpected 18K gram fair value: ${bullion.fair18kGramToman}`
  );
  assert.equal(bullion.etfOverNavBubblePct, 3.0);
  assert.ok(
    bullion.underlyingCoinBubblePct > 15,
    'Emami coin at 53M Toman should show significant positive bubble'
  );
  // Coin-heavy ETF MUST carry significantly higher total stacked bubble than bullion-backed ETF
  assert.ok(
    coinHeavy.totalStackedBubblePct > bullion.totalStackedBubblePct + 5,
    `Expected coinHeavy (${coinHeavy.totalStackedBubblePct}%) > bullion (${bullion.totalStackedBubblePct}%) + 5%`
  );
});

test('Bubble Math #3: Leveraged ETF effective leverage, volatility drag & +4% hard guard', () => {
  const res = computeLeveragedEtfBubble({
    symbol: 'اهرم',
    preferredPriceToman: 2_625,
    preferredNavToman: 2_500, // +5.0% bubble -> hard guard must block
    normalUnitsCapitalB: 15_000,
    preferredUnitsCapitalB: 10_000, // L_eff = 1 + 15000/10000 = 2.5x
    underlyingAnnualVolPct: 40,
    normalMinYieldPct: 30,
  });

  assert.equal(res.effectiveLeverage, 2.5);
  assert.equal(res.preferredNavBubblePct, 5.0);
  assert.equal(res.impliedUnderlyingOverpayPct, 2.0);
  // 0.5 * 2.5 * 1.5 * 0.4^2 * 100 = 30.0%
  assert.equal(res.annualizedVolDragPct, 30.0);
  // (2.5 - 1) * 30 = 45.0%
  assert.equal(res.annualFinancingCostPct, 45.0);
  assert.equal(res.hardGuardBlocked, true);
});

test('Bubble Math #4: Export stock composite valuation bubble (Forward P/E + USD parity)', () => {
  const res = computeStockValuationBubble({
    symbol: 'فملی',
    currentPriceToman: 600,
    forwardEpsToman: 120, // Forward P/E = 5.0
    historicalMedianPe: 6.25, // PE bubble = (5 - 6.25) / 6.25 = -20%
    usdFreeToman: 70_000,
    sma90UsdPrice: 0.01071428, // cur USD px ≈ 0.008571 -> ~ -20%
  });

  assert.equal(res.forwardPe, 5.0);
  assert.equal(res.peBubblePct, -20.0);
  assert.ok(res.usdParityBubblePct < -19 && res.usdParityBubblePct > -21);
  assert.ok(res.compositeBubblePct <= -19.5 && res.compositeBubblePct >= -20.5);
});

test('Bubble Math #5: OU Half-life estimation & Daily-Gated vs Monthly cadence profitability', () => {
  // Fast mean-reverting bubble (true half-life ~ 3 days)
  const fastSeries: number[] = [];
  const phiFast = Math.exp(-Math.LN2 / 3);
  let x = 6.0;
  for (let i = 0; i < 120; i++) {
    const impulse = i % 15 === 0 ? (i % 30 === 0 ? 5.0 : -5.0) : 0;
    x = phiFast * x + impulse;
    fastSeries.push(x);
  }
  const hlFast = estimateBubbleHalfLife(fastSeries);
  assert.equal(hlFast.isMeanReverting, true);
  assert.ok(
    hlFast.halfLifeSessions !== null && hlFast.halfLifeSessions >= 1.5 && hlFast.halfLifeSessions <= 6,
    `Expected fast half-life ~3d, got ${hlFast.halfLifeSessions}`
  );
  assert.equal(hlFast.recommendedCadence, 'DAILY_GATED');

  // Fast ETF cadence comparison: Daily Hybrid Gated MUST beat Monthly AND beat Naive Daily after T+1 lag & fees
  const etfComp = evaluateBubbleCadenceProfitability({
    halfLifeDays: 4,
    bubbleStdPct: 3.2,
    roundTripCostPct: 0.75,
    sessions: 240,
  });
  const hybrid = etfComp.strategies.find((s) => s.strategyId === 'DAILY_HYBRID_GATED')!;
  const monthly = etfComp.strategies.find((s) => s.strategyId === 'MONTHLY_SNAPSHOT')!;
  const naive = etfComp.strategies.find((s) => s.strategyId === 'DAILY_RAW_NAIVE')!;

  assert.equal(etfComp.recommendedCadence, 'DAILY_GATED');
  assert.ok(
    hybrid.netAnnualAlphaPct > monthly.netAnnualAlphaPct,
    `Expected Daily Hybrid (${hybrid.netAnnualAlphaPct}%) > Monthly (${monthly.netAnnualAlphaPct}%) on fast ETF`
  );
  assert.ok(
    hybrid.netAnnualAlphaPct > naive.netAnnualAlphaPct,
    `Expected Daily Hybrid (${hybrid.netAnnualAlphaPct}%) > Naive Daily (${naive.netAnnualAlphaPct}%) after T+1 lag & noise`
  );
  assert.ok(
    naive.annualFeeDragPct > hybrid.annualFeeDragPct,
    `Expected Naive Daily fee drag (${naive.annualFeeDragPct}%) > Hybrid (${hybrid.annualFeeDragPct}%)`
  );

  // Slow stock valuation cycle: recommends Monthly structural cadence with drastically lower fee drag than naive daily
  const stockComp = evaluateBubbleCadenceProfitability({
    halfLifeDays: 42,
    bubbleStdPct: 6.5,
    roundTripCostPct: 1.25,
    sessions: 240,
  });
  const stockMonthly = stockComp.strategies.find((s) => s.strategyId === 'MONTHLY_SNAPSHOT')!;
  const stockNaive = stockComp.strategies.find((s) => s.strategyId === 'DAILY_RAW_NAIVE')!;
  assert.equal(stockComp.recommendedCadence, 'MONTHLY_STRUCTURAL');
  assert.ok(
    stockMonthly.netAnnualAlphaPct > stockNaive.netAnnualAlphaPct,
    `Expected Monthly (${stockMonthly.netAnnualAlphaPct}%) > Naive Daily (${stockNaive.netAnnualAlphaPct}%) on slow stock`
  );
  assert.ok(
    stockMonthly.annualFeeDragPct < stockNaive.annualFeeDragPct,
    'Monthly structural review must incur less fee drag than daily naive trading'
  );
});
