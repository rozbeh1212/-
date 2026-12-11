import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateExecutionPlan,
  parsePastedOrderbookText,
  roundToTsetmcTickRial,
} from './executionTimingAdvisor';

test('1. Parses 6-column Persian TSETMC orderbook, 4-column RTL-reversed broker paste, Toman auto-scale, and locked sell queue', () => {
  // Standard 6-column Persian TSETMC paste (Count, Vol, BidPrice, AskPrice, Vol, Count)
  const tsetmcPaste = `
    تعداد حجم قیمت قیمت حجم تعداد
    ۱۲  ۱۵۰,۰۰۰  ۶۵۵,۰۰۰  ۶۵۶,۰۰۰  ۱۲۰,۰۰۰  ۹
    ۸   ۲۰۰,۰۰۰  ۶۵۴,۵۰۰  ۶۵۶,۵۰۰  ۱۸۰,۰۰۰  ۱۱
    ۵   ۲۵۰,۰۰۰  ۶۵۴,۰۰۰  ۶۵۷,۰۰۰  ۱۰۰,۰۰۰  ۶
  `;
  const parsed = parsePastedOrderbookText(tsetmcPaste, 655_500);
  assert.ok(parsed);
  assert.equal(parsed.levels.length, 3);
  assert.equal(parsed.bestBidRial, 655_000);
  assert.equal(parsed.bestAskRial, 656_000);
  assert.equal(parsed.totalBidVolume, 600_000);
  assert.equal(parsed.totalAskVolume, 400_000);
  assert.equal(parsed.unitAutoConvertedFromToman, false);
  assert.ok(Math.abs(parsed.spreadPct - (1000 / 655000) * 100) < 0.001);
  assert.ok(Math.abs(parsed.imbalanceRatio - 1.5) < 1e-6);
  assert.equal(parsed.isLockedBuyQueue, false);
  assert.equal(parsed.isLockedSellQueue, false);

  // 4-column paste in Tomans & reversed (Ask left, Bid right) -> auto-fixes side & converts to Rial
  const reversedTomanPaste = `
    50000 65600 65500 80000
    40000 65700 65400 90000
  `;
  const parsedRev = parsePastedOrderbookText(reversedTomanPaste, 655_500);
  assert.ok(parsedRev);
  assert.equal(parsedRev.unitAutoConvertedFromToman, true);
  assert.equal(parsedRev.bestBidRial, 655_000);
  assert.equal(parsedRev.bestAskRial, 656_000);
  assert.equal(parsedRev.totalBidVolume, 170_000);
  assert.equal(parsedRev.totalAskVolume, 90_000);

  // Locked Sell Queue (Bid volume = 0)
  const lockedSellPaste = `0 0 0 620000 4500000 320`;
  const parsedLock = parsePastedOrderbookText(lockedSellPaste, 620_000);
  assert.ok(parsedLock);
  assert.equal(parsedLock.isLockedSellQueue, true);
  assert.equal(parsedLock.isLockedBuyQueue, false);
  assert.equal(roundToTsetmcTickRial(655_543), 655_540);
});

test('2. Automatically classifies Nitpick Necessity (Simple One-Shot vs Strict Institutional & Multi-Day ADV Cap) and recalculates after partial fills', () => {
  // Small order (1,000 shares on 40M ADV20 -> 0.0025% ADV, ~65M Toman) -> SIMPLE_ONE_SHOT
  const smallPlan = evaluateExecutionPlan({
    symbol: 'عیار',
    side: 'SELL',
    totalTargetShares: 1_000,
    alreadyExecutedShares: 0,
    category: 'GOLD_BENCHMARK',
    liveSnapshot: {
      lastPriceRial: 655_000,
      yesterdayPriceRial: 650_000,
      adv20Shares: 40_000_000,
      adv20ValueToman: 2_600_000_000_000,
      navRial: 654_000,
    },
    overrideTehranTime: '14:15',
    overrideWeekday: 'Mon',
  });

  assert.equal(smallPlan.rigourLevel, 'SIMPLE_ONE_SHOT');
  assert.equal(smallPlan.actionVerdict, 'EXECUTE_NOW');
  assert.equal(smallPlan.slices.length, 1);
  assert.equal(smallPlan.slices[0].shares, 1_000);

  // Heavy institutional order (8,000,000 shares on 20M ADV20 -> 40% ADV > 15% daily cap!)
  const heavyPlan = evaluateExecutionPlan({
    symbol: 'متال',
    side: 'SELL',
    totalTargetShares: 8_000_000,
    alreadyExecutedShares: 0,
    category: 'SECTOR_ETF',
    liveSnapshot: {
      lastPriceRial: 25_000,
      yesterdayPriceRial: 24_800,
      adv20Shares: 20_000_000,
      navRial: 24_900,
    },
    overrideTehranTime: '11:00',
    overrideWeekday: 'Mon',
  });

  assert.equal(heavyPlan.rigourLevel, 'STRICT_INSTITUTIONAL');
  assert.equal(heavyPlan.actionVerdict, 'EXECUTE_SLICED_NOW');
  assert.equal(heavyPlan.recommendedDays, 3); // ceil(40 / 15) = 3 days
  assert.equal(heavyPlan.todayTargetShares, 3_000_000); // 15% of 20M
  assert.equal(heavyPlan.carryoverShares, 5_000_000);
  const sumToday = heavyPlan.slices.reduce((acc, s) => acc + s.shares, 0);
  assert.equal(sumToday, 3_000_000, 'Slices must sum exactly to today target shares');

  // After executing 7,950,000 shares -> only 50,000 left (0.25% ADV, 125M Toman) -> auto-downgrades to SIMPLE_ONE_SHOT!
  const tailPlan = evaluateExecutionPlan({
    symbol: 'متال',
    side: 'SELL',
    totalTargetShares: 8_000_000,
    alreadyExecutedShares: 7_950_000,
    category: 'SECTOR_ETF',
    liveSnapshot: {
      lastPriceRial: 25_000,
      yesterdayPriceRial: 24_800,
      adv20Shares: 20_000_000,
      navRial: 24_900,
    },
    overrideTehranTime: '11:15',
    overrideWeekday: 'Mon',
  });
  assert.equal(tailPlan.remainingShares, 50_000);
  assert.equal(tailPlan.rigourLevel, 'SIMPLE_ONE_SHOT');
  assert.equal(tailPlan.slices.length, 1);

  // At 100% executed -> COMPLETED
  const donePlan = evaluateExecutionPlan({
    symbol: 'متال',
    side: 'SELL',
    totalTargetShares: 8_000_000,
    alreadyExecutedShares: 8_000_000,
    category: 'SECTOR_ETF',
    liveSnapshot: { lastPriceRial: 25_000, adv20Shares: 20_000_000 },
    overrideTehranTime: '11:30',
    overrideWeekday: 'Mon',
  });
  assert.equal(donePlan.actionVerdict, 'COMPLETED');
  assert.equal(donePlan.rigourLevel, 'NONE_COMPLETED');
  assert.equal(donePlan.slices.length, 0);
});

test('3. Enforces Tehran session traps, Magnet Effect emergency override, NAV Bubble asymmetry, and Wednesday warnings', () => {
  // 09:10 Saturday on normal ETF -> WAIT_FOR_WINDOW (avoid noisy open)
  const earlyWait = evaluateExecutionPlan({
    symbol: 'استیل',
    side: 'SELL',
    totalTargetShares: 100_000,
    alreadyExecutedShares: 0,
    category: 'SECTOR_ETF',
    liveSnapshot: {
      lastPriceRial: 21_500,
      yesterdayPriceRial: 21_400,
      dayLowRial: 21_200,
      adv20Shares: 25_000_000,
      navRial: 21_450,
    },
    overrideTehranTime: '09:10',
    overrideWeekday: 'Sat',
  });
  assert.equal(earlyWait.actionVerdict, 'WAIT_FOR_WINDOW');

  // Same 09:10 SELL but price collapsed near lower limit (-4.8% & locked sell queue) -> EMERGENCY_EXIT overrides wait!
  const emergencySell = evaluateExecutionPlan({
    symbol: 'استیل',
    side: 'SELL',
    totalTargetShares: 100_000,
    alreadyExecutedShares: 0,
    category: 'SECTOR_ETF',
    liveSnapshot: {
      lastPriceRial: 20_350,
      yesterdayPriceRial: 21_400,
      dayLowRial: 20_350,
      adv20Shares: 25_000_000,
    },
    pastedOrderbookText: '0 0 0 20350 9000000 180',
    overrideTehranTime: '09:10',
    overrideWeekday: 'Sat',
  });
  assert.equal(emergencySell.magnetRiskDetected, true);
  assert.equal(emergencySell.actionVerdict, 'EMERGENCY_EXIT');
  assert.equal(emergencySell.orderbookBlindSpotNote, null);

  // Positive NAV Bubble (+2.5%) on SELL -> OPPORTUNITY_NOW; on BUY -> WAIT_FOR_WINDOW!
  const sellBubble = evaluateExecutionPlan({
    symbol: 'عیار',
    side: 'SELL',
    totalTargetShares: 5_000,
    alreadyExecutedShares: 0,
    category: 'GOLD_BENCHMARK',
    liveSnapshot: {
      lastPriceRial: 666_250,
      yesterdayPriceRial: 655_000,
      navRial: 650_000, // +2.5% bubble
      adv20Shares: 40_000_000,
    },
    overrideTehranTime: '12:40',
    overrideWeekday: 'Sun',
  });
  assert.equal(sellBubble.actionVerdict, 'OPPORTUNITY_NOW');

  const buyBubble = evaluateExecutionPlan({
    symbol: 'عیار',
    side: 'BUY',
    totalTargetShares: 5_000,
    alreadyExecutedShares: 0,
    category: 'GOLD_BENCHMARK',
    liveSnapshot: {
      lastPriceRial: 666_250,
      yesterdayPriceRial: 655_000,
      navRial: 650_000, // +2.5% > 1.5% threshold
      adv20Shares: 40_000_000,
    },
    overrideTehranTime: '14:00',
    overrideWeekday: 'Sun',
  });
  assert.equal(buyBubble.actionVerdict, 'WAIT_FOR_WINDOW');

  // Wednesday BANK_WITHDRAWAL triggers T+1/T+2 holiday warning
  const wedBank = evaluateExecutionPlan({
    symbol: 'فملی',
    side: 'SELL',
    totalTargetShares: 50_000,
    alreadyExecutedShares: 0,
    category: 'STOCK',
    capitalDestination: 'BANK_WITHDRAWAL',
    liveSnapshot: {
      lastPriceRial: 8_500,
      yesterdayPriceRial: 8_400,
      adv20Shares: 120_000_000,
    },
    overrideTehranTime: '11:10',
    overrideWeekday: 'Wed',
  });
  assert.ok(
    wedBank.warnings.some((w) => w.includes('تسویه بانکی')),
    'Wednesday bank withdrawal must warn about T+2 settlement lock'
  );
});

test('Bug #11 Fix: practiceMode scales order value thresholds and formats Million Toman cleanly', () => {
  // 4,000 shares @ 1,000 Toman = 4M Toman in practiceMode (66M vault) -> LIGHT_SLICING formatted in میلیون تومان
  const practicePlan = evaluateExecutionPlan({
    symbol: 'فملی',
    side: 'BUY',
    totalTargetShares: 4_000,
    alreadyExecutedShares: 0,
    category: 'STOCK',
    referencePriceRial: 10_000, // 1,000 Toman
    practiceMode: true,
    liveSnapshot: {
      lastPriceRial: 10_000,
      yesterdayPriceRial: 10_000,
      adv20Shares: 500_000,
    },
    overrideTehranTime: '11:00',
    overrideWeekday: 'Sun',
  });
  assert.equal(practicePlan.rigourLevel, 'LIGHT_SLICING');
  assert.ok(
    practicePlan.rigourExplanationFa.includes('میلیون تومان') &&
      !practicePlan.rigourExplanationFa.includes('میلیارد تومان'),
    `practiceMode must display میلیون تومان, got: ${practicePlan.rigourExplanationFa}`
  );
});

