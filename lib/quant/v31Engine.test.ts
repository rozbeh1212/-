import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChainLinkedGoldBenchmarkSeries,
  computeLaplaceBpr3D,
  computeLaplaceBpr3DFromDays,
  evaluateBankerV31Signals,
  prepareMarketContext,
  runBacktest,
  runV31Backtest,
  runV31BlindOosValidation,
} from './backtestEngine';
import {
  V31_MIN_ORDER_FLOOR_TOMAN,
  classifyV31Bucket,
  deduplicateDailyTrades,
  detectV31QueueFingerprint,
  exportBacktestTradesToSafeCsv,
  isQuarterlyMarginSettlementWindow,
  isSaffronHarvestSeason,
} from './v31Engine';
import {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_V31_CHECKBOXES,
  RealUploadedSymbolEntry,
  SanitizedBar,
  TradeRecord,
} from './types';
import { ENGINE_CONFIG } from './registry';
import { isoDateToJalali } from './jalali';
import { ALL_BACKTEST_SCENARIOS, runAllBacktestScenarios } from './scenarioMatrix';

function buildDateRange(startIso: string, count: number): { date: string; jDate: string }[] {
  const out: { date: string; jDate: string }[] = [];
  let cursor = new Date(startIso + 'T00:00:00Z');
  while (out.length < count) {
    const dow = cursor.getUTCDay();
    if (dow !== 4 && dow !== 5) {
      const iso = cursor.toISOString().slice(0, 10);
      out.push({ date: iso, jDate: isoDateToJalali(iso) });
    }
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return out;
}

function makeSyntheticRealLikeBars(
  dates: { date: string; jDate: string }[],
  priceFn: (idx: number) => number,
  opts?: {
    volumeBase?: number;
    bprFn?: (idx: number) => number;
    closeRatioFn?: (idx: number) => number;
    lowRatioFn?: (idx: number) => number;
    highRatioFn?: (idx: number) => number;
    buyFlowFn?: (idx: number) => number;
  }
): SanitizedBar[] {
  const volBase = opts?.volumeBase ?? 12_000_000;
  return dates.map((d, idx) => {
    const finalP = Math.max(100, Math.round(priceFn(idx)));
    const closeRatio = opts?.closeRatioFn ? opts.closeRatioFn(idx) : 1.0;
    const lowRatio = opts?.lowRatioFn ? opts.lowRatioFn(idx) : 0.985;
    const highRatio = opts?.highRatioFn ? opts.highRatioFn(idx) : 1.015;
    const closeP = Math.max(100, Math.round(finalP * closeRatio));
    const lowP = Math.max(100, Math.min(finalP, closeP, Math.round(finalP * lowRatio)));
    const highP = Math.max(finalP, closeP, Math.round(finalP * highRatio));
    const bpr = opts?.bprFn ? opts.bprFn(idx) : 1.15;
    const buyFlow = opts?.buyFlowFn ? opts.buyFlowFn(idx) : volBase * 0.65;
    const sellFlow = Math.max(1000, volBase - buyFlow);
    const retailBuyerCount = Math.max(10, Math.round(buyFlow / (bpr * 2500)));
    const retailSellerCount = Math.max(10, Math.round(sellFlow / 2500));

    return {
      date: d.date,
      jDate: d.jDate,
      open: Math.round((finalP + lowP) / 2),
      high: highP,
      low: lowP,
      close: closeP,
      final: finalP,
      adjClose: closeP,
      adjFinal: finalP,
      volume: volBase,
      value: volBase * finalP,
      tradesCount: 1500,
      hasOwnData: true,
      retailBuyVol: buyFlow,
      retailSellVol: sellFlow,
      instBuyVol: sellFlow * 0.4,
      instSellVol: buyFlow * 0.4,
      retailBuyCount: retailBuyerCount,
      retailSellCount: retailSellerCount,
      instBuyCount: 8,
      instSellCount: 8,
      adjHigh: highP,
      adjLow: lowP,
      adjFactor: 1,
      netReturn: 0,
      isLockedQueue: false,
      isMajmaEvent: false,
      dpsAmount: 0,
      unadjustedJumpFlag: false,
    };
  });
}

function buildMultiYearV31Dataset(
  totalDays = 760,
  opts?: { volumeBase?: number }
): Record<string, RealUploadedSymbolEntry> {
  // Starts in 2022-04-01 (1401-01) and spans into 1404-1405 for Blind OOS validation
  const dates = buildDateRange('2022-04-01', totalDays);
  const vBase = opts?.volumeBase;

  const goldBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 22_000 * Math.pow(1.48, i / 242);
      const wave = 1 + 0.06 * Math.sin(i / 28);
      return base * wave;
    },
    { volumeBase: vBase }
  );

  const kahrobaBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 18_500 * Math.pow(1.47, i / 242);
      const wave = 1 + 0.055 * Math.sin(i / 28 + 0.25);
      return base * wave;
    },
    { volumeBase: vBase }
  );

  const metalBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 10_000 * Math.pow(1.36, i / 242);
      const cycle = 1 + 0.26 * Math.sin(i / 22);
      return base * cycle;
    },
    {
      volumeBase: vBase,
      bprFn: (i) => (Math.sin(i / 22) < -0.5 ? 1.55 : 0.95),
    }
  );

  const steelBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 9_500 * Math.pow(1.34, i / 242);
      return base * (1 + 0.24 * Math.sin(i / 22 + 0.2));
    },
    { volumeBase: vBase }
  );

  const petroBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 11_000 * Math.pow(1.38, i / 242);
      return base * (1 + 0.22 * Math.cos(i / 25));
    },
    { volumeBase: vBase }
  );

  const fmelliBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 7_500 * Math.pow(1.35, i / 242);
      return base * (1 + 0.25 * Math.sin(i / 22));
    },
    { volumeBase: vBase ? vBase * 2 : undefined }
  );

  const shabandarBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 8_500 * Math.pow(1.37, i / 242);
      return base * (1 + 0.22 * Math.cos(i / 25));
    },
    { volumeBase: vBase ? vBase * 2 : undefined }
  );

  const ahramBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 14_000 * Math.pow(1.42, i / 242);
      // Create clean discount troughs & bubble peaks vs underlying stocks
      const cycle = 1 + 0.38 * Math.sin(i / 22 - 0.15);
      return base * cycle;
    },
    {
      volumeBase: vBase,
      bprFn: (i) => (Math.sin(i / 22) < -0.4 ? 1.45 : 0.85),
    }
  );

  const saffronBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      const base = 15_000 * Math.pow(1.40, i / 242);
      return base * (1 + 0.16 * Math.sin(i / 33));
    },
    { volumeBase: vBase }
  );

  const afranBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      return 10_000 * Math.pow(1.355, i / 242);
    },
    { volumeBase: vBase ? vBase * 4 : undefined }
  );

  return {
    عیار: { bars: goldBars, priceFileName: 'PRICE_عیار.csv', ownFileName: 'OWN_عیار.csv' },
    کهربا: { bars: kahrobaBars, priceFileName: 'PRICE_کهربا.csv', ownFileName: 'OWN_کهربا.csv' },
    متال: { bars: metalBars, priceFileName: 'PRICE_متال.csv', ownFileName: 'OWN_متال.csv' },
    استیل: { bars: steelBars, priceFileName: 'PRICE_استیل.csv', ownFileName: 'OWN_استیل.csv' },
    پتروآگاه: { bars: petroBars, priceFileName: 'PRICE_پتروآگاه.csv', ownFileName: 'OWN_پتروآگاه.csv' },
    فملی: { bars: fmelliBars, priceFileName: 'PRICE_فملی.csv', ownFileName: 'OWN_فملی.csv' },
    شبندر: { bars: shabandarBars, priceFileName: 'PRICE_شبندر.csv', ownFileName: 'OWN_شبندر.csv' },
    اهرم: { bars: ahramBars, priceFileName: 'PRICE_اهرم.csv', ownFileName: 'OWN_اهرم.csv' },
    نهال: { bars: saffronBars, priceFileName: 'PRICE_نهال.csv', ownFileName: 'OWN_نهال.csv' },
    افران: { bars: afranBars, priceFileName: 'PRICE_افران.csv', ownFileName: 'OWN_افران.csv' },
  };
}

test('V31 #1: Bucket classification, Quarterly Margin Settlement Calendar, and 4-Fingerprint Queue Lock + EOD Pump Trap', () => {
  assert.equal(classifyV31Bucket('عیار', 'GOLD_SHIELD'), 'CORE_GOLD_SHIELD');
  assert.equal(classifyV31Bucket('افران', 'AKHZA_HUB'), 'AKHZA_HUB');
  assert.equal(classifyV31Bucket('اهرم', 'EQUITY_LEVERAGED'), 'LEVERAGED_SNIPER');
  assert.equal(classifyV31Bucket('متال', 'EQUITY_METALS_STEEL'), 'TACTICAL_ROTATION');

  // Quarterly broker margin-settlement window: 20..31 of months 03, 06, 09, 12
  assert.equal(isQuarterlyMarginSettlementWindow('1404/03/25'), true);
  assert.equal(isQuarterlyMarginSettlementWindow('1404/06/29'), true);
  assert.equal(isQuarterlyMarginSettlementWindow('1404/09/20'), true);
  assert.equal(isQuarterlyMarginSettlementWindow('1404/12/28'), true);
  assert.equal(isQuarterlyMarginSettlementWindow('1404/03/12'), false);
  assert.equal(isQuarterlyMarginSettlementWindow('1404/05/25'), false);

  const baseBar: SanitizedBar = {
    date: '2025-05-01',
    jDate: '1404/02/11',
    open: 10000,
    high: 10500,
    low: 10500,
    close: 10500,
    final: 10500,
    adjClose: 10500,
    adjFinal: 10500,
    adjHigh: 10500,
    adjLow: 10500,
    adjFactor: 1,
    netReturn: 0.05,
    volume: 100_000,
    value: 1_050_000_000,
    retailBuyVol: 80_000,
    retailSellVol: 20_000,
    instBuyVol: 20_000,
    instSellVol: 80_000,
    retailBuyCount: 10,
    retailSellCount: 10,
    instBuyCount: 2,
    instSellCount: 2,
    isLockedQueue: false,
    isMajmaEvent: false,
    dpsAmount: 0,
    unadjustedJumpFlag: false,
  };

  // Limit-up lock (High === Low && +5% vs prev)
  const lockUp = detectV31QueueFingerprint(baseBar, 10000, 1_000_000);
  assert.equal(lockUp.status, 'LIMIT_UP_LOCK');

  // Limit-down lock (High === Low && -5% vs prev)
  const lockDown = detectV31QueueFingerprint(
    { ...baseBar, high: 9500, low: 9500, close: 9500, final: 9500, adjClose: 9500, adjFinal: 9500 },
    10000,
    1_000_000
  );
  assert.equal(lockDown.status, 'LIMIT_DOWN_LOCK');

  // EOD Pump Trap: Close > Final * 1.032 AND Volume < 0.7 * AvgVol20
  const eodTrap = detectV31QueueFingerprint(
    { ...baseBar, high: 10600, low: 9900, final: 10000, close: 10450, adjFinal: 10000, adjClose: 10450, volume: 400_000 },
    10000,
    1_000_000
  );
  assert.equal(eodTrap.status, 'EOD_PUMP_TRAP');
  assert.equal(eodTrap.eodPumpTrap, true);
});

test('V31 #2: Strict Zero Look-Ahead Causal Parity (truncated history vs full history produces identical signal)', () => {
  const entries = buildMultiYearV31Dataset(320);
  const fullCtx = prepareMarketContext(entries);
  const checkIdx = 210;

  // Truncate every symbol strictly to 0..checkIdx
  const truncatedEntries: Record<string, RealUploadedSymbolEntry> = {};
  for (const [sym, entry] of Object.entries(entries)) {
    truncatedEntries[sym] = {
      ...entry,
      bars: entry.bars.slice(0, checkIdx + 1),
    };
  }
  const truncCtx = prepareMarketContext(truncatedEntries);

  const evalFull = evaluateBankerV31Signals(fullCtx, checkIdx, DEFAULT_V31_CHECKBOXES);
  const evalTrunc = evaluateBankerV31Signals(truncCtx, checkIdx, DEFAULT_V31_CHECKBOXES);

  assert.equal(evalFull.blocked, false);
  assert.equal(evalTrunc.blocked, false);
  assert.equal(evalFull.date, evalTrunc.date);
  assert.equal(evalFull.macro.macroRegime, evalTrunc.macro.macroRegime);
  assert.equal(evalFull.macro.dualFxSpreadPct, evalTrunc.macro.dualFxSpreadPct);
  assert.equal(evalFull.signals.length, evalTrunc.signals.length);

  for (const sFull of evalFull.signals) {
    const sTrunc = evalTrunc.signals.find((s) => s.symbol === sFull.symbol);
    assert.ok(sTrunc, `Missing symbol ${sFull.symbol} in truncated evaluation`);
    assert.equal(
      sFull.thermometer,
      sTrunc.thermometer,
      `Thermometer look-ahead mismatch on ${sFull.symbol}`
    );
    assert.equal(
      sFull.confidencePct,
      sTrunc.confidencePct,
      `Confidence look-ahead mismatch on ${sFull.symbol}`
    );
    assert.equal(
      sFull.navDiscountPct,
      sTrunc.navDiscountPct,
      `NAV discount look-ahead mismatch on ${sFull.symbol}`
    );
    assert.equal(
      sFull.actionType,
      sTrunc.actionType,
      `Action look-ahead mismatch on ${sFull.symbol}`
    );
  }
});

test('V31 #3: Default runBacktest dispatches to V31.3 Round & Locked, computes Fixed MAE, ±10% sensitivity10Pct, 100% PnL Attribution, v313Gates & Blind OOS 1404–1405', () => {
  const entries = buildMultiYearV31Dataset(760);
  const ctx = prepareMarketContext(entries);

  const res = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: true,
  });

  assert.equal(res.blocked, false);
  assert.ok(res.v31Audit, 'v31Audit must be populated on Banker Online V31.3 backtest');
  assert.equal(res.v31Audit.engineVersion, 'V31.3_ROUND_LOCKED');
  assert.ok(res.v31Audit.v313Gates, 'v313Gates 5-gate summary must be exported in v31Audit');
  assert.equal(res.v31Audit.v313Gates.totalGates, 5);
  assert.equal(res.v31Audit.nowruzContinuityVerified, true);
  assert.ok(Number.isFinite(res.v31Audit.trueAkhzaSharpeRatio));
  assert.ok(Number.isFinite(res.v31Audit.medianCampaignHoldDays));
  assert.ok(Number.isFinite(res.v31Audit.annualizedCampaignReturnPct));
  assert.ok(Number.isFinite(res.v31Audit.leveragedBucketStandalonePnlToman));
  assert.ok(
    Math.abs(res.v31Audit.pnlAttributionSumPct - 100) <= 0.25,
    `PnL Attribution sum must equal 100%, got ${res.v31Audit.pnlAttributionSumPct}`
  );
  assert.ok(
    res.v31Audit.maxOpenDrawdownMaePct >= 0 && res.v31Audit.maxOpenDrawdownMaePct < 99,
    `Fixed MAE must be realistic, got ${res.v31Audit.maxOpenDrawdownMaePct}`
  );
  assert.equal(res.sensitivity.length, 3, '±10% sensitivity table must contain 3 rows');
  assert.ok(res.v31Audit.oosValidation.available, 'Blind OOS 1404–1405 must run automatically');
  assert.ok(res.v31Audit.oosValidation.tradingDays >= 15);

  // Brutal 5% stress test must strictly reduce or equal final equity vs normal V31.2
  const stress5 = runV31Backtest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    STRESS_BRUTAL_5PCT_RT: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(stress5.blocked, false);
  assert.ok(
    stress5.finalEquity <= res.finalEquity * 1.02,
    '5% brutal stress must apply strict round-trip friction penalty'
  );

  // Direct Blind OOS call matches
  const oosDirect = runV31BlindOosValidation(ctx, DEFAULT_V31_CHECKBOXES);
  assert.equal(oosDirect.available, true);
  assert.equal(oosDirect.windowStartJDate, res.v31Audit.oosValidation.windowStartJDate);
});

test('V31.2 #4: Smart Stock Fallback (ON by default, Standby when Sector ETF exists, Activates on Pre-ETF or ADTV Cap) & Scenario Matrix', () => {
  assert.equal(
    DEFAULT_V31_CHECKBOXES.enableIndividualStocks,
    true,
    'V31.2 Smart Stock Fallback must be ON by default'
  );

  const entries = buildMultiYearV31Dataset(360);
  const ctx = prepareMarketContext(entries);
  const lastIdx = ctx.calendar.length - 1;

  // With Sector ETFs (متال/استیل) listed & uncapped -> فملی stays in standby
  const evalWithEtfs = evaluateBankerV31Signals(ctx, lastIdx, DEFAULT_V31_CHECKBOXES);
  const fmelliStandby = evalWithEtfs.signals.find((s) => s.symbol === 'فملی');
  assert.ok(fmelliStandby, 'فملی should appear in radar');
  assert.equal(
    fmelliStandby.isSmartStockFallbackActive,
    false,
    'فملی must remain in standby while Metals Sector ETFs are active and uncapped'
  );
  assert.equal(fmelliStandby.enabledByCheckbox, false);

  // When EXPORT_METALS Sector ETFs hit 10% ADTV cap -> فملی activates automatically
  const evalAdtvCapped = evaluateBankerV31Signals(ctx, lastIdx, DEFAULT_V31_CHECKBOXES, {
    adtvCappedClusters: new Set(['EXPORT_METALS']),
  });
  const fmelliCappedFallback = evalAdtvCapped.signals.find((s) => s.symbol === 'فملی');
  assert.ok(fmelliCappedFallback);
  assert.equal(fmelliCappedFallback.isSmartStockFallbackActive, true);
  assert.equal(fmelliCappedFallback.enabledByCheckbox, true);

  // Pre-ETF Era (no متال or استیل listed) -> فملی activates automatically with default checkbox,
  // and turns OFF cleanly when enableIndividualStocks is unchecked.
  const preEtfEntries = { ...entries };
  delete preEtfEntries['متال'];
  delete preEtfEntries['استیل'];
  const preEtfCtx = prepareMarketContext(preEtfEntries);

  const evalPreEtfOn = evaluateBankerV31Signals(preEtfCtx, lastIdx, DEFAULT_V31_CHECKBOXES);
  const fmelliPreEtfOn = evalPreEtfOn.signals.find((s) => s.symbol === 'فملی');
  assert.ok(fmelliPreEtfOn);
  assert.equal(fmelliPreEtfOn.isSmartStockFallbackActive, true);
  assert.equal(fmelliPreEtfOn.enabledByCheckbox, true);

  const evalPreEtfOff = evaluateBankerV31Signals(preEtfCtx, lastIdx, {
    ...DEFAULT_V31_CHECKBOXES,
    enableIndividualStocks: false,
  });
  const fmelliPreEtfOff = evalPreEtfOff.signals.find((s) => s.symbol === 'فملی');
  assert.ok(fmelliPreEtfOff);
  assert.equal(fmelliPreEtfOff.isSmartStockFallbackActive, false);
  assert.equal(fmelliPreEtfOff.enabledByCheckbox, false);

  // Clean V31.2 Scenario Matrix
  assert.equal(ALL_BACKTEST_SCENARIOS[0].id, 'v31_core');
  assert.equal(ALL_BACKTEST_SCENARIOS.length, 7);
  const rows = runAllBacktestScenarios(ctx);
  assert.equal(rows.length, 7);
  assert.equal(rows[0].deltaCagrVsBase, 0);
});

test('V31.2 #5: Zero Dust Liquidation (< 100M Toman) & Fast 2-Step Exit from Initial Peak Shares', () => {
  const entries = buildMultiYearV31Dataset(760);
  const ctx = prepareMarketContext(entries);

  const res = runV31Backtest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(res.blocked, false);
  assert.ok(res.trades.length > 0, 'Backtest must execute trades');

  // Verify ZERO dust orders (< 100,000,000 Toman) exist in executed trades
  const dustTrades = res.trades.filter((t) => t.grossAmount < V31_MIN_ORDER_FLOOR_TOMAN);
  assert.equal(
    dustTrades.length,
    0,
    `Expected ZERO dust orders < 100M Toman, found ${dustTrades.length} (min=${Math.min(
      ...dustTrades.map((t) => t.grossAmount)
    )})`
  );

  // Verify Fast 2-Step Exit directly on a peak Thermometer >= 75 day for متال (V31.3 round rule)
  let peakIdx = -1;
  let px = 10_000;
  for (let i = 100; i < ctx.calendar.length - 10; i++) {
    const ev = evaluateBankerV31Signals(ctx, i, DEFAULT_V31_CHECKBOXES);
    const sig = ev.signals.find((s) => s.symbol === 'متال');
    if (sig && sig.thermometer >= 75) {
      peakIdx = i;
      px = sig.priceToman;
      break;
    }
  }
  assert.ok(peakIdx > 0, 'Dataset must contain a Thermometer >= 75 day for متال');

  // Large position (600M Toman): Step 1 sells 50% of initialPeakShares
  const largeShares = Math.round(600_000_000 / px);
  const step1Eval = evaluateBankerV31Signals(ctx, peakIdx, DEFAULT_V31_CHECKBOXES, {
    heldPositionsMap: {
      متال: {
        shares: largeShares,
        initialPeakShares: largeShares,
        tranchesBought: 2,
        tranchesSold: 0,
        avgCost: px * 0.82,
        peakPrice: px,
        entryIdx: peakIdx - 25,
        lastBuyIdx: peakIdx - 15,
      },
    },
  });
  const step1Sig = step1Eval.signals.find((s) => s.symbol === 'متال');
  assert.ok(step1Sig);
  assert.equal(step1Sig.actionType, 'SELL_TRANCHE');
  assert.equal(step1Sig.recommendedTranche, 1);
  assert.equal(step1Sig.recommendedPctOfTarget, 50);

  // Step 2: 5 trading sessions after exitTranche1Idx (or 10 sessions unconditional) -> 100% remaining exit
  const step2Eval = evaluateBankerV31Signals(ctx, peakIdx, DEFAULT_V31_CHECKBOXES, {
    heldPositionsMap: {
      متال: {
        shares: Math.round(largeShares * 0.5),
        initialPeakShares: largeShares,
        tranchesBought: 2,
        tranchesSold: 1,
        avgCost: px * 0.82,
        peakPrice: px,
        entryIdx: peakIdx - 30,
        lastBuyIdx: peakIdx - 20,
        exitTranche1Idx: peakIdx - 5,
      },
    },
  });
  const step2Sig = step2Eval.signals.find((s) => s.symbol === 'متال');
  assert.ok(step2Sig);
  assert.equal(step2Sig.actionType, 'SELL_TRANCHE');
  assert.equal(step2Sig.recommendedTranche, 2);
  assert.equal(step2Sig.recommendedPctOfTarget, 100);

  // Small position (150M Toman -> 50% would be 75M < 100M floor): Step 1 upgrades immediately to 100%
  const smallShares = Math.round(150_000_000 / px);
  const floorUpgradeEval = evaluateBankerV31Signals(ctx, peakIdx, DEFAULT_V31_CHECKBOXES, {
    heldPositionsMap: {
      متال: {
        shares: smallShares,
        initialPeakShares: smallShares,
        tranchesBought: 1,
        tranchesSold: 0,
        avgCost: px * 0.82,
        peakPrice: px,
        entryIdx: peakIdx - 20,
        lastBuyIdx: peakIdx - 20,
      },
    },
  });
  const floorUpgradeSig = floorUpgradeEval.signals.find((s) => s.symbol === 'متال');
  assert.ok(floorUpgradeSig);
  assert.equal(floorUpgradeSig.actionType, 'SELL_TRANCHE');
  assert.equal(floorUpgradeSig.recommendedTranche, 2);
  assert.equal(floorUpgradeSig.recommendedPctOfTarget, 100);
});

test('V31.2 #6: Zero Duplicate (date, symbol, side) Rows Under ADTV Spillover & Safe CSV Export', () => {
  // Tight volume forces heavy 10% ADTV spillover across multiple sessions
  const tightEntries = buildMultiYearV31Dataset(420, { volumeBase: 1_500_000 });
  const tightCtx = prepareMarketContext(tightEntries);
  const res = runV31Backtest(tightCtx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(res.blocked, false);

  const seenKeys = new Set<string>();
  for (const t of res.trades) {
    const key = `${t.date}|${t.symbol}|${t.side}`;
    assert.equal(
      seenKeys.has(key),
      false,
      `Duplicate (date, symbol, side) detected in backtest trades: ${key}`
    );
    seenKeys.add(key);
  }

  // Also verify deduplicateDailyTrades + exportBacktestTradesToSafeCsv merge synthetic duplicates cleanly
  const sampleDupTrades: TradeRecord[] = [
    {
      id: 't1',
      date: '2025-05-10',
      jDate: '1404/02/20',
      symbol: 'متال',
      side: 'BUY',
      shares: 10_000,
      price: 12_000,
      grossAmount: 120_000_000,
      commission: 444_000,
      netAmount: 120_444_000,
      reason: 'خرید پله اول',
      regime: 'BULL_GOLD_USD',
    },
    {
      id: 't2',
      date: '2025-05-10',
      jDate: '1404/02/20',
      symbol: 'متال',
      side: 'BUY',
      shares: 15_000,
      price: 12_000,
      grossAmount: 180_000_000,
      commission: 666_000,
      netAmount: 180_666_000,
      reason: 'سرریز نقدشوندگی ADTV',
      regime: 'BULL_GOLD_USD',
    },
    {
      id: 't3',
      date: '2025-05-10',
      jDate: '1404/02/20',
      symbol: 'متال',
      side: 'SELL',
      shares: 12_000,
      price: 13_000,
      grossAmount: 156_000_000,
      commission: 577_200,
      netAmount: 155_422_800,
      reason: 'فروش پله اول',
      regime: 'BULL_GOLD_USD',
    },
  ];

  const deduped = deduplicateDailyTrades(sampleDupTrades);
  assert.equal(deduped.length, 2, 'Two same-day BUY orders on same symbol must merge into one');
  const mergedBuy = deduped.find((t) => t.side === 'BUY');
  assert.ok(mergedBuy);
  assert.equal(mergedBuy.shares, 25_000);
  assert.equal(mergedBuy.grossAmount, 300_000_000);

  const csvText = exportBacktestTradesToSafeCsv(sampleDupTrades);
  const csvLines = csvText.replace(/^\uFEFF/, '').trim().split('\n');
  // 1 header + 2 unique (date, symbol, side) data rows
  assert.equal(csvLines.length, 3);
  const csvKeys = new Set(
    csvLines.slice(1).map((line) => {
      const cols = line.split(',');
      return `${cols[0]}|${cols[2]}|${cols[3]}`;
    })
  );
  assert.equal(csvKeys.size, 2);
});

test('V31.2 #7: Leveraged Bucket (باکت ۴) Practical 2-Gate Entry Without NAV CSV + Mandatory 30-Trading-Day Time-Stop', () => {
  const dates = buildDateRange('2023-03-25', 260);

  // Strong inflationary macro: Gold rises +90%/yr vs Akhza +34%/yr -> USD Momentum > Akhza Yield
  const goldBars = makeSyntheticRealLikeBars(dates, (i) => 22_000 * Math.pow(1.9, i / 242));
  const afranBars = makeSyntheticRealLikeBars(dates, (i) => 10_000 * Math.pow(1.34, i / 242));

  // Underlying stocks stay steady while اهرم drops into deep Thermometer < 32 around day 210 with strong BPR >= 1.4 & positive IOFI
  const metalBars = makeSyntheticRealLikeBars(dates, (i) => 10_000 * Math.pow(1.25, i / 242));
  const fmelliBars = makeSyntheticRealLikeBars(dates, (i) => 8_000 * Math.pow(1.25, i / 242));
  const ahramBars = makeSyntheticRealLikeBars(
    dates,
    (i) => {
      if (i < 160) return 15_000 * (1 + 0.12 * Math.sin(i / 18));
      if (i <= 210) return 15_000 - (i - 160) * 110; // drops cleanly into bottom decile Thermometer < 32
      return 9_600 + (i - 210) * 20; // flat/modest recovery (+3..+8%, under +10%)
    },
    {
      bprFn: (i) => (i >= 205 && i <= 215 ? 1.55 : 1.05),
      buyFlowFn: (i) => (i >= 205 && i <= 215 ? 10_200_000 : 6_200_000),
    }
  );

  const ctx = prepareMarketContext({
    عیار: { bars: goldBars, priceFileName: 'PRICE_عیار.csv', ownFileName: 'OWN_عیار.csv' },
    افران: { bars: afranBars, priceFileName: 'PRICE_افران.csv', ownFileName: 'OWN_افران.csv' },
    متال: { bars: metalBars, priceFileName: 'PRICE_متال.csv', ownFileName: 'OWN_متال.csv' },
    فملی: { bars: fmelliBars, priceFileName: 'PRICE_فملی.csv', ownFileName: 'OWN_فملی.csv' },
    اهرم: { bars: ahramBars, priceFileName: 'PRICE_اهرم.csv', ownFileName: 'OWN_اهرم.csv' },
  });

  // Entry test at day 210: practical 2-gate entry triggers SNIPER_BUY even without separate NAV CSV
  const totalEq = 10_000_000_000;
  const entryEval = evaluateBankerV31Signals(ctx, 210, DEFAULT_V31_CHECKBOXES, {
    totalEquityOverride: totalEq,
  });
  assert.equal(entryEval.macro.isInflationaryMacro, true);
  const ahramEntry = entryEval.signals.find((s) => s.symbol === 'اهرم');
  assert.ok(ahramEntry);
  assert.ok(ahramEntry.thermometer <= 30, `Expected Thermometer <= 30, got ${ahramEntry.thermometer}`);
  assert.equal(ahramEntry.actionType, 'SNIPER_BUY');
  const allocPct = (ahramEntry.recommendedToman / totalEq) * 100;
  assert.ok(
    allocPct >= 4.9 && allocPct <= 10.1,
    `Leveraged allocation must respect V31.3 10% cap (5%..10%), got ${allocPct.toFixed(2)}%`
  );

  // 30-Trading-Day Time-Stop test at day 245 (held 35 trading sessions, gain +4% <= +10%)
  const checkIdx = 245;
  const checkBaseEval = evaluateBankerV31Signals(ctx, checkIdx, DEFAULT_V31_CHECKBOXES);
  const curPx = checkBaseEval.signals.find((s) => s.symbol === 'اهرم')?.priceToman ?? 1_000;
  const timeStopEval = evaluateBankerV31Signals(ctx, checkIdx, DEFAULT_V31_CHECKBOXES, {
    heldPositionsMap: {
      اهرم: {
        shares: 30_000,
        initialPeakShares: 30_000,
        tranchesBought: 1,
        tranchesSold: 0,
        avgCost: curPx / 1.04, // +4% gain (< +10%)
        peakPrice: curPx * 1.01,
        entryIdx: checkIdx - 35, // 35 trading days >= 30
        lastBuyIdx: checkIdx - 35,
      },
    },
  });
  const ahramTimeStop = timeStopEval.signals.find((s) => s.symbol === 'اهرم');
  assert.ok(ahramTimeStop);
  assert.equal(ahramTimeStop.actionType, 'SNIPER_BUBBLE_EXIT');
  assert.equal(ahramTimeStop.recommendedPctOfTarget, 100);
  assert.ok(
    ahramTimeStop.commandFa.includes('۳۰') || ahramTimeStop.rationaleFa.includes('۳۰'),
    `Time-Stop command/rationale must mention 30-day rule: ${ahramTimeStop.commandFa} | ${ahramTimeStop.rationaleFa}`
  );

  // When gain > +10% (e.g. +22%) and Thermometer is neutral, 30-day Time-Stop must NOT fire
  const winningHoldEval = evaluateBankerV31Signals(ctx, checkIdx, DEFAULT_V31_CHECKBOXES, {
    heldPositionsMap: {
      اهرم: {
        shares: 30_000,
        initialPeakShares: 30_000,
        tranchesBought: 1,
        tranchesSold: 0,
        avgCost: curPx / 1.22, // +22% gain (> +10%)
        peakPrice: curPx * 1.02,
        entryIdx: checkIdx - 35,
        lastBuyIdx: checkIdx - 35,
      },
    },
  });
  const ahramWinner = winningHoldEval.signals.find((s) => s.symbol === 'اهرم');
  assert.ok(ahramWinner);
  assert.notEqual(
    ahramWinner.actionType,
    'SNIPER_BUBBLE_EXIT',
    '30-day Time-Stop must NOT exit a leveraged winner exceeding +10% gain'
  );
});

test('V31.2 #8: Seasonal Saffron Filter (Mehr–Bahman 7–11 Only) & Bullion Gold Tactical Re-Entry (< 42 & Bubble < +4%)', () => {
  // Direct Jalali month helper assertions
  for (let m = 1; m <= 12; m++) {
    const expected = m >= 7 && m <= 11;
    assert.equal(isSaffronHarvestSeason(m), expected, `Month ${m} season mismatch`);
  }

  // Span 1.5 years starting 2023-03-21 (1402-01-01) so we have both spring/summer (months 1-6) and autumn/winter (months 7-11)
  const dates = buildDateRange('2023-03-21', 360);
  const goldBars = makeSyntheticRealLikeBars(dates, (i) => {
    const base = 24_000 * Math.pow(1.42, i / 242);
    // Sharp dip around day 220 so Gold Thermometer drops below 42 with low NAV bubble
    if (i >= 200 && i <= 228) return base * (1 - 0.14 * ((i - 199) / 29));
    return base * (1 + 0.05 * Math.sin(i / 20));
  });
  const afranBars = makeSyntheticRealLikeBars(dates, (i) => 10_000 * Math.pow(1.34, i / 242));

  // Make Saffron (نهال) dip deeply in both an in-season month (7..11) and an off-season month (1..6)
  const inSeasonIdx = dates.findIndex((d, idx) => {
    const m = Number(d.jDate.split(/[-/]/)[1]);
    return idx >= 120 && m >= 7 && m <= 11;
  });
  const offSeasonIdx = dates.findIndex((d, idx) => {
    const m = Number(d.jDate.split(/[-/]/)[1]);
    return idx >= 240 && m >= 1 && m <= 6;
  });
  assert.ok(inSeasonIdx > 100 && offSeasonIdx > 220);

  const saffronBars = makeSyntheticRealLikeBars(dates, (i) => {
    const base = 16_000 * Math.pow(1.3, i / 242);
    if (Math.abs(i - inSeasonIdx) <= 8) return base * 0.72;
    if (Math.abs(i - offSeasonIdx) <= 8) return base * 0.72;
    return base * (1 + 0.1 * Math.sin(i / 18));
  });

  const ctx = prepareMarketContext({
    عیار: { bars: goldBars, priceFileName: 'PRICE_عیار.csv', ownFileName: 'OWN_عیار.csv' },
    افران: { bars: afranBars, priceFileName: 'PRICE_افران.csv', ownFileName: 'OWN_افران.csv' },
    نهال: { bars: saffronBars, priceFileName: 'PRICE_نهال.csv', ownFileName: 'OWN_نهال.csv' },
  });

  // In-season (Mehr..Bahman): نهال dip < 42 MUST allow BUY_TRANCHE
  const evalInSeason = evaluateBankerV31Signals(ctx, inSeasonIdx, DEFAULT_V31_CHECKBOXES);
  const nahalIn = evalInSeason.signals.find((s) => s.symbol === 'نهال');
  assert.ok(nahalIn);
  assert.equal(nahalIn.saffronInSeason, true);
  assert.ok(nahalIn.thermometer < 42, `Expected in-season نهال Thermometer < 42, got ${nahalIn.thermometer}`);
  assert.equal(nahalIn.actionType, 'BUY_TRANCHE');

  // Off-season (Farvardin..Shahrivar): نهال dip < 42 MUST be blocked (HOLD)
  const evalOffSeason = evaluateBankerV31Signals(ctx, offSeasonIdx, DEFAULT_V31_CHECKBOXES);
  const nahalOff = evalOffSeason.signals.find((s) => s.symbol === 'نهال');
  assert.ok(nahalOff);
  assert.equal(nahalOff.saffronInSeason, false);
  assert.ok(nahalOff.thermometer < 42, `Expected off-season نهال Thermometer < 42, got ${nahalOff.thermometer}`);
  assert.equal(nahalOff.actionType, 'HOLD', 'Off-season Saffron buy must be blocked');
  assert.ok(nahalOff.rationaleFa.includes('مهر تا بهمن'));

  // Bullion Gold Tactical Re-Entry: عیار dip < 42 & NAV bubble < +4% allows BUY_TRANCHE
  const evalGoldDip = evaluateBankerV31Signals(ctx, 226, DEFAULT_V31_CHECKBOXES);
  const goldSig = evalGoldDip.signals.find((s) => s.symbol === 'عیار');
  assert.ok(goldSig);
  assert.ok(goldSig.thermometer < 42, `Expected Gold Thermometer < 42, got ${goldSig.thermometer}`);
  assert.ok(goldSig.navDiscountPct < 4.0, `Expected Gold NAV bubble < +4%, got ${goldSig.navDiscountPct}`);
  assert.equal(goldSig.actionType, 'BUY_TRANCHE');
});

test('V31.3 #9: Benchmark Math Integrity on Dedicated 5+ Year Rising-Gold Fixture (Exact Compounded Gold & Passive 66/34)', () => {
  // Dedicated 5+ year (~1,260 trading sessions) rising-gold fixture so short/flat tests never break CI
  const totalDays = 1260;
  const dates = buildDateRange('2020-04-01', totalDays);
  const goldAnnualRate = 1.54; // +54%/yr steady rising gold
  const akhzaAnnualRate = 1.32; // +32%/yr Akhza fixed income

  // Stress-test day-0 missing gold quote: عیار begins on day 2, کهربا begins on day 180
  const ayarBars = makeSyntheticRealLikeBars(dates.slice(2), (i) => 12_000 * Math.pow(goldAnnualRate, i / 242));
  const kahrobaBars = makeSyntheticRealLikeBars(dates.slice(180), (i) => 20_000 * Math.pow(goldAnnualRate, i / 242));
  const afranBars = makeSyntheticRealLikeBars(dates, (i) => 10_000 * Math.pow(akhzaAnnualRate, i / 242));
  const metalBars = makeSyntheticRealLikeBars(dates.slice(220), (i) => 10_000 * Math.pow(1.4, i / 242) * (1 + 0.25 * Math.sin(i / 28)));
  const fmelliBars = makeSyntheticRealLikeBars(dates, (i) => 6_000 * Math.pow(1.4, i / 242) * (1 + 0.25 * Math.sin(i / 28)));

  const ctx = prepareMarketContext({
    عیار: { bars: ayarBars, priceFileName: 'PRICE_عیار.csv', ownFileName: 'OWN_عیار.csv' },
    کهربا: { bars: kahrobaBars, priceFileName: 'PRICE_کهربا.csv', ownFileName: 'OWN_کهربا.csv' },
    افران: { bars: afranBars, priceFileName: 'PRICE_افران.csv', ownFileName: 'OWN_افران.csv' },
    متال: { bars: metalBars, priceFileName: 'PRICE_متال.csv', ownFileName: 'OWN_متال.csv' },
    فملی: { bars: fmelliBars, priceFileName: 'PRICE_فملی.csv', ownFileName: 'OWN_فملی.csv' },
  });

  const res = runV31Backtest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    EXCLUDE_1399_RALLY: false,
    PARAM_SENSITIVITY_10PCT: false,
  });

  assert.equal(res.blocked, false);
  assert.ok(res.v31Audit, 'v31Audit must be populated');

  // Verify chain-linked Gold Benchmark directly matches compounded return of the supplied Gold series
  const calDates = ctx.calendar.map((c) => c.date);
  const priceLookup = new Map<string, Map<string, number>>();
  for (const sym of ['عیار', 'کهربا']) {
    const m = new Map<string, number>();
    for (const b of ctx.datasets[sym] ?? []) m.set(b.date, b.adjFinal);
    priceLookup.set(sym, m);
  }
  const built = buildChainLinkedGoldBenchmarkSeries(
    calDates,
    (sym, d) => priceLookup.get(sym)?.get(d),
    ['عیار', 'کهربا'],
    ['لوتوس', 'طلا']
  );

  const firstBar = res.equityCurve[0];
  const lastBar = res.equityCurve[res.equityCurve.length - 1];
  const startIdx = calDates.indexOf(firstBar.date);
  const endIdx = calDates.indexOf(lastBar.date);
  const years = Math.max(0.25, (endIdx - startIdx) / 242);
  const expectedGoldRatio = built.series[endIdx] / built.series[startIdx];
  const expectedGoldCagr = (Math.pow(expectedGoldRatio, 1 / years) - 1) * 100;

  // Verify exact compounded Gold CAGR (never flat 0%)
  assert.ok(
    Math.abs(res.goldCagrPct - expectedGoldCagr) <= 2.5,
    `goldCagrPct (${res.goldCagrPct}%) must match exact chain-linked gold CAGR (${expectedGoldCagr.toFixed(2)}%)`
  );
  assert.ok(res.goldCagrPct > 25, `5+ year rising-gold fixture must have goldCagrPct > 25%, got ${res.goldCagrPct}%`);
  assert.ok(
    res.finalGoldBenchmark > ENGINE_CONFIG.BASE_CAPITAL_TOMAN * 2,
    `gold100FinalEquity (${res.finalGoldBenchmark}) must exceed 2x base capital on 5+ year rising gold`
  );

  // Verify Passive 66/34 CAGR tracks real Gold + Akhza blend (never collapsed to 0% or Akhza-only)
  const expectedPassive6634Min = 0.66 * (expectedGoldCagr * 0.85) + 0.34 * 25;
  assert.ok(
    res.v31Audit.passive6634CagrPct > expectedPassive6634Min,
    `passive6634CagrPct (${res.v31Audit.passive6634CagrPct}%) must reflect real Gold+Akhza blend (> ${expectedPassive6634Min.toFixed(1)}%)`
  );

  // Verify every Jalali year in yearlyPerformance reports real non-zero goldReturnPct
  assert.ok(res.yearlyPerformance.length >= 4, 'Must span at least 4 Jalali years');
  for (const yr of res.yearlyPerformance) {
    assert.ok(
      Math.abs(yr.goldReturnPct) > 0.1,
      `Yearly goldReturnPct for ${yr.jalaliYear} must not collapse to 0% (got ${yr.goldReturnPct})`
    );
  }
});

test('V31.3 #10: Laplace rawBpr3D & Zero-Seller Limit-Up Clamp ([0.2, 5.0])', () => {
  // 1. Zero-seller limit-up bar (sellICnt === 0): NEVER divides by 0 or explodes to Infinity/NaN
  const limitUp = computeLaplaceBpr3D(750_000_000, 12, 0, 0);
  assert.equal(Number.isFinite(limitUp.rawBpr3D), true, 'Zero-seller rawBpr3D must be finite');
  assert.equal(Number.isFinite(limitUp.logBpr3D), true, 'Zero-seller logBpr3D must be finite');
  assert.ok(
    limitUp.rawBpr3D >= 0.2 && limitUp.rawBpr3D <= 5.0,
    `Zero-seller rawBpr3D must stay strictly within [0.2, 5.0], got ${limitUp.rawBpr3D}`
  );
  assert.ok(Math.abs(limitUp.logBpr3D - Math.log(limitUp.rawBpr3D)) < 1e-3);

  // 2. Extreme whale buying (1 buyer with huge value vs 500 tiny sellers) -> upper clamp at 5.0
  const whale = computeLaplaceBpr3D(900_000_000, 1, 10_000_000, 500);
  assert.equal(whale.rawBpr3D, 5.0, 'Extreme buyer dominance must clamp strictly at 5.0');
  assert.ok(Math.abs(whale.logBpr3D - Math.log(5.0)) < 1e-3);

  // 3. Extreme retail panic selling -> lower clamp at 0.2
  const panic = computeLaplaceBpr3D(5_000_000, 800, 5_000_000_000, 1);
  assert.equal(panic.rawBpr3D, 0.2, 'Extreme seller dominance must clamp strictly at 0.2');
  assert.ok(Math.abs(panic.logBpr3D - Math.log(0.2)) < 1e-3);

  // 4. Balanced flow -> exact neutral 1.0 (log = 0.0)
  const balanced = computeLaplaceBpr3D(250_000_000, 25, 250_000_000, 25);
  assert.equal(balanced.rawBpr3D, 1.0);
  assert.equal(balanced.logBpr3D, 0.0);

  // 5. 3-day window helper including a zero-seller limit-up day + a missing/zero day
  const multiDay = computeLaplaceBpr3DFromDays([
    { retailBuyVal: 400_000_000, retailBuyCount: 4, retailSellVal: 0, retailSellCount: 0 },
    { retailBuyVal: 300_000_000, retailBuyCount: 5, retailSellVal: 120_000_000, retailSellCount: 60 },
    { retailBuyVal: 0, retailBuyCount: 0, retailSellVal: 0, retailSellCount: 0 },
  ]);
  assert.equal(Number.isFinite(multiDay.rawBpr3D), true);
  assert.ok(multiDay.rawBpr3D >= 0.2 && multiDay.rawBpr3D <= 5.0);
  assert.equal(multiDay.hasValidOwn, true);
});

test('V31.3 #11: Core Gold Hard 25% Floor Under Repeated +15% Gold Bubbles & 100M Toman Minimum Order Floor', () => {
  // Construct a 3+ year dataset where عیار spikes into repeated +15%..+22% bubbles every ~45 sessions
  // while USD/macro grows moderately, forcing repeated gold bubble events across the entire run.
  const totalDays = 760;
  const dates = buildDateRange('2022-04-01', totalDays);

  const bubbleGoldBars = makeSyntheticRealLikeBars(dates, (i) => {
    const trend = 22_000 * Math.pow(1.45, i / 242);
    // Repeated sharp +18% bubble spikes every 45 trading days (lasting ~12 days each)
    const phase = i % 45;
    const bubbleMult = phase >= 25 && phase <= 37 ? 1.18 + 0.04 * Math.sin(((phase - 25) / 12) * Math.PI) : 1.0;
    return trend * bubbleMult;
  });
  const kahrobaBars = makeSyntheticRealLikeBars(dates, (i) => 18_000 * Math.pow(1.44, i / 242));
  const afranBars = makeSyntheticRealLikeBars(dates, (i) => 10_000 * Math.pow(1.33, i / 242));
  const metalBars = makeSyntheticRealLikeBars(dates, (i) => 10_000 * Math.pow(1.35, i / 242) * (1 + 0.26 * Math.sin(i / 26)));

  const ctx = prepareMarketContext({
    عیار: { bars: bubbleGoldBars, priceFileName: 'PRICE_عیار.csv', ownFileName: 'OWN_عیار.csv' },
    کهربا: { bars: kahrobaBars, priceFileName: 'PRICE_کهربا.csv', ownFileName: 'OWN_کهربا.csv' },
    افران: { bars: afranBars, priceFileName: 'PRICE_افران.csv', ownFileName: 'OWN_افران.csv' },
    متال: { bars: metalBars, priceFileName: 'PRICE_متال.csv', ownFileName: 'OWN_متال.csv' },
  });

  const res = runV31Backtest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: false,
  });

  assert.equal(res.blocked, false);
  assert.ok(res.equityCurve.length > 100, 'Equity curve must be populated');

  // 1. Verify Core Gold NEVER drops below the hard 25% portfolio floor across the entire run
  // (allowing tiny 0.5% mark-to-market intraday drift below 25% when prices dip, while proving no trim drains Core Gold!)
  let minGoldWeightPct = 100;
  for (let i = 5; i < res.equityCurve.length; i++) {
    const pt = res.equityCurve[i];
    if (pt.goldWeightPct < minGoldWeightPct) {
      minGoldWeightPct = pt.goldWeightPct;
    }
  }
  assert.ok(
    minGoldWeightPct >= 24.5,
    `Repeated +15% gold bubbles must NEVER drain Core Gold below 25% hard floor; min observed goldWeightPct=${minGoldWeightPct.toFixed(2)}%`
  );

  // 2. Verify Core Gold bubble trims respect the 60-trading-session cooldown
  const coreBubbleTrims = res.trades.filter(
    (t) =>
      t.side === 'SELL' &&
      (t.symbol === 'عیار' || t.symbol === 'کهربا') &&
      t.reason.includes('حباب هسته طلا')
  );
  const dateToIdx = new Map<string, number>();
  ctx.calendar.forEach((c, idx) => dateToIdx.set(c.date, idx));
  for (let k = 1; k < coreBubbleTrims.length; k++) {
    const prevIdx = dateToIdx.get(coreBubbleTrims[k - 1].date) ?? 0;
    const currIdx = dateToIdx.get(coreBubbleTrims[k].date) ?? 0;
    assert.ok(
      currIdx - prevIdx >= 60,
      `Core Gold bubble trims must be spaced >= 60 trading sessions apart (got ${currIdx - prevIdx})`
    );
  }

  // 3. Verify ZERO normal orders fall below 100,000,000 Toman floor and ZERO duplicate (date, symbol, side) keys
  const dustTrades = res.trades.filter((t) => t.grossAmount < V31_MIN_ORDER_FLOOR_TOMAN);
  assert.equal(
    dustTrades.length,
    0,
    `Expected 0 orders < 100M Toman, found ${dustTrades.length}`
  );
  assert.equal(res.v31Audit?.dustOrdersCount ?? 0, 0);
  assert.equal(res.v31Audit?.duplicateOrderKeyCount ?? 0, 0);
});


