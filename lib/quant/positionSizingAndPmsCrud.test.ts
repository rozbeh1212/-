import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMedian20dValueToman,
  computeRealizedDailyVol20,
  computeScientificPositionSizing,
  getCategoryPositionCapPct,
} from './positionSizing';
import {
  createV281InitialVault,
  deletePmsTrade,
  editPmsTrade,
  recordPmsTrade,
  removePmsPositionCompletely,
} from './pmsEngine';
import { SanitizedBar } from './types';

function buildSyntheticBars(opts: {
  count: number;
  basePrice: number;
  dailySwingPct: number;
  dailyValueToman: number;
  spikeDayIdx?: number;
  spikeValueToman?: number;
}): SanitizedBar[] {
  const bars: SanitizedBar[] = [];
  const startMs = Date.parse('2026-09-01T00:00:00Z');
  let px = opts.basePrice;
  for (let i = 0; i < opts.count; i += 1) {
    if (i > 0) {
      const sign = i % 2 === 0 ? 1 : -1;
      px = Math.max(100, Math.round(px * (1 + sign * opts.dailySwingPct)));
    }
    const dayVal =
      opts.spikeDayIdx === i && opts.spikeValueToman !== undefined
        ? opts.spikeValueToman
        : opts.dailyValueToman;
    const vol = Math.max(1, Math.round(dayVal / px));
    const iso = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
    bars.push({
      date: iso,
      jDate: `1405-06-${String((i % 28) + 1).padStart(2, '0')}`,
      jYear: 1405,
      jMonth: 6 + Math.floor(i / 28),
      jDay: (i % 28) + 1,
      open: px,
      high: Math.round(px * 1.01),
      low: Math.round(px * 0.99),
      close: px,
      adjClose: px,
      adjFinal: px,
      volume: vol,
      isLockedQueue: false,
      instBuyVol: Math.round(vol * 0.3),
      instSellVol: Math.round(vol * 0.25),
      retailBuyVol: Math.round(vol * 0.7),
      retailSellVol: Math.round(vol * 0.75),
    });
  }
  return bars;
}

test('1. Median 20D turnover resists Iranian block-trade / code-to-code outlier spikes', () => {
  const barsWithBlockSpike = buildSyntheticBars({
    count: 25,
    basePrice: 10_000,
    dailySwingPct: 0.012,
    dailyValueToman: 12_000_000_000, // 12B normal day
    spikeDayIdx: 22,
    spikeValueToman: 500_000_000_000, // 500B artificial block trade day!
  });

  const median20d = computeMedian20dValueToman(barsWithBlockSpike);
  // Arithmetic mean would be ~36B, whereas Median stays right around 12B!
  assert.ok(
    Math.abs(median20d - 12_000_000_000) < 100_000_000,
    `Median 20D must stay near 12B despite 500B spike, got ${median20d}`
  );
});

test('2. Scientific 4-Filter Sizing scales dynamically with Live Equity compounding & 66M Practice Mode, differentiates categories, and applies bounded Inverse-Vol', () => {
  assert.equal(getCategoryPositionCapPct('SECTOR_ETF'), 0.2);
  assert.equal(getCategoryPositionCapPct('LEVERAGED_ETF'), 0.125);
  assert.equal(getCategoryPositionCapPct('STOCK'), 0.14);
  assert.equal(getCategoryPositionCapPct('COMMODITY_ETF'), 0.12);

  // Liquid market bars with ~2.5% realized daily vol (volMultiplier ≈ 1.0)
  const normalVolBars = buildSyntheticBars({
    count: 25,
    basePrice: 10_000,
    dailySwingPct: 0.0245, // alternating +/-2.45% => ~2.5% daily return std dev
    dailyValueToman: 120_000_000_000, // 120B daily => 40% cap = 48B (well above 13.2B)
  });

  // A) 66B Portfolio -> SECTOR_ETF 20% = 13.2B total (~4.4B/tranche, NOT old 8.33B!)
  const s66B = computeScientificPositionSizing({
    category: 'SECTOR_ETF',
    liveTotalEquityToman: 66_000_000_000,
    maxTranches: 3,
    availableFundingToman: 20_000_000_000,
    bars: normalVolBars,
  });
  assert.equal(s66B.categoryCapToman, 13_200_000_000);
  assert.ok(
    s66B.trancheBudgetToman >= 4_000_000_000 && s66B.trancheBudgetToman <= 4_900_000_000,
    `66B SECTOR_ETF tranche must be ~4.4B (not 8.33B), got ${s66B.trancheBudgetToman}`
  );
  assert.equal(s66B.recommendedExecutionDays, 1);

  // B) Compounding: when live equity doubles to 132B, target scales 2x (up to liquidity wall)
  const s132B = computeScientificPositionSizing({
    category: 'SECTOR_ETF',
    liveTotalEquityToman: 132_000_000_000,
    maxTranches: 3,
    availableFundingToman: 40_000_000_000,
    bars: normalVolBars,
  });
  assert.equal(s132B.categoryCapToman, 26_400_000_000);
  assert.ok(
    Math.abs(s132B.perTrancheTargetToman / s66B.perTrancheTargetToman - 2.0) < 0.01,
    'Doubling live equity must double per-tranche target when liquidity allows'
  );

  // C) 1/1000 Practice Mode (66M Toman): scales cleanly 1000x smaller (~4.4M/tranche)
  const s66M = computeScientificPositionSizing({
    category: 'SECTOR_ETF',
    liveTotalEquityToman: 66_000_000,
    maxTranches: 3,
    availableFundingToman: 20_000_000,
    bars: normalVolBars,
  });
  assert.equal(s66M.categoryCapToman, 13_200_000);
  assert.ok(s66M.trancheBudgetToman >= 4_000_000 && s66M.trancheBudgetToman <= 4_900_000);

  // D) LEVERAGED_ETF on 66B gets strict 12.5% cap (~8.25B total / ~2.75B tranche)
  const lev66B = computeScientificPositionSizing({
    category: 'LEVERAGED_ETF',
    liveTotalEquityToman: 66_000_000_000,
    maxTranches: 3,
    availableFundingToman: 20_000_000_000,
    bars: normalVolBars,
  });
  assert.equal(lev66B.categoryCapToman, 8_250_000_000);
  assert.ok(lev66B.perTrancheTargetToman < s66B.perTrancheTargetToman);

  // E) Bounded Inverse-Volatility Scaling: high volatility clamps at 0.70x, calm clamps at 1.15x
  const highVolBars = buildSyntheticBars({
    count: 25,
    basePrice: 10_000,
    dailySwingPct: 0.04, // ~8% daily swings => vol >> 2.5%
    dailyValueToman: 120_000_000_000,
  });
  const calmVolBars = buildSyntheticBars({
    count: 25,
    basePrice: 10_000,
    dailySwingPct: 0.004, // ~0.8% daily swings => vol << 2.5%
    dailyValueToman: 120_000_000_000,
  });
  const highVolSizing = computeScientificPositionSizing({
    category: 'SECTOR_ETF',
    liveTotalEquityToman: 66_000_000_000,
    maxTranches: 3,
    availableFundingToman: 20_000_000_000,
    bars: highVolBars,
  });
  const calmVolSizing = computeScientificPositionSizing({
    category: 'SECTOR_ETF',
    liveTotalEquityToman: 66_000_000_000,
    maxTranches: 3,
    availableFundingToman: 20_000_000_000,
    bars: calmVolBars,
  });
  assert.equal(highVolSizing.volMultiplier, 0.7);
  assert.equal(highVolSizing.bindingConstraint, 'VOLATILITY_SCALED');
  assert.equal(calmVolSizing.volMultiplier, 1.15);
  assert.ok((computeRealizedDailyVol20(highVolBars) ?? 0) > (computeRealizedDailyVol20(calmVolBars) ?? 0));
});

test('3. Liquidity Wall (40% Median 20D cap) & Multi-Day TWAP (>12% single-day ADV) protect Iranian large orders without zeroing out signals', () => {
  // Quiet symbol: Median 20D turnover = 15B/day
  // 40% total cap = 6B (overrides 20% equity cap of 13.2B -> LIQUIDITY_WALL!)
  // Per tranche (3 tranches) = 2B; 12% single-day safe cap = 1.8B => recommends 2 trading days!
  const quietBars = buildSyntheticBars({
    count: 25,
    basePrice: 10_000,
    dailySwingPct: 0.0125,
    dailyValueToman: 15_000_000_000,
  });

  const sizing = computeScientificPositionSizing({
    category: 'SECTOR_ETF',
    liveTotalEquityToman: 66_000_000_000,
    maxTranches: 3,
    availableFundingToman: 20_000_000_000,
    bars: quietBars,
  });

  assert.equal(sizing.bindingConstraint, 'LIQUIDITY_WALL');
  assert.ok(
    Math.abs(sizing.totalSymbolCapToman - 6_000_000_000) < 50_000_000,
    `Total cap must be bounded by 40% of 15B = 6B, got ${sizing.totalSymbolCapToman}`
  );
  assert.ok(sizing.trancheBudgetToman > 0, 'Must NOT zero out a valid opportunity during quiet markets');
  assert.equal(sizing.recommendedExecutionDays, 2, '2B tranche vs 1.8B single-day cap must recommend 2 days');

  // Ownership / Free-float cap (1.5% of 200B AUM = 3B)
  const ownedCapped = computeScientificPositionSizing({
    category: 'SECTOR_ETF',
    liveTotalEquityToman: 66_000_000_000,
    maxTranches: 3,
    availableFundingToman: 20_000_000_000,
    bars: quietBars,
    freeFloatOrAumToman: 200_000_000_000,
  });
  assert.equal(ownedCapped.bindingConstraint, 'OWNERSHIP_CAP');
  assert.equal(ownedCapped.totalSymbolCapToman, 3_000_000_000);
});

test('4. PMS Atomic Delete Trade (BUY & SELL, GoldPark overflow, Pending T+1 Settlement) restores wallets to exact penny', () => {
  const initial = createV281InitialVault(66_000_000_000, '2026-10-28', 43_480, false);
  const startFreeCash = initial.freeCash; // 20B
  const startGoldPark = initial.goldParkValue ?? 0; // 30B

  // A) Buy 25B worth (drains all 20B freeCash + overflows ~5.06B into goldPark)
  const buy1 = recordPmsTrade(initial, {
    symbol: 'متال',
    side: 'BUY',
    shares: 2_500_000,
    price: 10_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 100,
    allowGoldParkDraw: true,
    goldRefPrice: 43_480,
  });
  assert.equal(buy1.error, undefined);
  assert.equal(buy1.vault.freeCash, 0);
  assert.ok((buy1.vault.goldParkValue ?? 0) < startGoldPark);

  const buyId = buy1.vault.tradeHistory[0].id;
  const delBuy = deletePmsTrade(buy1.vault, buyId);
  assert.equal(delBuy.error, undefined);
  assert.equal(delBuy.vault.positions['متال'], undefined, 'Position must be deleted completely');
  assert.ok(
    Math.abs(delBuy.vault.freeCash - startFreeCash) < 1,
    `freeCash must return exactly to 20B, got ${delBuy.vault.freeCash}`
  );
  assert.ok(
    Math.abs((delBuy.vault.goldParkValue ?? 0) - startGoldPark) < 1,
    `goldParkValue must return exactly to 30B, got ${delBuy.vault.goldParkValue}`
  );
  assert.equal(delBuy.vault.tradeHistory.length, 0);

  // B) Buy + Two-step Pending T+1 Sell -> delete SELL restores shares & deletes pending settlement
  const buySmall = recordPmsTrade(initial, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 500_000,
    price: 10_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 100,
  });
  assert.equal(buySmall.error, undefined);
  const avgCostAfterBuy = buySmall.vault.positions['استیل'].avgCost;

  const sellPending = recordPmsTrade(buySmall.vault, {
    symbol: 'استیل',
    side: 'SELL',
    shares: 500_000,
    price: 12_000,
    date: '2026-10-29',
    jDate: '1405-08-07',
    safeSkimEnabled: true,
    currentBarIdx: 101,
    twoStepSettlement: true,
  });
  assert.equal(sellPending.error, undefined);
  assert.equal(sellPending.vault.positions['استیل'], undefined);
  assert.equal((sellPending.vault.pendingSettlements ?? []).length, 1);

  const sellId = sellPending.vault.tradeHistory[0].id;
  const delSell = deletePmsTrade(sellPending.vault, sellId);
  assert.equal(delSell.error, undefined);
  assert.equal((delSell.vault.pendingSettlements ?? []).length, 0, 'Pending T+1 settlement must be cancelled');
  assert.equal(delSell.vault.positions['استیل'].shares, 500_000);
  assert.ok(Math.abs(delSell.vault.positions['استیل'].avgCost - avgCostAfterBuy) < 1e-4);
  assert.equal(delSell.vault.cooldownUntilIdx['استیل'], undefined, 'Cooldown cleared on reversed SELL');

  // C) Instant (non-pending) profitable SELL -> delete SELL reverses both freeCash and safeSkimVault
  const skimBefore = buySmall.vault.safeSkimVault;
  const freeBeforeSell = buySmall.vault.freeCash;
  const sellInstant = recordPmsTrade(buySmall.vault, {
    symbol: 'استیل',
    side: 'SELL',
    shares: 500_000,
    price: 13_000,
    date: '2026-10-29',
    jDate: '1405-08-07',
    safeSkimEnabled: true,
    currentBarIdx: 101,
    twoStepSettlement: false,
  });
  assert.equal(sellInstant.error, undefined);
  assert.ok(sellInstant.vault.safeSkimVault > skimBefore);
  const delInstantSell = deletePmsTrade(sellInstant.vault, sellInstant.vault.tradeHistory[0].id);
  assert.equal(delInstantSell.error, undefined);
  assert.ok(Math.abs(delInstantSell.vault.safeSkimVault - skimBefore) < 1);
  assert.ok(Math.abs(delInstantSell.vault.freeCash - freeBeforeSell) < 1);
  assert.equal(delInstantSell.vault.positions['استیل'].shares, 500_000);
});

test('5. PMS Atomic Edit Trade updates shares/price accurately and rolls back cleanly on invalid over-budget edit', () => {
  const initial = createV281InitialVault(66_000_000_000, '2026-10-28', 43_480, false);
  const buy1 = recordPmsTrade(initial, {
    symbol: 'متال',
    side: 'BUY',
    shares: 200_000,
    price: 10_000, // 2B
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 100,
  });
  assert.equal(buy1.error, undefined);
  const tradeId = buy1.vault.tradeHistory[0].id;

  // Edit shares 200k -> 350k and price 10,000 -> 10,500
  const edited = editPmsTrade(buy1.vault, tradeId, {
    shares: 350_000,
    price: 10_500,
    safeSkimEnabled: true,
    currentBarIdx: 100,
  });
  assert.equal(edited.error, undefined);
  assert.equal(edited.vault.positions['متال'].shares, 350_000);
  const expectedGross = 350_000 * 10_500;
  const expectedFee = expectedGross * 0.00232;
  assert.ok(Math.abs(edited.vault.freeCash - (20_000_000_000 - expectedGross - expectedFee)) < 5);

  // Over-budget edit (10,000,000 shares @ 10,500 = 105B >> 20B freeCash) must FAIL and keep vault untouched!
  const beforeBad = JSON.stringify(edited.vault);
  const badEdit = editPmsTrade(edited.vault, edited.vault.tradeHistory[0].id, {
    shares: 10_000_000,
    price: 10_500,
    safeSkimEnabled: true,
    currentBarIdx: 100,
  });
  assert.ok(badEdit.error, 'Over-budget edit must return error');
  assert.equal(JSON.stringify(badEdit.vault), beforeBad, 'Failed edit must roll back cleanly without mutating vault');
});

test('6. removePmsPositionCompletely erases multi-tranche accidental position and refunds exact capital + fees', () => {
  let vault = createV281InitialVault(66_000_000_000, '2026-10-28', 43_480, false);
  const startFree = vault.freeCash; // 20B

  // Two accidental BUY tranches on پترو
  const b1 = recordPmsTrade(vault, {
    symbol: 'پترو',
    side: 'BUY',
    shares: 300_000,
    price: 10_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 100,
  });
  assert.equal(b1.error, undefined);
  vault = b1.vault;

  const b2 = recordPmsTrade(vault, {
    symbol: 'پترو',
    side: 'BUY',
    shares: 200_000,
    price: 11_000,
    date: '2026-10-29',
    jDate: '1405-08-07',
    safeSkimEnabled: true,
    currentBarIdx: 101,
  });
  assert.equal(b2.error, undefined);
  vault = b2.vault;
  assert.equal(vault.positions['پترو'].shares, 500_000);
  assert.equal(vault.positions['پترو'].tranchesBought, 2);

  // Also ensure another symbol's position stays completely untouched!
  const other = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 100_000,
    price: 10_000,
    date: '2026-10-29',
    jDate: '1405-08-07',
    safeSkimEnabled: true,
    currentBarIdx: 101,
  });
  assert.equal(other.error, undefined);
  vault = other.vault;
  const freeAfterOtherOnly = startFree - 100_000 * 10_000 * (1 + 0.00232);

  // Completely erase پترو
  const removed = removePmsPositionCompletely(vault, 'پترو');
  assert.equal(removed.error, undefined);
  assert.equal(removed.vault.positions['پترو'], undefined, 'پترو must be erased completely');
  assert.equal(removed.vault.positions['استیل'].shares, 100_000, 'Other positions must stay untouched');
  assert.equal(removed.removedTradesCount, 2);
  assert.ok(
    Math.abs(removed.vault.freeCash - freeAfterOtherOnly) < 2,
    `freeCash after removing پترو must match exact start minus استیل, got ${removed.vault.freeCash} vs ${freeAfterOtherOnly}`
  );
  assert.ok(removed.refundedToman > 5_200_000_000);
});
