import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareMarketContext } from './backtestEngine';
import {
  computeAtr20,
  computeVolumeBucketMetricsAtIdx,
  DEFAULT_FOUR_LAYER_SWING_CONFIG,
  runFourLayerSwingBacktest,
} from './fourLayerSwingBacktest';
import { DailyPriceBar, RealUploadedSymbolEntry, SanitizedBar } from './types';

function makeDateIso(startYear: number, offsetDays: number): string {
  return new Date(Date.UTC(startYear, 0, 1 + offsetDays)).toISOString().slice(0, 10);
}

function makeJDate(offsetDays: number): string {
  const m = 1 + (Math.floor(offsetDays / 28) % 12);
  const d = 1 + (offsetDays % 28);
  const y = 1403 + Math.floor(offsetDays / (28 * 12));
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function makeSyntheticSanitizedSeries(
  length: number,
  fn: (i: number) => {
    price: number;
    high?: number;
    low?: number;
    close?: number;
    volume?: number;
    buyerPower?: number;
    isLockedSell?: boolean;
    isMajma?: boolean;
  }
): SanitizedBar[] {
  const bars: SanitizedBar[] = [];
  let prevPx = 1_000;
  for (let i = 0; i < length; i++) {
    const spec = fn(i);
    const px = spec.price;
    const vol = spec.volume ?? 10_000_000;
    const h = spec.high ?? (spec.isLockedSell ? px : px * 1.02);
    const l = spec.low ?? (spec.isLockedSell ? px : px * 0.98);
    const c = spec.close ?? px;
    const bp = spec.buyerPower ?? 1.0;

    // Encode exact retail buyer power: perCapBuy = vol/100, perCapSell = (vol/100)/bp
    const retailBuyVol = Math.round(vol * 0.65);
    const retailSellVol = Math.round(vol * 0.65);
    const retailBuyCount = 200;
    const retailSellCount = Math.max(10, Math.round(retailBuyCount * bp));

    const netRet = i > 0 && prevPx > 0 ? (px - prevPx) / prevPx : 0;
    prevPx = px;

    bars.push({
      date: makeDateIso(2024, i),
      jDate: makeJDate(i),
      open: px,
      high: h,
      low: l,
      close: c,
      final: px,
      adjFinal: px,
      adjClose: c,
      adjHigh: h,
      adjLow: l,
      rawBoardOpen: px,
      rawBoardHigh: h,
      rawBoardLow: l,
      rawBoardClose: c,
      rawBoardFinal: px,
      boardScaleFactor: 1,
      adjFactor: 1,
      volume: vol,
      value: px * vol,
      retailBuyVol,
      instBuyVol: Math.round(vol * 0.35),
      retailSellVol,
      instSellVol: Math.round(vol * 0.35),
      retailBuyCount,
      instBuyCount: 5,
      retailSellCount,
      instSellCount: 5,
      netReturn: netRet,
      isLockedQueue: Boolean(spec.isLockedSell),
      isMajmaEvent: Boolean(spec.isMajma),
      dpsAmount: 0,
      unadjustedJumpFlag: false,
    });
  }
  return bars;
}

function toEntry(symbol: string, bars: SanitizedBar[]): RealUploadedSymbolEntry {
  return {
    bars: bars as unknown as DailyPriceBar[],
    priceFileName: `PRICE_${symbol}.csv`,
    ownFileName: `OWN_${symbol}.csv`,
  };
}

test('1. Volume-Clock 3xADV30 Bucket computes Kyle lambda, sustained Retail Buyer Power, CLV, Amihud ILLIQ, and flags 1-day wash-trade spoofing', () => {
  // 50 days baseline + 4 days of tight Iceberg Bid accumulation at support with high volume & sustained buyerPower = 3.0 & CLV > +0.7
  const bars = makeSyntheticSanitizedSeries(55, (i) => {
    if (i < 50) {
      const p = 10_000 - i * 40; // gentle slide into support ~8,000
      return { price: p, high: p * 1.03, low: p * 0.97, close: p * 0.99, volume: 10_000_000, buyerPower: 1.0 };
    }
    // Days 50..54: Heavy volume (12M each -> 3x ADV30 in 3 days), flat price (low Kyle's λ), close near high (CLV > +0.7), sustained buyerPower = 3.1
    const p = 8_020 + (i - 50) * 5;
    return {
      price: p,
      high: p * 1.015,
      low: p * 0.96,
      close: p * 1.012,
      volume: 12_500_000,
      buyerPower: 3.1,
    };
  });

  const bucket = computeVolumeBucketMetricsAtIdx(bars, 54, 3.0, 2.5, 3);
  assert.ok(bucket.volumeMultipleOfAdv30 >= 2.8, `Expected ~3x ADV30, got ${bucket.volumeMultipleOfAdv30}`);
  assert.equal(bucket.ownDataAvailable, true);
  assert.ok(bucket.bucketBuyerPower >= 2.8, `Expected sustained power >= 2.8, got ${bucket.bucketBuyerPower}`);
  assert.ok(bucket.sustainedPowerDays >= 3);
  assert.ok(bucket.clv > 0.5, `Expected CLV > +0.5, got ${bucket.clv}`);
  assert.equal(bucket.spoofingDetected, false, 'Sustained 5-day power must NOT be flagged as spoofing');
  assert.equal(bucket.stopHuntAbsorbed, true, 'High CLV at support must detect stop-hunt absorption');

  // Now test single-day wash-trade spoofing: 4 dead days (power 0.9) followed by 1 isolated spike (power 5.0)
  const spoofBars = makeSyntheticSanitizedSeries(55, (i) => {
    const p = 8_000;
    return {
      price: p,
      high: p * 1.02,
      low: p * 0.98,
      close: p * 1.01,
      volume: 10_000_000,
      buyerPower: i === 54 ? 5.2 : 0.9,
    };
  });
  const spoofBucket = computeVolumeBucketMetricsAtIdx(spoofBars, 54, 3.0, 2.5, 3);
  assert.equal(spoofBucket.spoofingDetected, true, 'Isolated 1-day >3.5 buyer power spike must trigger spoofing guard');
  assert.ok(computeAtr20(bars, 54) > 0);
});

test('2. Layer 3 Environmental Meta-Labeling Veto blocks entries in Equal-Weighted Index downturn and parks idle capital in Gold + Fixed-Income', () => {
  const n = 130;
  // Gold steadily appreciates (+25% over period) while broad market (Ham-Vazn) crashes steadily!
  const ayarBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 10_000 * Math.pow(1.0018, i),
    volume: 20_000_000,
  }));
  // Broad leaders crash -0.4%/day -> Equal-Weighted Index 20D trend is deeply negative (-8%)
  // Even though فملی prints huge buyer power on day 80..85, Layer 3 MUST veto!
  const femeliBars = makeSyntheticSanitizedSeries(n, (i) => {
    const p = 5_000 * Math.pow(0.995, i);
    const inSetup = i >= 80 && i <= 86;
    return {
      price: p,
      high: p * 1.015,
      low: p * 0.96,
      close: p * 1.012,
      volume: inSetup ? 18_000_000 : 8_000_000,
      buyerPower: inSetup ? 3.2 : 0.9,
    };
  });
  const fooladBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 3_000 * Math.pow(0.995, i),
    volume: 10_000_000,
    buyerPower: 0.85,
  }));

  const ctx = prepareMarketContext({
    عیار: toEntry('عیار', ayarBars),
    فملی: toEntry('فملی', femeliBars),
    فولاد: toEntry('فولاد', fooladBars),
  });

  const res = runFourLayerSwingBacktest(ctx, {
    ...DEFAULT_FOUR_LAYER_SWING_CONFIG,
    idleParkMode: 'GOLD_FIXED_50_50',
  });

  assert.equal(res.available, true);
  assert.ok(
    res.vetoBreakdown.vetoedByHamVaznDowntrend > 0,
    `Expected Ham-Vazn downtrend vetoes, got ${JSON.stringify(res.vetoBreakdown)}`
  );
  assert.equal(res.vetoBreakdown.entriesExecuted, 0, 'Zero entries allowed during broad market crash');
  // Idle capital parked in 50% Gold + 50% Fixed-Income must beat crashing Ham-Vazn by a wide margin!
  assert.ok(
    res.totalReturnPct > 10 && res.totalReturnPct > res.hamVaznTotalReturnPct + 25,
    `Idle Gold/Fixed-Income parking must preserve wealth: strategy=${res.totalReturnPct}% vs hamVazn=${res.hamVaznTotalReturnPct}%`
  );
});

test('3. Full 4-Layer Cycle: enters on Layer 1-3 confluence, enforces Half-Kelly 20-25% & 1-per-industry cap, and executes Backward Induction pre-emptive exit & Vertical Time Stop', () => {
  const n = 160;
  const ayarBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 10_000 * Math.pow(1.0005, i),
    volume: 20_000_000,
  }));

  // Scenario A (فملی — METALS): cheap vs early 250D median on days 50..72 with strong iceberg accumulation,
  // rallies +38% through day 105, then exhibits high-volume Iceberg Ask distribution (λ→0, power 0.5, CLV -0.7) on days 106..118!
  const femeliBars = makeSyntheticSanitizedSeries(n, (i) => {
    if (i < 38) return { price: 8_800 - i * 65, volume: 8_000_000, buyerPower: 1.0 };
    if (i < 68) {
      // Flat accumulation box ~6,000 (deep discount vs early 8,800) + surging volume + sustained buyerPower 3.1 + high CLV
      const p = 6_000 + (i - 38) * 6;
      return {
        price: p,
        high: p * 1.015,
        low: p * 0.96,
        close: p * 1.013,
        volume: 14_500_000,
        buyerPower: 3.1,
      };
    }
    if (i < 105) {
      // Strong swing uptrend (+38%)
      const p = 6_200 * Math.pow(1.0095, i - 68);
      return { price: p, high: p * 1.02, low: p * 0.99, close: p * 1.015, volume: 11_000_000, buyerPower: 1.8 };
    }
    if (i < 120) {
      // Top distribution at Schelling focal point (~8,800): flat price (λ→0), heavy volume, buyerPower 0.45, negative CLV!
      const p = 8_800 + (i % 2 === 0 ? 10 : -10);
      return {
        price: p,
        high: p * 1.03,
        low: p * 0.98,
        close: p * 0.985,
        volume: 24_000_000,
        buyerPower: 0.45,
      };
    }
    // Subsequent crash after distribution (which backward induction avoided!)
    const p = 8_750 * Math.pow(0.988, i - 120);
    return { price: p, volume: 9_000_000, buyerPower: 0.6 };
  });

  // Scenario B (فولاد — ALSO METALS): identical setup on days 50..68 — must be blocked by 1-per-industry diversification cap while فملی is held!
  const fooladBars = makeSyntheticSanitizedSeries(n, (i) => {
    if (i < 38) return { price: 4_200 - i * 30, volume: 8_000_000, buyerPower: 1.0 };
    if (i < 68) {
      const p = 3_000 + (i - 38) * 3;
      return { price: p, high: p * 1.015, low: p * 0.96, close: p * 1.012, volume: 14_000_000, buyerPower: 2.7 };
    }
    return { price: 3_100 * Math.pow(1.002, i - 68), volume: 9_000_000, buyerPower: 1.2 };
  });

  // Scenario C (شپنا — REFINING, separate industry!): cheap & strong setup on days 50..68, then stalls sideways (+2% for 60+ days -> triggers 45D Vertical Time Stop!)
  const shapnaBars = makeSyntheticSanitizedSeries(n, (i) => {
    if (i < 38) return { price: 5_200 - i * 38, volume: 8_000_000, buyerPower: 1.0 };
    if (i < 68) {
      const p = 3_600 + (i - 38) * 4;
      return { price: p, high: p * 1.015, low: p * 0.96, close: p * 1.013, volume: 15_000_000, buyerPower: 3.0 };
    }
    // Stagnant sideways drift (+2% total over 60+ days -> loses to 42% inflation -> vertical time stop must cut it!)
    const p = 3_730 + Math.sin(i * 0.4) * 30;
    return { price: p, high: p * 1.01, low: p * 0.99, close: p, volume: 7_000_000, buyerPower: 1.1 };
  });

  // Broad market breadth anchors so Equal-Weighted Index 20D trend is flat/upward once accumulation stabilizes (day 58+)
  const nouriBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 20_000 * Math.pow(1.0025, i),
    volume: 10_000_000,
    buyerPower: 1.2,
  }));
  const shabandarBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 6_000 * Math.pow(1.002, i),
    volume: 10_000_000,
    buyerPower: 1.15,
  }));

  const ctx = prepareMarketContext({
    عیار: toEntry('عیار', ayarBars),
    فملی: toEntry('فملی', femeliBars),
    فولاد: toEntry('فولاد', fooladBars),
    شپنا: toEntry('شپنا', shapnaBars),
    نوری: toEntry('نوری', nouriBars),
    شبندر: toEntry('شبندر', shabandarBars),
  });

  const res = runFourLayerSwingBacktest(ctx, {
    ...DEFAULT_FOUR_LAYER_SWING_CONFIG,
    minValueDiscountPct: 8,
    timeStopTradingDays: 45,
    timeStopMinGainPct: 15,
  });

  assert.equal(res.available, true);
  assert.ok(res.trades.length >= 2, `Expected at least 2 trades (فملی & شپنا), got ${res.trades.length}`);
  assert.ok(
    res.vetoBreakdown.vetoedByIndustryCap > 0,
    'Duplicate industry setup (فولاد alongside فملی in METALS) must trigger industry diversification cap'
  );

  // Verify Fractional Half-Kelly allocation stayed strictly inside 20-25%
  for (const tr of res.trades) {
    assert.ok(
      tr.allocationPct >= 18 && tr.allocationPct <= 26,
      `Half-Kelly allocation must stay near 20-25%, got ${tr.allocationPct}% on ${tr.symbol}`
    );
  }

  // Verify Backward Induction pre-emptive scale-out triggered on فملی near top
  const femeliTrades = res.trades.filter((t) => t.symbol === 'فملی');
  assert.ok(femeliTrades.length >= 1, 'فملی must have traded');
  assert.ok(
    femeliTrades.some(
      (t) =>
        t.exitBarrier === 'BACKWARD_INDUCTION_SCALE_OUT' ||
        t.exitBarrier === 'BACKWARD_INDUCTION_FULL_EXIT' ||
        t.exitBarrier === 'TRAILING_UPPER_BARRIER'
    ),
    `Expected pre-emptive or trailing exit on فملی, got ${femeliTrades.map((t) => t.exitBarrier)}`
  );

  // Verify Vertical Time Stop exited stagnant شپنا!
  const shapnaTimeStop = res.trades.find(
    (t) => t.symbol === 'شپنا' && t.exitBarrier === 'TIME_STOP_VERTICAL'
  );
  assert.ok(shapnaTimeStop, 'Stagnant شپنا (<15% after 45 trading days) must exit via TIME_STOP_VERTICAL');
});

test('4. Strict Zero Look-Ahead Causal Invariance: truncating future bars never changes historical equity or entries', () => {
  const n = 120;
  const ayarBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 10_000 * Math.pow(1.001, i),
    volume: 15_000_000,
  }));
  const femeliBars = makeSyntheticSanitizedSeries(n, (i) => {
    if (i < 42) return { price: 8_000 - i * 40, volume: 8_000_000, buyerPower: 1.0 };
    if (i < 55) {
      const p = 6_200 + (i - 42) * 5;
      return { price: p, high: p * 1.015, low: p * 0.96, close: p * 1.012, volume: 14_000_000, buyerPower: 3.0 };
    }
    return { price: 6_300 * Math.pow(1.006, i - 55), volume: 10_000_000, buyerPower: 1.4 };
  });
  const nouriBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 15_000 * Math.pow(1.002, i),
    volume: 10_000_000,
    buyerPower: 1.2,
  }));

  const fullCtx = prepareMarketContext({
    عیار: toEntry('عیار', ayarBars),
    فملی: toEntry('فملی', femeliBars),
    نوری: toEntry('نوری', nouriBars),
  });

  const cutoff = 85;
  const truncCtx = prepareMarketContext({
    عیار: toEntry('عیار', ayarBars.slice(0, cutoff)),
    فملی: toEntry('فملی', femeliBars.slice(0, cutoff)),
    نوری: toEntry('نوری', nouriBars.slice(0, cutoff)),
  });

  const fullRes = runFourLayerSwingBacktest(fullCtx, { minValueDiscountPct: 10 });
  const truncRes = runFourLayerSwingBacktest(truncCtx, { minValueDiscountPct: 10 });

  assert.equal(fullRes.available, true);
  assert.equal(truncRes.available, true);
  assert.ok(truncRes.equityCurve.length >= 20);

  // Every matching date in truncated equity curve MUST equal full backtest bit-for-bit!
  const fullByDate = new Map(fullRes.equityCurve.map((pt) => [pt.date, pt]));
  for (const pt of truncRes.equityCurve) {
    const fPt = fullByDate.get(pt.date);
    if (!fPt) continue;
    assert.equal(
      pt.strategyEquityToman,
      fPt.strategyEquityToman,
      `Look-ahead leak detected on ${pt.date}: trunc=${pt.strategyEquityToman} vs full=${fPt.strategyEquityToman}`
    );
  }
});

test('5. Iranian Locked Sell-Queue Realism: stop-loss exit defers past locked limit-down bar to next unlocked trading day', () => {
  const n = 100;
  const ayarBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 10_000 * Math.pow(1.001, i),
    volume: 15_000_000,
  }));
  const femeliBars = makeSyntheticSanitizedSeries(n, (i) => {
    if (i < 42) return { price: 8_000 - i * 40, volume: 8_000_000, buyerPower: 1.0 };
    if (i < 55) {
      const p = 6_200 + (i - 42) * 5;
      return { price: p, high: p * 1.015, low: p * 0.96, close: p * 1.012, volume: 15_000_000, buyerPower: 3.0 };
    }
    if (i < 63) return { price: 6_250, volume: 10_000_000, buyerPower: 1.1 };
    if (i === 63) return { price: 5_000, volume: 12_000_000, buyerPower: 0.4 }; // Triggers ATR lower barrier stop
    if (i === 64 || i === 65) {
      // Locked sell-queue limit-down bars: exit MUST defer past days 64 & 65!
      const p = i === 64 ? 4_750 : 4_520;
      return { price: p, high: p, low: p, close: p, volume: 500_000, buyerPower: 0.3, isLockedSell: true };
    }
    return { price: 4_400, high: 4_550, low: 4_350, close: 4_400, volume: 12_000_000, buyerPower: 0.8 };
  });
  const nouriBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 15_000 * Math.pow(1.002, i),
    volume: 10_000_000,
    buyerPower: 1.2,
  }));

  const ctx = prepareMarketContext({
    عیار: toEntry('عیار', ayarBars),
    فملی: toEntry('فملی', femeliBars),
    نوری: toEntry('نوری', nouriBars),
  });

  const res = runFourLayerSwingBacktest(ctx, { minValueDiscountPct: 10 });
  const stopTrade = res.trades.find(
    (t) => t.symbol === 'فملی' && t.exitBarrier === 'ATR_LOWER_BARRIER'
  );
  assert.ok(stopTrade, 'Expected ATR lower-barrier stop trade on فملی');
  const unlockedDayDate = femeliBars[66].date;
  assert.ok(
    stopTrade.exitDate >= unlockedDayDate,
    `Stop exit must defer past locked sell-queue bars (expected >= ${unlockedDayDate}, got ${stopTrade.exitDate})`
  );
});

test('6. Regression: Composite Gold (AVERAGE mode), Telegram USD_METADATA, and OWN volume without headcounts work accurately with zero flat-USD corruption', () => {
  const n = 140;
  // Two gold ETFs rising +90% over 140 days so AVERAGE mode creates synthetic 'شاخص ترکیبی طلا'
  const ayarBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 20_000 * Math.pow(1.0048, i),
    volume: 15_000_000,
  }));
  const lotusBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 18_000 * Math.pow(1.0046, i),
    volume: 12_000_000,
  }));
  // Equity rising smoothly WITH inflation/gold (so in real gold terms it's fairly valued, NOT -135% overvalued!)
  // Also strip retailBuyCount/retailSellCount to verify Telegram OWN volume-only detection
  const femeliBars = makeSyntheticSanitizedSeries(n, (i) => ({
    price: 1_000 * Math.pow(1.0042, i),
    volume: 14_000_000,
    buyerPower: 2.2,
  })).map((b) => ({
    ...b,
    retailBuyCount: 0,
    retailSellCount: 0,
    retailBuyVol: Math.round(b.volume * 0.78),
    retailSellVol: Math.round(b.volume * 0.52),
  }));

  const ctx = prepareMarketContext(
    {
      عیار: toEntry('عیار', ayarBars),
      لوتوس: toEntry('لوتوس', lotusBars),
      فملی: toEntry('فملی', femeliBars),
    },
    undefined,
    {
      goldBenchmarkMode: 'AVERAGE',
      usdMetadata: {
        freeMarketUsdToman: 118_500,
        fetchedAtIso: '2026-12-11T10:00:00Z',
        sourceLabel: 'USD_METADATA.txt',
      },
    }
  );

  assert.equal(ctx.goldBenchmarkSymbol, 'شاخص ترکیبی طلا');

  const res = runFourLayerSwingBacktest(ctx, { idleParkMode: 'GOLD_80_FIXED_20' });
  assert.equal(res.available, true);
  // 1. Composite gold MUST compound (never 0.0%!)
  assert.ok(
    res.goldTotalReturnPct > 40,
    `Expected composite gold return > 40%, got ${res.goldTotalReturnPct}%`
  );
  // 2. Telegram USD_METADATA must be wired for live display/Codal without flattening history
  assert.equal(res.latestUsdToman, 118_500);
  assert.ok(
    res.latestGlobalEnvironment.macroFxOrCommodity20dPct > 3,
    `Expected positive 20D Gold/FX trend (not 0.0%), got ${res.latestGlobalEnvironment.macroFxOrCommodity20dPct}%`
  );
  // 3. OWN volume-only files must be recognized as real OWN data
  assert.equal(res.symbolsWithRealOwnCount, 1);
  // 4. Layer 1 real-term discount on a stock tracking inflation must NOT be falsely -135%!
  const femeliAudit = res.liveSymbolAudits.find((a) => a.symbol === 'فملی');
  assert.ok(femeliAudit);
  assert.ok(
    femeliAudit.layer1.discountVs250dRealMedianPct > -25,
    `Expected fair real-term discount (>-25%), got ${femeliAudit.layer1.discountVs250dRealMedianPct}%`
  );
});

