import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCausalGsrAtIndex,
  computeCausalLevyLagVsLeaderAtIndex,
  computeUnifiedSignalScore,
  detectLoadedSilverSymbols,
  evaluateSilverNavArbitrageSwitch,
  isSilverSymbol,
  rankUnifiedBuyCandidates,
  SILVER_NAV_ARB_COOLDOWN_DAYS,
} from './unifiedArbiter';
import { computeLevyAreaLeadLag } from './iranQuantMath';
import {
  prepareMarketContext,
  runV31Backtest,
  evaluateBankerV31Signals,
} from './backtestEngine';
import {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_V31_CHECKBOXES,
  RealUploadedSymbolEntry,
  SanitizedBar,
} from './types';
import { isoDateToJalali } from './jalali';

function buildDates(startIso: string, count: number): { date: string; jDate: string }[] {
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

function makeBars(
  dates: { date: string; jDate: string }[],
  priceFn: (i: number) => number,
  opts?: {
    navFn?: (i: number) => number;
    volumeBase?: number;
  }
): SanitizedBar[] {
  const volBase = opts?.volumeBase ?? 15_000_000;
  return dates.map((d, i) => {
    const finalP = Math.max(100, Math.round(priceFn(i)));
    const closeP = finalP;
    const highP = Math.round(finalP * 1.015);
    const lowP = Math.round(finalP * 0.985);
    const navVal = opts?.navFn ? Math.round(opts.navFn(i)) : undefined;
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
      adjHigh: highP,
      adjLow: lowP,
      adjFactor: 1,
      netReturn: 0,
      volume: volBase,
      value: volBase * finalP,
      tradesCount: 1400,
      hasOwnData: true,
      retailBuyVol: volBase * 0.62,
      retailSellVol: volBase * 0.38,
      instBuyVol: volBase * 0.25,
      instSellVol: volBase * 0.25,
      retailBuyCount: 220,
      retailSellCount: 280,
      instBuyCount: 6,
      instSellCount: 6,
      isLockedQueue: false,
      isMajmaEvent: false,
      dpsAmount: 0,
      unadjustedJumpFlag: false,
      ...(navVal !== undefined ? { nav: navVal } : {}),
    };
  });
}

test('V32.0 Arbiter #1: Unified Signal Score (0..100), Hard Anti-Trap Veto, & Deterministic Scarce-Capital Ranking', () => {
  // Strong opportunity: deep thermometer, lagging Gold SMA90, positive Lévy lag, healthy OWN accumulation
  const strong = computeUnifiedSignalScore({
    symbol: 'فملی',
    thermometer: 18,
    entryThreshold: 35,
    isLaggingGoldSma90: true,
    levyGoldLeadScore: 34,
    hasValidOwn: true,
    bpr3d: 1.48,
    iofi5dPct: 12,
    sellerExhaustion: true,
    instNetFlowPct: 8,
    hawkesExcitationScore: 22,
    queueStatus: 'NORMAL',
    navDiscountPct: -4.2,
    actionType: 'BUY_TRANCHE',
    isDeepLeader: true,
  });
  assert.ok(strong.unifiedScore >= 85 && strong.unifiedScore <= 100, `Expected high score, got ${strong.unifiedScore}`);
  assert.equal(strong.breakdown.antiTrapVetoed, false);
  assert.equal(strong.breakdown.antiTrapReasonFa, null);
  assert.equal(strong.verdictBadgeFa, 'فرصت ممتاز خرید');

  // Hard Anti-Trap Veto: LIMIT_UP_LOCK + heavy institutional dumping (instNetFlowPct <= -25%)
  const trap = computeUnifiedSignalScore({
    symbol: 'اهرم',
    thermometer: 22,
    entryThreshold: 30,
    isLaggingGoldSma90: true,
    levyGoldLeadScore: 25,
    hasValidOwn: true,
    bpr3d: 1.5,
    iofi5dPct: 10,
    sellerExhaustion: false,
    instNetFlowPct: -32,
    hawkesExcitationScore: 74,
    queueStatus: 'LIMIT_UP_LOCK',
    navDiscountPct: 2.0,
    actionType: 'SNIPER_BUY',
  });
  assert.equal(trap.breakdown.antiTrapVetoed, true);
  assert.ok(trap.breakdown.antiTrapReasonFa && trap.breakdown.antiTrapReasonFa.includes('تله صف خرید'));
  assert.ok(trap.unifiedScore <= 18, `Vetoed trap must be capped <= 18, got ${trap.unifiedScore}`);
  assert.equal(trap.verdictBadgeFa, 'تله صف خرید — نخر');

  // Ranking filters out antiTrapVetoed and orders remaining candidates strictly descending by unifiedScore
  const ranked = rankUnifiedBuyCandidates([
    { symbol: 'متال', unifiedScore: 68, confidencePct: 70, thermometer: 30, antiTrapVetoed: false },
    { symbol: 'اهرم', unifiedScore: 95, confidencePct: 90, thermometer: 20, antiTrapVetoed: true },
    { symbol: 'فملی', unifiedScore: 91, confidencePct: 82, thermometer: 19, antiTrapVetoed: false },
    { symbol: 'سیمین', unifiedScore: 78, confidencePct: 75, thermometer: 25, antiTrapVetoed: false },
  ]);
  assert.deepEqual(
    ranked.map((r) => r.symbol),
    ['فملی', 'سیمین', 'متال'],
    'Vetoed candidate must be dropped and remaining ranked descending by unifiedScore'
  );
});

test('V32.0 Arbiter #2: Silver Auto-Detection & Strictly Causal GSR + Lévy Lag (Zero Look-Ahead)', () => {
  // Verify verified Iranian Silver ETFs & IME SilverBar recognition
  for (const sym of ['سیمین', 'نقران', 'سیلور', 'نقرآبی', 'نقره', 'ناب', 'سپید', 'شمس', 'SilverBar']) {
    assert.equal(isSilverSymbol(sym), true, `Expected ${sym} to be recognized as Silver`);
  }
  for (const nonSilver of ['عیار', 'کهربا', 'فملی', 'افران', 'متال', 'اهرم']) {
    assert.equal(isSilverSymbol(nonSilver), false, `Expected ${nonSilver} NOT to be Silver`);
  }

  // Strictly causal GSR & Lévy Area check: mutating future values > checkIdx must NOT alter index checkIdx
  const n = 220;
  const goldA = new Float64Array(n);
  const silverA = new Float64Array(n);
  const goldB = new Float64Array(n);
  const silverB = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const g = 20_000 * Math.pow(1.4, i / 242) * (1 + 0.08 * Math.sin(i / 14));
    // Silver lags Gold by 3 sessions and dips around i = 150 (high GSR Z-score)
    const gLag = 20_000 * Math.pow(1.4, Math.max(0, i - 3) / 242) * (1 + 0.08 * Math.sin(Math.max(0, i - 3) / 14));
    const s = (gLag / 4.0) * (i >= 140 && i <= 155 ? 0.78 : 1.0);
    goldA[i] = g;
    silverA[i] = s;
    goldB[i] = i > 150 ? g * 3.5 : g;
    silverB[i] = i > 150 ? s * 0.25 : s;
  }

  const checkIdx = 150;
  const gsrA = computeCausalGsrAtIndex(goldA, silverA, checkIdx, 120);
  const gsrB = computeCausalGsrAtIndex(goldB, silverB, checkIdx, 120);
  assert.equal(gsrA.valid, true);
  assert.equal(gsrA.ratio, gsrB.ratio, 'GSR ratio must have zero look-ahead');
  assert.equal(gsrA.zScore, gsrB.zScore, 'GSR Z-score must have zero look-ahead');
  assert.ok(gsrA.zScore >= 1.5, `Expected high GSR Z-score when silver lags sharply, got ${gsrA.zScore}`);

  const levyA = computeCausalLevyLagVsLeaderAtIndex(goldA, silverA, checkIdx, 60);
  const levyB = computeCausalLevyLagVsLeaderAtIndex(goldB, silverB, checkIdx, 60);
  assert.equal(levyA, levyB, 'Causal Lévy lag must have zero look-ahead');
});

test('V32.0 Arbiter #3: Homogeneous Silver-to-Silver NAV Arbitrage Switch (>= +2.5% Net Spread & 10-Day Cooldown)', () => {
  const peers = [
    {
      symbol: 'سیمین',
      priceToman: 12_600,
      navDiscountPct: 4.2,
      hasRealNav: true,
      adtv20Toman: 25_000_000_000,
      isLimitUpLocked: false,
      isLimitDownLocked: false,
    },
    {
      symbol: 'نقران',
      priceToman: 11_000,
      navDiscountPct: 0.4,
      hasRealNav: true,
      adtv20Toman: 22_000_000_000,
      isLimitUpLocked: false,
      isLimitDownLocked: false,
    },
    {
      symbol: 'عیار', // Non-silver must NEVER be selected
      priceToman: 30_000,
      navDiscountPct: -4.0,
      hasRealNav: true,
      adtv20Toman: 90_000_000_000,
      isLimitUpLocked: false,
      isLimitDownLocked: false,
    },
  ];

  // Valid switch: 4.2 - 0.4 = +3.8% gross, -0.24% RT fee = +3.56% net >= +2.5%
  const sw = evaluateSilverNavArbitrageSwitch('سیمین', peers, 12);
  assert.equal(sw.shouldSwitch, true);
  assert.equal(sw.fromSymbol, 'سیمین');
  assert.equal(sw.toSymbol, 'نقران', 'Must switch only to homogeneous Silver peer, never Gold عیار');
  assert.ok(sw.netSpreadAfterFeesPct >= 2.5);

  // Cooldown enforcement (< 10 days)
  const cooled = evaluateSilverNavArbitrageSwitch('سیمین', peers, SILVER_NAV_ARB_COOLDOWN_DAYS - 1);
  assert.equal(cooled.shouldSwitch, false);

  // Missing real NAV -> blocked safely
  const noNav = evaluateSilverNavArbitrageSwitch(
    'سیمین',
    peers.map((p) => ({ ...p, hasRealNav: false })),
    15
  );
  assert.equal(noNav.shouldSwitch, false);
});

test('V32.0 Arbiter #4: Lévy Area Automatically Excludes Zero-Variance Constant Series (e.g. Flat USD_FX)', () => {
  const dates = Array.from({ length: 80 }, (_, i) => `2025-01-${String((i % 28) + 1).padStart(2, '0')}`);
  const gold: number[] = [];
  const copper: number[] = [];
  const flatUsd: number[] = [];
  for (let i = 0; i < 80; i++) {
    const g = 100 * Math.exp(0.004 * i + 0.06 * Math.sin(i / 6));
    const c = 80 * Math.exp(0.004 * Math.max(0, i - 2) + 0.06 * Math.sin(Math.max(0, i - 2) / 6));
    gold.push(g);
    copper.push(c);
    flatUsd.push(60_000); // Constant zero-variance series!
  }

  const report = computeLevyAreaLeadLag(
    {
      عیار: gold,
      فملی: copper,
      USD_FX: flatUsd,
    },
    { window: 60 }
  );

  assert.equal(report.hasEnoughData, true);
  assert.ok(
    report.excludedConstantSymbols.includes('USD_FX'),
    'Constant zero-variance USD_FX must be listed in excludedConstantSymbols'
  );
  assert.equal(
    report.symbols.includes('USD_FX'),
    false,
    'Constant zero-variance USD_FX must be excluded from active Lévy matrix rows'
  );
  assert.ok(
    report.narrativeFa.includes('USD_FX'),
    'Narrative must explain excluded constant series in Persian'
  );
});

test('V32.0 Arbiter #5: End-to-End V32.0 Backtest With & Without Silver CSVs (Graceful Zero-Impact + Active Silver Arbitrage)', () => {
  assert.equal(DEFAULT_V31_CHECKBOXES.enableLeveragedSniper, false, 'Leveraged Sniper must default OFF');
  assert.equal(DEFAULT_V31_CHECKBOXES.enableSilverArbitrage, true, 'Silver Arbitrage must default ON');

  const dates = buildDates('2025-07-01', 280);
  const goldBars = makeBars(dates, (i) => 22_000 * Math.pow(1.45, i / 242));
  const afranBars = makeBars(dates, (i) => 10_000 * Math.pow(1.34, i / 242));
  const fmelliBars = makeBars(dates, (i) => 8_000 * Math.pow(1.36, i / 242) * (1 + 0.22 * Math.sin(i / 24)));

  // 1) Without Silver CSVs: graceful zero-impact
  const baseEntries: Record<string, RealUploadedSymbolEntry> = {
    عیار: { bars: goldBars, priceFileName: 'PRICE_عیار.csv', ownFileName: 'OWN_عیار.csv' },
    افران: { bars: afranBars, priceFileName: 'PRICE_افران.csv', ownFileName: 'OWN_افران.csv' },
    فملی: { bars: fmelliBars, priceFileName: 'PRICE_فملی.csv', ownFileName: 'OWN_فملی.csv' },
  };
  const baseCtx = prepareMarketContext(baseEntries);
  assert.equal(baseCtx.loadedSilverEtfs.length, 0);

  const baseRes = runV31Backtest(baseCtx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(baseRes.blocked, false);
  assert.equal(baseRes.v31Audit?.engineVersion, 'V32.0_UNIFIED_ARBITER');
  assert.equal(baseRes.v31Audit?.silverStats?.loadedSilverSymbols.length, 0);
  assert.equal(baseRes.v31Audit?.dustOrdersCount, 0);

  // 2) With real Silver ETFs (سیمین + نقران) including GSR cheapness trough & NAV bubble divergence
  const siminBars = makeBars(
    dates,
    (i) => {
      const fair = 5_200 * Math.pow(1.45, i / 242);
      // Deep Silver undervaluation vs Gold (high GSR Z >= +1.5 & low Thermometer) around days 135..152
      if (i >= 130 && i <= 152) return fair * 0.76;
      // Later NAV bubble spike on سیمین (+5.0% over its own NAV) around days 190..205
      if (i >= 190 && i <= 205) return fair * 1.05;
      return fair;
    },
    {
      navFn: (i) => {
        const fair = 5_200 * Math.pow(1.45, i / 242);
        return i >= 130 && i <= 152 ? fair * 0.77 : fair;
      },
      volumeBase: 30_000_000,
    }
  );

  const noghranBars = makeBars(
    dates,
    (i) => {
      const fair = 4_800 * Math.pow(1.45, i / 242);
      if (i >= 130 && i <= 152) return fair * 0.80;
      return fair;
    },
    {
      navFn: (i) => {
        const fair = 4_800 * Math.pow(1.45, i / 242);
        return i >= 130 && i <= 152 ? fair * 0.80 : fair;
      },
      volumeBase: 30_000_000,
    }
  );

  const silverCtx = prepareMarketContext({
    ...baseEntries,
    سیمین: { bars: siminBars, priceFileName: 'PRICE_سیمین.csv', ownFileName: 'OWN_سیمین.csv' },
    نقران: { bars: noghranBars, priceFileName: 'PRICE_نقران.csv', ownFileName: 'OWN_نقران.csv' },
  });
  assert.deepEqual(detectLoadedSilverSymbols(silverCtx.datasets).sort(), ['سیمین', 'نقران'].sort());
  assert.equal(silverCtx.loadedSilverEtfs.length, 2);

  // Live signal check during deep GSR undervaluation (day 148)
  const evalSilver = evaluateBankerV31Signals(silverCtx, 148, DEFAULT_V31_CHECKBOXES);
  const siminSig = evalSilver.signals.find((s) => s.symbol === 'سیمین');
  assert.ok(siminSig, 'سیمین must appear in unified signals');
  assert.equal(siminSig.cluster, 'SILVER_ETF');
  assert.ok(siminSig.silverGsrZScore !== null && siminSig.silverGsrZScore !== undefined);
  assert.ok(typeof siminSig.unifiedScore === 'number' && siminSig.unifiedScore >= 0 && siminSig.unifiedScore <= 100);
  assert.ok(siminSig.unifiedBreakdown, 'unifiedBreakdown must be populated on every V32.0 signal');

  const silverRes = runV31Backtest(silverCtx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(silverRes.blocked, false);
  assert.equal(silverRes.v31Audit?.engineVersion, 'V32.0_UNIFIED_ARBITER');
  assert.equal(silverRes.v31Audit?.silverStats?.loadedSilverSymbols.length, 2);
  assert.equal(silverRes.v31Audit?.dustOrdersCount, 0);
  assert.ok(
    (silverRes.v31Audit?.silverStats?.silverTradesCount ?? 0) >= 1,
    `Expected >= 1 Silver trade when GSR spikes & Silver dips deeply, got ${silverRes.v31Audit?.silverStats?.silverTradesCount}`
  );
  assert.ok(
    Math.abs((silverRes.v31Audit?.pnlAttributionSumPct ?? 0) - 100) <= 0.25,
    `PnL Attribution must still sum to 100% with Silver active, got ${silverRes.v31Audit?.pnlAttributionSumPct}`
  );
  const attrKeys = silverRes.pnlAttribution.map((r) => r.sourceKey);
  assert.equal(
    new Set(attrKeys).size,
    attrKeys.length,
    `pnlAttribution sourceKeys must be unique (no duplicate COMMODITY_ETF), got ${attrKeys.join(', ')}`
  );
  assert.ok(attrKeys.includes('SILVER_ETF'), 'pnlAttribution must use SILVER_ETF for the Silver sleeve row');
});
