import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateOrderCostBreakdown,
  suggestSlippagePct,
} from './orderCostCalculator';
import { prepareMarketContext } from './backtestEngine';
import { buildLiveCommandSnapshot } from './liveSignalEngine';
import { createV281InitialVault, recordPmsTrade } from './pmsEngine';
import { RealUploadedSymbolEntry, SanitizedBar } from './types';

test('1. BUY All-In Cost Receipt accurately computes 1404/1405 fee, slippage, error buffer, and break-even price', () => {
  const res = calculateOrderCostBreakdown({
    side: 'BUY',
    category: 'SECTOR_ETF',
    shares: 500_000,
    priceToman: 10_000,
    slippagePct: 0.35,
    errorBufferPct: 0.5,
  });

  assert.equal(res.grossToman, 5_000_000_000);
  assert.equal(res.commissionRatePct, 0.232);
  assert.equal(res.commissionToman, 11_600_000);
  assert.equal(res.slippageToman, 17_500_000);
  assert.equal(res.errorBufferToman, 25_000_000);
  assert.equal(res.baseWithFeeToman, 5_011_600_000);
  assert.equal(res.expectedNetToman, 5_029_100_000);
  assert.equal(res.worstCaseNetToman, 5_054_100_000);
  assert.ok(res.effectivePricePerShareToman > 10_050);
  assert.ok(res.worstCaseNetWordsFa.includes('میلیارد'));
});

test('2. SELL Net Receipt subtracts 0.88% stock fee+tax, slippage, and pessimistic buffer cleanly', () => {
  const res = calculateOrderCostBreakdown({
    side: 'SELL',
    category: 'STOCK',
    shares: 500_000,
    priceToman: 2_700,
    slippagePct: 0.3,
    errorBufferPct: 0.5,
  });

  assert.equal(res.grossToman, 1_350_000_000);
  assert.equal(res.commissionRatePct, 0.88);
  assert.equal(res.commissionToman, 11_880_000);
  assert.equal(res.slippageToman, 4_050_000);
  assert.equal(res.errorBufferToman, 6_750_000);
  assert.equal(res.expectedNetToman, 1_334_070_000);
  assert.equal(res.worstCaseNetToman, 1_327_320_000);
  assert.ok(res.effectivePricePerShareToman < 2_700);
});

test('3. suggestSlippagePct scales smoothly with ADV participation and orderbook spread', () => {
  const smallGold = suggestSlippagePct({
    category: 'GOLD_BENCHMARK',
    remainingAdvPct: 0.2,
    remainingValueToman: 500_000_000,
  });
  const heavySector = suggestSlippagePct({
    category: 'SECTOR_ETF',
    remainingAdvPct: 9.0,
    orderbookSpreadPct: 1.2,
    remainingValueToman: 12_000_000_000,
  });
  assert.equal(smallGold, 0.15);
  assert.ok(heavySector >= 0.78);
});

test('4. liveSignalEngine emits strategic Tranche 2 BUY signal & complete tranchePlan + costReceipt when Tranche 1 is already held', () => {
  // Build deterministic 60-day bars where Gold rose strongly earlier and Sector ETF ('استیل') is cheap vs Gold (<20% pct) and above VWMA20
  const goldBars: SanitizedBar[] = [];
  const steelBars: SanitizedBar[] = [];
  const baseDate = Date.parse('2026-08-01T00:00:00Z');
  for (let i = 0; i < 60; i += 1) {
    const iso = new Date(baseDate + i * 86_400_000).toISOString().slice(0, 10);
    // Gold goes from 40,000 up to 70,000
    const gPrice = 40_000 + i * 500;
    // Steel starts high vs gold (20,000) then lags (10,000) and bounces slightly above VWMA20 on last days
    const sPrice = i < 40 ? 20_000 - i * 250 : 10_000 + (i - 40) * 35;
    goldBars.push({
      date: iso,
      jDate: `1405-05-${String((i % 28) + 1).padStart(2, '0')}`,
      jYear: 1405,
      jMonth: 5 + Math.floor(i / 28),
      jDay: (i % 28) + 1,
      open: gPrice,
      high: gPrice * 1.01,
      low: gPrice * 0.99,
      close: gPrice,
      adjClose: gPrice,
      adjFinal: gPrice,
      volume: 10_000_000,
      isLockedQueue: false,
      instBuyVol: 1_000_000,
      instSellVol: 1_000_000,
      retailBuyVol: 9_000_000,
      retailSellVol: 9_000_000,
    });
    steelBars.push({
      date: iso,
      jDate: `1405-05-${String((i % 28) + 1).padStart(2, '0')}`,
      jYear: 1405,
      jMonth: 5 + Math.floor(i / 28),
      jDay: (i % 28) + 1,
      open: sPrice,
      high: sPrice * 1.01,
      low: sPrice * 0.99,
      close: sPrice,
      adjClose: sPrice,
      adjFinal: sPrice,
      volume: 15_000_000,
      isLockedQueue: false,
      instBuyVol: 5_000_000,
      instSellVol: 2_000_000,
      retailBuyVol: 10_000_000,
      retailSellVol: 13_000_000,
    });
  }

  const entries: Record<string, RealUploadedSymbolEntry> = {
    عیار: { bars: goldBars, priceFileName: 'عیار.csv' },
    استیل: { bars: steelBars, priceFileName: 'استیل.csv' },
  };
  const ctx = prepareMarketContext(entries);
  const initialVault = createV281InitialVault(66_000_000_000, goldBars[0].date, 65_000, false);

  // Record Tranche 1 BUY of 'استیل' 10 bars ago (barIdx = 49, current lastIdx = 59)
  const afterT1 = recordPmsTrade(initialVault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 300_000,
    price: 10_300,
    date: steelBars[49].date,
    jDate: steelBars[49].jDate,
    safeSkimEnabled: true,
    currentBarIdx: 49,
  });
  assert.equal(afterT1.error, undefined);

  const snap = buildLiveCommandSnapshot(ctx, afterT1.vault, 'v31_core');
  const steelSig = snap.signals.find((s) => s.symbol === 'استیل');
  assert.ok(steelSig, 'استیل signal must exist');
  assert.equal(steelSig.completedTranches, 1);
  assert.equal(steelSig.maxTranches, 3);
  assert.ok(steelSig.tranchePlan && steelSig.tranchePlan.length === 5); // 3 Entry + 2 Exit
  assert.equal(steelSig.tranchePlan[0].status, 'DONE');
  assert.ok(steelSig.costReceipt && steelSig.costReceipt.commissionRatePct === 0.232);
  assert.ok(steelSig.costReceipt.worstCaseNetToman >= steelSig.costReceipt.expectedNetToman);
});
