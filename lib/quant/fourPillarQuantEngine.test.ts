import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFourPillarQuantSnapshot,
  CODAL_SAMPLE_DISCLOSURES,
  computeBvcVpin,
  computeDeflatedSharpeRatio,
  computeFiveLevelVwap,
  computeHawkesIntensity,
  computeHierarchicalRiskParity,
  computeMetaLabelingBetSize,
  computeMultiLevelOfi,
  evaluateCodalExportUniverse,
  evaluateMacroRegimeEngine,
  evaluateMicrostructureUniverse,
  evaluatePortfolioScience,
  parseCodalDisclosureText,
  runAdaptiveKalmanBeta,
} from './fourPillarQuantEngine';

test('Pillar 1: 5-Level VWAP, Multi-Level OFI, BVC VPIN, and Hawkes contagion math', () => {
  const prices = [1000, 1005, 1010, 1015, 1020];
  const qtys = [100_000, 100_000, 100_000, 100_000, 100_000];
  const filled = computeFiveLevelVwap(prices, qtys, 250_000_000);
  assert.ok(filled.vwap !== null);
  assert.ok(filled.vwap > 1000 && filled.vwap < 1010);
  assert.equal(filled.levelsConsumed, 3);

  const rejected = computeFiveLevelVwap(prices, qtys, 900_000_000);
  assert.equal(rejected.vwap, null);

  const ofiBuy = computeMultiLevelOfi(
    { bidPrices: [100, 99, 98, 97, 96], bidQtys: [10, 10, 10, 10, 10], askPrices: [101, 102, 103, 104, 105], askQtys: [20, 20, 20, 20, 20] },
    { bidPrices: [100, 99, 98, 97, 96], bidQtys: [30, 25, 20, 15, 15], askPrices: [101, 102, 103, 104, 105], askQtys: [12, 14, 16, 18, 20] }
  );
  assert.ok(ofiBuy > 0.5);

  const vpin = computeBvcVpin([
    { deltaPrice: 0.01, volume: 100 },
    { deltaPrice: 0.012, volume: 120 },
    { deltaPrice: 0.009, volume: 110 },
    { deltaPrice: 0.015, volume: 130 },
    { deltaPrice: 0.011, volume: 105 },
  ], 5);
  assert.ok(vpin >= 0.05 && vpin <= 0.99);

  const hawkes = computeHawkesIntensity([25, 27, 28.5, 29.2, 29.8], 30, 1.0, 0.72, 0.85);
  assert.ok(hawkes.intensity > 2.0);
  assert.ok(hawkes.branchingRatio > 0.8);
  assert.ok(hawkes.queueLockProbPct > 50);

  const universe = evaluateMicrostructureUniverse(2.5, false);
  assert.equal(universe.length, 6);
  const noghreh = universe.find((u) => u.symbol === 'نقران');
  assert.ok(noghreh?.supervisoryHaltRisk === true);
});

test('Pillar 2: Causal 2-State Hamilton HMM and Adaptive Kalman dynamic USD beta', () => {
  const usdRets = Array.from({ length: 80 }, (_, i) => (i >= 40 ? 0.02 : 0.002));
  const assetRets = usdRets.map((r, i) => (i >= 40 ? 1.35 * r : 0.55 * r));
  const kalman = runAdaptiveKalmanBeta(usdRets, assetRets);
  assert.equal(kalman.betas.length, 80);
  assert.ok(kalman.betas[79] > kalman.betas[35], 'Kalman beta must adapt upward after regime shift');

  const macro = evaluateMacroRegimeEngine({
    assetSymbol: 'فملی',
    akhzaYieldPct: 35,
    fxShockMultiplier: 1.0,
  });
  assert.equal(macro.series.length, 120);
  assert.ok(macro.currentPShock >= 0 && macro.currentPShock <= 1);
  const wSum =
    macro.hmmDynamicWeights.bubbleZScore +
    macro.hmmDynamicWeights.orderBookOfi +
    macro.hmmDynamicWeights.ouHalfLifeSafety +
    macro.hmmDynamicWeights.macroGsrParity +
    macro.hmmDynamicWeights.fxToxicFlowBrake;
  assert.ok(Math.abs(wSum - 1.0) < 0.01, `HMM weights must sum to 1.0, got ${wSum}`);
});

test('Pillar 3: Persian Codal NLP parser extracts Persian numerals, margins, catalysts, and risk flags', () => {
  const alphaParsed = parseCodalDisclosureText(CODAL_SAMPLE_DISCLOSURES[0].rawText);
  assert.equal(alphaParsed.detectedSymbol, 'فملی');
  assert.equal(alphaParsed.disclosureType, 'افشای الف (بااهمیت)');
  assert.equal(alphaParsed.extractedMonthlyRevenueBillionToman, 24800);
  assert.equal(alphaParsed.extractedGrossMarginPct, 54);
  assert.equal(alphaParsed.extractedSalePriceGrowthPct, 31);
  assert.equal(alphaParsed.extractedUsdRateToman, 71500);
  assert.ok(alphaParsed.nlpSentimentScore > 30);

  const betaParsed = parseCodalDisclosureText(CODAL_SAMPLE_DISCLOSURES[2].rawText);
  assert.equal(betaParsed.detectedSymbol, 'فولاد');
  assert.equal(betaParsed.disclosureType, 'افشای ب');
  assert.ok(betaParsed.riskFlags.length >= 2);
  assert.ok(betaParsed.nlpSentimentScore < 0);

  const universe = evaluateCodalExportUniverse(72000);
  assert.equal(universe.length, 5);
  assert.ok(universe.every((u) => u.forwardPe > 0 && u.intrinsicValueToman > 0));
});

test('Pillar 4: HRP weights sum to 1, reduce vol vs 1/N, DSR penalizes trials, and V31.4 Drawdown Brake fires', () => {
  const hrp = computeHierarchicalRiskParity(
    ['A', 'B', 'C'],
    [0.2, 0.05, 0.35],
    [
      [1, 0.05, 0.4],
      [0.05, 1, -0.1],
      [0.4, -0.1, 1],
    ]
  );
  const sumW = hrp.weights.reduce((s, w) => s + w, 0);
  assert.ok(Math.abs(sumW - 1) < 1e-6);
  assert.ok(hrp.weights[1] > hrp.weights[2], 'Low-vol uncorrelated asset must receive larger HRP weight');

  const dsrFew = computeDeflatedSharpeRatio({ observedAnnualSharpe: 2.0, numTrialsN: 5, numObservationsT: 250 });
  const dsrMany = computeDeflatedSharpeRatio({ observedAnnualSharpe: 2.0, numTrialsN: 500, numObservationsT: 250 });
  assert.ok(dsrFew.deflatedSharpeProbPct > dsrMany.deflatedSharpeProbPct);

  const brakeNormal = computeMetaLabelingBetSize({ signalProbP: 0.72, currentDrawdownPct: -4, baseBucketCapPct: 25 });
  const brakeStage1 = computeMetaLabelingBetSize({ signalProbP: 0.72, currentDrawdownPct: -13, baseBucketCapPct: 25 });
  const brakeStage2 = computeMetaLabelingBetSize({ signalProbP: 0.72, currentDrawdownPct: -17, baseBucketCapPct: 25 });
  assert.equal(brakeNormal.drawdownMultiplier, 1.0);
  assert.equal(brakeStage1.drawdownMultiplier, 0.5);
  assert.equal(brakeStage2.drawdownMultiplier, 0.0);
  assert.equal(brakeStage2.finalAllowedPositionPct, 0);

  const report = evaluatePortfolioScience({
    currentDrawdownPct: -4,
    metaSignalProb: 0.7,
    observedSharpe: 2.02,
    numBacktestTrials: 12,
  });
  assert.ok(report.portfolioHrpVolPct < report.portfolioEqualVolPct);

  const snap = buildFourPillarQuantSnapshot();
  assert.equal(snap.pillar1_microstructure.symbols.length, 6);
  assert.equal(snap.pillar3_codalFundamentals.universe.length, 5);
  assert.equal(snap.pillar4_portfolioHrpMetaDsr.allocations.length, 5);
});
