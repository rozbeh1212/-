import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyTradeToSymbolTrancheState,
  formatPriorityLabelFa,
  resolveSignalTrancheView,
  UnifiedPaperSignal,
} from './paperSignalTrancheEngine';
import {
  createPaperAccount,
  normalizePaperAccountState,
  resetPaperSymbolTrancheCycle,
  submitPaperOrder,
} from './paperTradingEngine';

function makeBuySignal(symbol = 'عیار', rank = 1): UnifiedPaperSignal {
  return {
    id: `live-p${rank}-core-${symbol}-BUY`,
    rowKey: `core-${symbol}`,
    layer: 'CORE_V32',
    moduleId: symbol,
    moduleNameFa: `طلا (${symbol})`,
    layerLabelFa: 'هسته V32.0',
    symbol,
    isOn: true,
    actionable: true,
    action: 'BUY',
    heldShares: 0,
    score: 92,
    recommendedToman: 15_000_000,
    recommendedShares: 3_000,
    portfolioPct: 22,
    priorityRank: rank,
    priorityLabelFa: formatPriorityLabelFa(rank),
    priceToman: 5_000,
    trancheSplitsPct: [33, 33, 34],
    trancheAmountsToman: [5_000_000, 5_000_000, 5_000_000],
    trancheShares: [1_000, 1_000, 1_000],
    commandFa: `خرید پله‌ای ${symbol}`,
    rationaleFa: 'سیگنال زنده اولویت اول',
    metricValueText: 'T=32 · BPR 1.8',
    fundingRuleFa: 'ورود ۳ پله‌ای',
    confirmedByModulesFa: [],
    resolutionStatus: 'WINNER',
    isLiveQuotePrice: true,
  };
}

test('1. Priority labels format cleanly in Persian for 1st, 2nd, 3rd, and Nth priority', () => {
  assert.equal(formatPriorityLabelFa(1), 'اولویت اول');
  assert.equal(formatPriorityLabelFa(2), 'اولویت دوم');
  assert.equal(formatPriorityLabelFa(3), 'اولویت سوم');
  assert.equal(formatPriorityLabelFa(4), 'اولویت 4');
});

test('2. Tranche 1 -> 2 -> 3 progression hides bought buttons and locks at completion', () => {
  const signal = makeBuySignal('عیار', 1);
  let acc = createPaperAccount({
    nameFa: 'تست پله‌بندی',
    initialCapitalToman: 50_000_000,
    startDate: '2026-05-01',
    startJDate: '1405/02/11',
  });

  // Initial state: Tranche 1 ready
  const view0 = resolveSignalTrancheView({
    signal,
    trancheState: acc.signalTrancheStates?.['عیار'],
    paperHeldShares: 0,
    paperLotsCount: 0,
    currentIsoDate: '2026-05-01',
    spendableCashToman: acc.freeCashToman,
  });
  assert.equal(view0.cycleStatus, 'READY_T1');
  assert.equal(view0.nextTrancheNumber, 1);
  assert.equal(view0.canExecuteNow, true);

  // Execute Tranche 1
  const r1 = submitPaperOrder(acc, {
    symbol: 'عیار',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 1_000,
    limitPriceToman: 5_000,
    date: '2026-05-01',
    jDate: '1405/02/11',
    signalId: signal.id,
    trancheNumber: 1,
  });
  assert.equal(r1.error, undefined);
  acc = r1.account;

  const view1 = resolveSignalTrancheView({
    signal,
    trancheState: acc.signalTrancheStates?.['عیار'],
    paperHeldShares: acc.positions['عیار']?.shares ?? 0,
    paperLotsCount: acc.positions['عیار']?.lots?.length ?? 0,
    currentIsoDate: '2026-05-01',
    spendableCashToman: acc.freeCashToman,
  });
  assert.equal(view1.tranchesCompleted, 1);
  assert.equal(view1.cycleStatus, 'READY_T2');
  assert.equal(view1.nextTrancheNumber, 2); // Tranche 1 button is gone; only Tranche 2 can be bought!
  assert.equal(view1.isAlreadyExecuted, true);

  // Execute Tranche 2
  const r2 = submitPaperOrder(acc, {
    symbol: 'عیار',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 1_000,
    limitPriceToman: 5_100,
    date: '2026-05-02',
    jDate: '1405/02/12',
    signalId: signal.id,
    trancheNumber: 2,
  });
  assert.equal(r2.error, undefined);
  acc = r2.account;

  const view2 = resolveSignalTrancheView({
    signal,
    trancheState: acc.signalTrancheStates?.['عیار'],
    paperHeldShares: acc.positions['عیار']?.shares ?? 0,
    paperLotsCount: acc.positions['عیار']?.lots?.length ?? 0,
    currentIsoDate: '2026-05-02',
    spendableCashToman: acc.freeCashToman,
  });
  assert.equal(view2.tranchesCompleted, 2);
  assert.equal(view2.cycleStatus, 'READY_T3');
  assert.equal(view2.nextTrancheNumber, 3);

  // Execute Tranche 3
  const r3 = submitPaperOrder(acc, {
    symbol: 'عیار',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 1_000,
    limitPriceToman: 5_200,
    date: '2026-05-03',
    jDate: '1405/02/13',
    signalId: signal.id,
    trancheNumber: 3,
  });
  assert.equal(r3.error, undefined);
  acc = r3.account;

  const view3 = resolveSignalTrancheView({
    signal,
    trancheState: acc.signalTrancheStates?.['عیار'],
    paperHeldShares: acc.positions['عیار']?.shares ?? 0,
    paperLotsCount: acc.positions['عیار']?.lots?.length ?? 0,
    currentIsoDate: '2026-05-03',
    spendableCashToman: acc.freeCashToman,
  });
  assert.equal(view3.tranchesCompleted, 3);
  assert.equal(view3.cycleStatus, 'ALL_3_COMPLETED');
  assert.equal(view3.nextTrancheNumber, null);
  assert.equal(view3.canExecuteNow, false); // Buy button completely removed!
});

test('3. Partial sell (e.g. selling Tranche 2) locks re-buying until explicit reset; full exit resets to Tranche 1 with cooldown', () => {
  const signal = makeBuySignal('فولاد', 2);
  let acc = createPaperAccount({
    nameFa: 'تست فروش پله‌ای',
    initialCapitalToman: 50_000_000,
    startDate: '2026-05-01',
    startJDate: '1405/02/11',
  });

  // Buy T1 and T2 (2,000 shares total)
  acc = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 1_000,
    limitPriceToman: 5_000,
    date: '2026-05-01',
    jDate: '1405/02/11',
    trancheNumber: 1,
  }).account;
  acc = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'BUY',
    orderType: 'MARKET_INSTANT',
    shares: 1_000,
    limitPriceToman: 5_000,
    date: '2026-05-02',
    jDate: '1405/02/12',
    trancheNumber: 2,
  }).account;

  // Partial sell: sell Tranche 2 (1,000 shares, leaving 1,000 shares held)
  const partialSell = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'SELL',
    orderType: 'MARKET_INSTANT',
    shares: 1_000,
    limitPriceToman: 5_300,
    date: '2026-05-04',
    jDate: '1405/02/14',
  });
  assert.equal(partialSell.error, undefined);
  acc = normalizePaperAccountState(partialSell.account);

  const lockedView = resolveSignalTrancheView({
    signal,
    trancheState: acc.signalTrancheStates?.['فولاد'],
    paperHeldShares: acc.positions['فولاد']?.shares ?? 0,
    paperLotsCount: acc.positions['فولاد']?.lots?.length ?? 0,
    currentIsoDate: '2026-05-04',
    spendableCashToman: acc.freeCashToman,
  });
  assert.equal(lockedView.cycleStatus, 'POST_PARTIAL_SELL_LOCKED');
  assert.equal(lockedView.canExecuteNow, false);
  assert.equal(lockedView.canManualReset, true);

  // Full exit: sell remaining 1,000 shares -> resets ladder to 0 + enters cooldown
  const fullExit = submitPaperOrder(acc, {
    symbol: 'فولاد',
    side: 'SELL',
    orderType: 'MARKET_INSTANT',
    shares: 1_000,
    limitPriceToman: 5_400,
    date: '2026-05-05',
    jDate: '1405/02/15',
  });
  assert.equal(fullExit.error, undefined);
  acc = fullExit.account;

  const coolingView = resolveSignalTrancheView({
    signal,
    trancheState: acc.signalTrancheStates?.['فولاد'],
    paperHeldShares: 0,
    paperLotsCount: 0,
    currentIsoDate: '2026-05-10',
    spendableCashToman: acc.freeCashToman,
  });
  assert.equal(coolingView.cycleStatus, 'POST_FULL_EXIT_COOLDOWN');
  assert.equal(coolingView.tranchesCompleted, 0);
  assert.equal(coolingView.canExecuteNow, false);
  assert.equal(coolingView.canManualReset, true);

  // After 21 calendar days cooldown passes -> automatically re-opens Tranche 1!
  const afterCooldownView = resolveSignalTrancheView({
    signal,
    trancheState: acc.signalTrancheStates?.['فولاد'],
    paperHeldShares: 0,
    paperLotsCount: 0,
    currentIsoDate: '2026-05-27',
    spendableCashToman: acc.freeCashToman,
  });
  assert.equal(afterCooldownView.cycleStatus, 'READY_T1');
  assert.equal(afterCooldownView.nextTrancheNumber, 1);
  assert.equal(afterCooldownView.canExecuteNow, true);

  // Manual reset during cooldown immediately re-opens Tranche 1
  const resetAcc = resetPaperSymbolTrancheCycle(acc, 'فولاد');
  const afterManualReset = resolveSignalTrancheView({
    signal,
    trancheState: resetAcc.signalTrancheStates?.['فولاد'],
    paperHeldShares: 0,
    paperLotsCount: 0,
    currentIsoDate: '2026-05-10',
    spendableCashToman: resetAcc.freeCashToman,
  });
  assert.equal(afterManualReset.cycleStatus, 'READY_T1');
  assert.equal(afterManualReset.nextTrancheNumber, 1);
  assert.equal(afterManualReset.canExecuteNow, true);
});

test('4. SELL signal disappears after execution to prevent duplicate sell clicks', () => {
  const sellSignal: UnifiedPaperSignal = {
    ...makeBuySignal('شپنا', 1),
    id: 'live-p1-core-شپنا-SELL',
    action: 'SELL',
    heldShares: 1_000,
    recommendedShares: 1_000,
  };

  const stateAfterSell = applyTradeToSymbolTrancheState(undefined, {
    symbol: 'شپنا',
    side: 'SELL',
    shares: 500,
    executionPriceToman: 3_000,
    remainingSharesAfterTrade: 500,
    date: '2026-05-05',
    jDate: '1405/02/15',
    signalId: sellSignal.id,
  });

  const view = resolveSignalTrancheView({
    signal: sellSignal,
    trancheState: stateAfterSell,
    paperHeldShares: 500,
    paperLotsCount: 1,
    currentIsoDate: '2026-05-05',
    spendableCashToman: 10_000_000,
  });
  assert.equal(view.canExecuteNow, false);
  assert.equal(view.isAlreadyExecuted, true);
});
