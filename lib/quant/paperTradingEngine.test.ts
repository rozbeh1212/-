import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareMarketContext } from './backtestEngine';
import {
  applyPaperCashFlow,
  archiveAndResetPaperAccount,
  calculateBreakEvenSellPriceToman,
  cancelPendingPaperOrder,
  computePaperJournalAnalytics,
  computeReservedBuyCashToman,
  createPaperAccount,
  evaluateOrderFillOnBar,
  evaluatePaperAccountLive,
  evaluatePreTradeRiskGuardrails,
  exportPaperTradeHistoryCsv,
  exportPaperWorkspaceJson,
  importPaperWorkspaceJson,
  parseLocalizedNumber,
  reconcilePaperAccountWithMarket,
  resolvePaperMajmaAlert,
  runPaperCausalityAudit,
  runRealisticPaperCausalityAudit,
  submitPaperOrder,
  syncShadowBotAccount,
  updatePaperAccountSettings,
  updatePaperPositionStops,
} from './paperTradingEngine';
import type { PaperTradingWorkspaceState } from './paperTradingEngine';
import type { TsetmcTickerQuote } from './tsetmcService';
import type { RealMacroDataset, RealUploadedSymbolEntry, SanitizedBar } from './types';

function makeRialBar(
  date: string,
  jDate: string,
  openR: number,
  highR: number,
  lowR: number,
  closeR: number,
  finalR: number,
  volume = 2_000_000,
  isLockedQueue = false
): SanitizedBar {
  return {
    date,
    jDate,
    open: openR,
    high: highR,
    low: lowR,
    close: closeR,
    final: finalR,
    adjFinal: finalR,
    adjClose: closeR,
    adjHigh: highR,
    adjLow: lowR,
    adjFactor: 1,
    volume,
    value: volume * finalR,
    retailBuyVol: volume * 0.5,
    instBuyVol: volume * 0.5,
    retailSellVol: volume * 0.5,
    instSellVol: volume * 0.5,
    netReturn: 0,
    isLockedQueue,
    isMajmaEvent: false,
    dpsAmount: 0,
    unadjustedJumpFlag: false,
  };
}

function buildTestMarketContext(options?: { majmaDropOnDay5?: boolean }) {
  // Dates on real Iran trading days (Sat 2026-01-10 .. Tue 2026-01-20)
  const dates: Array<[string, string]> = [
    ['2026-01-10', '1404-10-20'],
    ['2026-01-11', '1404-10-21'],
    ['2026-01-12', '1404-10-22'],
    ['2026-01-13', '1404-10-23'],
    ['2026-01-14', '1404-10-24'],
    ['2026-01-17', '1404-10-27'],
    ['2026-01-18', '1404-10-28'],
    ['2026-01-19', '1404-10-29'],
  ];

  const goldBars: SanitizedBar[] = dates.map(([d, jd], idx) => {
    const pxR = (5_000 + idx * 100) * 10; // 50,000 .. 57,000 Rials -> 5,000 .. 5,700 Toman
    return makeRialBar(d, jd, pxR, pxR * 1.01, pxR * 0.99, pxR, pxR);
  });

  const steelBars: SanitizedBar[] = dates.map(([d, jd], idx) => {
    let baseT = 1_000 + idx * 25;
    if (options?.majmaDropOnDay5 && idx >= 5) {
      baseT = 800; // Unadjusted -28% Majma drop after day 4
    }
    const r = baseT * 10;
    return makeRialBar(d, jd, r, r * 1.02, r * 0.98, r, r);
  });

  const metalBars: SanitizedBar[] = [
    makeRialBar('2026-01-10', '1404-10-20', 20_000, 20_400, 19_600, 20_000, 20_000),
    // Day 1: Locked Buy Queue!
    makeRialBar('2026-01-11', '1404-10-21', 21_000, 21_000, 21_000, 21_000, 21_000, 10_000, true),
    // Day 2: Queue opens cleanly at 21,200 Rial (2,120 Toman)
    makeRialBar('2026-01-12', '1404-10-22', 21_200, 21_600, 20_800, 21_500, 21_400, 3_000_000, false),
    makeRialBar('2026-01-13', '1404-10-23', 21_500, 22_000, 21_200, 21_900, 21_800, 2_500_000, false),
    makeRialBar('2026-01-14', '1404-10-24', 21_800, 22_200, 21_500, 22_000, 22_000, 2_500_000, false),
    makeRialBar('2026-01-17', '1404-10-27', 22_100, 22_600, 21_900, 22_400, 22_400, 2_500_000, false),
    makeRialBar('2026-01-18', '1404-10-28', 22_400, 22_900, 22_100, 22_700, 22_700, 2_500_000, false),
    makeRialBar('2026-01-19', '1404-10-29', 22_700, 23_100, 22_500, 23_000, 23_000, 2_500_000, false),
  ];

  const entries: Record<string, RealUploadedSymbolEntry> = {
    عیار: { bars: goldBars, priceFileName: 'PRICE_عیار.csv' },
    فولاد: { bars: steelBars, priceFileName: 'PRICE_فولاد.csv' },
    متال: { bars: metalBars, priceFileName: 'PRICE_متال.csv' },
  };

  const macro: RealMacroDataset = {
    bars: dates.map(([d, jd]) => ({
      date: d,
      jDate: jd,
      akhzaAnnualRate: 0.365, // Exactly 0.1% per calendar day for crystal-clear interest assertion
      fixedIncomeEtfRate: 0.32,
      cpiIndex: 500,
      usdFxRate: 70_000,
      gasFeedstockUsd: 0.13,
      crackSpreadUsd: 18,
    })),
    fileNames: { akhza: 'AKHZA.csv' },
    availability: { cpi: false, akhza: true, fx: false, gas: false, crack: false },
  };

  return prepareMarketContext(entries, macro, { goldBenchmarkMode: 'عیار' });
}

test('evaluateOrderFillOnBar blocks halted sessions and locked buy/sell queues realistically', () => {
  const prev = makeRialBar('2026-01-10', '1404-10-20', 1000, 1020, 980, 1000, 1000);
  const lockedUp = makeRialBar('2026-01-11', '1404-10-21', 1050, 1050, 1050, 1050, 1050, 5000, true);
  const halted = makeRialBar('2026-01-11', '1404-10-21', 1000, 1000, 1000, 1000, 1000, 0, false);

  const buyOrder = {
    id: 'O1',
    symbol: 'فولاد',
    category: 'STOCK' as const,
    side: 'BUY' as const,
    orderType: 'LIMIT' as const,
    shares: 1000,
    limitPriceToman: 1050,
    createdDate: '2026-01-10',
    createdJDate: '1404-10-20',
    status: 'PENDING' as const,
  };

  const sellOrder = { ...buyOrder, id: 'O2', side: 'SELL' as const, limitPriceToman: 1050 };

  assert.equal(evaluateOrderFillOnBar(buyOrder, halted, prev).canFill, false);
  // Locked Buy Queue blocks BUY, allows SELL!
  assert.equal(evaluateOrderFillOnBar(buyOrder, lockedUp, prev).canFill, false);
  assert.equal(evaluateOrderFillOnBar(sellOrder, lockedUp, prev).canFill, true);
});

test('reconcilePaperAccountWithMarket replays T+2 settlements, Akhza yield, pending orders, and is 100% idempotent', () => {
  const ctx = buildTestMarketContext();
  // Start account on Day 0 (2026-01-10)
  let acc = createPaperAccount({
    nameFa: 'تست جامع',
    initialCapitalToman: 50_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
    useFixedIncomeYield: true,
    safeSkimEnabled: false,
  });

  // Day 0: Immediate BUY 30,000 shares of فولاد @ 1,000 Toman (= 30M + 0.371% stock buy fee = 30,111,300)
  const buyRes = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 30_000,
    limitPriceToman: 1_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.equal(buyRes.error, undefined);
  acc = buyRes.account;
  assert.equal(acc.positions['فولاد'].rawEntryPriceToman, 1_000);
  assert.ok(Math.abs(acc.freeCashToman - 19_888_700) < 2);

  // Day 0: Immediate SELL all 30,000 shares of فولاد (triggers T+2 stock settlement, tax = 0.5% included)
  const sellRes = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'SELL',
    orderType: 'MARKET_INSTANT',
    shares: 30_000,
    limitPriceToman: 1_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    twoStepSettlement: true,
    ctx,
  });
  assert.equal(sellRes.error, undefined);
  acc = sellRes.account;
  assert.equal(acc.positions['فولاد'], undefined);
  assert.equal(acc.pendingSettlements.length, 1);
  assert.equal(acc.pendingSettlements[0].settlementCycleLabel, 'T+2');
  assert.ok(acc.totalTaxPaidToman > 140_000); // ~150,000 Toman 0.5% sell tax

  // Place a pending Limit BUY for متال @ 2,130 Toman (21,300 Rials) which will hit Locked Buy Queue on Day 1
  // and MUST remain pending on Day 1 and fill on Day 2 (2026-01-12) at 2,120 Toman (open)!
  const limitBuy = submitPaperOrder(acc, {
    symbol: 'متال',
    side: 'BUY',
    orderType: 'LIMIT',
    shares: 10_000,
    limitPriceToman: 2_130,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.equal(limitBuy.error, undefined);
  acc = limitBuy.account;

  // Now simulate user coming back on 2026-01-19 (9 calendar days later!)
  const catchup1 = reconcilePaperAccountWithMarket(acc, ctx);
  acc = catchup1.account;

  assert.equal(catchup1.report.daysReplayed, 7);
  assert.equal(catchup1.report.settlementsUnlockedCount, 1);
  assert.equal(catchup1.report.ordersFilledCount, 1);
  assert.ok(catchup1.report.akhzaInterestAccruedToman > 0);
  // متال pending order MUST have filled on 2026-01-12 at open = 2,120 Toman
  assert.equal(acc.pendingOrders[0].status, 'FILLED');
  assert.equal(acc.pendingOrders[0].filledDate, '2026-01-12');
  assert.equal(acc.pendingOrders[0].filledPriceToman, 2_120);
  assert.equal(acc.positions['متال'].shares, 10_000);

  // Re-running reconciliation MUST be 100% idempotent!
  const cashBefore = acc.freeCashToman;
  const interestBefore = acc.fixedIncomeInterestEarnedToman;
  const catchup2 = reconcilePaperAccountWithMarket(acc, ctx);
  assert.equal(catchup2.report.daysReplayed, 0);
  assert.equal(catchup2.report.akhzaInterestAccruedToman, 0);
  assert.equal(catchup2.account.freeCashToman, cashBefore);
  assert.equal(catchup2.account.fixedIncomeInterestEarnedToman, interestBefore);
});

test('time-travel causality audit guarantees 1-day-by-1-day stepping === batch catchup', () => {
  const ctx = buildTestMarketContext();
  let acc = createPaperAccount({
    nameFa: 'آزمون علیت',
    initialCapitalToman: 66_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
  });

  // Buy عیار immediately + place Limit BUY on متال
  acc = submitPaperOrder(acc, {
    symbol: 'عیار',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 4_000,
    limitPriceToman: 5_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  }).account;

  acc = submitPaperOrder(acc, {
    symbol: 'متال',
    side: 'BUY',
    orderType: 'LIMIT',
    shares: 5_000,
    limitPriceToman: 2_130,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  }).account;

  const audit = runPaperCausalityAudit(
    acc,
    ctx,
    ctx.calendar.slice(1).map((c) => c.date)
  );
  assert.equal(audit.passed, true);
  assert.ok(audit.maxDiffToman < 1);
});

test('detects unadjusted Majma drop on held symbol and resolves DPS_CASH and BONUS_SHARES cleanly', () => {
  const ctx = buildTestMarketContext({ majmaDropOnDay5: true });
  let acc = createPaperAccount({
    nameFa: 'تست مجمع',
    initialCapitalToman: 20_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
  });

  acc = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 10_000,
    limitPriceToman: 1_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  }).account;

  const { account: afterCatchup, report } = reconcilePaperAccountWithMarket(acc, ctx);
  assert.equal(report.majmaAlertsTriggeredCount, 1);
  assert.equal(afterCatchup.majmaAlerts.length, 1);
  const alertId = afterCatchup.majmaAlerts[0].id;

  // Test DPS cash resolution
  const cashBeforeDps = afterCatchup.freeCashToman;
  const dpsRes = resolvePaperMajmaAlert(afterCatchup, {
    alertId,
    action: 'DPS_CASH',
    dpsPerShareToman: 200,
  });
  assert.equal(dpsRes.error, undefined);
  assert.equal(dpsRes.account.freeCashToman, cashBeforeDps + 2_000_000);
  assert.equal(dpsRes.account.majmaAlerts[0].resolved, true);

  // Test Bonus Shares (+25%) preserves total cost basis and dilutes avgCost
  const origCostBasis =
    afterCatchup.positions['فولاد'].shares * afterCatchup.positions['فولاد'].avgCostToman;
  const bonusRes = resolvePaperMajmaAlert(afterCatchup, {
    alertId,
    action: 'BONUS_SHARES',
    bonusPct: 25,
  });
  assert.equal(bonusRes.account.positions['فولاد'].shares, 12_500);
  const newCostBasis =
    bonusRes.account.positions['فولاد'].shares *
    bonusRes.account.positions['فولاد'].avgCostToman;
  assert.ok(Math.abs(newCostBasis - origCostBasis) < 1);
});

test('GIPS unitization keeps TWR immune to deposits and supports archive/export/cancel', () => {
  const ctx = buildTestMarketContext();
  let acc = createPaperAccount({
    id: 'p1',
    nameFa: 'پورتفو شخصی',
    initialCapitalToman: 10_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
  });

  // Deposit +10M must NOT change TWR (remains 0%)
  const dep = applyPaperCashFlow(acc, {
    type: 'DEPOSIT',
    amountToman: 10_000_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.equal(dep.error, undefined);
  acc = dep.account;
  const val = evaluatePaperAccountLive(acc, ctx);
  assert.ok(Math.abs(val.twrReturnPct) < 0.001);
  assert.equal(val.freeCashToman, 20_000_000);

  // Submit & cancel a pending order
  const pend = submitPaperOrder(acc, {
    symbol: 'متال',
    side: 'BUY',
    orderType: 'LIMIT',
    shares: 1_000,
    limitPriceToman: 2_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.ok(pend.createdPendingOrder);
  acc = cancelPendingPaperOrder(pend.account, pend.createdPendingOrder!.id);
  assert.equal(acc.pendingOrders[0].status, 'CANCELLED');

  // Workspace archive & export/import round-trip
  const ws: PaperTradingWorkspaceState = {
    schemaVersion: 1,
    activeAccountId: acc.id,
    accounts: [acc],
    archivedSeasons: [],
    undoStackByAccount: {},
  };
  const archived = archiveAndResetPaperAccount(ws, acc.id, {
    newInitialCapitalToman: 50_000_000,
    ctx,
  });
  assert.equal(archived.archivedSeasons.length, 1);
  assert.equal(archived.accounts[0].initialCapitalToman, 50_000_000);
  assert.equal(archived.accounts[0].tradeHistory.length, 0);

  const exported = exportPaperWorkspaceJson(archived);
  const reimported = importPaperWorkspaceJson(exported);
  assert.ok(reimported.workspace);
  assert.equal(reimported.workspace.archivedSeasons.length, 1);
  assert.equal(reimported.workspace.accounts[0].initialCapitalToman, 50_000_000);
});

test('prevents double-spend of reserved buy cash and excludes reserved cash from Akhza interest', () => {
  const ctx = buildTestMarketContext();
  let acc = createPaperAccount({
    nameFa: 'تست رزرو',
    initialCapitalToman: 10_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
    useFixedIncomeYield: true,
  });

  // First limit BUY reserves ~8M + fee
  const lim1 = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'LIMIT',
    shares: 8_000,
    limitPriceToman: 900, // Low limit so it won't fill on Day 1
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.equal(lim1.error, undefined);
  acc = lim1.account;
  const reserved = computeReservedBuyCashToman(acc);
  assert.ok(reserved > 7_200_000 && reserved < 7_300_000);

  // Second limit BUY for 5M MUST fail due to insufficient unreserved cash
  const lim2 = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'LIMIT',
    shares: 5_000,
    limitPriceToman: 1_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.ok(lim2.error && lim2.error.includes('رزرو'));

  // Instant BUY for 5M MUST also fail because cash is reserved in pending queue
  const inst = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 5_000,
    limitPriceToman: 1_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.ok(inst.error && inst.error.includes('رزرو'));

  // Step 1 day forward: Akhza interest (0.1%/day) MUST only accrue on ~2.77M unreserved cash (~2,773 T), NOT on full 10M (10,000 T)
  const rec = reconcilePaperAccountWithMarket(acc, ctx, { upToDateIso: '2026-01-11' });
  assert.ok(rec.report.akhzaInterestAccruedToman > 2_000);
  assert.ok(rec.report.akhzaInterestAccruedToman < 3_500);
});

test('enforces ±15% band on MARKET_INSTANT, normalizes Persian digits, and computes exact break-even price', () => {
  assert.equal(parseLocalizedNumber('۱۲,۳۴۵,۶۷۸'), 12_345_678);
  assert.equal(parseLocalizedNumber('١٢٬٥٠٠٫٥'), 12500.5);
  assert.equal(parseLocalizedNumber('۵۰۰۰'), 5000);

  const beStock = calculateBreakEvenSellPriceToman(1_000, 'STOCK', 0);
  // Stock sell fee + 0.5% tax is ~0.88%, so break-even must exceed 1,008 Toman
  assert.ok(beStock > 1_008 && beStock < 1_012);

  const ctx = buildTestMarketContext();
  const acc = createPaperAccount({
    nameFa: 'تست دامنه',
    initialCapitalToman: 20_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
  });

  // فولاد ref is 1,000 Toman -> trying instant buy at 500 Toman (-50%) MUST be blocked
  const badInstant = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 2_000,
    limitPriceToman: 500,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.ok(badInstant.error && badInstant.error.includes('اختلاف'));
});

test('supports 20% daily volume partial fills, DAY order expiration, and Stop-Loss respecting locked sell queues', () => {
  const dates: Array<[string, string]> = [
    ['2026-01-10', '1404-10-20'],
    ['2026-01-11', '1404-10-21'],
    ['2026-01-12', '1404-10-22'],
    ['2026-01-13', '1404-10-23'],
  ];
  const goldBars = dates.map(([d, jd]) => makeRialBar(d, jd, 50_000, 50_500, 49_500, 50_000, 50_000));
  // Low-volume symbol: 10,000 shares/day -> 20% cap = 2,000 shares/day
  const thinBars: SanitizedBar[] = [
    makeRialBar('2026-01-10', '1404-10-20', 10_000, 10_100, 9_900, 10_000, 10_000, 50_000),
    makeRialBar('2026-01-11', '1404-10-21', 10_000, 10_100, 9_900, 10_000, 10_000, 10_000),
    makeRialBar('2026-01-12', '1404-10-22', 10_000, 10_100, 9_900, 10_000, 10_000, 10_000),
    // Day 3: Locked Sell Queue crash (-5% single price)!
    makeRialBar('2026-01-13', '1404-10-23', 9_500, 9_500, 9_500, 9_500, 9_500, 5_000, true),
  ];
  const ctx = prepareMarketContext(
    {
      عیار: { bars: goldBars, priceFileName: 'PRICE_عیار.csv' },
      فولاد: { bars: thinBars, priceFileName: 'PRICE_فولاد.csv' },
    },
    undefined,
    { goldBenchmarkMode: 'عیار' }
  );

  let acc = createPaperAccount({
    nameFa: 'تست حجم و حد ضرر',
    initialCapitalToman: 50_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
  });

  // Queue GTC Limit BUY for 3,500 shares (exceeds 20% of 10,000 = 2,000 shares/day -> must take 2 days!)
  const ordRes = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'LIMIT',
    timeInForce: 'GTC',
    shares: 3_500,
    limitPriceToman: 1_000,
    stopLossToman: 960,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.equal(ordRes.error, undefined);
  acc = ordRes.account;

  // Also queue a DAY order with unreachable price (800 T) -> must expire on Day 1
  const dayRes = submitPaperOrder(acc, {
    symbol: 'عیار',
    side: 'BUY',
    orderType: 'LIMIT',
    timeInForce: 'DAY',
    shares: 1_000,
    limitPriceToman: 4_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  });
  assert.equal(dayRes.error, undefined);
  acc = dayRes.account;

  // Step to Day 1: 2,000 shares partial fill on فولاد, 1,500 remain PENDING; DAY order on عیار EXPIRED
  const d1 = reconcilePaperAccountWithMarket(acc, ctx, { upToDateIso: '2026-01-11' });
  acc = d1.account;
  assert.equal(acc.positions['فولاد'].shares, 2_000);
  assert.equal(d1.report.ordersPartiallyFilledCount, 1);
  assert.equal(d1.report.ordersExpiredCount, 1);

  // Step to Day 2: remaining 1,500 shares fill cleanly -> total 3,500 shares
  const d2 = reconcilePaperAccountWithMarket(acc, ctx, { upToDateIso: '2026-01-12' });
  acc = d2.account;
  assert.equal(acc.positions['فولاد'].shares, 3_500);
  assert.equal(acc.positions['فولاد'].stopLossToman, 960);

  // Step to Day 3: Locked Sell Queue at 950 Toman (< 960 SL) -> MUST NOT magically sell! Must queue pending SELL order
  const d3 = reconcilePaperAccountWithMarket(acc, ctx, { upToDateIso: '2026-01-13' });
  acc = d3.account;
  assert.equal(d3.report.stopsTriggeredCount, 1);
  assert.equal(acc.positions['فولاد'].shares, 3_500);
  const slQueued = acc.pendingOrders.find(
    (o) => o.symbol === 'فولاد' && o.side === 'SELL' && o.status === 'PENDING'
  );
  assert.ok(slQueued, 'Stop-loss on locked sell queue must queue a pending sell order');
});

test('supports Rights Issue Majma, weighted pyramid lots, live TSETMC overlay, Shadow Bot sync, journal analytics, CSV export, and realistic causality audit', () => {
  const ctx = buildTestMarketContext({ majmaDropOnDay5: true });
  let acc = createPaperAccount({
    nameFa: 'تست جامع پیشرفته',
    initialCapitalToman: 50_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
  });

  // Pyramid buy in 2 lots to verify weighted rawEntryPriceToman & lots array
  acc = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 10_000,
    limitPriceToman: 1_000,
    date: '2026-01-10',
    jDate: '1404-10-20',
    signalId: 'sig-1',
    ctx,
  }).account;
  acc = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 10_000,
    limitPriceToman: 1_040,
    date: '2026-01-10',
    jDate: '1404-10-20',
    ctx,
  }).account;
  assert.equal(acc.positions['فولاد'].lots?.length, 2);

  // Update stops & account settings
  const stopUp = updatePaperPositionStops(acc, 'فولاد', {
    stopLossToman: 900,
    takeProfitToman: 1_400,
    trailingStopPct: 8,
  });
  assert.equal(stopUp.error, undefined);
  acc = updatePaperAccountSettings(stopUp.account, { brokerDiscountPct: 15 });
  assert.equal(acc.brokerDiscountPct, 15);

  // Pre-trade risk guardrail check for oversized buy
  const guardrails = evaluatePreTradeRiskGuardrails(acc, ctx, {
    symbol: 'فولاد',
    side: 'BUY',
    shares: 10_000,
    priceToman: 1_000,
  });
  assert.ok(guardrails.some((w) => w.code === 'CONCENTRATION'));

  // Live TSETMC quote overlay should reflect live price without altering CSV snapshots
  const liveQuotes: TsetmcTickerQuote[] = [
    {
      symbol: 'فولاد',
      nameFa: 'فولاد مبارکه',
      lastPriceRial: 11_500,
      finalPriceRial: 11_500,
      yesterdayPriceRial: 10_000,
      lastPriceToman: 1_150,
      finalPriceToman: 1_150,
      changePct: 15,
      volume: 5_000_000,
      valueRial: 57_500_000_000,
      hEvenStr: '11:30:00',
      dEvenStr: '20260110',
      source: 'TSETMC_LIVE',
      fetchedAt: new Date().toISOString(),
    },
  ];
  const liveVal = evaluatePaperAccountLive(acc, ctx, undefined, liveQuotes);
  assert.equal(liveVal.usingLiveTsetmcPrices, true);
  assert.equal(liveVal.openPositionsDetailed[0].latestPriceToman, 1_150);
  assert.equal(liveVal.openPositionsDetailed[0].priceSource, 'LIVE_TSETMC');

  // Reconcile to trigger Majma alert, then resolve with RIGHTS_ISSUE (+50% @ 100 Toman)
  const rec = reconcilePaperAccountWithMarket(acc, ctx);
  acc = rec.account;
  assert.ok(acc.majmaAlerts.length >= 1);
  const alertId = acc.majmaAlerts[0].id;
  const heldBefore = acc.positions['فولاد']?.shares ?? 0;
  if (heldBefore > 0) {
    const cashBefore = acc.freeCashToman;
    const rRes = resolvePaperMajmaAlert(acc, {
      alertId,
      action: 'RIGHTS_ISSUE',
      rightsPct: 50,
      subscriptionPriceToman: 100,
    });
    assert.equal(rRes.error, undefined);
    acc = rRes.account;
    const expectedAdded = Math.floor(heldBefore * 0.5);
    assert.equal(acc.positions['فولاد'].shares, heldBefore + expectedAdded);
    assert.equal(acc.freeCashToman, cashBefore - expectedAdded * 100);
  }

  // Analytics & CSV export
  const analytics = computePaperJournalAnalytics(acc);
  assert.ok(analytics.totalCommissionAndTaxToman > 0);
  const csv = exportPaperTradeHistoryCsv(acc);
  assert.ok(csv.startsWith('\uFEFF') && csv.includes('فولاد'));

  // Shadow Bot causal sync
  const bot = createPaperAccount({
    id: 'paper-bot-v32',
    nameFa: 'ربات V32.0',
    mode: 'BOT_SHADOW',
    initialCapitalToman: 66_000_000_000,
    startDate: '2026-01-10',
    startJDate: '1404-10-20',
    goldEntryPriceToman: 5_000,
  });
  const botSync = syncShadowBotAccount(bot, ctx, [
    { id: 'v32-1', symbol: 'عیار', side: 'BUY', labelFa: 'خرید طلا V32.0' },
  ]);
  assert.equal(botSync.ordersQueuedCount, 1);
  // Running again on the same day without forceSameDay is strictly idempotent (0 new orders)
  const botSync2 = syncShadowBotAccount(botSync.account, ctx, [
    { id: 'v32-1', symbol: 'عیار', side: 'BUY', labelFa: 'خرید طلا V32.0' },
  ]);
  assert.equal(botSync2.ordersQueuedCount, 0);

  // Realistic Causality Audit must pass with 0 discrepancy on active orders + settlements
  const realAudit = runRealisticPaperCausalityAudit(ctx, 66_000_000, 7);
  assert.equal(realAudit.passed, true);
  assert.ok(realAudit.ordersTested >= 1);
  assert.ok(realAudit.maxDiffToman < 1);
});

