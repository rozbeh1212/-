import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareMarketContext, runBacktest } from './backtestEngine';
import {
  buildFixedIncomeComparisonRows,
  buildLiveEtfBubbleRankings,
  computeAkhzaDynamic6040Target,
  computeNavBubblePct,
  detectQueueAndBandStatus,
  evaluateFxGapMacroSignal,
  interpretTsetmcInstrumentState,
  LEVERAGED_BUBBLE_HARD_GUARD_PCT,
} from './iranMarketIntel';
import { parsePriceCsv, sanitizeSplitAndDps } from './csvParser';
import { evaluateExecutionPlan } from './executionTimingAdvisor';
import { isoDateToJalali } from './jalali';
import {
  DEFAULT_FEATURE_FLAGS,
  FeatureFlags,
  RealUploadedSymbolEntry,
  SanitizedBar,
} from './types';

function makeSyntheticRealBars(params: {
  startIso: string;
  days: number;
  startPrice: number;
  dailyDrift: number;
  waveAmp?: number;
  baseVol?: number;
}): SanitizedBar[] {
  const { startIso, days, startPrice, dailyDrift, waveAmp = 0.02, baseVol = 5_000_000 } = params;
  const bars: SanitizedBar[] = [];
  let price = startPrice;
  const startMs = Date.parse(startIso + 'T00:00:00Z');
  let offset = 0;

  while (bars.length < days) {
    const d = new Date(startMs + offset * 86_400_000);
    offset += 1;
    const dow = d.getUTCDay();
    // Skip Iran weekend (Thu=4, Fri=5)
    if (dow === 4 || dow === 5) continue;

    const iso = d.toISOString().slice(0, 10);
    const jal = isoDateToJalali(iso);
    const i = bars.length;
    const wave = Math.sin(i / 14) * waveAmp;
    const ret = dailyDrift + wave * 0.15;
    price = Math.max(100, price * (1 + ret));
    const open = price * (1 - 0.004);
    const high = price * 1.022;
    const low = price * 0.978;
    const volume = Math.round(baseVol * (1 + 0.35 * Math.cos(i / 9)));
    const value = Math.round(volume * price);

    bars.push({
      date: iso,
      jDate: jal.jDate,
      jYear: jal.jYear,
      jMonth: jal.jMonth,
      jDay: jal.jDay,
      open,
      high,
      low,
      close: price,
      finalPrice: price,
      adjOpen: open,
      adjHigh: high,
      adjLow: low,
      adjClose: price,
      adjFinal: price,
      volume,
      value,
      numTrades: 800,
      isLockedQueue: false,
      isHalted: false,
      rawReturn: ret,
      cashDpsPerShare: 0,
      splitRatio: 1,
      retailBuyVol: volume * 0.56,
      retailSellVol: volume * 0.44,
      instBuyVol: volume * 0.44,
      instSellVol: volume * 0.56,
      retailBuyCount: 400,
      retailSellCount: 380,
      instBuyCount: 25,
      instSellCount: 22,
    });
  }
  return bars;
}

test('DEFAULT_FEATURE_FLAGS keeps EXCLUDE_1399_RALLY and all 6 Iran guards ON by default', () => {
  assert.equal(DEFAULT_FEATURE_FLAGS.EXCLUDE_1399_RALLY, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.ONLY_REAL_UPLOADED_DATA, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.STRICT_T_PLUS_1, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.USE_GOLD_NAV_BUBBLE_GUARD, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.USE_LEVERAGED_BUBBLE_GUARD, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.USE_QUEUE_AND_BAND_GUARD, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.USE_FX_GAP_TRAP_FILTER, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.USE_AKHZA_DYNAMIC_6040, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.USE_MARKET_FLOW_5D_CONFIRM, true);
});

test('computeNavBubblePct computes positive bubble, discount, and rejects invalid/outlier NAV', () => {
  assert.equal(computeNavBubblePct(105_000, 100_000), 5);
  assert.equal(computeNavBubblePct(97_500, 100_000), -2.5);
  assert.equal(computeNavBubblePct(100_000, 0), undefined);
  assert.equal(computeNavBubblePct(undefined, 100_000), undefined);
  assert.equal(computeNavBubblePct(250_000, 100_000), undefined); // > 65% outlier rejected
});

test('interpretTsetmcInstrumentState classifies active vs halted/forbidden TSETMC codes', () => {
  assert.equal(interpretTsetmcInstrumentState('A').isHalted, false);
  assert.equal(interpretTsetmcInstrumentState('AR').isHalted, false);
  assert.equal(interpretTsetmcInstrumentState('AS').isHalted, true);
  assert.equal(interpretTsetmcInstrumentState('AG').isHalted, true);
  assert.equal(interpretTsetmcInstrumentState('I').isHalted, true);
  assert.equal(interpretTsetmcInstrumentState('IS').isHalted, true);
});

test('detectQueueAndBandStatus detects buy/sell queue locks and SEO narrow-band crisis without flagging Fixed Income', () => {
  const buyLockedNarrow = detectQueueAndBandStatus({
    lastPriceRial: 10_100,
    yesterdayPriceRial: 10_000,
    staticMinRial: 9_900,
    staticMaxRial: 10_100,
    category: 'STOCK',
  });
  assert.equal(buyLockedNarrow.queueStatus, 'BUY_LOCKED');
  assert.equal(buyLockedNarrow.dailyBandPct, 1);
  assert.equal(buyLockedNarrow.isNarrowBandCrisis, true);

  const sellLockedNormal = detectQueueAndBandStatus({
    lastPriceRial: 9_500,
    yesterdayPriceRial: 10_000,
    staticMinRial: 9_500,
    staticMaxRial: 10_500,
    category: 'STOCK',
  });
  assert.equal(sellLockedNormal.queueStatus, 'SELL_LOCKED');
  assert.equal(sellLockedNormal.dailyBandPct, 5);
  assert.equal(sellLockedNormal.isNarrowBandCrisis, false);

  const fixedIncomeTight = detectQueueAndBandStatus({
    lastPriceRial: 10_050,
    yesterdayPriceRial: 10_000,
    staticMinRial: 9_900,
    staticMaxRial: 10_100,
    category: 'FIXED_INCOME_ETF',
  });
  assert.equal(fixedIncomeTight.isNarrowBandCrisis, false);
});

test('buildLiveEtfBubbleRankings picks lowest-bubble Gold ETF and blocks Leveraged ETF above +4% bubble', () => {
  const res = buildLiveEtfBubbleRankings([
    {
      symbol: 'طلا',
      nameFa: 'طلای لوتوس',
      category: 'GOLD_BENCHMARK',
      lastPriceToman: 50_000,
      lastPriceRial: 500_000,
      yesterdayPriceRial: 495_000,
      valueRial: 8_000_000_000_000,
      navRial: 485_000, // +3.09% bubble
      instrumentState: 'A',
    },
    {
      symbol: 'کهربا',
      nameFa: 'طلای کهربا',
      category: 'GOLD_BENCHMARK',
      lastPriceToman: 48_000,
      lastPriceRial: 480_000,
      yesterdayPriceRial: 479_000,
      valueRial: 6_000_000_000_000,
      navRial: 482_000, // -0.41% discount (bullion-backed)
      instrumentState: 'A',
    },
    {
      symbol: 'اهرم',
      nameFa: 'اهرم کاریزما',
      category: 'LEVERAGED_ETF',
      lastPriceToman: 3_150,
      lastPriceRial: 31_500,
      yesterdayPriceRial: 30_000,
      valueRial: 5_000_000_000_000,
      navRial: 29_500, // +6.78% bubble > 4% hard guard
      instrumentState: 'A',
    },
    {
      symbol: 'شتاب',
      nameFa: 'شتاب آگاه',
      category: 'LEVERAGED_ETF',
      lastPriceToman: 2_010,
      lastPriceRial: 20_100,
      yesterdayPriceRial: 20_000,
      valueRial: 4_000_000_000_000,
      navRial: 20_200, // -0.50% discount
      instrumentState: 'A',
    },
  ]);

  assert.equal(res.bestGoldPick?.symbol, 'کهربا');
  assert.equal(res.bestGoldPick?.guardStatus, 'OPTIMAL');

  const ahram = res.leveragedItems.find((x) => x.symbol === 'اهرم');
  assert.ok(ahram);
  assert.ok((ahram.navBubblePct ?? 0) > LEVERAGED_BUBBLE_HARD_GUARD_PCT);
  assert.equal(ahram.guardStatus, 'BLOCKED');

  assert.equal(res.bestLeveragedPick?.symbol, 'شتاب');
  assert.equal(res.bestLeveragedPick?.guardStatus, 'OPTIMAL');
});

test('evaluateFxGapMacroSignal identifies Value Trap Warning vs Bullish Convergence vs Neutral', () => {
  const trap = evaluateFxGapMacroSignal({
    usdFreeToman: 98_000,
    usdTavafoqiToman: 65_000, // 50.8% gap
    prevFxGapPct: 44.0,
  });
  assert.equal(trap.regime, 'VALUE_TRAP_WARNING');
  assert.ok(trap.fxGapPct > 40);

  const convergence = evaluateFxGapMacroSignal({
    usdFreeToman: 90_000,
    usdTavafoqiToman: 68_000, // 32.4% gap
    prevFxGapPct: 38.0, // closing by -5.6%
  });
  assert.equal(convergence.regime, 'CONVERGENCE_BULLISH');

  const neutral = evaluateFxGapMacroSignal({
    usdFreeToman: 80_000,
    usdTavafoqiToman: 70_000, // 14.3% gap
    prevFxGapPct: 14.0,
  });
  assert.equal(neutral.regime, 'NEUTRAL');
});

test('computeAkhzaDynamic6040Target uses Real Akhza Rate (Akhza - CPI) for both 60/40 and 80/20 Barbell without inflation illusion', () => {
  // Deeply negative real rate (35% Akhza vs 45% CPI = -10% real): NEVER flee Gold to Rial
  const negReal60 = computeAkhzaDynamic6040Target(0.35, 0.45, 60);
  assert.equal(negReal60.realRateRegime, 'DEEP_NEGATIVE_REAL_RATE');
  assert.equal(negReal60.realAkhzaPct, -10.0);
  assert.equal(negReal60.targetGrowthPct, 70);
  assert.equal(negReal60.targetFixedPct, 30);

  const negReal80 = computeAkhzaDynamic6040Target(0.35, 0.45, 80);
  assert.equal(negReal80.realRateRegime, 'DEEP_NEGATIVE_REAL_RATE');
  assert.equal(negReal80.targetGrowthPct, 85);
  assert.equal(negReal80.targetFixedPct, 15);

  // Neutral real rate (35% Akhza vs 37% CPI = -2% real): hold base target
  const neutral80 = computeAkhzaDynamic6040Target(0.35, 0.37, 80);
  assert.equal(neutral80.realRateRegime, 'NEUTRAL_REAL_RATE');
  assert.equal(neutral80.targetGrowthPct, 80);
  assert.equal(neutral80.targetFixedPct, 20);

  // Positive real rate (25% Akhza vs 18% CPI = +7% real, stabilization era): shift +15% into Fixed Income
  const posReal60 = computeAkhzaDynamic6040Target(0.25, 0.18, 60);
  assert.equal(posReal60.realRateRegime, 'POSITIVE_REAL_RATE');
  assert.equal(posReal60.targetGrowthPct, 45);
  assert.equal(posReal60.targetFixedPct, 55);

  const posReal80 = computeAkhzaDynamic6040Target(0.25, 0.18, 80);
  assert.equal(posReal80.realRateRegime, 'POSITIVE_REAL_RATE');
  assert.equal(posReal80.targetGrowthPct, 65);
  assert.equal(posReal80.targetFixedPct, 35);
});

test('buildFixedIncomeComparisonRows separates accumulating vs distributing funds and never reports 0% for distributing funds', () => {
  const rows = buildFixedIncomeComparisonRows(
    {
      effectiveAnnualRateDecimal: 0.362,
      effectiveAnnualRatePct: 36.2,
      sourceLabelFa: 'فایل واقعی',
      usedRealEtfData: true,
      items: [
        {
          symbol: 'یاقوت',
          nameFa: 'یاقوت',
          annualizedYieldPct: 36.4,
          trailing90dAnnualizedPct: 36.8,
          barsCount: 250,
          startJDate: '1403/01/05',
          endJDate: '1404/01/05',
        },
        {
          symbol: 'کمند',
          nameFa: 'کمند',
          annualizedYieldPct: 0.2, // Flat price because monthly dividend is paid to Sejam!
          trailing90dAnnualizedPct: 0.1,
          barsCount: 250,
          startJDate: '1403/01/05',
          endJDate: '1404/01/05',
        },
      ],
    },
    [],
    0.375
  );

  const yaghoot = rows.find((r) => r.symbol === 'یاقوت');
  const kamand = rows.find((r) => r.symbol === 'کمند');
  assert.ok(yaghoot && kamand);
  assert.equal(yaghoot.payoutType, 'ACCUMULATING');
  assert.equal(yaghoot.effectiveAnnualYieldPct, 36.4);
  assert.equal(kamand.payoutType, 'DISTRIBUTING');
  assert.ok(kamand.effectiveAnnualYieldPct >= 30, 'Distributing fund must never collapse to ~0% from flat NAV');
});

test('Backtest engine respects EXCLUDE_1399_RALLY default and runs cleanly toggling every Iran Market Intelligence flag', () => {
  const entries: Record<string, RealUploadedSymbolEntry> = {
    لوتوس: {
      bars: makeSyntheticRealBars({
        startIso: '2020-04-01', // Farvardin 1399 (pre-1399 birthDate)
        days: 620,
        startPrice: 12_000,
        dailyDrift: 0.0014,
        waveAmp: 0.025,
      }),
      priceFileName: 'PRICE_لوتوس.csv',
    },
    فولاد: {
      bars: makeSyntheticRealBars({
        startIso: '2020-04-01', // Farvardin 1399 (pre-1399 birthDate)
        days: 620,
        startPrice: 1_200,
        dailyDrift: 0.0015,
        waveAmp: 0.045,
      }),
      priceFileName: 'PRICE_فولاد.csv',
    },
    عیار: {
      bars: makeSyntheticRealBars({
        startIso: '2020-04-01', // Farvardin 1399
        days: 620,
        startPrice: 15_000,
        dailyDrift: 0.0014,
        waveAmp: 0.025,
      }),
      priceFileName: 'PRICE_عیار.csv',
    },
    کهربا: {
      bars: makeSyntheticRealBars({
        startIso: '2020-04-01',
        days: 620,
        startPrice: 14_500,
        dailyDrift: 0.00135,
        waveAmp: 0.02,
      }),
      priceFileName: 'PRICE_کهربا.csv',
    },
    یاقوت: {
      bars: makeSyntheticRealBars({
        startIso: '2020-04-01',
        days: 620,
        startPrice: 1_000,
        dailyDrift: 0.0011,
        waveAmp: 0.0005,
      }),
      priceFileName: 'PRICE_یاقوت.csv',
    },
    متال: {
      bars: makeSyntheticRealBars({
        startIso: '2020-04-01',
        days: 620,
        startPrice: 2_000,
        dailyDrift: 0.0015,
        waveAmp: 0.05,
      }),
      priceFileName: 'PRICE_متال.csv',
    },
    اهرم: {
      bars: makeSyntheticRealBars({
        startIso: '2020-04-01',
        days: 620,
        startPrice: 1_500,
        dailyDrift: 0.0017,
        waveAmp: 0.075,
      }),
      priceFileName: 'PRICE_اهرم.csv',
    },
  };

  const ctx = prepareMarketContext(entries);
  assert.ok(ctx.marketFlow5DByDate.size > 0, 'marketFlow5DByDate should be precomputed');

  // 1. Default excludes 1399
  const baseV281: FeatureFlags = {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    KISS_CORE_ONLY: true,
    USE_LEVERAGED_WAVE_SNIPER: true,
  };
  const resNo1399 = runBacktest(ctx, baseV281);
  assert.equal(resNo1399.blocked, false);
  assert.ok(
    resNo1399.yearlyPerformance.every((y) => y.jalaliYear >= 1400),
    'EXCLUDE_1399_RALLY default must exclude year 1399'
  );

  // 2. Including 1399 includes 1399
  const resWith1399 = runBacktest(ctx, { ...baseV281, EXCLUDE_1399_RALLY: false });
  assert.equal(resWith1399.blocked, false);
  assert.ok(
    resWith1399.yearlyPerformance.some((y) => y.jalaliYear === 1399),
    'Disabling EXCLUDE_1399_RALLY must include year 1399'
  );

  // 3. Toggle each of the 6 Iran Market Intelligence flags OFF cleanly without NaN
  const iranFlagKeys: (keyof FeatureFlags)[] = [
    'USE_GOLD_NAV_BUBBLE_GUARD',
    'USE_LEVERAGED_BUBBLE_GUARD',
    'USE_QUEUE_AND_BAND_GUARD',
    'USE_FX_GAP_TRAP_FILTER',
    'USE_AKHZA_DYNAMIC_6040',
    'USE_MARKET_FLOW_5D_CONFIRM',
  ];

  for (const key of iranFlagKeys) {
    const toggled = runBacktest(ctx, { ...baseV281, [key]: false });
    assert.equal(toggled.blocked, false, `Backtest should succeed with ${key}=false`);
    assert.ok(Number.isFinite(toggled.finalEquity) && toggled.finalEquity > 0);
    assert.ok(Number.isFinite(toggled.cagrPct));
    assert.ok(Number.isFinite(toggled.maxDdPct));
  }

  // 4. All 6 Iran flags OFF simultaneously
  const resNoIranGuards = runBacktest(ctx, {
    ...baseV281,
    USE_GOLD_NAV_BUBBLE_GUARD: false,
    USE_LEVERAGED_BUBBLE_GUARD: false,
    USE_QUEUE_AND_BAND_GUARD: false,
    USE_FX_GAP_TRAP_FILTER: false,
    USE_AKHZA_DYNAMIC_6040: false,
    USE_MARKET_FLOW_5D_CONFIRM: false,
  });
  assert.equal(resNoIranGuards.blocked, false);
  assert.ok(Number.isFinite(resNoIranGuards.finalEquity) && resNoIranGuards.finalEquity > 0);
});

test('V28.2 80/20 Barbell, causal Low-Bubble Gold ETF routing, and Gold-Adjusted Drawdown Leveraged Sniper operate cleanly', () => {
  const calendarDates: string[] = [];
  const d0 = Date.parse('2023-03-25T00:00:00Z');
  for (let i = 0; i < 320; i++) {
    const dt = new Date(d0 + i * 86_400_000);
    const dow = dt.getUTCDay();
    if (dow === 4 || dow === 5) continue; // Skip Thu/Fri
    calendarDates.push(dt.toISOString().slice(0, 10));
  }

  // Construct two real-like Gold ETFs (عیار bullion steady + لوتوس with periodic +5% coin-bubble spikes)
  let baseGold = 15_000;
  const ayarBars: SanitizedBar[] = [];
  const lotusBars: SanitizedBar[] = [];
  const metalBars: SanitizedBar[] = [];
  const ahramBars: SanitizedBar[] = [];

  for (let i = 0; i < calendarDates.length; i++) {
    const date = calendarDates[i];
    const jDate = isoDateToJalali(date);
    baseGold = Math.round(baseGold * 1.003); // Strong inflationary Gold uptrend (~+100%/yr)
    const coinBubbleMult = i % 35 >= 15 && i % 35 <= 20 ? 1.055 : 1.0;

    const ayarPx = baseGold;
    const lotusPx = Math.round(baseGold * coinBubbleMult);

    // Inflationary crash in Gold terms: nominal Rial price stays almost flat (-5% nominal),
    // while Gold doubles -> Gold-adjusted drawdown hits -45%, then rebounds sharply!
    let ahramMult = 1.0;
    if (i < 90) ahramMult = 1.0;
    else if (i <= 145) ahramMult = 1.0 - ((i - 90) / 55) * 0.45; // -45% vs Gold
    else ahramMult = 0.55 + (i - 145) * 0.018;

    const ahramPx = Math.max(1_000, Math.round(baseGold * ahramMult));
    const metalMult =
      i < 90
        ? 1.0
        : i <= 145
        ? 1.0 - ((i - 90) / 55) * 0.42
        : 0.58 + (i - 145) * 0.012;
    const metalPx = Math.max(1_000, Math.round(baseGold * metalMult));

    const mkBar = (px: number): SanitizedBar => ({
      jDate,
      date,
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
      isMajmaEvent: false,
      dpsAmount: 0,
      isLockedQueue: false,
      volume: 25_000_000,
      value: 25_000_000 * px,
      retailBuyVol: 14_000_000,
      retailSellVol: 11_000_000,
      instBuyVol: 12_000_000,
      instSellVol: 8_000_000,
    });

    ayarBars.push(mkBar(ayarPx));
    lotusBars.push(mkBar(lotusPx));
    metalBars.push(mkBar(metalPx));
    ahramBars.push(mkBar(ahramPx));
  }

  const ctx = prepareMarketContext(
    {
      عیار: { bars: ayarBars, priceFileName: 'PRICE_عیار.csv' },
      لوتوس: { bars: lotusBars, priceFileName: 'PRICE_لوتوس.csv' },
      متال: { bars: metalBars, priceFileName: 'PRICE_متال.csv' },
      اهرم: { bars: ahramBars, priceFileName: 'PRICE_اهرم.csv' },
    },
    undefined,
    { goldBenchmarkMode: 'AVERAGE' }
  );

  // 1. Zero-churn Bullion-First Gold ETF index must track Bullion Gold (عیار) accurately with zero churn bleed
  assert.ok(ctx.lowBubbleGoldIndexByDate.size > 50, 'lowBubbleGoldIndexByDate must be precomputed');
  const firstDate = ctx.masterDates[0];
  const lastDate = ctx.masterDates[ctx.masterDates.length - 1];
  const bullionStart = ctx.lowBubbleGoldIndexByDate.get(firstDate) ?? 0;
  const bullionEnd = ctx.lowBubbleGoldIndexByDate.get(lastDate) ?? 0;
  const bullionTotalRet = bullionStart > 0 ? bullionEnd / bullionStart - 1 : 0;
  const ayarTotalRet = ayarBars[ayarBars.length - 1].adjFinal / ayarBars[0].adjFinal - 1;
  assert.ok(
    Math.abs(bullionTotalRet - ayarTotalRet) < 0.005,
    `Bullion-first Gold index return (${(bullionTotalRet * 100).toFixed(2)}%) must match عیار (${(ayarTotalRet * 100).toFixed(2)}%) with zero churn bleed`
  );

  // 2. Compare Classic 60/40 vs Inflation-Proof 80/20 Gold Barbell in strong Gold bull market
  const classic6040 = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    USE_RELATIVE_GOLD_ROTATION: false,
    KISS_CORE_ONLY: true,
    USE_FIXED_INCOME_ETF: true,
    USE_AKHZA_DYNAMIC_6040: false,
    USE_BARBELL_80_20_GOLD: false,
    PARAM_SENSITIVITY_10PCT: false,
  });
  const barbell8020 = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    USE_RELATIVE_GOLD_ROTATION: false,
    KISS_CORE_ONLY: true,
    USE_FIXED_INCOME_ETF: true,
    USE_AKHZA_DYNAMIC_6040: true,
    USE_BARBELL_80_20_GOLD: true,
    PARAM_SENSITIVITY_10PCT: false,
  });

  assert.equal(classic6040.blocked, false);
  assert.equal(barbell8020.blocked, false);
  assert.ok(
    barbell8020.finalEquity > classic6040.finalEquity,
    `80/20 Barbell (${barbell8020.finalEquity.toFixed(0)}) should beat 60/40 (${classic6040.finalEquity.toFixed(0)}) in strong inflationary Gold uptrend`
  );

  // 3. Gold-Adjusted Drawdown Leveraged Wave Sniper must detect crash in Gold terms even with mild nominal drop
  const barbellWithLev = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    USE_RELATIVE_GOLD_ROTATION: false,
    KISS_CORE_ONLY: true,
    USE_FIXED_INCOME_ETF: true,
    USE_BARBELL_80_20_GOLD: true,
    USE_LEVERAGED_WAVE_SNIPER: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(barbellWithLev.blocked, false);
  const levBuys = barbellWithLev.trades.filter((t) => t.symbol === 'اهرم' && t.side === 'BUY');
  assert.ok(
    levBuys.length >= 1,
    'Leveraged Wave Sniper must trigger BUY on deep Gold-adjusted drawdown rebound'
  );
  assert.ok(
    levBuys[0].reason.includes('ریزش حقیقی به طلا'),
    'Leveraged BUY reason must report Gold-adjusted drawdown'
  );
});

test('BUGFIX REGRESSION: sanitizeSplitAndDps keeps historical bar.nav aligned across 1:2 unadjusted splits & DPS adjustments', () => {
  const splitCsv = [
    'J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value,NAV',
    // Pre-split: +1.01% real NAV bubble (10000 vs 9900)
    '1402-05-01,2023-07-23,10000,10100,9900,10000,10000,10000,1000000,10000000000,9900',
    '1402-05-02,2023-07-24,10200,10300,10100,10200,10200,10200,1000000,10200000000,10098',
    // Post-1:2 unadjusted split: Final & NAV both halve; true bubble remains +1.01% (5100 vs 5049)
    '1402-05-03,2023-07-25,5100,5150,5050,5100,5100,5100,2000000,10200000000,5049',
    '1402-05-04,2023-07-26,5200,5250,5150,5200,5200,5200,2000000,10400000000,5148',
  ].join('\n');

  const bars = sanitizeSplitAndDps(parsePriceCsv(splitCsv), []);
  assert.equal(bars.length, 4);
  for (const b of bars) {
    assert.ok(b.nav && b.nav > 0);
    const bubblePct = ((b.adjFinal - b.nav) / b.nav) * 100;
    assert.ok(
      Math.abs(bubblePct - 1.01) < 0.05,
      `Split-adjusted NAV bubble on ${b.date} must stay ~+1.01%, got ${bubblePct.toFixed(2)}% (adjFinal=${b.adjFinal}, nav=${b.nav})`
    );
  }
});

test('BUGFIX REGRESSION: evaluateExecutionPlan rejects corrupted >65% TSETMC navRial outliers', () => {
  const analysis = evaluateExecutionPlan({
    symbol: 'عیار',
    side: 'BUY',
    totalTargetShares: 1000,
    alreadyExecutedShares: 0,
    liveSnapshot: {
      symbol: 'عیار',
      nameFa: 'طلای عیار',
      lastPriceRial: 700_000,
      finalPriceRial: 700_000,
      yesterdayPriceRial: 695_000,
      // 10x corrupted Toman/Rial mismatch (+900% if unchecked!)
      navRial: 70_000,
    },
  });
  assert.equal(analysis.navBubblePct, null, 'Corrupted >65% navRial outlier must be rejected as null');
});


