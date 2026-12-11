import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareMarketContext } from './backtestEngine';
import {
  completePendingSettlement,
  createV281InitialVault,
  importVaultFromJson,
  recordPmsTrade,
} from './pmsEngine';
import {
  applyBrokerReconciliation,
  buildDoubleEntryJournal,
  computeBrokerReconciliation,
  computeGipsPerformanceSummary,
  computeVaultTotalNavToman,
  exportAccountingJournalCsv,
  getLockedBonusSharesBySymbol,
  recordCorporateAction,
  recordExternalCashFlow,
  settleCorporateAction,
  splitIranFeeAndTax,
} from './accountingLedger';
import { evaluateLiveStrategySignals } from './liveSignalEngine';
import { calculateOrderCostBreakdown } from './orderCostCalculator';
import { evaluateExecutionPlan } from './executionTimingAdvisor';
import { computeLivePortfolioRiskMetrics } from './portfolioOptimization';
import { RealUploadedSymbolEntry, SanitizedBar } from './types';

function makeSyntheticBars(
  count: number,
  startPrice: number,
  dailyGrowth: number
): SanitizedBar[] {
  const bars: SanitizedBar[] = [];
  let price = startPrice;
  const startMs = Date.parse('2025-01-01T00:00:00Z');
  for (let i = 0; i < count; i++) {
    const d = new Date(startMs + i * 86_400_000);
    const iso = d.toISOString().slice(0, 10);
    price = price * (1 + dailyGrowth);
    bars.push({
      date: iso,
      jDate: `1404/01/${String((i % 28) + 1).padStart(2, '0')}`,
      open: price,
      high: price * 1.01,
      low: price * 0.99,
      close: price,
      adjFinal: price,
      volume: 10_000_000,
      value: 10_000_000 * price,
      buyI: 5_000_000,
      sellI: 4_500_000,
      buyN: 5_000_000,
      sellN: 5_500_000,
      countBuyI: 100,
      countSellI: 100,
      isSplitAdjusted: false,
      dpsAmount: 0,
    });
  }
  return bars;
}

function makeTestContext() {
  const entries: Record<string, RealUploadedSymbolEntry> = {
    عیار: {
      bars: makeSyntheticBars(60, 10_000, 0.002),
      priceFileName: 'PRICE_عیار.csv',
    },
    استیل: {
      bars: makeSyntheticBars(60, 4_000, 0.003),
      priceFileName: 'PRICE_استیل.csv',
    },
    شپنا: {
      bars: makeSyntheticBars(60, 2_000, 0.001),
      priceFileName: 'PRICE_شپنا.csv',
    },
  };
  return prepareMarketContext(entries);
}

test('GIPS 2020 Internal Unitization: +20B deposit does NOT distort TWR%', () => {
  const ctx = makeTestContext();
  const lastGold = ctx.datasets['عیار'][ctx.datasets['عیار'].length - 1].adjFinal;
  const vault = createV281InitialVault(66_000_000_000, '2025-01-01', lastGold, false);

  const before = computeGipsPerformanceSummary(vault, ctx);
  assert.ok(Math.abs(before.twrPct) < 0.01, `Initial TWR should be ~0%, got ${before.twrPct}`);

  const depRes = recordExternalCashFlow(vault, ctx, {
    type: 'DEPOSIT',
    amountToman: 20_000_000_000,
    walletTarget: 'FREE_CASH',
    date: '2025-02-01',
    jDate: '1403/11/13',
    noteFa: 'تزریق نقد جدید',
  });
  assert.equal(depRes.error, undefined);
  assert.ok(depRes.event);
  assert.ok(depRes.event!.unitsDelta > 0);

  const after = computeGipsPerformanceSummary(depRes.vault, ctx);
  // TWR must remain invariant (~0%) even after a huge +20B deposit!
  assert.ok(
    Math.abs(after.twrPct - before.twrPct) < 0.01,
    `TWR must stay invariant after external deposit: before=${before.twrPct}, after=${after.twrPct}`
  );
  assert.equal(Math.round(after.netInvestedCapitalToman), 86_000_000_000);
  assert.equal(Math.round(after.totalDepositsToman), 20_000_000_000);

  // Also test withdrawal & pension payout
  const penRes = recordExternalCashFlow(depRes.vault, ctx, {
    type: 'PENSION_PAYOUT',
    amountToman: 500_000_000,
    walletTarget: 'SAFE_SKIM',
    date: '2025-02-15',
    jDate: '1403/11/27',
  });
  assert.equal(penRes.error, undefined);
  const afterPen = computeGipsPerformanceSummary(penRes.vault, ctx);
  assert.ok(Math.abs(afterPen.twrPct - before.twrPct) < 0.01);
  assert.equal(Math.round(penRes.vault.totalPensionWithdrawn), 500_000_000);
});

test('Double-Entry Integer-Rial Ledger is 100% balanced across BUY, SELL, Deposit, DPS, and Reconciliation', () => {
  const ctx = makeTestContext();
  const lastGold = ctx.datasets['عیار'][ctx.datasets['عیار'].length - 1].adjFinal;
  let vault = createV281InitialVault(66_000_000_000, '2025-01-01', lastGold, false);

  // 1. Buy stock
  const buyRes = recordPmsTrade(vault, {
    symbol: 'شپنا',
    side: 'BUY',
    shares: 1_000_000,
    price: 2_000,
    date: '2025-01-10',
    jDate: '1403/10/21',
    safeSkimEnabled: true,
    currentBarIdx: 10,
  });
  assert.equal(buyRes.error, undefined);
  vault = buyRes.vault;

  // 2. Partial Sell stock (triggers 0.5% Iran sell tax + commission + realized PnL + Safe Skim)
  const sellRes = recordPmsTrade(vault, {
    symbol: 'شپنا',
    side: 'SELL',
    shares: 400_000,
    price: 2_500,
    date: '2025-01-20',
    jDate: '1403/11/01',
    safeSkimEnabled: true,
    currentBarIdx: 20,
    twoStepSettlement: true,
  });
  assert.equal(sellRes.error, undefined);
  vault = sellRes.vault;

  // 3. External deposit
  const dep = recordExternalCashFlow(vault, ctx, {
    type: 'DEPOSIT',
    amountToman: 5_000_000_000,
    walletTarget: 'FREE_CASH',
    date: '2025-01-25',
    jDate: '1403/11/06',
  });
  assert.equal(dep.error, undefined);
  vault = dep.vault;

  // 4. DPS Declared corporate action
  const dps = recordCorporateAction(vault, {
    symbol: 'شپنا',
    type: 'DPS_DECLARED',
    date: '2025-02-01',
    jDate: '1403/11/13',
    dpsPerShareToman: 250,
  });
  assert.equal(dps.error, undefined);
  vault = dps.vault;

  // 5. Broker Reconciliation adjustment
  const rec = applyBrokerReconciliation(vault, ctx, {
    brokerTag: 'کارگزاری مفید',
    brokerCashToman: Math.round(vault.freeCash) - 12_500_000,
    brokerSharesBySymbol: { شپنا: 600_000 },
    date: '2025-02-05',
    jDate: '1403/11/17',
  });
  vault = rec.vault;

  const journal = buildDoubleEntryJournal(vault, ctx);
  assert.equal(journal.isBalanced, true, 'Trial balance must be 100% balanced');
  assert.equal(journal.imbalanceRial, 0);
  assert.equal(journal.totalDebitsRial, journal.totalCreditsRial);
  assert.ok(journal.entries.length >= 6);
  for (const entry of journal.entries) {
    assert.equal(
      entry.isBalanced,
      true,
      `Entry ${entry.id} must be balanced (D=${entry.totalDebitRial}, C=${entry.totalCreditRial})`
    );
  }

  // Verify 0.5% sell tax account (5020) was populated for STOCK sale
  const taxRow = journal.trialBalance.find((r) => r.accountCode === '5020');
  assert.ok(taxRow && taxRow.totalDebitRial > 0, '0.5% sell tax account 5020 should be non-zero');

  // Verify UTF-8 BOM Persian CSV export
  const csv = exportAccountingJournalCsv(journal);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM for Persian Excel');
  assert.ok(csv.includes('بدهکار (ریال)'));
  assert.ok(csv.includes('بستانکار (ریال)'));
});

test('Iran TSE Corporate Actions: DPS Receivable, Locked Bonus Shares (IFRS 9 avg-cost dilution), and 100T Rights Issue', () => {
  const ctx = makeTestContext();
  const lastGold = ctx.datasets['عیار'][ctx.datasets['عیار'].length - 1].adjFinal;
  let vault = createV281InitialVault(66_000_000_000, '2025-01-01', lastGold, false);

  const buyRes = recordPmsTrade(vault, {
    symbol: 'شپنا',
    side: 'BUY',
    shares: 1_000_000,
    price: 2_000,
    date: '2025-01-05',
    jDate: '1403/10/16',
    safeSkimEnabled: true,
    currentBarIdx: 5,
  });
  vault = buyRes.vault;
  const origAvgCost = vault.positions['شپنا'].avgCost;
  const origTotalCost = vault.positions['شپنا'].shares * origAvgCost;

  // 1. Bonus Shares (+50%) -> stays locked while PENDING
  const bonusRes = recordCorporateAction(vault, {
    symbol: 'شپنا',
    type: 'BONUS_SHARES',
    date: '2025-01-10',
    jDate: '1403/10/21',
    bonusPct: 50,
  });
  assert.equal(bonusRes.error, undefined);
  assert.equal(bonusRes.action!.bonusShares, 500_000);
  vault = bonusRes.vault;

  // Sellable shares must STILL be 1,000,000 while bonus shares are locked!
  assert.equal(vault.positions['شپنا'].shares, 1_000_000);
  assert.equal(getLockedBonusSharesBySymbol(vault)['شپنا'], 500_000);

  // Settle bonus shares -> shares become 1,500,000 and total cost basis stays invariant!
  const settleBonus = settleCorporateAction(vault, bonusRes.action!.id, '2025-03-01', '1403/12/11');
  assert.equal(settleBonus.error, undefined);
  vault = settleBonus.vault;
  assert.equal(vault.positions['شپنا'].shares, 1_500_000);
  assert.equal(getLockedBonusSharesBySymbol(vault)['شپنا'] ?? 0, 0);
  const newTotalCost = vault.positions['شپنا'].shares * vault.positions['شپنا'].avgCost;
  assert.ok(
    Math.abs(newTotalCost - origTotalCost) < 1,
    `IFRS 9 cost basis must remain invariant after bonus shares: old=${origTotalCost}, new=${newTotalCost}`
  );

  // 2. DPS Declared -> freeCash unchanged until settled
  const cashBeforeDps = vault.freeCash;
  const dpsRes = recordCorporateAction(vault, {
    symbol: 'شپنا',
    type: 'DPS_DECLARED',
    date: '2025-03-02',
    jDate: '1403/12/12',
    dpsPerShareToman: 200,
  });
  assert.equal(dpsRes.error, undefined);
  assert.equal(dpsRes.action!.expectedCashToman, 300_000_000);
  vault = dpsRes.vault;
  assert.equal(vault.freeCash, cashBeforeDps);

  const settleDps = settleCorporateAction(vault, dpsRes.action!.id, '2025-06-01', '1404/03/11');
  assert.equal(settleDps.error, undefined);
  vault = settleDps.vault;
  assert.equal(vault.freeCash, cashBeforeDps + 300_000_000);

  // 3. Rights Issue Exercise at 100 Toman nominal per share
  const cashBeforeRights = vault.freeCash;
  const rightsRes = recordCorporateAction(vault, {
    symbol: 'شپنا',
    type: 'RIGHTS_ISSUE_EXERCISE',
    date: '2025-06-05',
    jDate: '1404/03/15',
    rightsShares: 500_000,
    rightsNominalCostPerShareToman: 100,
  });
  assert.equal(rightsRes.error, undefined);
  vault = rightsRes.vault;
  assert.equal(vault.freeCash, cashBeforeRights - 50_000_000);

  const settleRights = settleCorporateAction(vault, rightsRes.action!.id, '2025-07-01', '1404/04/10');
  assert.equal(settleRights.error, undefined);
  vault = settleRights.vault;
  assert.equal(vault.positions['شپنا'].shares, 2_000_000);
});

test('Broker Reconciliation detects cash & share diffs and applies adjustment without mutating trade history', () => {
  const ctx = makeTestContext();
  const lastGold = ctx.datasets['عیار'][ctx.datasets['عیار'].length - 1].adjFinal;
  let vault = createV281InitialVault(66_000_000_000, '2025-01-01', lastGold, false);
  const buyRes = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 100_000,
    price: 4_000,
    date: '2025-01-05',
    jDate: '1403/10/16',
    safeSkimEnabled: true,
    currentBarIdx: 5,
  });
  vault = buyRes.vault;
  const historyLenBefore = vault.tradeHistory.length;

  const preview = computeBrokerReconciliation(vault, ctx, {
    brokerTag: 'کارگزاری آگاه',
    brokerCashToman: Math.round(vault.freeCash) + 5_000_000,
    brokerSharesBySymbol: { استیل: 100_500 },
    date: '2025-01-15',
    jDate: '1403/10/26',
  });
  assert.equal(preview.status, 'DISCREPANCY');
  assert.equal(preview.cashDiffToman, 5_000_000);
  assert.equal(preview.positionDiffs.length, 1);
  assert.equal(preview.positionDiffs[0].diffShares, 500);

  const applied = applyBrokerReconciliation(vault, ctx, {
    brokerTag: 'کارگزاری آگاه',
    brokerCashToman: Math.round(vault.freeCash) + 5_000_000,
    brokerSharesBySymbol: { استیل: 100_500 },
    date: '2025-01-15',
    jDate: '1403/10/26',
  });
  assert.equal(applied.snapshot.status, 'ADJUSTED');
  assert.equal(applied.vault.positions['استیل'].shares, 100_500);
  // Historical trade history is never mutated
  assert.equal(applied.vault.tradeHistory.length, historyLenBefore);
  assert.equal(applied.vault.reconciliationHistory?.length, 1);
});

test('Iran Fee & 0.5% Sell Tax Split with Broker Commission Rebate', () => {
  const stockSell = splitIranFeeAndTax({
    grossAmountToman: 1_000_000_000,
    feeAndSlippageToman: 8_800_000,
    side: 'SELL',
    category: 'STOCK',
    brokerDiscountPct: 20,
  });
  assert.equal(stockSell.taxToman, 5_000_000); // 0.5% statutory sell tax on stocks
  assert.ok(stockSell.rebateSavedToman > 0);
  assert.ok(stockSell.commissionToman < 3_800_000);

  const etfSell = splitIranFeeAndTax({
    grossAmountToman: 1_000_000_000,
    feeAndSlippageToman: 3_700_000,
    side: 'SELL',
    category: 'SECTOR_ETF',
    brokerDiscountPct: 15,
  });
  assert.equal(etfSell.taxToman, 0); // Sector ETF exempt from 0.5% equity sell tax
  assert.ok(etfSell.rebateSavedToman > 0);
});

test('Bug #1 Fix: Completed T+1 settlement is NEVER double-counted in NAV and clears account 1050 to exact 0 Rials', () => {
  const ctx = makeTestContext();
  const lastGold = ctx.datasets['عیار'][ctx.datasets['عیار'].length - 1].adjFinal;
  let vault = createV281InitialVault(66_000_000_000, '2025-01-01', lastGold, false);

  const buyRes = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 1_000_000,
    price: 4_000,
    date: '2025-01-10',
    jDate: '1403/10/21',
    safeSkimEnabled: true,
    currentBarIdx: 10,
    goldRefPrice: lastGold,
  });
  assert.equal(buyRes.error, undefined);
  vault = buyRes.vault;

  const sellRes = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'SELL',
    shares: 1_000_000,
    price: 5_000,
    date: '2025-02-01',
    jDate: '1403/11/13',
    safeSkimEnabled: true,
    currentBarIdx: 30,
    twoStepSettlement: true,
    goldRefPrice: lastGold,
  });
  assert.equal(sellRes.error, undefined);
  assert.ok(sellRes.createdSettlement);
  vault = sellRes.vault;

  const navBeforeComplete = computeVaultTotalNavToman(vault, ctx);
  assert.ok(navBeforeComplete.pendingSettlementsToman > 4_900_000_000);

  const journalPending = buildDoubleEntryJournal(vault, ctx);
  assert.equal(journalPending.isBalanced, true);
  const acc1050Pending = journalPending.trialBalance.find((r) => r.accountCode === '1050');
  assert.ok(acc1050Pending && acc1050Pending.netBalanceRial > 0);

  const settled = completePendingSettlement(vault, sellRes.createdSettlement!.id, {
    goldRefPrice: lastGold,
    v281PeckingOrder: true,
    completedAtDate: '2025-02-03',
    completedAtJDate: '1403/11/15',
  });
  assert.equal(settled.error, undefined);
  vault = settled.vault;

  const navAfterComplete = computeVaultTotalNavToman(vault, ctx);
  assert.equal(navAfterComplete.pendingSettlementsToman, 0);
  // NAV after completion must NOT jump by +5B (must be within tiny gold-buy fee of navBeforeComplete)
  const navDiff = Math.abs(navAfterComplete.totalNavToman - navBeforeComplete.totalNavToman);
  assert.ok(navDiff < 20_000_000, `Expected NAV continuity without double-counting, diff=${navDiff}`);

  const journalDone = buildDoubleEntryJournal(vault, ctx);
  assert.equal(journalDone.isBalanced, true);
  assert.equal(journalDone.totalDebitsRial, journalDone.totalCreditsRial);
  const acc1050Done = journalDone.trialBalance.find((r) => r.accountCode === '1050');
  assert.equal(acc1050Done?.netBalanceRial ?? 0, 0, 'Account 1050 must clear to exact 0 Rials');
  assert.ok(journalDone.entries.some((e) => e.eventType === 'SETTLEMENT_COMPLETE'));
});

test('Bug #2 Fix: importVaultFromJson preserves all 6 institutional accounting fields losslessly', () => {
  const ctx = makeTestContext();
  const lastGold = ctx.datasets['عیار'][ctx.datasets['عیار'].length - 1].adjFinal;
  let vault = createV281InitialVault(66_000_000_000, '2025-01-01', lastGold, false);
  vault = {
    ...vault,
    brokerDiscountPct: 22,
    defaultBrokerTag: 'کارگزاری مفید',
  };
  vault = recordExternalCashFlow(vault, ctx, {
    date: '2025-01-15',
    jDate: '1403/10/26',
    type: 'DEPOSIT',
    amountToman: 5_000_000_000,
    walletTarget: 'FREE_CASH',
    noteFa: 'واریز بکاپ',
  }).vault;
  vault = recordPmsTrade(vault, {
    symbol: 'شپنا',
    side: 'BUY',
    shares: 500_000,
    price: 1_000,
    date: '2025-01-16',
    jDate: '1403/10/27',
    safeSkimEnabled: true,
    currentBarIdx: 15,
  }).vault;
  vault = recordCorporateAction(vault, {
    date: '2025-02-01',
    jDate: '1403/11/13',
    symbol: 'شپنا',
    type: 'DPS_DECLARED',
    dpsPerShareToman: 120,
    noteFa: 'مجمع شپنا',
  }).vault;
  vault = applyBrokerReconciliation(vault, ctx, {
    brokerTag: 'کارگزاری مفید',
    brokerCashToman: Math.round(vault.freeCash) + 1_000_000,
    brokerSharesBySymbol: { شپنا: 500_000 },
    date: '2025-02-05',
    jDate: '1403/11/17',
  }).vault;

  const exported = JSON.stringify(vault);
  const imported = importVaultFromJson(exported);
  assert.equal(imported.error, undefined);
  assert.ok(imported.vault);
  assert.equal(imported.vault!.brokerDiscountPct, 22);
  assert.equal(imported.vault!.defaultBrokerTag, 'کارگزاری مفید');
  assert.equal(imported.vault!.externalCashFlows?.length, 1);
  assert.equal(imported.vault!.corporateActions?.length, 1);
  assert.equal(imported.vault!.reconciliationHistory?.length, 1);
  assert.ok(imported.vault!.unitLedger && imported.vault!.unitLedger.unitsOutstanding > 0);
});

test('Bug #3 Fix: Cross-screen NAV parity (Today === Accounting === Portfolio Risk Gold MTM) including DPS and locked bonus', () => {
  const ctx = makeTestContext();
  const initialGoldPrice = 10_000;
  let vault = createV281InitialVault(66_000_000_000, '2025-01-01', initialGoldPrice, false);
  vault = recordPmsTrade(vault, {
    symbol: 'شپنا',
    side: 'BUY',
    shares: 1_000_000,
    price: 1_000,
    date: '2025-01-10',
    jDate: '1403/10/21',
    safeSkimEnabled: true,
    currentBarIdx: 10,
  }).vault;
  vault = recordCorporateAction(vault, {
    date: '2025-02-01',
    jDate: '1403/11/13',
    symbol: 'شپنا',
    type: 'DPS_DECLARED',
    dpsPerShareToman: 250,
    noteFa: 'سود مجمع',
  }).vault;
  vault = recordCorporateAction(vault, {
    date: '2025-02-05',
    jDate: '1403/11/17',
    symbol: 'شپنا',
    type: 'BONUS_SHARES',
    bonusPct: 50,
    noteFa: 'افزایش سرمایه جایزه',
  }).vault;

  const accountingNav = computeVaultTotalNavToman(vault, ctx);
  const todaySnapshot = evaluateLiveStrategySignals(
    ctx,
    vault,
    'v31_core'
  );
  const riskMetrics = computeLivePortfolioRiskMetrics(vault, ctx);

  // Today and Accounting must match to the exact Toman (within 1 Toman float tolerance)
  assert.ok(
    Math.abs(todaySnapshot.portfolioBalance.totalEquityToman - accountingNav.totalNavToman) < 1,
    `Today (${todaySnapshot.portfolioBalance.totalEquityToman}) !== Accounting (${accountingNav.totalNavToman})`
  );
  assert.ok((todaySnapshot.portfolioBalance.pendingDpsToman ?? 0) === 250_000_000);
  assert.ok((todaySnapshot.portfolioBalance.lockedBonusValueToman ?? 0) > 0);
  // Portfolio Risk gold sleeve must reflect live gold MTM (higher than static 40B since synthetic gold grew!)
  const goldSleeve = riskMetrics.assetRisks.find((s) => s.kind === 'GOLD');
  assert.ok(goldSleeve && Math.abs(goldSleeve.valueToman - accountingNav.totalGoldToman) < 1);
});

test('Bug #4 Fix: brokerDiscountPct applies cleanly to trades, cost receipts, advisor, and GIPS without discounting 0.5% stock tax', () => {
  const ctx = makeTestContext();
  const lastGold = ctx.datasets['عیار'][ctx.datasets['عیار'].length - 1].adjFinal;
  const vault0 = createV281InitialVault(66_000_000_000, '2025-01-01', lastGold, false);
  const vault20 = { ...vault0, brokerDiscountPct: 20 };

  const buy0 = recordPmsTrade(vault0, {
    symbol: 'شپنا',
    side: 'BUY',
    shares: 1_000_000,
    price: 1_000,
    date: '2025-01-10',
    jDate: '1403/10/21',
    safeSkimEnabled: true,
    currentBarIdx: 10,
  });
  const buy20 = recordPmsTrade(vault20, {
    symbol: 'شپنا',
    side: 'BUY',
    shares: 1_000_000,
    price: 1_000,
    date: '2025-01-10',
    jDate: '1403/10/21',
    safeSkimEnabled: true,
    currentBarIdx: 10,
  });
  assert.ok(buy20.vault.tradeHistory[0].feeAndSlippage < buy0.vault.tradeHistory[0].feeAndSlippage);
  assert.ok((buy20.vault.tradeHistory[0].rebateSavedToman ?? 0) > 0);

  const sell20 = recordPmsTrade(buy20.vault, {
    symbol: 'شپنا',
    side: 'SELL',
    shares: 1_000_000,
    price: 1_200,
    date: '2025-02-01',
    jDate: '1403/11/13',
    safeSkimEnabled: true,
    currentBarIdx: 25,
    twoStepSettlement: false,
  });
  const sellTr = sell20.vault.tradeHistory[0];
  // 0.5% statutory sell tax on 1.2B stock sale = 6,000,000 Toman NEVER discounted!
  assert.equal(Math.round(sellTr.taxToman ?? 0), 6_000_000);
  assert.ok((sellTr.rebateSavedToman ?? 0) > 0);

  // OrderCostCalculator & ExecutionTimingAdvisor reflect discount
  const receipt0 = calculateOrderCostBreakdown({
    side: 'SELL',
    category: 'STOCK',
    shares: 1_000_000,
    priceToman: 1_200,
    slippagePct: 0.3,
    errorBufferPct: 0.5,
    brokerDiscountPct: 0,
  });
  const receipt20 = calculateOrderCostBreakdown({
    side: 'SELL',
    category: 'STOCK',
    shares: 1_000_000,
    priceToman: 1_200,
    slippagePct: 0.3,
    errorBufferPct: 0.5,
    brokerDiscountPct: 20,
  });
  assert.ok(receipt20.commissionToman < receipt0.commissionToman);
  assert.ok(receipt20.rebateSavedToman > 0);

  const plan20 = evaluateExecutionPlan({
    symbol: 'شپنا',
    side: 'BUY',
    totalTargetShares: 1_000_000,
    alreadyExecutedShares: 0,
    category: 'STOCK',
    referencePriceRial: 10_000,
    brokerDiscountPct: 20,
  });
  assert.ok(plan20.commissionRatePct < 0.371);

  // GIPS summary uses exact recorded commission/tax/rebate without double-discounting
  const gips = computeGipsPerformanceSummary(sell20.vault, ctx);
  const expectedTotalComm =
    (buy20.vault.tradeHistory[0].commissionToman ?? 0) + (sellTr.commissionToman ?? 0);
  assert.ok(Math.abs(gips.totalCommissionToman - expectedTotalComm) < 1);
  assert.equal(Math.round(gips.totalSellTax05PctToman), 6_000_000);
});

test('Bug #5 Fix: allowGoldParkDraw funds BUY surplus from live MTM Gold Park cleanly', () => {
  const ctx = makeTestContext();
  const startGold = 10_000;
  const liveGold = 15_000; // Gold grew +50%
  const vault = createV281InitialVault(66_000_000_000, '2025-01-01', startGold, false);
  // freeCash is 20B, goldParkUnits is 3,000,000 units (= 45B at liveGold 15,000)
  // Buy 25B worth of استیل -> 20B from freeCash + ~5B from Gold Park
  const buyBlocked = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 5_000_000,
    price: 5_000,
    date: '2025-02-01',
    jDate: '1403/11/13',
    safeSkimEnabled: true,
    currentBarIdx: 20,
    allowGoldParkDraw: false,
    goldRefPrice: liveGold,
  });
  assert.ok(buyBlocked.error);

  const buyAllowed = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 5_000_000,
    price: 5_000,
    date: '2025-02-01',
    jDate: '1403/11/13',
    safeSkimEnabled: true,
    currentBarIdx: 20,
    allowGoldParkDraw: true,
    goldRefPrice: liveGold,
  });
  assert.equal(buyAllowed.error, undefined);
  assert.equal(buyAllowed.vault.freeCash, 0);
  assert.ok((buyAllowed.vault.tradeHistory[0].fundingFromGoldPark ?? 0) > 5_000_000_000);
  // Remaining goldParkValue should be ~45B - ~5.06B = ~39.94B
  assert.ok((buyAllowed.vault.goldParkValue ?? 0) > 39_000_000_000);
});

test('Bug #6 Fix: Broker share reconciliation posts balanced Double-Entry Journal lines for both cash and share diffs', () => {
  const ctx = makeTestContext();
  const lastGold = ctx.datasets['عیار'][ctx.datasets['عیار'].length - 1].adjFinal;
  let vault = createV281InitialVault(66_000_000_000, '2025-01-01', lastGold, false);
  vault = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 100_000,
    price: 4_000,
    date: '2025-01-05',
    jDate: '1403/10/16',
    safeSkimEnabled: true,
    currentBarIdx: 5,
  }).vault;

  const applied = applyBrokerReconciliation(vault, ctx, {
    brokerTag: 'کارگزاری آگاه',
    brokerCashToman: Math.round(vault.freeCash), // zero cash diff
    brokerSharesBySymbol: { استیل: 101_000 }, // +1,000 share diff only
    date: '2025-01-15',
    jDate: '1403/10/26',
  });
  assert.equal(applied.snapshot.status, 'ADJUSTED');

  const journal = buildDoubleEntryJournal(applied.vault, ctx);
  assert.equal(journal.isBalanced, true);
  assert.equal(journal.totalDebitsRial, journal.totalCreditsRial);
  const shareRecEntry = journal.entries.find(
    (e) => e.eventType === 'RECONCILIATION' && e.symbol === 'استیل'
  );
  assert.ok(shareRecEntry, 'Expected a RECONCILIATION journal entry for share discrepancy');
  assert.equal(shareRecEntry!.isBalanced, true);
  assert.ok(shareRecEntry!.lines.some((l) => l.accountCode === '1040' && l.debitRial > 0));
  assert.ok(shareRecEntry!.lines.some((l) => l.accountCode === '5030' && l.creditRial > 0));
});

test('Bug #7 Fix: Spent Gold Park recovers opening 1030 Gold Park capital without pushing 1030 negative', () => {
  const ctx = makeTestContext();
  const vault = createV281InitialVault(66_000_000_000, '2025-01-01', 10_000, false);
  // Drain entire 30B Gold Park on an equity purchase while keeping Free Cash untouched
  const buyAllGoldPark = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 9_900_000,
    price: 5_000,
    date: '2025-02-01',
    jDate: '1403/11/13',
    safeSkimEnabled: true,
    currentBarIdx: 20,
    allowGoldParkDraw: true,
    goldRefPrice: 10_000,
  });
  assert.equal(buyAllGoldPark.error, undefined);
  const depletedVault = {
    ...buyAllGoldPark.vault,
    goldParkValue: 0,
    goldParkUnits: 0,
  };
  assert.ok((depletedVault.tradeHistory[0].fundingFromGoldPark ?? 0) > 0);

  const journal = buildDoubleEntryJournal(depletedVault, ctx);
  assert.equal(journal.isBalanced, true);
  assert.equal(journal.totalDebitsRial, journal.totalCreditsRial);

  const acc1030 = journal.trialBalance.find((r) => r.accountCode === '1030');
  assert.ok(acc1030, 'Account 1030 (Gold) must exist in trial balance');
  assert.ok(
    acc1030!.netBalanceRial >= 0,
    `Account 1030 must NOT go negative when opening Gold Park was spent on trades, got ${acc1030!.netBalanceRial}`
  );
  const openEntry = journal.entries.find((e) => e.id === 'JE-OPEN-001');
  const open1030Debit = openEntry?.lines.find((l) => l.accountCode === '1030')?.debitRial ?? 0;
  assert.equal(
    open1030Debit,
    400_000_000_000,
    'JE-OPEN-001 must include full 40B Gold (10B Shield + 30B Park) when Gold Park funded trades'
  );
});

test('Bug #8 Fix: computeGipsPerformanceSummary finds true earliest inception date regardless of trade/flow array order', () => {
  const ctx = makeTestContext();
  const baseVault = createV281InitialVault(66_000_000_000, '2025-01-01', 10_000, false);
  // Deliberately place trades in ascending (unsorted-for-newest-first) order and set lastAccrualDate later
  const unsortedVault = {
    ...baseVault,
    lastAccrualDate: '2025-02-20',
    tradeHistory: [
      {
        id: 't-early',
        date: '2025-01-02',
        jDate: '1403/10/13',
        symbol: 'استیل',
        category: 'STOCK' as const,
        side: 'BUY' as const,
        shares: 100_000,
        price: 1_000,
        grossAmount: 100_000_000,
        feeAndSlippage: 370_000,
        netCashDelta: -100_370_000,
        safeSkimApplied: 0,
      },
      {
        id: 't-late',
        date: '2025-02-15',
        jDate: '1403/11/27',
        symbol: 'استیل',
        category: 'STOCK' as const,
        side: 'BUY' as const,
        shares: 100_000,
        price: 1_100,
        grossAmount: 110_000_000,
        feeAndSlippage: 407_000,
        netCashDelta: -110_407_000,
        safeSkimApplied: 0,
      },
    ],
  };

  // Compare against chronological newest-first order: must give IDENTICAL CPI & Gold benchmark returns
  const sortedVault = {
    ...unsortedVault,
    tradeHistory: [...unsortedVault.tradeHistory].reverse(),
  };

  const gipsUnsorted = computeGipsPerformanceSummary(unsortedVault, ctx);
  const gipsSorted = computeGipsPerformanceSummary(sortedVault, ctx);

  assert.equal(gipsUnsorted.cpiInflationPct, gipsSorted.cpiInflationPct);
  assert.equal(gipsUnsorted.goldReturnPct, gipsSorted.goldReturnPct);
  assert.equal(gipsUnsorted.goldAlphaPct, gipsSorted.goldAlphaPct);
});


