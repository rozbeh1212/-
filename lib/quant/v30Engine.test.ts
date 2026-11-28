import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareMarketContext, runBacktest } from './backtestEngine';
import { inferSymbolFromCsvContent, parseOwnCsv, parsePriceCsv, sanitizeSplitAndDps } from './csvParser';
import { computeAkhzaDynamicUsdTarget } from './iranMarketIntel';
import { isoDateToJalali } from './jalali';
import { interpolateRealMacro } from './macroLookup';
import { createV281InitialVault } from './pmsEngine';
import { ALL_BACKTEST_SCENARIOS, runAllBacktestScenarios } from './scenarioMatrix';
import { DEFAULT_FEATURE_FLAGS, SanitizedBar } from './types';
import {
  classifyV30Cluster,
  computeUsdAnnualizedMomentumDecimal,
  computeV30SymbolThermometerSeries,
  createV30DrawdownBrakeState,
  detectV30MajmaBlackouts,
  evaluateV30LiveRadar,
  runV30Backtest,
  stepV30DrawdownBrake,
} from './v30Engine';

function buildTradingDates(count: number, startIso = '2022-04-02'): string[] {
  const out: string[] = [];
  let ms = Date.parse(`${startIso}T00:00:00Z`);
  while (out.length < count) {
    const dt = new Date(ms);
    const dow = dt.getUTCDay();
    if (dow !== 4 && dow !== 5) {
      out.push(dt.toISOString().slice(0, 10));
    }
    ms += 86_400_000;
  }
  return out;
}

function makeBar(
  date: string,
  px: number,
  opts: Partial<SanitizedBar> = {}
): SanitizedBar {
  const jDate = isoDateToJalali(date);
  return {
    date,
    jDate,
    open: px,
    high: Math.round(px * 1.015),
    low: Math.round(px * 0.985),
    close: px,
    final: px,
    adjFinal: px,
    adjClose: px,
    adjHigh: Math.round(px * 1.015),
    adjLow: Math.round(px * 0.985),
    adjFactor: 1,
    netReturn: 0,
    isLockedQueue: false,
    isMajmaEvent: false,
    dpsAmount: 0,
    unadjustedJumpFlag: false,
    volume: 20_000_000,
    value: 20_000_000 * px,
    retailBuyVol: 12_000_000,
    instBuyVol: 8_000_000,
    retailSellVol: 10_000_000,
    instSellVol: 10_000_000,
    retailBuyCount: 500,
    instBuyCount: 10,
    retailSellCount: 600,
    instSellCount: 12,
    ...opts,
  };
}

test('V30 #1: Filename-sanitization resilience resolves mangled Persian CSV filenames via internal <TICKER> or InsCode headers', () => {
  const mangledPriceCsv = [
    '<TICKER>,date,j-date,open,high,low,close,final,adj final,volume,value',
    'استیل,2025-05-01,1404-02-11,10000,10200,9900,10100,10050,10050,5000000,50250000000',
  ].join('\n');
  assert.equal(inferSymbolFromCsvContent(mangledPriceCsv, 'PRICE_____.csv'), 'استیل');

  const insCodeCsv = [
    'InsCode,date,retail_buy_vol,inst_buy_vol,retail_sell_vol,inst_sell_vol,retail_buy_count,retail_sell_count',
    '46348559193224090,2025-05-01,1000000,500000,800000,700000,100,200',
  ].join('\n');
  assert.equal(inferSymbolFromCsvContent(insCodeCsv, 'OWN_____.csv'), 'فولاد');

  // Verify OWN counts are preserved through sanitizeSplitAndDps
  const pRows = parsePriceCsv(mangledPriceCsv);
  const oRows = parseOwnCsv(insCodeCsv);
  const sanitized = sanitizeSplitAndDps(pRows, oRows);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].retailBuyCount, 100);
  assert.equal(sanitized[0].retailSellCount, 200);
});

test('V30 #2: 5 Behavioral Asset Clusters + Central Akhza Hub classify Iranian symbols accurately', () => {
  assert.equal(classifyV30Cluster('فملی'), 'EXPORT_METALS');
  assert.equal(classifyV30Cluster('استیل'), 'EXPORT_METALS');
  assert.equal(classifyV30Cluster('شپدیس'), 'PETRO_REFINERY');
  assert.equal(classifyV30Cluster('پالایش'), 'PETRO_REFINERY');
  assert.equal(classifyV30Cluster('عیار'), 'GOLD_FUNDS');
  assert.equal(classifyV30Cluster('کهربا'), 'GOLD_FUNDS');
  assert.equal(classifyV30Cluster('اهرم'), 'LEVERAGED_ETF');
  assert.equal(classifyV30Cluster('شتاب'), 'LEVERAGED_ETF');
  assert.equal(classifyV30Cluster('سافرون'), 'SAFFRON_ETF');
  assert.equal(classifyV30Cluster('نهال'), 'SAFFRON_ETF');
  assert.equal(classifyV30Cluster('افران'), 'FIXED_INCOME_HUB');
  assert.equal(classifyV30Cluster('یاقوت'), 'FIXED_INCOME_HUB');
});

test('V30 #3: Automatic Majma Blackout Detector locks 4 sessions post-reopening and flags pre-Majma windows', () => {
  const benchDates = buildTradingDates(90, '2023-04-01');
  const benchSet = new Set(benchDates);
  // Create stock bars with a 10-day halt gap at index 30..36 while benchmark traded
  const stockBars: SanitizedBar[] = [];
  for (let i = 0; i < benchDates.length; i++) {
    if (i >= 30 && i <= 36) continue; // simulated AGM halt
    stockBars.push(makeBar(benchDates[i], 10_000 + i * 20));
  }

  const majmaMap = detectV30MajmaBlackouts('شپدیس', stockBars, benchSet, true);
  // Day 37 (first bar after halt) and next 3 trading days must be POST_MAJMA_LOCK
  assert.equal(majmaMap.get(benchDates[37])?.status, 'POST_MAJMA_LOCK');
  assert.equal(majmaMap.get(benchDates[38])?.status, 'POST_MAJMA_LOCK');
  assert.equal(majmaMap.get(benchDates[39])?.status, 'POST_MAJMA_LOCK');
  assert.equal(majmaMap.get(benchDates[40])?.status, 'POST_MAJMA_LOCK');
  assert.equal(majmaMap.get(benchDates[41])?.status, 'CLEAR');
});

test('V30 #4: Unified 0-100 Zone Thermometer detects bottom accumulation (<30) and top euphoric distribution (>75)', () => {
  const dates = buildTradingDates(220, '2022-05-01');
  const benchSet = new Set(dates);
  const bars: SanitizedBar[] = [];

  for (let i = 0; i < dates.length; i++) {
    const macro = interpolateRealMacro(dates[i], isoDateToJalali(dates[i]));
    const usd = macro.usdFreeRate || 50_000;
    // Steady -> deep bottom dip around i=120..135 -> massive euphoric top rally around i=195..215
    let mult = 1.0;
    if (i >= 110 && i <= 135) mult = 1.0 - ((i - 110) / 25) * 0.32;
    else if (i > 135 && i < 185) mult = 0.68 + ((i - 135) / 50) * 0.45;
    else if (i >= 185) mult = 1.13 + ((i - 185) / 35) * 0.55;

    const px = Math.round(usd * 0.25 * mult);
    const isBottom = i >= 120 && i <= 135;
    const isTop = i >= 200;

    bars.push(
      makeBar(dates[i], px, {
        volume: isTop ? 90_000_000 : isBottom ? 35_000_000 : 18_000_000,
        retailBuyVol: isBottom ? 24_000_000 : isTop ? 80_000_000 : 10_000_000,
        instBuyVol: isBottom ? 11_000_000 : isTop ? 10_000_000 : 8_000_000,
        retailSellVol: isBottom ? 11_000_000 : isTop ? 20_000_000 : 10_000_000,
        instSellVol: isBottom ? 24_000_000 : isTop ? 70_000_000 : 8_000_000,
        retailBuyCount: isBottom ? 400 : isTop ? 5000 : 600,
        retailSellCount: isBottom ? 900 : isTop ? 600 : 600,
      })
    );
  }

  const series = computeV30SymbolThermometerSeries(
    'متال',
    bars,
    interpolateRealMacro,
    benchSet
  );
  const bottomDay = series.get(dates[134])!;
  const topDay = series.get(dates[215])!;

  assert.ok(
    bottomDay.thermometer < 30,
    `Bottom accumulation day should score < 30, got ${bottomDay.thermometer}`
  );
  assert.equal(bottomDay.zone, 'BOTTOM_BUY');
  assert.ok(bottomDay.bpr > 1.5, `Expected strong BPR at bottom, got ${bottomDay.bpr}`);

  assert.ok(
    topDay.thermometer > 75,
    `Top distribution day should score > 75, got ${topDay.thermometer}`
  );
  assert.equal(topDay.zone, 'TOP_SELL');
});

test('V30 #5: Full V30 Backtest, 5% Stress Test, Akhza-Adjusted Sharpe, Live Radar & Scenario Matrix integration', () => {
  const dates = buildTradingDates(280, '2022-04-02');
  const ayarBars: SanitizedBar[] = [];
  const afranBars: SanitizedBar[] = [];
  const metalBars: SanitizedBar[] = [];
  const ahramBars: SanitizedBar[] = [];

  for (let i = 0; i < dates.length; i++) {
    const macro = interpolateRealMacro(dates[i], isoDateToJalali(dates[i]));
    const usd = macro.usdFreeRate || 40_000;
    const goldPx = Math.round(20_000 * Math.pow(1.0018, i));
    const afranPx = Math.round(10_000 * Math.pow(1.0011, i));

    // Cyclical metal & leveraged wave in USD terms so V30 enters at <30 and exits at >75
    let mMult = 1.0;
    if (i >= 70 && i <= 115) mMult = 1.0 - ((i - 70) / 45) * 0.34;
    else if (i > 115 && i <= 190) mMult = 0.66 + ((i - 115) / 75) * 0.72;
    else if (i > 190) mMult = 1.38 - ((i - 190) / 90) * 0.25;

    const mPx = Math.max(1_000, Math.round(usd * 0.3 * mMult));
    const levPx = Math.max(1_000, Math.round(usd * 0.2 * (0.4 + 0.6 * mMult)));

    ayarBars.push(makeBar(dates[i], goldPx));
    afranBars.push(makeBar(dates[i], afranPx));
    metalBars.push(
      makeBar(dates[i], mPx, {
        retailBuyVol: i >= 95 && i <= 118 ? 22_000_000 : 12_000_000,
        retailSellVol: i >= 95 && i <= 118 ? 9_000_000 : 12_000_000,
        retailBuyCount: i >= 95 && i <= 118 ? 350 : 600,
        retailSellCount: i >= 95 && i <= 118 ? 850 : 600,
      })
    );
    ahramBars.push(makeBar(dates[i], levPx));
  }

  const ctx = prepareMarketContext(
    {
      عیار: { bars: ayarBars, priceFileName: 'PRICE_عیار.csv' },
      افران: { bars: afranBars, priceFileName: 'PRICE_افران.csv' },
      متال: { bars: metalBars, priceFileName: 'PRICE_متال.csv' },
      اهرم: { bars: ahramBars, priceFileName: 'PRICE_اهرم.csv' },
    },
    undefined,
    { goldBenchmarkMode: 'AVERAGE' }
  );

  const v30Core = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V30_ZONE_THERMOMETER: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  const v30Stress5 = runV30Backtest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V30_ZONE_THERMOMETER: true,
    STRESS_BRUTAL_5PCT_RT: true,
    PARAM_SENSITIVITY_10PCT: false,
  });

  assert.equal(v30Core.blocked, false);
  assert.equal(v30Stress5.blocked, false);
  assert.ok(v30Core.equityCurve.length > 200, 'V30 must produce continuous equity curve');
  assert.ok(v30Core.totalTrades >= 2, `V30 should execute staggered entries/exits, got ${v30Core.totalTrades}`);
  assert.ok(v30Core.v30Audit, 'V30 audit metadata must be populated');
  assert.equal(v30Core.v30Audit.nowruzContinuityVerified, true, 'Nowruz continuity must be verified');
  assert.ok(
    Number.isFinite(v30Core.v30Audit.trueAkhzaSharpeRatio),
    'True Risk-Free Akhza-Adjusted Sharpe must be finite'
  );
  assert.ok(
    v30Core.v30Audit.passive6040FinalEquity > 66_000_000_000,
    'Passive 60/40 Gold-Akhza benchmark must compound cleanly'
  );
  assert.ok(
    v30Core.v30Audit.passive6634FinalEquity > 66_000_000_000,
    'Passive 66/34 Gold-Akhza benchmark must compound cleanly'
  );
  assert.ok(
    Math.abs(v30Core.v30Audit.pnlAttributionSumPct - 100) <= 0.25,
    `PnL Attribution must sum to 100% (±0.25%), got ${v30Core.v30Audit.pnlAttributionSumPct}`
  );

  // Also test 3% pessimistic stress test
  const v30Stress3 = runV30Backtest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V30_ZONE_THERMOMETER: true,
    STRESS_PESSIMISTIC_3PCT_RT: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(v30Stress3.blocked, false);
  assert.ok(v30Stress3.v30Audit, 'V30 3% stress audit must be populated');

  // Live Radar evaluation
  const vault = createV281InitialVault(66_000_000_000, dates[dates.length - 1], 30_000, false);
  const radar = evaluateV30LiveRadar(ctx, vault);
  assert.equal(radar.blocked, false);
  assert.ok(radar.rows.length >= 3, 'Live radar must score all uploaded non-composite symbols');
  assert.equal(
    radar.macroRotation.recommendedGoldPct +
      radar.macroRotation.recommendedAkhzaPct +
      radar.macroRotation.recommendedSectorPct,
    100,
    'Macro rotation recommendation must sum to 100%'
  );
  assert.equal(
    radar.macroRotation.coreGoldAnchorPct + radar.macroRotation.tacticalGoldLayerPct,
    radar.macroRotation.recommendedGoldPct,
    'Core 35% Gold Anchor + Tactical Gold Layer must equal total recommended Gold %'
  );
  assert.ok(
    Number.isFinite(radar.macroRotation.usdAnnualizedMomentumPct),
    'Macro rotation must expose real-time observable USD_FX annualized momentum'
  );

  // Blocked radar when ctx is null (strict real-data mode)
  const blockedRadar = evaluateV30LiveRadar(null, vault);
  assert.equal(blockedRadar.blocked, true);
  assert.ok(blockedRadar.missingSeriesFa.length >= 1);

  // Scenario matrix transitioned cleanly to Banker Online V31 scenarios
  const ids = ALL_BACKTEST_SCENARIOS.map((s) => s.id);
  assert.ok(ids.includes('v31_core'));
  assert.ok(ids.includes('v31_pessimistic_3pct_stress'));
  assert.ok(ids.includes('v31_brutal_5pct_stress'));
  const matrixRows = runAllBacktestScenarios(ctx);
  assert.equal(matrixRows.length, ALL_BACKTEST_SCENARIOS.length);
});

test('V30 #6: Real-time USD_FX momentum vs Akhza replaces lagged CPI for 100% backtest-to-live parity', () => {
  // Steady +40%/yr USD_FX series over 100 trading days
  const usdFast: number[] = [];
  const usdFlat: number[] = [];
  for (let i = 0; i <= 100; i++) {
    usdFast.push(50_000 * Math.pow(1.65, i / 242));
    usdFlat.push(50_000 * Math.pow(1.05, i / 242));
  }
  const fastMom = computeUsdAnnualizedMomentumDecimal(usdFast, 100);
  const flatMom = computeUsdAnnualizedMomentumDecimal(usdFlat, 100);

  assert.ok(fastMom > 0.55, `Expected annualized USD momentum > 55%, got ${(fastMom * 100).toFixed(1)}%`);
  assert.ok(flatMom < 0.12, `Expected flat annualized USD momentum < 12%, got ${(flatMom * 100).toFixed(1)}%`);

  const inflationaryTarget = computeAkhzaDynamicUsdTarget(0.35, fastMom, 80);
  assert.equal(inflationaryTarget.realRateRegime, 'DEEP_NEGATIVE_REAL_RATE');
  assert.equal(inflationaryTarget.targetGrowthPct, 85);
  assert.equal(inflationaryTarget.targetFixedPct, 15);

  const defensiveTarget = computeAkhzaDynamicUsdTarget(0.35, flatMom, 80);
  assert.equal(defensiveTarget.realRateRegime, 'POSITIVE_REAL_RATE');
  assert.equal(defensiveTarget.targetGrowthPct, 65);
  assert.equal(defensiveTarget.targetFixedPct, 35);
});

test('V30 #7: Auto-reweighting (65/0/35) when OWN is absent and EOD Pump Trap (close >= final * 1.025)', () => {
  const dates = buildTradingDates(120, '2023-05-01');
  const benchSet = new Set(dates);
  const bars: SanitizedBar[] = dates.map((d, i) => {
    const px = 10_000 + i * 35;
    const isPumpDay = i === 115;
    return makeBar(d, px, {
      close: isPumpDay ? Math.round(px * 1.032) : px,
      final: px,
      // Zero OWN columns (like Saffron ETFs without TSETMC ownership rows)
      retailBuyVol: 0,
      instBuyVol: 0,
      retailSellVol: 0,
      instSellVol: 0,
      retailBuyCount: 0,
      instBuyCount: 0,
      retailSellCount: 0,
      instSellCount: 0,
    });
  });

  const series = computeV30SymbolThermometerSeries(
    'سافرون',
    bars,
    interpolateRealMacro,
    benchSet
  );
  const pumpDay = series.get(dates[115])!;
  const normalDay = series.get(dates[114])!;

  assert.equal(pumpDay.hasValidOwn, false, 'Missing OWN rows must trigger auto-reweight 65/0/35');
  assert.equal(pumpDay.eodPumpTrap, true, 'Close >= Final * 1.025 must flag eodPumpTrap');
  assert.equal(normalDay.eodPumpTrap, false, 'Normal close == final must not flag eodPumpTrap');
  assert.ok(
    pumpDay.thermometer >= 0 && pumpDay.thermometer <= 100,
    'Auto-reweighted thermometer must remain bounded 0..100'
  );
});

test('V30 #8: 2-Stage Inflation-Safe Drawdown Brake ignores pension outflows and runs stepped recovery', () => {
  let state = createV30DrawdownBrakeState();
  let eq = 100_000_000_000;

  // 1. Huge external pension outflow (15%) with 0% market loss must NOT trigger Stage 1!
  const pensionStep = stepV30DrawdownBrake(state, eq, eq - 15_000_000_000, 15_000_000_000);
  state = pensionStep.state;
  assert.equal(state.stage, 'NORMAL', 'External pension withdrawal must never cause false drawdown');
  assert.equal(state.buySizeMultiplier, 1.0);
  assert.equal(pensionStep.triggerStage2Waterfall, false);
  eq = 85_000_000_000;

  // 2. Real market drop of -13% triggers Stage 1 Freeze (0x buys)
  const drop1 = stepV30DrawdownBrake(state, eq, eq * 0.87, 0);
  state = drop1.state;
  assert.equal(state.stage, 'STAGE_1_FREEZE');
  assert.equal(state.buySizeMultiplier, 0.0);
  assert.equal(drop1.triggerStage2Waterfall, false);
  assert.equal(state.stage1Triggers, 1);
  eq = eq * 0.87;

  // 3. Deeper market drop to ~-17.35% triggers Stage 2 Protective Waterfall ONCE
  const drop2 = stepV30DrawdownBrake(state, eq, eq * 0.95, 0);
  state = drop2.state;
  assert.equal(state.stage, 'STAGE_2_PROTECTIVE');
  assert.equal(state.buySizeMultiplier, 0.0);
  assert.equal(drop2.triggerStage2Waterfall, true);
  assert.equal(state.stage2Triggers, 1);
  eq = eq * 0.95;

  // 4. Another down day in same dip must NOT fire Stage 2 Waterfall a second time
  const drop3 = stepV30DrawdownBrake(state, eq, eq * 0.99, 0);
  state = drop3.state;
  assert.equal(drop3.triggerStage2Waterfall, false, 'Stage 2 waterfall must fire at most once per dip');
  eq = eq * 0.99;

  // 5. Stepped recovery: 6 sessions rising cleanly unlocks STAGE_1_RECOVERY (0.5x), then NORMAL (1.0x)
  let sawHalfRecovery = false;
  for (let d = 0; d < 18; d++) {
    const nextEq = eq * 1.014;
    const step = stepV30DrawdownBrake(state, eq, nextEq, 0);
    state = step.state;
    eq = nextEq;
    if (state.stage === 'STAGE_1_RECOVERY' && state.buySizeMultiplier === 0.5) {
      sawHalfRecovery = true;
    }
  }
  assert.equal(sawHalfRecovery, true, 'Must step through STAGE_1_RECOVERY (0.5x) before full NORMAL');
  assert.equal(state.stage, 'NORMAL', 'Must recover fully to NORMAL (1.0x) once trend repairs');
  assert.equal(state.buySizeMultiplier, 1.0);
});
