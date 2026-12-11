import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assessLiquidityAndQueueRadar,
  buildBatchT1LiquidityRadar,
  buildExecutionDisciplineAudit,
  buildFxGapTimelineAndRegime,
  EXPORT_CONVERGENCE_PRIORITY_SYMBOLS,
} from './executionIntelAudit';
import { parseMacroCsv } from './csvParser';
import { splitOrderFeeComponents } from './registry';
import { MacroBar, SanitizedBar, TradeRecord } from './types';

test('Item 3: assessLiquidityAndQueueRadar computes ADTV% participation and exact multi-day tranche split', () => {
  const orderToman = 1_500_000_000;
  const adtv20Toman = 4_000_000_000; // 12% daily cap = 480M -> ceil(1500/480) = 4 tranches

  const res = assessLiquidityAndQueueRadar({
    symbol: 'فملی',
    side: 'BUY',
    orderToman,
    adtv20Toman,
    bpr3d: 1.62,
    iofi5dPct: 2.3,
    queueStatus: 'NORMAL',
    eodPumpTrap: false,
    maxDailyAdtvPct: 0.12,
  });

  assert.equal(res.riskLevel, 'SPLIT_REQUIRED');
  assert.equal(res.adtvParticipationPct, 37.5);
  assert.equal(res.recommendedDaysToExecute, 4);
  assert.equal(res.dailyTranchesToman.length, 4);
  const sum = res.dailyTranchesToman.reduce((a, b) => a + b, 0);
  assert.equal(sum, orderToman);
  assert.equal(res.perCapitaDirection, 'BUYER_DOMINANT');
  assert.equal(res.queueAlertFa, null);
});

test('Item 3: assessLiquidityAndQueueRadar flags buy queue lock, EOD pump trap, and live TSETMC halt', () => {
  const queueLocked = assessLiquidityAndQueueRadar({
    symbol: 'فولاد',
    side: 'BUY',
    orderToman: 300_000_000,
    adtv20Toman: 12_000_000_000,
    bpr3d: 1.35,
    iofi5dPct: 1.8,
    queueStatus: 'LIMIT_UP_LOCK',
    eodPumpTrap: false,
  });
  assert.equal(queueLocked.riskLevel, 'QUEUE_LOCKED');
  assert.ok(queueLocked.queueAlertFa && queueLocked.queueAlertFa.includes('صف خرید'));

  const haltedByLive = assessLiquidityAndQueueRadar({
    symbol: 'شپنا',
    side: 'BUY',
    orderToman: 250_000_000,
    adtv20Toman: 10_000_000_000,
    bpr3d: 0.78,
    iofi5dPct: -1.9,
    queueStatus: 'NORMAL',
    eodPumpTrap: false,
    liveQuote: {
      symbol: 'شپنا',
      nameFa: 'پالایش نفت اصفهان',
      lastPriceRial: 6000,
      finalPriceRial: 6000,
      yesterdayPriceRial: 6000,
      lastPriceToman: 600,
      finalPriceToman: 600,
      changePct: 0,
      volume: 0,
      valueRial: 0,
      hEvenStr: '12:00:00',
      dEvenStr: '20261201',
      instrumentState: 'IS',
      isHalted: true,
      source: 'TSETMC_LIVE',
      fetchedAt: '2026-12-01T09:00:00Z',
    },
  });
  assert.equal(haltedByLive.riskLevel, 'HALTED');
  assert.equal(haltedByLive.perCapitaDirection, 'SELLER_DOMINANT');

  const batch = buildBatchT1LiquidityRadar([], []);
  assert.deepEqual(batch, {});
});

test('Item 4: buildFxGapTimelineAndRegime parses real MACRO_45e8efbe.csv FX vs USD_Free series and enforces regimes', () => {
  const macroPath = path.resolve(process.cwd(), 'public/assets/aistudio/MACRO_45e8efbe.csv');
  assert.equal(fs.existsSync(macroPath), true, 'Expected sample MACRO_45e8efbe.csv on disk');
  const csvText = fs.readFileSync(macroPath, 'utf8');
  const parsedMacro = parseMacroCsv(csvText);

  const realReport = buildFxGapTimelineAndRegime({
    macroBars: parsedMacro.bars,
  });

  assert.equal(realReport.available, true);
  assert.equal(realReport.hasHistoricalSeries, true);
  assert.ok(realReport.series.length >= 20 && realReport.series.length <= 180);
  assert.ok(realReport.usdFreeToman > 0 && realReport.usdTavafoqiToman > 0);
  assert.ok(Number.isFinite(realReport.latestGapPct));

  // Synthetic regime check: widening >= 42% gap triggers SUPPRESSION_TRAP brake (50% cap)
  const trapBars: MacroBar[] = Array.from({ length: 25 }, (_, i) => ({
    date: `2026-01-${String(i + 1).padStart(2, '0')}`,
    jDate: `1404-10-${String(i + 1).padStart(2, '0')}`,
    akhzaAnnualRate: 0.36,
    fixedIncomeEtfRate: 0.33,
    cpiIndex: 320,
    usdFxRate: 50_000,
    usdFreeRate: 68_000 + i * 250, // gap rises from 36% -> 48%
    gasFeedstockUsd: 0.12,
    crackSpreadUsd: 18,
  }));
  const trapReport = buildFxGapTimelineAndRegime({ macroBars: trapBars });
  assert.equal(trapReport.regime, 'SUPPRESSION_TRAP');
  assert.equal(trapReport.suppressionBrakeActive, true);
  assert.equal(trapReport.exportExposureScalePct, 50);

  // Narrowing convergence gap: 46% -> 28% triggers CONVERGENCE_RALLY boosting export leaders
  const convBars: MacroBar[] = Array.from({ length: 25 }, (_, i) => ({
    date: `2026-02-${String(i + 1).padStart(2, '0')}`,
    jDate: `1404-11-${String(i + 1).padStart(2, '0')}`,
    akhzaAnnualRate: 0.36,
    fixedIncomeEtfRate: 0.33,
    cpiIndex: 320,
    usdFxRate: 50_000 + i * 350, // Tavafoqi catches up toward Free USD
    usdFreeRate: 73_000,
    gasFeedstockUsd: 0.12,
    crackSpreadUsd: 18,
  }));
  const convReport = buildFxGapTimelineAndRegime({ macroBars: convBars });
  assert.equal(convReport.regime, 'CONVERGENCE_RALLY');
  assert.equal(convReport.exportExposureScalePct, 100);
  assert.deepEqual(convReport.priorityExportSymbols, [...EXPORT_CONVERGENCE_PRIORITY_SYMBOLS]);

  // Empty data check (strict real-data mode)
  const emptyReport = buildFxGapTimelineAndRegime({ macroBars: [] });
  assert.equal(emptyReport.available, false);
  assert.equal(emptyReport.series.length, 0);
});

test('Item 5: buildExecutionDisciplineAudit decomposes fees, slippage bps, sizing variance, and empty ledger cleanly', () => {
  const emptyAudit = buildExecutionDisciplineAudit({
    tradeHistory: [],
    datasets: {},
  });
  assert.equal(emptyAudit.hasTrades, false);
  assert.equal(emptyAudit.rows.length, 0);
  assert.equal(emptyAudit.totalImplementationShortfallToman, 0);

  const buyGross = 10_000 * 1_010; // 10,100,000 T (vs suggested 1,000 -> +100 bps adverse)
  const expectedBuyFee = Math.round(splitOrderFeeComponents(buyGross, 'STOCK', 'BUY', 0).totalFeeToman);

  const sellGross = 5_000 * 1_960; // 9,800,000 T (vs market bar 2,000 -> +200 bps adverse)
  const expectedSellFee = Math.round(splitOrderFeeComponents(sellGross, 'SECTOR_ETF', 'SELL', 0).totalFeeToman);

  const tradeHistory: TradeRecord[] = [
    {
      id: 'T1',
      date: '2026-10-10',
      jDate: '1405-07-18',
      symbol: 'فملی',
      category: 'STOCK',
      side: 'BUY',
      shares: 10_000,
      price: 1_010,
      grossAmount: buyGross,
      feeAndSlippage: expectedBuyFee + 5_000, // +5,000 extra fee variance
      realizedPnl: 0,
      reason: 'خرید سیستم',
      executionSource: 'SYSTEM_RECOMMENDED',
      systemSuggestedPrice: 1_000,
      systemSuggestedShares: 10_000,
      latencyDays: 1,
    },
    {
      id: 'T2',
      date: '2026-10-12',
      jDate: '1405-07-20',
      symbol: 'پالایش',
      category: 'SECTOR_ETF',
      side: 'SELL',
      shares: 5_000,
      price: 1_960,
      grossAmount: sellGross,
      feeAndSlippage: expectedSellFee,
      realizedPnl: 400_000,
      reason: 'فروش دستی زیر قیمت',
      executionSource: 'MANUAL_OVERRIDE',
      overrideReason: 'خروج زودهنگام دستی',
      latencyDays: 2,
    },
    {
      id: 'T3',
      date: '2026-10-14',
      jDate: '1405-07-22',
      symbol: 'فولاد',
      category: 'STOCK',
      side: 'OVERRIDE_SKIP',
      shares: 8_000,
      price: 500,
      grossAmount: 4_000_000,
      feeAndSlippage: 0,
      realizedPnl: 0,
      reason: 'رد سیگنال خرید',
      executionSource: 'MANUAL_OVERRIDE',
      overrideReason: 'نوسان بازار',
      systemSuggestedPrice: 500,
      systemSuggestedShares: 8_000,
    },
  ];

  const datasets: Record<string, SanitizedBar[]> = {
    پالایش: [
      {
        date: '2026-10-12',
        jDate: '1405-07-20',
        open: 2_000,
        high: 2_020,
        low: 1_950,
        close: 2_000,
        final: 2_000,
        adjFinal: 2_000,
        adjClose: 2_000,
        adjHigh: 2_020,
        adjLow: 1_950,
        adjFactor: 1,
        volume: 5_000_000,
        value: 10_000_000_000,
        retailBuyVol: 2_000_000,
        instBuyVol: 3_000_000,
        retailSellVol: 2_500_000,
        instSellVol: 2_500_000,
        netReturn: 0,
        isLockedQueue: false,
        isMajmaEvent: false,
        dpsAmount: 0,
        unadjustedJumpFlag: false,
      },
    ],
  };

  const audit = buildExecutionDisciplineAudit({
    tradeHistory,
    datasets,
  });

  assert.equal(audit.hasTrades, true);
  assert.equal(audit.totalAuditedActions, 3);
  assert.equal(audit.executedTradesCount, 2);
  assert.equal(audit.systemFollowedCount, 1);
  assert.equal(audit.manualOverrideCount, 1);
  assert.equal(audit.skippedSignalsCount, 1);
  // 1 compliant action out of 3 auditable actions = 33.3%
  assert.equal(audit.adherenceRatePct, 33.3);
  // T1 price slippage = (1010-1000)*10000 = +100,000; T2 price slippage = (2000-1960)*5000 = +200,000
  assert.equal(audit.totalPriceSlippageToman, 300_000);
  assert.equal(audit.totalCommissionAndTaxToman, expectedBuyFee + 5_000 + expectedSellFee);
  assert.equal(
    audit.totalImplementationShortfallToman,
    audit.totalCommissionAndTaxToman + 300_000
  );
  assert.equal(audit.totalFeeVarianceToman, 5_000);
  assert.equal(audit.avgLatencyDays, 1.5);
  assert.ok(audit.avgSlippageBps !== null && audit.avgSlippageBps > 140 && audit.avgSlippageBps < 160);
  assert.equal(audit.rows[0].benchmarkSource, 'SYSTEM_SIGNAL');
  assert.equal(audit.rows[1].benchmarkSource, 'MARKET_BAR_FINAL');
  assert.equal(audit.rows[2].complianceStatus, 'SIGNAL_SKIPPED');
});
