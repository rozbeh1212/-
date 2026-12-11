import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareMarketContext } from './backtestEngine';
import { backfillBoardScaleMetadata, sanitizeSplitAndDps } from './csvParser';
import {
  convertCsvBarsRialToToman,
  getTrueBoardBarOhlcToman,
  getTrueBoardBarPriceToman,
  isLiveQuoteConsistentWithCsvBar,
} from './persianFormat';
import {
  createPaperAccount,
  evaluatePaperAccountLive,
  healSplitScaledPaperPositions,
  normalizePaperWorkspace,
  submitPaperOrder,
} from './paperTradingEngine';
import { createV281InitialVault } from './pmsEngine';
import { buildLocalFallbackTickerQuotes, TsetmcTickerQuote } from './tsetmcService';
import {
  DEFAULT_ACADEMIC_OVERLAY_CONFIG,
  evaluateAcademicOverlayLiveSignals,
} from './unifiedAcademicOverlay';
import { RawPriceRow, SanitizedBar } from './types';

function makeRawRow(
  date: string,
  jDate: string,
  priceRial: number,
  adjFinalRial = priceRial,
  volume = 2_000_000
): RawPriceRow {
  return {
    date,
    jDate,
    open: priceRial,
    high: Math.round(priceRial * 1.01),
    low: Math.round(priceRial * 0.99),
    close: priceRial,
    final: priceRial,
    adjFinal: adjFinalRial,
    volume,
    value: priceRial * volume,
  };
}

function makeSplitRows(
  preSplitRial: number,
  postSplitRial: number,
  latestRial: number
): RawPriceRow[] {
  return [
    makeRawRow('2025-01-01', '1403/10/12', preSplitRial),
    makeRawRow('2025-01-02', '1403/10/13', preSplitRial),
    // 5:1 ETF unit split day (raw and adj both drop to 1/5 in unadjusted Telegram CSV)
    makeRawRow('2025-01-05', '1403/10/16', postSplitRial),
    makeRawRow('2025-01-06', '1403/10/17', latestRial),
  ];
}

function makeLiveQuote(symbol: string, lastPriceToman: number): TsetmcTickerQuote {
  return {
    symbol,
    nameFa: symbol,
    lastPriceRial: Math.round(lastPriceToman * 10),
    finalPriceRial: Math.round(lastPriceToman * 10),
    yesterdayPriceRial: Math.round(lastPriceToman * 10),
    lastPriceToman,
    finalPriceToman: lastPriceToman,
    changePct: 0.4,
    volume: 5_000_000,
    valueRial: 50_000_000_000,
    hEvenStr: '12:30:00',
    dEvenStr: '2026-05-01',
    source: 'TSETMC_LIVE',
    fetchedAt: new Date().toISOString(),
  };
}

test('1. 5:1 ETF split preserves continuous adjFinal for backtests while keeping rawBoardFinal at true Tehran board price', () => {
  // عیار: 500,000 Rials -> 5:1 split to 100,000 Rials -> rises +15% to 115,000 Rials (11,500 Toman)
  const ayarSanitized = sanitizeSplitAndDps(
    makeSplitRows(500_000, 100_000, 115_000),
    []
  );
  // اهرم: 85,000 Rials -> 5:1 split to 17,000 Rials -> rises to 17,500 Rials (1,750 Toman)
  const ahramSanitized = sanitizeSplitAndDps(
    makeSplitRows(85_000, 17_000, 17_500),
    []
  );

  // Continuity check for backtest engine: 0% artificial crash on split day
  assert.equal(ayarSanitized[2].netReturn, 0);
  assert.ok(Math.abs(ayarSanitized[3].netReturn - 0.15) < 1e-6);
  assert.ok(Math.abs((ayarSanitized[3].boardScaleFactor ?? 1) - 5.0) < 1e-6);

  // Convert Rial -> Toman
  const ayarToman = convertCsvBarsRialToToman(ayarSanitized);
  const ahramToman = convertCsvBarsRialToToman(ahramSanitized);

  const lastAyar = ayarToman[ayarToman.length - 1];
  const lastAhram = ahramToman[ahramToman.length - 1];

  // True unscaled board prices in Toman (NOT 5x inflated!)
  assert.equal(getTrueBoardBarPriceToman(lastAyar), 11_500);
  assert.equal(getTrueBoardBarPriceToman(lastAhram), 1_750);
  assert.equal(getTrueBoardBarOhlcToman(lastAyar).scaleFactor, 5);
  assert.equal(getTrueBoardBarOhlcToman(lastAhram).scaleFactor, 5);
});

test('2. backfillBoardScaleMetadata recovers exact 5x scale on legacy IndexedDB bars stripped of rawBoard* fields (even with prior Majma)', () => {
  const rows: RawPriceRow[] = [
    makeRawRow('2024-06-01', '1403/03/12', 600_000, 500_000),
    // Majma event (20% DPS drop in raw, 0% drop in adjFinal)
    makeRawRow('2024-06-02', '1403/03/13', 480_000, 500_000),
    // Subsequent 5:1 unadjusted split (both raw and adjFinal drop 80%)
    makeRawRow('2024-06-05', '1403/03/16', 96_000, 100_000),
    makeRawRow('2024-06-06', '1403/03/17', 115_000, 119_792),
  ];

  const fresh = sanitizeSplitAndDps(rows, []);
  // Simulate legacy IndexedDB record saved BEFORE rawBoard* / boardScaleFactor existed
  const legacyBars: SanitizedBar[] = fresh.map((b) => {
    const copy = { ...b };
    delete copy.rawBoardOpen;
    delete copy.rawBoardHigh;
    delete copy.rawBoardLow;
    delete copy.rawBoardClose;
    delete copy.rawBoardFinal;
    delete copy.boardScaleFactor;
    return copy;
  });

  const backfilledToman = convertCsvBarsRialToToman(
    backfillBoardScaleMetadata(legacyBars)
  );
  const last = backfilledToman[backfilledToman.length - 1];

  assert.ok(Math.abs((last.boardScaleFactor ?? 1) - 5.0) < 0.01);
  assert.ok(Math.abs(getTrueBoardBarPriceToman(last) - 11_500) < 1);
});

test('3. New Paper Trading buys & local fallback quotes on عیار and اهرم use true board prices with ~0% PnL vs Live TSETMC (never -80%)', () => {
  const ctx = prepareMarketContext({
    'عیار': {
      bars: sanitizeSplitAndDps(makeSplitRows(500_000, 100_000, 115_000), []),
      priceFileName: 'PRICE_عیار.csv',
    },
    'اهرم': {
      bars: sanitizeSplitAndDps(makeSplitRows(85_000, 17_000, 17_500), []),
      priceFileName: 'PRICE_اهرم.csv',
    },
  });

  // Fallback quotes must report true board prices (~11,500 and ~1,750), not 5x (~57,500 and ~8,750)
  const fallback = buildLocalFallbackTickerQuotes(ctx, ['عیار', 'اهرم']);
  const qAyar = fallback.find((q) => q.symbol === 'عیار');
  const qAhram = fallback.find((q) => q.symbol === 'اهرم');
  assert.equal(qAyar?.lastPriceToman, 11_500);
  assert.equal(qAhram?.lastPriceToman, 1_750);

  let acc = createPaperAccount({
    nameFa: 'تست عیار و اهرم',
    initialCapitalToman: 50_000_000,
    startDate: '2025-01-06',
    startJDate: '1403/10/17',
  });

  const buyAyar = submitPaperOrder(acc, {
    symbol: 'عیار',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 500,
    limitPriceToman: 11_500,
    date: '2025-01-06',
    jDate: '1403/10/17',
    ctx,
  });
  assert.equal(buyAyar.error, undefined);
  acc = buyAyar.account;

  const buyAhram = submitPaperOrder(acc, {
    symbol: 'اهرم',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 5_000,
    limitPriceToman: 1_750,
    date: '2025-01-06',
    jDate: '1403/10/17',
    ctx,
  });
  assert.equal(buyAhram.error, undefined);
  acc = buyAhram.account;

  const liveVal = evaluatePaperAccountLive(acc, ctx, undefined, [
    makeLiveQuote('عیار', 11_596.7),
    makeLiveQuote('اهرم', 1_756),
  ]);

  const posAyar = liveVal.openPositionsDetailed.find((p) => p.position.symbol === 'عیار');
  const posAhram = liveVal.openPositionsDetailed.find((p) => p.position.symbol === 'اهرم');
  assert.ok(posAyar && posAyar.unrealizedPct > -1 && posAyar.unrealizedPct < 2);
  assert.ok(posAhram && posAhram.unrealizedPct > -1 && posAhram.unrealizedPct < 2);
});

test('4. Auto-healer repairs legacy 5x split-inflated عیار & اهرم positions from -80% back to true PnL while preserving exact Toman cost basis and idempotency', () => {
  // Simulate legacy persisted IndexedDB archive (without rawBoard* fields)
  const stripMeta = (bars: SanitizedBar[]): SanitizedBar[] =>
    bars.map((b) => {
      const c = { ...b };
      delete c.rawBoardOpen;
      delete c.rawBoardHigh;
      delete c.rawBoardLow;
      delete c.rawBoardClose;
      delete c.rawBoardFinal;
      delete c.boardScaleFactor;
      return c;
    });

  const ctx = prepareMarketContext({
    'عیار': {
      bars: stripMeta(sanitizeSplitAndDps(makeSplitRows(500_000, 100_000, 115_000), [])),
      priceFileName: 'PRICE_عیار.csv',
    },
    'اهرم': {
      bars: stripMeta(sanitizeSplitAndDps(makeSplitRows(85_000, 17_000, 17_500), [])),
      priceFileName: 'PRICE_اهرم.csv',
    },
  });

  // Construct legacy Paper account saved BEFORE the fix (bought at 5x inflated prices 57,500 and 8,750!)
  const legacyAcc = createPaperAccount({
    nameFa: 'حساب قدیمی با باگ ۵ برابری',
    initialCapitalToman: 50_000_000,
    startDate: '2025-01-06',
    startJDate: '1403/10/17',
  });
  legacyAcc.freeCashToman = 35_500_000;
  legacyAcc.positions['عیار'] = {
    symbol: 'عیار',
    category: 'GOLD_BENCHMARK',
    industry: 'GOLD',
    shares: 100,
    avgCostToman: 57_500 * 1.0012,
    rawEntryPriceToman: 57_500,
    entryDate: '2025-01-06',
    entryJDate: '1403/10/17',
    lastTradeDate: '2025-01-06',
    peakPriceToman: 57_500,
    lots: [
      {
        id: 'LOT-1',
        date: '2025-01-06',
        jDate: '1403/10/17',
        shares: 100,
        executionPriceToman: 57_500 * 1.0012,
        rawBoardPriceToman: 57_500,
      },
    ],
  };
  legacyAcc.positions['اهرم'] = {
    symbol: 'اهرم',
    category: 'LEVERAGED_ETF',
    industry: 'LEVERAGED',
    shares: 1_000,
    avgCostToman: 8_750 * 1.0012,
    rawEntryPriceToman: 8_750,
    entryDate: '2025-01-06',
    entryJDate: '1403/10/17',
    lastTradeDate: '2025-01-06',
    peakPriceToman: 8_750,
    lots: [
      {
        id: 'LOT-2',
        date: '2025-01-06',
        jDate: '1403/10/17',
        shares: 1_000,
        executionPriceToman: 8_750 * 1.0012,
        rawBoardPriceToman: 8_750,
      },
    ],
  };

  const oldAyarCost =
    legacyAcc.positions['عیار'].shares * legacyAcc.positions['عیار'].avgCostToman;
  const oldAhramCost =
    legacyAcc.positions['اهرم'].shares * legacyAcc.positions['اهرم'].avgCostToman;

  const liveQuotes = [
    makeLiveQuote('عیار', 11_596.7),
    makeLiveQuote('اهرم', 1_756),
  ];

  // Heal once
  const healed1 = healSplitScaledPaperPositions(legacyAcc, ctx, liveQuotes);
  assert.deepEqual(healed1.healedSymbols.sort(), ['اهرم', 'عیار']);

  const pAyar = healed1.account.positions['عیار'];
  const pAhram = healed1.account.positions['اهرم'];

  assert.equal(pAyar.shares, 500);
  assert.equal(pAhram.shares, 5_000);
  assert.ok(Math.abs(pAyar.shares * pAyar.avgCostToman - oldAyarCost) < 1);
  assert.ok(Math.abs(pAhram.shares * pAhram.avgCostToman - oldAhramCost) < 1);
  assert.equal(pAyar.splitScaleNormalized, true);
  assert.equal(pAhram.splitScaleNormalized, true);

  // Valuation must now reflect true ~+0.7% / +0.2% PnL instead of fake -80%!
  const val = evaluatePaperAccountLive(healed1.account, ctx, undefined, liveQuotes);
  const dAyar = val.openPositionsDetailed.find((d) => d.position.symbol === 'عیار');
  const dAhram = val.openPositionsDetailed.find((d) => d.position.symbol === 'اهرم');
  assert.ok(dAyar && dAyar.unrealizedPct > 0 && dAyar.unrealizedPct < 2);
  assert.ok(dAhram && dAhram.unrealizedPct > 0 && dAhram.unrealizedPct < 2);

  // Calling healer a second time must be a 100% idempotent no-op
  const healed2 = healSplitScaledPaperPositions(healed1.account, ctx, liveQuotes);
  assert.deepEqual(healed2.healedSymbols, []);
  assert.equal(healed2.account.positions['عیار'].shares, 500);
  assert.equal(healed2.account.positions['اهرم'].shares, 5_000);

  // Also verify normalizePaperWorkspace heals automatically on hydration
  const ws = normalizePaperWorkspace(
    {
      schemaVersion: 1,
      activeAccountId: legacyAcc.id,
      accounts: [legacyAcc],
      archivedSeasons: [],
      undoStackByAccount: {},
    },
    ctx,
    liveQuotes
  );
  assert.equal(ws.accounts[0].positions['عیار'].shares, 500);
  assert.equal(ws.accounts[0].positions['اهرم'].shares, 5_000);
});

test('5. Auto-healer NEVER alters legitimate positions even during a real -25% drawdown', () => {
  const ctx = prepareMarketContext({
    'عیار': {
      bars: sanitizeSplitAndDps(makeSplitRows(500_000, 100_000, 115_000), []),
      priceFileName: 'PRICE_عیار.csv',
    },
  });

  const acc = createPaperAccount({
    nameFa: 'تست ضرر واقعی',
    initialCapitalToman: 50_000_000,
    startDate: '2025-01-06',
    startJDate: '1403/10/17',
  });
  acc.positions['عیار'] = {
    symbol: 'عیار',
    category: 'GOLD_BENCHMARK',
    industry: 'GOLD',
    shares: 500,
    avgCostToman: 11_500,
    rawEntryPriceToman: 11_500,
    entryDate: '2025-01-06',
    entryJDate: '1403/10/17',
    lastTradeDate: '2025-01-06',
    peakPriceToman: 11_500,
  };

  // Real -25% drop to 8,625 Toman (ratio = 1.33, well below 5 * 0.6 = 3.0)
  const res = healSplitScaledPaperPositions(acc, ctx, [makeLiveQuote('عیار', 8_625)]);
  assert.deepEqual(res.healedSymbols, []);
  assert.equal(res.account.positions['عیار'].shares, 500);
  assert.equal(res.account.positions['عیار'].avgCostToman, 11_500);
});

test('6. Auto-healer repairs poisoned wrong-insCode entry (کهربا bought at 430 T vs real 24,000/24,138 T -> removes fake +5506.4%)', () => {
  // Real کهربا CSV board price is ~24,000 Toman (240,000 Rials), NO split (`boardScaleFactor = 1`)
  const kahrobaBars = sanitizeSplitAndDps(
    [
      makeRawRow('2026-12-06', '1405-09-15', 238_000),
      makeRawRow('2026-12-07', '1405-09-16', 239_000),
      makeRawRow('2026-12-08', '1405-09-17', 240_000),
    ],
    []
  );
  const ctx = prepareMarketContext({
    'کهربا': {
      bars: kahrobaBars,
      priceFileName: 'PRICE_کهربا.csv',
    },
  });

  const acc = createPaperAccount({
    nameFa: 'حساب پیپر ربات V32.0 (۶۶ میلیاردی)',
    initialCapitalToman: 66_000_000_000,
    startDate: '2026-12-08',
    startJDate: '1405-09-17',
  });

  // Exact reproduction of user's saved poisoned position: 1,181,498 shares @ 430 raw / 430.5375 avgCost (~508.68M Toman)
  const exactInvestedToman = 1_181_498 * 430.5375;
  acc.positions['کهربا'] = {
    symbol: 'کهربا',
    category: 'GOLD_BENCHMARK',
    industry: 'GOLD',
    shares: 1_181_498,
    avgCostToman: 430.5375,
    rawEntryPriceToman: 430,
    entryDate: '2026-12-08',
    entryJDate: '1405-09-17',
    lastTradeDate: '2026-12-08',
    peakPriceToman: 430,
    lots: [
      {
        id: 'LOT-KAHROBA',
        date: '2026-12-08',
        jDate: '1405-09-17',
        shares: 1_181_498,
        executionPriceToman: 430.5375,
        rawBoardPriceToman: 430,
      },
    ],
  };

  const liveQuotes = [makeLiveQuote('کهربا', 24_138)];
  const healed1 = healSplitScaledPaperPositions(acc, ctx, liveQuotes);
  assert.deepEqual(healed1.healedSymbols, ['کهربا']);

  const pKahroba = healed1.account.positions['کهربا'];
  // Exact invested Toman cost basis (~508.68M) MUST be conserved to the penny!
  assert.ok(
    Math.abs(pKahroba.shares * pKahroba.avgCostToman - exactInvestedToman) < 1,
    `Invested Toman must be conserved: got ${pKahroba.shares * pKahroba.avgCostToman} vs ${exactInvestedToman}`
  );
  assert.equal(pKahroba.rawEntryPriceToman, 24_000);
  assert.ok(pKahroba.shares > 20_000 && pKahroba.shares < 22_000);
  assert.equal(pKahroba.splitScaleNormalized, true);

  // Live valuation must show realistic ~+0.45% gain instead of fake +5506.4% (+28B)!
  const val = evaluatePaperAccountLive(healed1.account, ctx, undefined, liveQuotes);
  const dKahroba = val.openPositionsDetailed.find((d) => d.position.symbol === 'کهربا');
  assert.ok(dKahroba);
  assert.ok(
    dKahroba.unrealizedPct > -1 && dKahroba.unrealizedPct < 2,
    `Expected realistic PnL (~+0.45%), got ${dKahroba.unrealizedPct.toFixed(2)}%`
  );
  assert.ok(
    dKahroba.marketValueToman > 500_000_000 && dKahroba.marketValueToman < 520_000_000
  );

  // Idempotent on second call
  const healed2 = healSplitScaledPaperPositions(healed1.account, ctx, liveQuotes);
  assert.deepEqual(healed2.healedSymbols, []);
  assert.equal(healed2.account.positions['کهربا'].shares, pKahroba.shares);
});

test('7. NAV_BUBBLE_ARB never emits fake Z = -24.37 when live quote overlays a 5:1 split-scaled ETF (طلا)', () => {
  // Build 45 days for طلا with a 5:1 unadjusted split on day 15:
  // Days 0..14: 80,000..85,000 Toman (800,000..850,000 Rials)
  // Days 15..44: post-split board ~17,000..17,866 Toman (170,000..178,660 Rials) -> adjFinal stays ~85,000..89,330 Toman!
  const talaRows: RawPriceRow[] = [];
  const ayarRows: RawPriceRow[] = [];
  for (let i = 0; i < 45; i++) {
    const dt = new Date(Date.UTC(2026, 9, 25 + i)).toISOString().slice(0, 10);
    const jDate = `1405-08-${String(1 + (i % 30)).padStart(2, '0')}`;
    const talaBoardRial = i < 15 ? 800_000 + i * 3_500 : 170_000 + (i - 15) * 300;
    talaRows.push(makeRawRow(dt, jDate, talaBoardRial, talaBoardRial));
    ayarRows.push(makeRawRow(dt, jDate, 680_000 + i * 300, 680_000 + i * 300));
  }

  const ctx = prepareMarketContext({
    'طلا': {
      bars: sanitizeSplitAndDps(talaRows, []),
      priceFileName: 'PRICE_طلا.csv',
    },
    'عیار': {
      bars: sanitizeSplitAndDps(ayarRows, []),
      priceFileName: 'PRICE_عیار.csv',
    },
  });

  // Verify طلا's last bar has unscaled board ~17,870 Toman while adjFinal is ~5x higher
  const lastTala = ctx.datasets['طلا'][ctx.datasets['طلا'].length - 1];
  const lastTalaBoard = getTrueBoardBarPriceToman(lastTala);
  assert.ok(lastTalaBoard > 17_000 && lastTalaBoard < 18_500);
  assert.ok(lastTala.adjFinal > lastTalaBoard * 4);
  assert.equal(
    isLiveQuoteConsistentWithCsvBar(17_866, lastTala, '2026-12-09'),
    true
  );
  // A corrupted 56x wrong live quote (430 T vs 17,870 T) MUST be rejected by the guard
  assert.equal(
    isLiveQuoteConsistentWithCsvBar(430, lastTala, '2026-12-09'),
    false
  );

  const emptyVault = createV281InitialVault(66_000_000_000, '2026-12-08', 69_000, false);
  const bundle = evaluateAcademicOverlayLiveSignals(
    ctx,
    emptyVault,
    [makeLiveQuote('طلا', 17_866), makeLiveQuote('عیار', 69_328)],
    {
      ...DEFAULT_ACADEMIC_OVERLAY_CONFIG,
      enabled: true,
      fourPillarsEnabled: false,
      priorityWeightedMode: true,
      allocationPct: 15,
    },
    null
  );

  const navSig = bundle.allSignals.find((s) => s.strategyId === 'NAV_BUBBLE_ARB');
  assert.ok(navSig, 'NAV_BUBBLE_ARB signal must exist');
  // Must NOT report a bogus Z = -24.37 scale artifact!
  assert.ok(
    !navSig.commandFa.includes('-24') && !navSig.metricValueText.includes('-24'),
    `Must not emit bogus Z = -24 scale mismatch: ${navSig.commandFa} | ${navSig.metricValueText}`
  );
  // Because live 17,866 T matches the upward post-split board trend (~17,870 T), طلا must NOT emit a false discount BUY!
  assert.notEqual(
    navSig.action === 'BUY' && navSig.symbol === 'طلا',
    true,
    `طلا trading at parity with its post-split trend must NOT trigger a fake discount BUY (got: ${navSig.commandFa})`
  );
});

