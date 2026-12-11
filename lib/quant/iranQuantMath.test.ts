import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeIranOptionLoopholes,
  analyzeMeanRevertingSpreads,
  analyzeRightIssueArbitrage,
  analyzeSptErgodicGrowth,
  blackScholesCallPrice,
  buildQuantLoopholeDiagnostics,
  calibrateCausalOuAr1,
  computeFernholzExcessGrowth,
  computeLevyAreaLeadLag,
  computePairwiseLevyArea,
  computeTseCensoredQueueScore,
  IRAN_VERIFIED_MARKET_CONSTANTS,
  solveBlackScholesIV,
} from './iranQuantMath';
import { evaluateBankerV31Signals, runV31Backtest } from './v31Engine';
import { DEFAULT_V31_CHECKBOXES, SanitizedBar } from './types';
import type { PrecomputedMarket } from './backtestEngine';

test('Module 1: Covered Call yield, downside buffer, BS IV solver & Put-Call Parity Long Conversion arbitrage', () => {
  // 1a. Verify Black-Scholes IV solver recovers exact known volatility sigma = 0.52
  const S = 2800;
  const K = 3000;
  const r = 0.35;
  const T = 60 / 365;
  const trueSigma = 0.52;
  const theoreticalCall = blackScholesCallPrice(S, K, r, T, trueSigma);
  const solvedIv = solveBlackScholesIV(theoreticalCall, S, K, r, T, 0);
  assert.ok(solvedIv !== null, 'IV solver must converge');
  assert.ok(Math.abs(solvedIv - trueSigma) < 1e-4, `Expected IV ~ ${trueSigma}, got ${solvedIv}`);

  // 1b. Verify Covered Call & Long Conversion Put-Call Parity detection
  // Construct a synthetic mispriced option quote where Call is overpriced relative to Put + S - K*e^-rT
  // so Long Conversion yields r_implied >> 35% Akhza benchmark.
  const report = analyzeIranOptionLoopholes({
    underlyingSymbol: 'اهرم',
    spotPrice: 2800,
    akhzaAnnualRate: 0.35,
    daysToExpiry: 60,
    realizedHv60: 0.45,
    quotes: [
      {
        strike: 3000,
        callBid: 480,
        callAsk: 495,
        putBid: 180,
        putAsk: 195,
        openInterest: 12000,
        volume: 1850,
        callSymbol: 'ضهرم2030',
        putSymbol: 'طهرم2030',
      },
    ],
  });

  assert.equal(report.isUnderlyingEtf, true, 'اهرم must be auto-detected as tax-exempt ETF');
  assert.equal(report.opportunities.length, 1);
  const row = report.opportunities[0];

  // Exact net cost basis check: 2800 * (1 + 0.0024) - 480 * (1 - 0.00103)
  const expectedNetCost =
    2800 * (1 + IRAN_VERIFIED_MARKET_CONSTANTS.equityEtfBuyFeeRate) -
    480 * (1 - IRAN_VERIFIED_MARKET_CONSTANTS.optionSellFeeRate);
  assert.ok(
    Math.abs(row.coveredCall.netCostBasisPerShareToman - expectedNetCost) < 0.05,
    `Net cost basis mismatch: ${row.coveredCall.netCostBasisPerShareToman} vs ${expectedNetCost}`
  );
  assert.ok(row.coveredCall.downsideProtectionBufferPct > 15, 'Downside buffer must exceed 15%');
  assert.ok(row.coveredCall.annualizedYieldPct > 100, 'High-premium covered call yield must exceed 100%');
  assert.equal(row.coveredCall.isHighEdge, true);

  // Put-Call Parity Long Conversion: cost = 2806.72 + 195.20 - 479.51 = 2522.41 -> guaranteed 3000 - 1.5 = 2998.5 in 60d!
  assert.equal(row.putCallParity.isLongConversionArbitrage, true);
  assert.ok(
    (row.putCallParity.impliedRiskFreeRatePct ?? 0) > 35,
    `Expected r_implied > 35%, got ${row.putCallParity.impliedRiskFreeRatePct}`
  );
  assert.equal(row.putCallParity.executableForRetail, true);
  assert.ok(row.isRetailIvBubble === true, 'Overpriced call must trigger IV/HV60 >= 1.35 bubble detector');
});

test('Module 2: OU AR(1) recovers known theta, mu, half-life, rejects random walk, blocks coin/bullion mixing & computes Right Issue yield', () => {
  // 2a. Deterministic mean-reverting OU series with true b = 0.85 -> theta = -ln(0.85) ≈ 0.1625, mu = 1.5, half-life ≈ 4.26d
  const trueB = 0.85;
  const trueMu = 1.5;
  const trueA = trueMu * (1 - trueB);
  const series: number[] = [3.2];
  let state = 0x12345678;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  for (let t = 1; t < 240; t++) {
    const u1 = nextRand();
    const u2 = nextRand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    series.push(trueA + trueB * series[t - 1] + 0.25 * z);
  }
  const ou = calibrateCausalOuAr1(series, { window: 230, roundTripCostPct: 0.24 });
  assert.equal(ou.valid, true);
  assert.ok(Math.abs(ou.ar1SlopeB - trueB) < 0.08, `Expected b ~ ${trueB}, got ${ou.ar1SlopeB}`);
  assert.ok(Math.abs(ou.equilibriumMuPct - trueMu) < 0.35, `Expected mu ~ ${trueMu}, got ${ou.equilibriumMuPct}`);
  const expectedHl = Math.LN2 / -Math.log(trueB);
  assert.ok(Math.abs(ou.halfLifeDays - expectedHl) < 2.2, `Expected HL ~ ${expectedHl.toFixed(2)}, got ${ou.halfLifeDays}`);
  assert.ok(ou.optimalEntryThresholdPct < ou.equilibriumMuPct);
  assert.ok(ou.optimalExitThresholdPct > ou.equilibriumMuPct);

  // 2b. Reject random-walk / trending non-stationary series (b >= 0.98)
  const rw: number[] = [0];
  for (let t = 1; t < 100; t++) {
    rw.push(rw[t - 1] + 0.15 + 0.02 * Math.sin(t));
  }
  const rejected = calibrateCausalOuAr1(rw, { window: 90 });
  assert.equal(rejected.valid, false, 'Random walk / trend must be rejected');

  // 2c. Strict coin-vs-bullion safety guard
  const mixed = analyzeMeanRevertingSpreads({
    mode: 'BULLION_GOLD_PAIR',
    symbolA: 'عیار',
    symbolB: 'لوتوس',
    spreadSeriesPct: series,
  });
  assert.equal(mixed.blockedBySafetyGuard, true, 'Mixing bullion عیار with coin-heavy لوتوس must be blocked');

  const pureBullion = analyzeMeanRevertingSpreads({
    mode: 'BULLION_GOLD_PAIR',
    symbolA: 'عیار',
    symbolB: 'کهربا',
    spreadSeriesPct: series,
  });
  assert.equal(pureBullion.blockedBySafetyGuard, false);
  assert.equal(pureBullion.ou.valid, true);

  // 2d. Right Issue (حق‌تقدم) arbitrage after 100 Toman nominal payment + fees
  const rightArb = analyzeRightIssueArbitrage({
    symbol: 'فولادح',
    mainStockPrice: 600,
    rightIssueAskPrice: 410,
    conversionLockupDays: 90,
    akhzaAnnualRate: 0.35,
  });
  // Cost = 410 * 1.003712 + 100 = 511.52; Net proceeds = 600 * (1 - 0.0088) = 594.72 -> ~16.26% in 90d -> ~84% annualized!
  assert.ok(Math.abs(rightArb.totalAllInCostToman - (410 * 1.003712 + 100)) < 0.05);
  assert.ok(rightArb.netEdgePct > 15 && rightArb.netEdgePct < 18);
  assert.ok(rightArb.annualizedYieldPct > 70, `Expected high annualized yield, got ${rightArb.annualizedYieldPct}`);
  assert.ok(rightArb.spreadAboveAkhzaPct > 35);
});

test('Module 3: Fernholz SPT Excess Growth returns 0 for single asset and strictly > 0 for two imperfectly correlated assets', () => {
  const covSingle = [[0.09]];
  const resSingle = computeFernholzExcessGrowth([1.0], covSingle);
  assert.equal(resSingle.excessGrowth, 0, 'Single-asset excess growth rate must be exactly 0');

  // Two assets with vol 30% (var=0.09) and corr = 0.2 (cov=0.018), equal weight 0.5/0.5:
  // weightedVar = 0.09, portVar = 0.25*0.09 + 0.25*0.09 + 0.5*0.018 = 0.054 -> gamma* = 0.5*(0.09 - 0.054) = 0.018 (1.80%/yr)
  const covTwo = [
    [0.09, 0.018],
    [0.018, 0.09],
  ];
  const resTwo = computeFernholzExcessGrowth([0.5, 0.5], covTwo);
  assert.ok(Math.abs(resTwo.excessGrowth - 0.018) < 1e-9, `Expected 0.018, got ${resTwo.excessGrowth}`);

  // Full report from return series
  const r1 = Array.from({ length: 120 }, (_, i) => 0.02 * Math.sin(i * 0.41) + 0.01 * Math.cos(i * 1.13));
  const r2 = Array.from({ length: 120 }, (_, i) => 0.025 * Math.cos(i * 0.53) - 0.01 * Math.sin(i * 0.97));
  const report = analyzeSptErgodicGrowth([
    { symbol: 'عیار', labelFa: 'طلای شمش', dailyReturns: r1, v314Weight: 0.65 },
    { symbol: 'فملی', labelFa: 'لیدر مس', dailyReturns: r2, v314Weight: 0.35 },
  ]);
  assert.equal(report.hasEnoughData, true);
  assert.equal(report.goldOnlyPortfolio.excessGrowthRateAnnualPct, 0);
  assert.ok(report.v314CurrentPortfolio.excessGrowthRateAnnualPct > 0);
  assert.ok(
    report.sptDiversityPortfolio.excessGrowthRateAnnualPct >=
      report.v314CurrentPortfolio.excessGrowthRateAnnualPct
  );
});

test('Module 4: Rough Path Level-2 Lévy Area strictly detects A leads B when B(t) = A(t - 2) with zero look-ahead', () => {
  const N = 80;
  // Construct oscillatory wave A(t) and lagged wave B(t) = A(t - 2)
  const pathA = Array.from({ length: N }, (_, t) => Math.exp(0.12 * Math.sin(t * 0.24) + 0.05 * Math.cos(t * 0.11)));
  const pathB = Array.from({ length: N }, (_, t) => pathA[Math.max(0, t - 2)]);

  const pair = computePairwiseLevyArea(
    pathA.map((v) => Math.log(v)),
    pathB.map((v) => Math.log(v))
  );
  assert.ok(pair.rawArea > 0, `Expected A leads B (rawArea > 0), got ${pair.rawArea}`);
  assert.ok(pair.normalizedScore > 25, `Expected strong positive lead score, got ${pair.normalizedScore}`);

  const matrixReport = computeLevyAreaLeadLag({ USD_FX: pathA, فملی: pathB }, { window: 60 });
  assert.equal(matrixReport.hasEnoughData, true);
  assert.equal(matrixReport.rankedChain[0].symbol, 'USD_FX');
  assert.equal(matrixReport.rankedChain[1].symbol, 'فملی');
  // Skew-symmetry check: A_{i,j} == -A_{j,i}
  assert.equal(matrixReport.scoreMatrix[0][1], -matrixReport.scoreMatrix[1][0]);
});

test('Module 5: TSE Censored-Queue & OWN Criticality distinguishes hidden accumulation from limit-up bubble', () => {
  const makeBar = (
    idx: number,
    close: number,
    netReturn: number,
    isLocked: boolean,
    rBuyVol: number,
    rBuyCnt: number,
    rSellVol: number,
    rSellCnt: number,
    instBuy: number,
    instSell: number
  ): SanitizedBar => ({
    date: `2025-01-${String(idx + 1).padStart(2, '0')}`,
    jDate: `1403-10-${String(idx + 11).padStart(2, '0')}`,
    open: close,
    high: isLocked ? close : close * 1.015,
    low: isLocked ? close : close * 0.985,
    close,
    final: close,
    adjFinal: close,
    adjClose: close,
    adjHigh: isLocked ? close : close * 1.015,
    adjLow: isLocked ? close : close * 0.985,
    adjFactor: 1,
    volume: rBuyVol + instBuy,
    value: (rBuyVol + instBuy) * close,
    retailBuyVol: rBuyVol,
    retailSellVol: rSellVol,
    retailBuyCount: rBuyCnt,
    retailSellCount: rSellCnt,
    instBuyVol: instBuy,
    instSellVol: instSell,
    netReturn,
    isLockedQueue: isLocked,
    isMajmaEvent: false,
    dpsAmount: 0,
    unadjustedJumpFlag: false,
  });

  // Hidden accumulation on limit-down day: heavy institutional buying & high retail per-capita buy
  const accumBars = Array.from({ length: 10 }, (_, i) =>
    i < 9
      ? makeBar(i, 1000, 0.0, false, 500_000, 500, 500_000, 500, 100_000, 100_000)
      : makeBar(i, 970, -0.03, true, 600_000, 150, 900_000, 900, 450_000, 50_000)
  );
  const accumScore = computeTseCensoredQueueScore('فملی', accumBars);
  assert.ok(accumScore !== null);
  assert.equal(accumScore.regimeBadgeFa, 'جمع‌آوری پنهان در صف فروش (فرصت)');

  // Limit-up frenzy: consecutive limit-up locks
  const bubbleBars = Array.from({ length: 10 }, (_, i) =>
    i < 7
      ? makeBar(i, 1000, 0.002, false, 500_000, 500, 500_000, 500, 100_000, 100_000)
      : makeBar(i, 1000 * Math.pow(1.03, i - 6), 0.03, true, 1_500_000, 400, 600_000, 900, 200_000, 300_000)
  );
  const bubbleScore = computeTseCensoredQueueScore('اهرم', bubbleBars);
  assert.ok(bubbleScore !== null);
  assert.equal(bubbleScore.regimeBadgeFa, 'هیجان بحرانی صف خرید (هشدار حباب)');
});

test('V31.4 Regression Guard: Locked V31.4_GOLD_HOME engine remains untouched and strictly enforces real-data gate', () => {
  const emptyCtx = {
    calendar: [],
    macro: [],
    macroByDate: new Map(),
    macroAvailability: { cpi: false, usd: false, akhza: false },
    datasets: {},
    barsBySymbolDate: {},
    indicatorsBySymbol: {},
    marketBreadthGoldPctByDate: new Map(),
    marketFlow5DByDate: new Map(),
    narrowBandCrisisByDate: new Map(),
    goldBubbleStressByDate: new Map(),
    lowBubbleGoldIndexByDate: new Map(),
    masterDates: [],
    goldBenchmarkSymbol: null,
    goldBenchmarkMode: 'AUTO',
    loadedGoldEtfs: [],
    goldEtfComparisons: [],
    fixedIncomeYieldSummary: {
      bestSymbol: null,
      bestAnnualYieldPct: 0,
      items: [],
      sourceLabelFa: 'ندارد',
    },
    overlapStartDate: '',
    overlapStartJDate: '',
    overlapEndDate: '',
    overlapEndJDate: '',
    auditRows: [],
    blockedReason: 'NO_DATA',
  } as unknown as PrecomputedMarket;

  const liveEval = evaluateBankerV31Signals(emptyCtx, 0, DEFAULT_V31_CHECKBOXES);
  assert.equal(liveEval.blocked, true);

  const bt = runV31Backtest(emptyCtx, {
    ONLY_REAL_UPLOADED_DATA: true,
    KISS_CORE_ONLY: false,
    Microstructure_Hawkes_AS: true,
    IOFI_Radar: true,
    FourCorr_Suite: true,
    Macro_3Phase: true,
    Seasonal_Heatmap: true,
    Saffron_Module: true,
    Twin_Swap: true,
    Pre_Majma_Exit: true,
    Anti_Zombie_185D: true,
    Safe_Skim: true,
    STRICT_T_PLUS_1: true,
    STRICT_DPS_120D_CASH_LOCK: true,
    USE_FIXED_INCOME_ETF: true,
    PORTFOLIO_KILLSWITCH: true,
    EXCLUDE_1399_RALLY: true,
    PARAM_SENSITIVITY_10PCT: true,
    APPLES_TO_APPLES_GOLD: true,
    USE_RELATIVE_GOLD_ROTATION: false,
    USE_V28_1_HYBRID_KISS: false,
    USE_LEVERAGED_WAVE_SNIPER: false,
    STRESS_PESSIMISTIC_3PCT_RT: false,
    STRESS_BRUTAL_5PCT_RT: false,
    USE_MARKOWITZ_AUTO_REBALANCE: false,
    USE_ADTV_SLIPPAGE_GUARD: false,
    USE_GOLD_NAV_BUBBLE_GUARD: true,
    USE_LEVERAGED_BUBBLE_GUARD: true,
    USE_QUEUE_AND_BAND_GUARD: true,
    USE_FX_GAP_TRAP_FILTER: true,
    USE_AKHZA_DYNAMIC_6040: true,
    USE_MARKET_FLOW_5D_CONFIRM: true,
    USE_BARBELL_80_20_GOLD: false,
    USE_V30_ZONE_THERMOMETER: false,
    USE_V31_MECHANICAL_ENGINE: true,
    v31Checkboxes: DEFAULT_V31_CHECKBOXES,
  });
  assert.equal(bt.blocked, true, 'Locked V31.4 strict real-data gate must remain intact');
});

test('Bug #9 Fix: buildQuantLoopholeDiagnostics preserves shared date alignment across halted bars and gapped USD_FX', () => {
  const calendar = Array.from({ length: 70 }, (_, i) => {
    const dt = new Date(Date.UTC(2025, 0, 1 + i));
    return {
      date: dt.toISOString().slice(0, 10),
      jDate: `1403-10-${String(12 + i).padStart(2, '0')}`,
    };
  });
  const macro = calendar.map((c, i) => ({
    date: c.date,
    jDate: c.jDate,
    cpiIndex: 100 + i * 0.1,
    usdFxRate: i % 7 === 0 && i > 0 ? 0 : 70_000 + i * 250,
    usdFreeRate: i % 7 === 0 && i > 0 ? 0 : 70_000 + i * 250,
    akhzaAnnualRate: 0.34,
  }));
  const macroByDate = new Map(macro.map((m) => [m.date, m]));

  const makeAssetBars = (skipIndices: Set<number>, base: number, slope: number) =>
    calendar
      .map((c, i) => {
        if (skipIndices.has(i)) return null;
        const px = base + i * slope;
        return {
          date: c.date,
          jDate: c.jDate,
          open: px,
          high: px * 1.01,
          low: px * 0.99,
          close: px,
          final: px,
          adjFinal: px,
          volume: 1_000_000,
          value: px * 1_000_000,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

  // فملی halted for 15 middle sessions while عیار trades all 70 days
  const halted = new Set<number>([10, 11, 12, 13, 14, 25, 26, 27, 28, 29, 40, 41, 42, 43, 44]);
  const ayarBars = makeAssetBars(new Set(), 10_000, 80);
  const femeliBars = makeAssetBars(halted, 1_500, 12);

  const mockCtx = {
    calendar,
    macro,
    macroByDate,
    macroAvailability: { cpi: true, usd: true, akhza: true },
    datasets: { عیار: ayarBars, فملی: femeliBars },
    barsBySymbolDate: {
      عیار: new Map(ayarBars.map((b) => [b.date, b])),
      فملی: new Map(femeliBars.map((b) => [b.date, b])),
    },
    indicatorsBySymbol: {},
    marketBreadthGoldPctByDate: new Map(),
    marketFlow5DByDate: new Map(),
    narrowBandCrisisByDate: new Map(),
    goldBubbleStressByDate: new Map(),
    lowBubbleGoldIndexByDate: new Map(),
    masterDates: calendar.map((c) => c.date),
    goldBenchmarkSymbol: 'عیار',
    goldBenchmarkMode: 'AUTO',
    loadedGoldEtfs: ['عیار'],
    loadedSilverEtfs: [],
    goldEtfComparisons: [],
    fixedIncomeYieldSummary: { bestSymbol: null, bestAnnualYieldPct: 0, items: [], sourceLabelFa: '' },
    overlapStartDate: calendar[0].date,
    overlapStartJDate: calendar[0].jDate,
    overlapEndDate: calendar[calendar.length - 1].date,
    overlapEndJDate: calendar[calendar.length - 1].jDate,
    auditRows: [],
  } as unknown as PrecomputedMarket;

  const bundle = buildQuantLoopholeDiagnostics(mockCtx);
  assert.equal(bundle.hasRealUploadedData, true);
  assert.equal(bundle.sptErgodicGrowth.hasEnoughData, true);
  // Both عیار and halted فملی align across full 69 return days instead of shrinking to traded-only count 54
  assert.equal(bundle.sptErgodicGrowth.windowDaysUsed, 69);
  assert.equal(bundle.levyAreaLeadLag.hasEnoughData, true);
  // Trailing window max 60 days aligned across USD_FX, عیار, فملی
  assert.equal(bundle.levyAreaLeadLag.windowDaysUsed, 60);
  assert.ok(bundle.levyAreaLeadLag.symbols.includes('USD_FX'));
});

