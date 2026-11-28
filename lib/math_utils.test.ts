import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareMarketContext, runBacktest } from './quant/backtestEngine';
import { computeBubbleRemovedGold, computeCausalIndicators } from './quant/indicators';
import { isoDateToJalali } from './quant/jalali';
import {
  buildLeveragedPanelData,
  evaluateLeveragedNavDeviation,
} from './quant/leveragedAnalytics';
import { calculatePreciseRealCagr, interpolateRealMacro } from './quant/macroLookup';
import {
  checkTsetmcTickSize,
  getBubbleThresholdForCategory,
  parseNumericInput,
  validateNavVsMarketPrice,
} from './quant/orderValidation';
import {
  checkRialTomanTypo,
  computePositionValueToman,
  computeShareQtyFromTomanBudget,
  convertCsvBarsRialToToman,
  evaluateNavBubble,
  rialToToman,
  tomanToRial,
  tsetmcBarRialToToman,
} from './quant/persianFormat';
import {
  accruePmsFixedIncome,
  completePendingSettlement,
  createV281InitialVault,
  recordPmsTrade,
} from './quant/pmsEngine';
import { ENGINE_CONFIG } from './quant/registry';
import {
  buildLatencyHistogram,
  buildSlippageHistogram,
  buildStrategyDiagnosticsPayload,
} from './quant/executionDiagnostics';
import {
  buildPortfolioRiskSnapshot,
  buildStrategyReturnsPayload,
  computeAnnualizedVolatilityPct,
  gradeSharpeRatioFa,
} from './quant/strategyChartData';
import {
  DEFAULT_FEATURE_FLAGS,
  FeatureFlags,
  MacroBar,
  SanitizedBar,
} from './quant/types';

function assertClose(actual: number, expected: number, tol = 1e-6, label = '') {
  assert.ok(
    Number.isFinite(actual),
    `${label ? label + ': ' : ''}expected finite number, got ${actual}`
  );
  const diff = Math.abs(actual - expected);
  assert.ok(
    diff <= tol,
    `${label ? label + ': ' : ''}expected ${actual} to be within ${tol} of ${expected} (diff=${diff})`
  );
}

function makeRawRialBars(
  adjFinalsRial: number[],
  startIso = '2024-04-01'
): SanitizedBar[] {
  const baseMs = Date.parse(`${startIso}T00:00:00Z`);
  return adjFinalsRial.map((px, idx) => {
    const dt = new Date(baseMs + idx * 86_400_000).toISOString().slice(0, 10);
    return {
      date: dt,
      jDate: isoDateToJalali(dt),
      open: px,
      high: Math.round(px * 1.01),
      low: Math.round(px * 0.99),
      close: px,
      final: px,
      adjFinal: px,
      adjClose: px,
      adjHigh: Math.round(px * 1.01),
      adjLow: Math.round(px * 0.99),
      volume: 2_500_000,
      value: 2_500_000 * px,
      retailBuyVol: 1_100_000,
      instBuyVol: 1_400_000,
      retailSellVol: 1_500_000,
      instSellVol: 1_000_000,
      dpsAmount: 0,
      splitFactor: 1,
      isLockedQueue: false,
      sanitizationNotes: [],
    };
  });
}

test('1. Rial <-> Toman canonical unit conversion and share budgeting preserve exact precision', () => {
  assert.equal(tomanToRial(4348), 43480);
  assert.equal(rialToToman(43480), 4348);
  assert.equal(tomanToRial(NaN), 0);
  assert.equal(rialToToman(Infinity), 0);

  // Integer share budgeting must never overshoot budget due to floating-point drift
  assert.equal(computeShareQtyFromTomanBudget(1_000_000, 333), 3003);
  assert.equal(computePositionValueToman(3003, 333), 999_999);
  assert.ok(computePositionValueToman(3003, 333) <= 1_000_000);
  assert.equal(computeShareQtyFromTomanBudget(-500, 100), 0);
  assert.equal(computeShareQtyFromTomanBudget(500, 0), 0);
  assert.equal(computePositionValueToman(100, NaN), 0);

  const rawRialBar = makeRawRialBars([43_480])[0];
  rawRialBar.dpsAmount = 1_500;
  rawRialBar.value = 0; // should derive value in Toman from volume * rialToToman(final)
  const converted = tsetmcBarRialToToman(rawRialBar);
  assertClose(converted.adjFinal, 4348, 1e-9);
  assertClose(converted.final, 4348, 1e-9);
  assertClose(converted.dpsAmount, 150, 1e-9);
  assertClose(converted.value, 2_500_000 * 4348, 1e-6);

  const convertedSeries = convertCsvBarsRialToToman([rawRialBar]);
  assert.equal(convertedSeries.length, 1);
  assertClose(convertedSeries[0].adjClose, 4348, 1e-9);

  // TSETMC 10-Rial (1 Toman) tick validation
  const okTick = checkTsetmcTickSize(21_601);
  assert.equal(okTick.isValidTick, true);
  assert.equal(okTick.roundedPriceToman, 21_601);

  const badTick = checkTsetmcTickSize(21_600.6);
  assert.equal(badTick.isValidTick, false);
  assert.equal(badTick.roundedPriceToman, 21_601);

  // 10x typo detector catches accidental Rial entry in Toman input
  const extraZero = checkRialTomanTypo(43_480, 4_348);
  assert.equal(extraZero.suspicious, true);
  assert.equal(extraZero.likelyZeroError, 'EXTRA_ZERO_RIAL');

  const missingZero = checkRialTomanTypo(435, 4_348);
  assert.equal(missingZero.suspicious, true);
  assert.equal(missingZero.likelyZeroError, 'MISSING_ZERO');
});

test('2. V28.1 4-wallet initial equity conservation, 365-day accrual, and T+1/T+2 settlement math', () => {
  const vault = createV281InitialVault(66_000_000_000, '2025-03-21', 5_000, false);
  const initialTotal =
    vault.goldShieldValue +
    (vault.goldParkValue ?? 0) +
    vault.freeCash +
    vault.safeSkimVault +
    vault.lockedTrancheReserve;
  assertClose(initialTotal, 66_000_000_000, 1e-4, '66B total equity conservation');
  assertClose(vault.goldParkValue ?? 0, 30_000_000_000, 1e-4);
  assertClose(vault.freeCash, 20_000_000_000, 1e-4);
  assertClose(vault.goldShieldValue, 10_000_000_000, 1e-4);
  assertClose(vault.safeSkimVault, 6_000_000_000, 1e-4);

  // 1/1000 Practice mode keeps exact ratios
  const practiceVault = createV281InitialVault(66_000_000, '2025-03-21', 5_000, true);
  const practiceTotal =
    practiceVault.goldShieldValue +
    (practiceVault.goldParkValue ?? 0) +
    practiceVault.freeCash +
    practiceVault.safeSkimVault;
  assertClose(practiceTotal, 66_000_000, 1e-4, '66M practice conservation');

  // 365-day accrual math: exact daily linear yield & backwards-date idempotency
  const sameDay = accruePmsFixedIncome(vault, '2025-03-21', 0.355, false);
  assert.equal(sameDay.daysAccrued, 0);
  assert.equal(sameDay.accruedAmount, 0);

  const pastDay = accruePmsFixedIncome(vault, '2025-03-01', 0.355, false);
  assert.equal(pastDay.daysAccrued, 0);
  assert.equal(pastDay.accruedAmount, 0);

  const accrued = accruePmsFixedIncome(vault, '2025-04-20', 0.355, false); // 30 days
  assert.equal(accrued.daysAccrued, 30);
  const expectedFactor = (0.355 / 365) * 30;
  const expectedFreeInt = 20_000_000_000 * expectedFactor;
  const expectedSkimInt = 6_000_000_000 * expectedFactor * 0.85;
  assertClose(accrued.accruedAmount, expectedFreeInt + expectedSkimInt, 1e-2);
  assertClose(
    accrued.updatedVault.freeCash,
    20_000_000_000 + expectedFreeInt,
    1e-2
  );
  assertClose(
    accrued.updatedVault.safeSkimVault,
    6_000_000_000 + expectedSkimInt,
    1e-2
  );

  // Buy -> Profitable Sell -> T+2 Stock Settlement equity & 5.5% Safe Skim conservation
  const buy = recordPmsTrade(vault, {
    symbol: 'فولاد',
    side: 'BUY',
    shares: 100_000,
    price: 5_000,
    date: '2025-04-05',
    jDate: '1404-01-16',
    safeSkimEnabled: true,
    currentBarIdx: 1,
  });
  assert.equal(buy.error, undefined);
  const posCost = buy.vault.positions['فولاد']?.avgCost ?? 0;
  assertClose(posCost, 5_000 * (1 + ENGINE_CONFIG.STOCK_COMMISSION_BUY), 1e-6);

  const sell = recordPmsTrade(buy.vault, {
    symbol: 'فولاد',
    side: 'SELL',
    shares: 100_000,
    price: 7_000,
    date: '2025-04-12',
    jDate: '1404-01-23',
    safeSkimEnabled: true,
    currentBarIdx: 5,
    twoStepSettlement: true,
  });
  assert.equal(sell.error, undefined);
  assert.ok(sell.createdSettlement);
  assert.equal(sell.createdSettlement?.settlementCycleLabel, 'T+2');

  const item = sell.createdSettlement!;
  const sellTrade = sell.vault.tradeHistory[0];
  assertClose(item.skimAmount, Math.max(0, sellTrade.realizedPnl) * ENGINE_CONFIG.SAFE_SKIM_PCT, 1e-2);
  assertClose(item.skimAmount + item.netToReallocate, item.netProceeds, 1e-4);

  const settled = completePendingSettlement(sell.vault, item.id, {
    goldRefPrice: 5_000,
    v281PeckingOrder: true,
    completedAtDate: item.unlockBusinessDate,
    completedAtJDate: item.unlockBusinessJDate,
  });
  assert.equal(settled.error, undefined);
  assertClose(settled.toSkim, item.skimAmount, 1e-4);
  assertClose(settled.toGold + settled.toFixed, item.netToReallocate, 1e-4);
});

test('3. Annualized volatility, Sharpe grading, Calmar ratio, and CPI-adjusted Real CAGR precision', () => {
  // Too few points -> 0, never NaN
  assert.equal(computeAnnualizedVolatilityPct([]), 0);
  assert.equal(computeAnnualizedVolatilityPct([100]), 0);
  assert.equal(computeAnnualizedVolatilityPct([100, 110]), 0);
  // Zero volatility flat equity -> 0
  assert.equal(computeAnnualizedVolatilityPct([100, 100, 100, 100]), 0);

  // Hand-checked daily returns: [100 -> 110 (+0.10), 110 -> 99 (-0.10), 99 -> 108.9 (+0.10)]
  const series = [100, 110, 99, 108.9];
  const r = [0.1, -0.1, 0.1];
  const mean = (r[0] + r[1] + r[2]) / 3;
  const sampleVar =
    ((r[0] - mean) ** 2 + (r[1] - mean) ** 2 + (r[2] - mean) ** 2) / (3 - 1);
  const expectedVolPct = Math.sqrt(sampleVar) * Math.sqrt(245) * 100;
  assertClose(computeAnnualizedVolatilityPct(series), expectedVolPct, 1e-9);

  // Sharpe grading thresholds (>=2.0, >=1.0, >=0.5, >=0, <0)
  assert.equal(gradeSharpeRatioFa(2.1), 'عالی (بازده تعدیل‌شده برجسته)');
  assert.equal(gradeSharpeRatioFa(1.2), 'مطلوب (ریسک/بازده سالم)');
  assert.equal(gradeSharpeRatioFa(0.7), 'متوسط');
  assert.equal(gradeSharpeRatioFa(0.2), 'ضعیف');
  assert.equal(gradeSharpeRatioFa(-0.3), 'منفی (کمتر از نرخ اخزا)');

  // Precise Real CAGR: over 365.25 days, nominal 2x with 1.5x inflation => 33.3333% real CAGR
  const cagr = calculatePreciseRealCagr(
    100_000,
    200_000,
    '2024-01-01',
    '2024-12-31',
    undefined,
    100,
    150
  );
  assertClose(cagr.nominalCagrPct, 100, 0.5);
  assertClose(cagr.cpiFactor, 1.5, 1e-9);
  assertClose(cagr.realCagrPct, ((2 / 1.5) ** (1 / cagr.years) - 1) * 100, 1e-6);

  // Non-positive capital guard returns clean zeros
  const zeroCagr = calculatePreciseRealCagr(0, 100_000, '2024-01-01', '2025-01-01');
  assert.deepEqual(zeroCagr, { realCagrPct: 0, nominalCagrPct: 0, cpiFactor: 1, years: 0 });
});

test('4. Causal rolling drawdown, leveraged drawdown eligibility (>=30%), and backtest MaxDD/GoldDD tracking', () => {
  // Build deterministic gold & leveraged series with exact peak=100,000R -> trough=65,000R (-35% DD)
  const prices = [
    ...Array.from({ length: 20 }, (_, i) => 60_000 + i * 2_000), // rises to 98,000
    100_000, // peak (index 20)
    90_000,
    80_000,
    70_000,
    65_000, // -35% DD (index 24)
    ...Array.from({ length: 15 }, (_, i) => 66_000 + i * 500),
  ];
  const goldPrices = Array.from({ length: prices.length }, (_, i) =>
    i < 15 ? 40_000 : i < 28 ? 50_000 - (i - 15) * 1_000 : 38_000 + (i - 28) * 600
  );

  const levBars = convertCsvBarsRialToToman(makeRawRialBars(prices, '2024-06-01'));
  const goldBars = convertCsvBarsRialToToman(makeRawRialBars(goldPrices, '2024-06-01'));

  const goldSmoothedArr = computeBubbleRemovedGold(goldBars);
  const goldMap = new Map<string, SanitizedBar>();
  const goldSmoothMap = new Map<string, number>();
  const levMap = new Map<string, SanitizedBar>();
  const macroMap = new Map<string, MacroBar>();
  const masterDates = goldBars.map((b) => b.date);

  goldBars.forEach((b, idx) => {
    goldMap.set(b.date, b);
    goldSmoothMap.set(b.date, goldSmoothedArr[idx]);
    levMap.set(levBars[idx].date, levBars[idx]);
    macroMap.set(b.date, interpolateRealMacro(b.date, b.jDate));
  });

  const snaps = computeCausalIndicators(
    'اهرم',
    'LEVERAGED_ETF',
    1_000_000,
    levMap,
    goldMap,
    goldSmoothMap,
    macroMap,
    masterDates
  );

  // At peak (index 20), drawdownFromPeak must be exactly 0
  assertClose(snaps.get(masterDates[20])!.drawdownFromPeak, 0, 1e-9);
  // At index 24 (6,500 T vs 10,000 T peak), drawdownFromPeak must be exactly -0.35
  assertClose(snaps.get(masterDates[24])!.drawdownFromPeak, -0.35, 1e-9);

  // Build truncated leveraged series ending right at index 24 (-35% DD) to check buildLeveragedPanelData
  const ctxAtTrough = prepareMarketContext({
    لوتوس: { bars: makeRawRialBars(goldPrices.slice(0, 25), '2024-06-01'), priceFileName: 'PRICE_لوتوس.csv' },
    اهرم: { bars: makeRawRialBars(prices.slice(0, 25), '2024-06-01'), priceFileName: 'PRICE_اهرم.csv' },
  });
  const panelAtTrough = buildLeveragedPanelData(ctxAtTrough);
  const ahramTrough = panelAtTrough.rows.find((r) => r.symbol === 'اهرم')!;
  assert.equal(ahramTrough.hasData, true);
  assertClose(ahramTrough.drawdownFromPeakPct!, 35, 1e-6, 'positive drawdown magnitude %');
  assert.equal(ahramTrough.isDrawdownEligible, true, '35% drawdown must qualify >= 30%');
  assert.equal(panelAtTrough.eligibleDrawdownCount, 1);

  // At 29% DD (< 30%), must NOT qualify
  const prices29 = [...prices.slice(0, 21), 71_000];
  const ctx29 = prepareMarketContext({
    لوتوس: { bars: makeRawRialBars(goldPrices.slice(0, 22), '2024-06-01'), priceFileName: 'PRICE_لوتوس.csv' },
    اهرم: { bars: makeRawRialBars(prices29, '2024-06-01'), priceFileName: 'PRICE_اهرم.csv' },
  });
  const panel29 = buildLeveragedPanelData(ctx29);
  const ahram29 = panel29.rows.find((r) => r.symbol === 'اهرم')!;
  assertClose(ahram29.drawdownFromPeakPct!, 29, 1e-6);
  assert.equal(ahram29.isDrawdownEligible, false);

  // Run full backtest on extended dataset and verify equityCurve & MaxDD/GoldDD invariants
  const ctxFull = prepareMarketContext({
    لوتوس: { bars: makeRawRialBars(goldPrices, '2024-06-01'), priceFileName: 'PRICE_لوتوس.csv' },
    اهرم: { bars: makeRawRialBars(prices, '2024-06-01'), priceFileName: 'PRICE_اهرم.csv' },
  });
  const flags: FeatureFlags = {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    KISS_CORE_ONLY: true,
    PARAM_SENSITIVITY_10PCT: false,
  };
  const bt = runBacktest(ctxFull, flags);
  assert.equal(bt.blocked, false);
  assert.ok(bt.equityCurve.length === prices.length);

  let runningPeak = bt.equityCurve[0].totalEquity;
  let recomputedMaxDdPct = 0;
  let runningGoldPeak = bt.equityCurve[0].goldBenchmark;
  let recomputedGoldMaxDdPct = 0;
  const startCpi = bt.equityCurve[0].cpiIndex;

  for (const pt of bt.equityCurve) {
    assert.ok(Number.isFinite(pt.totalEquity) && pt.totalEquity > 0);
    assert.ok(Number.isFinite(pt.realEquity) && pt.realEquity > 0);
    const expectedRealEq = pt.totalEquity / (pt.cpiIndex / startCpi);
    assertClose(pt.realEquity, expectedRealEq, pt.totalEquity * 1e-9, 'realEquity CPI deflation');

    if (pt.totalEquity > runningPeak) runningPeak = pt.totalEquity;
    const ddPct = ((runningPeak - pt.totalEquity) / runningPeak) * 100;
    assertClose(pt.drawdownPct, ddPct, 1e-6, 'point drawdownPct');
    if (ddPct > recomputedMaxDdPct) recomputedMaxDdPct = ddPct;

    if (pt.goldBenchmark > runningGoldPeak) runningGoldPeak = pt.goldBenchmark;
    const gDdPct = ((runningGoldPeak - pt.goldBenchmark) / runningGoldPeak) * 100;
    if (gDdPct > recomputedGoldMaxDdPct) recomputedGoldMaxDdPct = gDdPct;
  }

  assertClose(bt.maxDdPct, Math.max(bt.maxDdPct, recomputedMaxDdPct), 1e-4);
  assertClose(bt.goldMaxDdPct, recomputedGoldMaxDdPct, 1e-4, 'goldMaxDdPct peak-to-trough');
  assertClose(bt.finalEquity, bt.equityCurve[bt.equityCurve.length - 1].totalEquity, 1e-6);

  // Calmar & Drawdown Protection snapshot precision (including zero-MaxDD division guard)
  const payload = buildStrategyReturnsPayload(ctxFull, 60);
  assert.equal(payload.blocked, false);
  const riskSnap = buildPortfolioRiskSnapshot(
    bt,
    payload,
    'v31_core'
  );
  assert.equal(riskSnap.hasData, true);
  assertClose(
    riskSnap.drawdownProtectionPct!,
    Number(((riskSnap.goldMaxDdPct ?? 0) - (riskSnap.maxDdPct ?? 0)).toFixed(1)),
    1e-6
  );
  const matchedSummary = payload.summaries.find((s) => s.id === 'v31_core');
  if (matchedSummary && matchedSummary.maxDdPct > 0.01) {
    assertClose(
      riskSnap.calmarRatio!,
      matchedSummary.calmarRatio,
      1e-6
    );
  }
});

test('5. Price-to-NAV percentage precision, Persian numeric parser, and category threshold boundaries', () => {
  assert.equal(getBubbleThresholdForCategory('LEVERAGED_ETF'), 15);
  assert.equal(getBubbleThresholdForCategory('SECTOR_ETF'), 1.5);
  assert.equal(getBubbleThresholdForCategory('STOCK'), 1.5);
  assert.equal(parseNumericInput('۱٬۲۳۴٬۵۶۷.۵'), 1_234_567.5);
  assert.equal(parseNumericInput(''), null);

  // Exact +1.50% boundary is NORMAL for standard ETF; +1.51% triggers BUBBLE_ALERT
  const atBoundaryStd = validateNavVsMarketPrice({
    navInput: '100000',
    liveMarketPriceRial: 101_500,
    side: 'BUY',
    category: 'SECTOR_ETF',
  });
  assertClose(atBoundaryStd.bubblePct, 1.5, 1e-9);
  assert.equal(atBoundaryStd.isBubbleWarning, false);

  const aboveBoundaryStd = validateNavVsMarketPrice({
    navInput: '100000',
    liveMarketPriceRial: 101_510,
    side: 'BUY',
    category: 'SECTOR_ETF',
  });
  assertClose(aboveBoundaryStd.bubblePct, 1.51, 1e-9);
  assert.equal(aboveBoundaryStd.isBubbleWarning, true);

  // Exact +15.00% vs +15.01% boundary for Leveraged ETF
  const atBoundaryLev = evaluateLeveragedNavDeviation(11_500, '100000'); // 115,000R vs 100,000R
  assertClose(atBoundaryLev.deviationPct, 15, 1e-9);
  assert.equal(atBoundaryLev.isPositiveBubbleOver15, false);

  const aboveBoundaryLev = evaluateLeveragedNavDeviation(11_501, '100000'); // 115,010R vs 100,000R
  assertClose(aboveBoundaryLev.deviationPct, 15.01, 1e-9);
  assert.equal(aboveBoundaryLev.isPositiveBubbleOver15, true);
  assert.equal(aboveBoundaryLev.status, 'BUBBLE_OVER_15');

  // Helper evaluateNavBubble symmetry
  const disc = evaluateNavBubble(97_000, 100_000);
  assertClose(disc.bubblePct, -3, 1e-9);
  assert.equal(disc.status, 'DISCOUNT');
});

test('6. Execution diagnostics slippage (bps) and latency (T+1 vs T+0) distribution accuracy', () => {
  // Blocked dataset returns zeroed diagnostics and clean empty histograms without NaN
  const blockedCtx = prepareMarketContext({});
  const blockedRes = runBacktest(blockedCtx, DEFAULT_FEATURE_FLAGS);
  assert.equal(blockedRes.blocked, true);
  assert.ok(blockedRes.executionDiagnostics);
  assert.equal(blockedRes.executionDiagnostics!.totalTradesAnalyzed, 0);
  const blockedPayload = buildStrategyDiagnosticsPayload(blockedRes, []);
  assert.equal(blockedPayload.hasData, false);
  assert.equal(blockedPayload.slippageHistogram.reduce((s, b) => s + b.count, 0), 0);
  assert.equal(blockedPayload.latencyHistogram.reduce((s, b) => s + b.count, 0), 0);

  // Build 180-bar realistic gold-relative cycle:
  // Bars 0..80: gold & stock diverge downward cleanly so stock hits bottom percentile (<25%) with big headroom
  // Bars 80..150: stock rallies sharply vs gold (R_t > SMA_20 and price >= VWMA_20) -> triggers BUY & exit
  const len = 180;
  const goldArr = Array.from({ length: len }, (_, i) => {
    if (i < 40) return 30_000 + i * 200;
    if (i < 90) return 38_000 + (i - 40) * 600;
    if (i < 130) return 68_000 - (i - 90) * 350;
    return 54_000 + (i - 130) * 700;
  });
  const stockArr = Array.from({ length: len }, (_, i) => {
    if (i < 40) return 60_000 + i * 100;
    if (i < 85) return 64_000 - (i - 40) * 600;
    if (i < 135) return 37_000 + (i - 85) * 1_900;
    return 132_000 - (i - 135) * 400;
  });

  const ctx = prepareMarketContext({
    لوتوس: { bars: makeRawRialBars(goldArr, '2024-04-01'), priceFileName: 'PRICE_لوتوس.csv' },
    متال: { bars: makeRawRialBars(stockArr, '2024-04-01'), priceFileName: 'PRICE_متال.csv' },
  });

  const t1Flags: FeatureFlags = {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    KISS_CORE_ONLY: true,
    STRICT_T_PLUS_1: true,
    PARAM_SENSITIVITY_10PCT: false,
  };
  const resT1 = runBacktest(ctx, t1Flags);
  assert.equal(resT1.blocked, false);
  const diagT1 = resT1.executionDiagnostics!;
  assert.ok(diagT1.engineComputeMs > 0);
  assert.ok(diagT1.totalTradesAnalyzed > 0, 'expected at least 1 executed trade');
  assert.ok(diagT1.avgSlippageBps >= 15, 'human slippage floor (15 bps) must be included');
  assert.ok(diagT1.p95SlippageBps >= diagT1.avgSlippageBps);
  assert.ok(diagT1.maxSlippageBps >= diagT1.p95SlippageBps);
  assert.ok(diagT1.avgLatencyDays >= 1, 'STRICT_T_PLUS_1=true must yield >= 1 trading day latency');

  const slipHist = buildSlippageHistogram(resT1.trades);
  const latHist = buildLatencyHistogram(resT1.trades);
  assert.equal(
    slipHist.reduce((s, b) => s + b.count, 0),
    diagT1.totalTradesAnalyzed,
    'slippage histogram sum must equal totalTradesAnalyzed'
  );
  assert.equal(
    latHist.reduce((s, b) => s + b.count, 0),
    diagT1.totalTradesAnalyzed,
    'latency histogram sum must equal totalTradesAnalyzed'
  );
  // 0D bucket must be 0 under STRICT_T_PLUS_1
  assert.equal(latHist[0].count, 0);

  // STRICT_T_PLUS_1=false executes immediately at 0D latency
  const resT0 = runBacktest(ctx, { ...t1Flags, STRICT_T_PLUS_1: false });
  assert.equal(resT0.executionDiagnostics!.avgLatencyDays, 0);
  assert.equal(resT0.executionDiagnostics!.maxLatencyDays, 0);

  // Brutal 5% round-trip stress shifts fills into the >100 bps bucket
  const resBrutal = runBacktest(ctx, { ...t1Flags, STRESS_BRUTAL_5PCT_RT: true });
  if (resBrutal.executionDiagnostics!.totalTradesAnalyzed > 0) {
    assert.ok(resBrutal.executionDiagnostics!.avgSlippageBps > 100);
    const brutalHist = buildSlippageHistogram(resBrutal.trades);
    assert.ok(brutalHist[4].count > 0, 'stress 5% RT fills must populate >100 bps bin');
  }
});

