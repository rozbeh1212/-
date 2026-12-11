import test from 'node:test';
import assert from 'node:assert/strict';
import { createV281InitialVault, recordPmsTrade } from './pmsEngine';
import {
  buildNominalVsLiveValuation,
  buildPmsTransactionReconciliation,
  evaluateGoldEtfSpreadAnomalies,
} from './pmsReconciliation';
import type { TsetmcTickerQuote } from './tsetmcService';

function makeLiveQuote(
  symbol: string,
  lastPriceToman: number,
  opts?: { navToman?: number; navBubblePct?: number; changePct?: number; category?: TsetmcTickerQuote['category'] }
): TsetmcTickerQuote {
  return {
    symbol,
    nameFa: symbol,
    category: opts?.category ?? 'GOLD_BENCHMARK',
    lastPriceRial: lastPriceToman * 10,
    finalPriceRial: lastPriceToman * 10,
    yesterdayPriceRial: Math.round((lastPriceToman * 10) / (1 + (opts?.changePct ?? 0) / 100)),
    lastPriceToman,
    finalPriceToman: lastPriceToman,
    changePct: opts?.changePct ?? 0,
    volume: 1_500_000,
    valueRial: lastPriceToman * 10 * 1_500_000,
    hEvenStr: '12:15:00',
    dEvenStr: '20261208',
    navRial: opts?.navToman ? opts.navToman * 10 : undefined,
    navBubblePct: opts?.navBubblePct,
    source: 'TSETMC_LIVE',
    fetchedAt: '2026-12-08T08:45:00Z',
  };
}

test('untouched 66B V28.1 vault reconciles 40B gold + 20B free cash + 6B skim with valid acyclic Sankey DAG', () => {
  const vault = createV281InitialVault(66_000_000_000, '2026-10-28', 20_000, false);
  const report = buildPmsTransactionReconciliation(vault);

  assert.equal(report.initialCapitalToman, 66_000_000_000);
  assert.equal(report.currentFreeCashToman, 20_000_000_000);
  assert.equal(report.goldNominalBasisToman, 40_000_000_000);
  assert.equal(report.safeSkimVaultToman, 6_000_000_000);
  assert.equal(report.cashGapFromInitialToman, 46_000_000_000);
  assert.ok(Math.abs(report.residualAdjustmentToman) < 1);

  // Sankey invariants: acyclic, all links strictly positive, valid node indices
  assert.ok(report.sankeyData.nodes.length >= 4);
  assert.ok(report.sankeyData.links.length >= 3);
  for (const link of report.sankeyData.links) {
    assert.ok(link.value > 0, `Link value must be positive, got ${link.value}`);
    assert.ok(link.source >= 0 && link.source < report.sankeyData.nodes.length);
    assert.ok(link.target >= 0 && link.target < report.sankeyData.nodes.length);
    assert.ok(
      report.sankeyData.nodes[link.source].column <
        report.sankeyData.nodes[link.target].column,
      'Sankey graph must be strictly left-to-right acyclic'
    );
  }
});

test('66B -> ~2B free cash scenario traces every buy outflow, fee, withdrawal, and conversion with zero leak', () => {
  let vault = createV281InitialVault(66_000_000_000, '2026-10-28', 20_000, false);

  // Buy ~17.8B Toman of استیل from free cash (20B -> ~2.16B remaining free cash)
  const buyRes = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 4_000_000,
    price: 4_450,
    date: '2026-11-01',
    jDate: '1405-08-10',
    safeSkimEnabled: true,
    currentBarIdx: 10,
    twoStepSettlement: true,
    allowGoldParkDraw: false,
    goldRefPrice: 20_000,
  });
  assert.equal(buyRes.error, undefined);
  vault = buyRes.vault;

  // Live quotes move عیار +10% (22,000) and استیل +5% (4,672.5)
  const liveQuotes: TsetmcTickerQuote[] = [
    makeLiveQuote('عیار', 22_000, { navToman: 21_700, navBubblePct: 1.38, changePct: 1.2 }),
    makeLiveQuote('استیل', 4_673, { changePct: 3.1, category: 'SECTOR_ETF' }),
  ];

  const report = buildPmsTransactionReconciliation(vault, undefined, liveQuotes);

  // Free cash is now ~2.16B (matching the user's ~2B question!)
  assert.ok(
    report.currentFreeCashToman > 2_000_000_000 &&
      report.currentFreeCashToman < 2_300_000_000,
    `Expected ~2.16B free cash, got ${report.currentFreeCashToman}`
  );
  // Total live NAV is ~70.9B (44B Gold + ~18.69B استیل + 6B Skim + 2.16B FreeCash)
  assert.ok(report.currentTotalNavToman > 70_000_000_000);
  assert.ok(report.totalFeesAndTaxesToman > 0);
  assert.ok(report.events.some((e) => e.kind === 'BUY' && e.symbol === 'استیل'));
  assert.ok(report.events.some((e) => e.kind === 'ALLOCATION'));
  assert.ok(report.events.some((e) => e.kind === 'VALUATION_DELTA'));
  assert.ok(report.sankeyData.nodes.some((n) => n.key === 'dst_positions'));
  assert.ok(report.sankeyData.nodes.some((n) => n.key === 'dst_free_cash'));
});

test('Nominal vs Live Market Value breakdown computes exact per-asset variance using live TSETMC quotes', () => {
  let vault = createV281InitialVault(66_000_000_000, '2026-10-28', 20_000, false);
  const buyRes = recordPmsTrade(vault, {
    symbol: 'فولاد',
    side: 'BUY',
    shares: 10_000_000,
    price: 500,
    date: '2026-11-01',
    jDate: '1405-08-10',
    safeSkimEnabled: true,
    currentBarIdx: 10,
    twoStepSettlement: true,
    allowGoldParkDraw: false,
    goldRefPrice: 20_000,
  });
  vault = buyRes.vault;

  const liveQuotes: TsetmcTickerQuote[] = [
    makeLiveQuote('عیار', 24_000, { navToman: 23_800, navBubblePct: 0.84 }),
    makeLiveQuote('فولاد', 550, { changePct: 2.0, category: 'STOCK' }),
  ];

  const val = buildNominalVsLiveValuation(vault, undefined, liveQuotes);
  assert.equal(val.liveQuoteHitsCount, 2);
  assert.equal(val.goldPriceUsedToman, 24_000);
  assert.equal(val.goldPriceSource, 'LIVE_TSETMC');

  const shieldRow = val.items.find((i) => i.id === 'bucket-gold-shield');
  assert.ok(shieldRow);
  assert.equal(shieldRow.nominalValueToman, 10_000_000_000);
  assert.equal(shieldRow.liveMarketValueToman, 12_000_000_000);
  assert.equal(shieldRow.varianceToman, 2_000_000_000);
  assert.ok(Math.abs(shieldRow.variancePct - 20) < 0.01);

  const fooladRow = val.items.find((i) => i.id === 'pos-فولاد');
  assert.ok(fooladRow);
  assert.equal(fooladRow.priceSource, 'LIVE_TSETMC');
  assert.equal(fooladRow.liveMarketValueToman, 5_500_000_000);
  assert.ok(fooladRow.varianceToman > 450_000_000);

  // Total live weight sums to 100%
  const weightSum = val.items.reduce((acc, i) => acc + i.liveWeightPct, 0);
  assert.ok(Math.abs(weightSum - 100) < 0.01);
});

test('Gold ETF Spread Anomaly Monitor flags abnormal NAV bubble & return divergence spreads and stays quiet under threshold', () => {
  // Normal market: spread < 2.0%
  const normalQuotes: TsetmcTickerQuote[] = [
    makeLiveQuote('عیار', 25_200, { navToman: 25_000, navBubblePct: 0.8, changePct: 1.1 }),
    makeLiveQuote('کهربا', 20_100, { navToman: 20_000, navBubblePct: 0.5, changePct: 0.9 }),
    makeLiveQuote('لوتوس', 30_300, { navToman: 30_000, navBubblePct: 1.0, changePct: 1.3 }),
  ];
  const normalRes = evaluateGoldEtfSpreadAnomalies(undefined, normalQuotes, 2.0);
  assert.equal(normalRes.status, 'NORMAL');
  assert.equal(normalRes.alerts.length, 0);
  assert.equal(normalRes.maxBubbleSpreadPct, 0.5);

  // Abnormal market: عیار bubble +5.4% vs کهربا bubble +1.1% => 4.3% CRITICAL spread
  const anomalyQuotes: TsetmcTickerQuote[] = [
    makeLiveQuote('عیار', 26_350, { navToman: 25_000, navBubblePct: 5.4, changePct: 3.8 }),
    makeLiveQuote('کهربا', 20_220, { navToman: 20_000, navBubblePct: 1.1, changePct: 0.4 }),
    makeLiveQuote('لوتوس', 30_600, { navToman: 30_000, navBubblePct: 2.0, changePct: 1.2 }),
  ];
  const anomalyRes = evaluateGoldEtfSpreadAnomalies(undefined, anomalyQuotes, 2.0);
  assert.equal(anomalyRes.status, 'CRITICAL');
  assert.ok(anomalyRes.alerts.length >= 1);
  assert.equal(anomalyRes.alerts[0].metricType, 'NAV_BUBBLE_SPREAD');
  assert.equal(anomalyRes.alerts[0].expensiveSymbol, 'عیار');
  assert.equal(anomalyRes.alerts[0].cheapSymbol, 'کهربا');
  assert.equal(anomalyRes.alerts[0].spreadPct, 4.3);

  // Raising threshold above 4.5% silences the alert dynamically
  const strictRes = evaluateGoldEtfSpreadAnomalies(undefined, anomalyQuotes, 5.0);
  assert.equal(strictRes.status, 'NORMAL');
  assert.equal(strictRes.alerts.length, 0);
});
