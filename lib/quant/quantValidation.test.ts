import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getIranOfficialHoliday,
  isTehranTradingDay,
  sanitizeCsvCell,
} from './iranHolidays';
import { getNextTehranBusinessDay, getTehranMarketStatus } from './persianFormat';
import { computeQuantValidationReport, normalCdf } from './quantValidation';
import { getCommissionRateForCategory } from './registry';
import { evaluateExecutionPlan } from './executionTimingAdvisor';
import { validateTsetmcSymbolQuery } from './tsetmcService';
import { createV281InitialVault, recordPmsTrade } from './pmsEngine';
import { BacktestResult, EquityPoint } from './types';

test('1. Official Iran TSE holiday calendar closes market on mid-week holidays and skips holidays in T+1/T+2 settlement', () => {
  // 2026-03-21 = 1 Farvardin 1405 (Nowruz), 2026-04-02 = 13 Farvardin 1405
  const nowruz = getIranOfficialHoliday('2026-03-21');
  assert.ok(nowruz);
  assert.equal(nowruz.kind, 'SOLAR');

  // 2026-06-25 = Tasua (Thursday), 2026-08-04 = Arbaeen (Tuesday — mid-week!)
  const arbaeen = getIranOfficialHoliday('2026-08-04');
  assert.ok(arbaeen);
  assert.equal(arbaeen.kind, 'LUNAR');
  assert.equal(isTehranTradingDay('2026-08-04'), false);

  // Regular Monday (2026-08-03) -> trading day; T+1 settlement skips Tuesday Arbaeen (08-04) to Wednesday (08-05)!
  assert.equal(isTehranTradingDay('2026-08-03'), true);
  const nextBiz = getNextTehranBusinessDay('2026-08-03', 1);
  assert.equal(nextBiz.isoDate, '2026-08-05');

  // getTehranMarketStatus on Arbaeen 11:00 Tehran (07:30 UTC) marks market CLOSED with holiday name
  const statusArbaeen = getTehranMarketStatus(new Date('2026-08-04T07:30:00Z'));
  assert.equal(statusArbaeen.isTradingDay, false);
  assert.ok(statusArbaeen.holidayNameFa?.includes('اربعین'));
  assert.equal(statusArbaeen.sectorAndFixedState, 'CLOSED');

  // OWASP CSV Formula Injection guard
  assert.equal(sanitizeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(sanitizeCsvCell('+cmd|calc'), "'+cmd|calc");
  assert.equal(sanitizeCsvCell('عیار, طلا'), '"عیار, طلا"');
});

test('2. Category-specific 1404/1405 Iranian commissions, pmsEngine parity, staticThreshold clamping, underSupervision, and API validation', () => {
  assert.equal(getCommissionRateForCategory('FIXED_INCOME_ETF', 'BUY'), 0.000375);
  assert.equal(getCommissionRateForCategory('GOLD_BENCHMARK', 'SELL'), 0.00125);
  assert.equal(getCommissionRateForCategory('STOCK', 'SELL'), 0.0088);
  assert.equal(getCommissionRateForCategory('SECTOR_ETF', 'BUY'), 0.00232);
  assert.equal(getCommissionRateForCategory('LEVERAGED_ETF', 'SELL'), 0.002375);

  // Verify pmsEngine recordPmsTrade charges the exact same category-specific fee as Execution Desk
  const vault = createV281InitialVault(66_000_000_000, '2026-10-28', 65_000, false);
  const goldTrade = recordPmsTrade(vault, {
    symbol: 'عیار',
    side: 'BUY',
    shares: 1000,
    price: 65_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 10,
  });
  assert.equal(goldTrade.error, undefined);
  assert.equal(
    Math.round(goldTrade.vault.tradeHistory[0].feeAndSlippage),
    Math.round(1000 * 65_000 * 0.00125)
  );

  // Live psGelStaMin (e.g. SEO tight ±2% band = 98,000 on 100,000 yesterday) triggers EMERGENCY_EXIT + clamps limit price inside [98,000..102,000] + flags underSupervision!
  const tightBandPlan = evaluateExecutionPlan({
    symbol: 'فملی',
    side: 'SELL',
    totalTargetShares: 100_000,
    alreadyExecutedShares: 0,
    category: 'STOCK',
    liveSnapshot: {
      lastPriceRial: 98_200,
      yesterdayPriceRial: 100_000,
      staticThresholdMinRial: 98_000,
      staticThresholdMaxRial: 102_000,
      baseVolume: 15_000_000,
      underSupervision: true,
      fiveDayAvgVolume: 50_000_000,
    },
    pastedOrderbookText: '10 5000 97000 98500 5000 10', // Bid below floor -> must clamp >= 98,000
    overrideTehranTime: '09:15',
    overrideWeekday: 'Mon',
  });
  assert.equal(tightBandPlan.magnetRiskDetected, true);
  assert.equal(tightBandPlan.actionVerdict, 'EMERGENCY_EXIT');
  assert.equal(tightBandPlan.underSupervision, true);
  assert.ok(tightBandPlan.warnings.some((w) => w.includes('تحت احتیاط')));
  assert.ok(tightBandPlan.recommendedLimitPriceRial >= 98_000);
  assert.ok(tightBandPlan.recommendedLimitPriceRial <= 102_000);
  assert.equal(tightBandPlan.adv20Shares, 50_000_000); // 5-day average fallback worked!
  assert.ok(tightBandPlan.remainingValueWordsFa.includes('تومان'));
  assert.ok(tightBandPlan.estimatedCommissionToman > 0);

  // API symbol query sanitization blocks traversal/injection
  assert.equal(validateTsetmcSymbolQuery('عيار'), 'عیار');
  assert.equal(validateTsetmcSymbolQuery('../etc/passwd'), null);
  assert.equal(validateTsetmcSymbolQuery('عیار?foo=bar'), null);
});

test('3. QuantValidation computes deterministic Walk-Forward IS/OOS, Deflated Sharpe Ratio (DSR), and Block-Bootstrap Monte Carlo', () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(normalCdf(1.96) - 0.975) < 0.001);

  // Build deterministic upward equity curve (240 days)
  const curve: EquityPoint[] = [];
  let eq = 66_000_000_000;
  for (let i = 0; i < 240; i += 1) {
    const dailyRet = i % 7 === 0 ? -0.004 : 0.0035;
    eq = Math.round(eq * (1 + dailyRet));
    curve.push({
      date: `2025-01-01`,
      jDate: `1404-${String(Math.floor(i / 20) + 1).padStart(2, '0')}-01`,
      totalEquity: eq,
      goldBenchmarkEquity: eq * 0.9,
      inflationBaselineEquity: eq * 0.85,
      cashFixed: eq * 0.4,
      goldPark: eq * 0.4,
      goldShield: eq * 0.1,
      pensionVault: eq * 0.1,
      drawdownPct: 0,
      goldUnits: 1000,
    });
  }

  const fakeResult = {
    blocked: false,
    equityCurve: curve,
  } as unknown as BacktestResult;

  const reportA = computeQuantValidationReport(fakeResult, { trialsCount: 7, simulations: 200 });
  const reportB = computeQuantValidationReport(fakeResult, { trialsCount: 7, simulations: 200 });

  assert.equal(reportA.available, true);
  assert.ok(reportA.inSample && reportA.outOfSample && reportA.dsr && reportA.monteCarlo);
  assert.equal(reportA.inSample.days + reportA.outOfSample.days, 240);
  assert.ok(reportA.dsr.deflatedSharpeProbPct > 80);
  assert.equal(reportA.dsr.verdict, 'ROBUST');
  // Seeded Monte Carlo must be 100% reproducible
  assert.equal(reportA.monteCarlo.medianCagrPct, reportB.monteCarlo?.medianCagrPct);
  assert.ok(reportA.monteCarlo.p05WorstCagrPct <= reportA.monteCarlo.medianCagrPct);
  assert.ok(reportA.monteCarlo.p95WorstMaxDdPct >= reportA.monteCarlo.medianMaxDdPct);
});
