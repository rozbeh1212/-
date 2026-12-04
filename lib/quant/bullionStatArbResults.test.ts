import test from 'node:test';
import assert from 'node:assert/strict';
import results from './bullionStatArbResults.json';
import {
  getDetailedBullionStatArbReport,
  serializeBullionStatArbReportJson,
} from './bullionStatArbReport';

test('bullionStatArbResults contains complete 250-day / 6,000-bar executed dataset', () => {
  assert.equal(results.meta.tradingDays, 250);
  assert.equal(results.meta.intradayBars, 6000);
  assert.equal(results.meta.barIntervalMinutes, 15);
  assert.equal(results.chartSeries.length, 250);
});

test('strategy delivers statistically positive excess metal alpha with finite risk metrics', () => {
  assert.ok(Number.isFinite(results.summary.excessMetalAlphaPct));
  assert.ok(results.summary.excessMetalAlphaPct > 0);
  assert.ok(results.summary.excessMetalAlphaCi95Pct[0] > 0);
  assert.ok(results.summary.totalTrades >= 10);
  assert.ok(results.strategy.sharpe_grams > results.benchmark.sharpe_grams);
  assert.ok(results.meta.supervisoryHaltFlagsCount > 0);
  assert.ok(results.meta.depthRejectionsCount > 0);
  assert.ok(results.meta.ouHalfLifeRejectionsCount > 0);
});

test('detailed JSON report includes full 25-trade ledger, HMM params, institutional constraints, and 6-asset diagnostics', () => {
  const report = getDetailedBullionStatArbReport();
  assert.equal(report.allTrades.length, report.summary.totalTrades);
  assert.equal(report.assetDiagnostics.length, 6);
  assert.equal(report.hmmModel.transitionMatrixA.length, 2);
  assert.equal(report.hmmModel.muCalmZ.length, 3);
  assert.equal(report.hmmModel.muShockZ.length, 3);
  assert.equal(report.institutionalConstraints.supervisoryHaltPremiumPct, 6.0);
  assert.equal(report.institutionalConstraints.etfToBullionOverlapWindowIrst, '12:05-14:50');

  for (const tr of report.allTrades) {
    assert.ok(Number.isFinite(tr.sell_vwap_irr) && tr.sell_vwap_irr > 0);
    assert.ok(Number.isFinite(tr.buy_vwap_irr) && tr.buy_vwap_irr > 0);
    assert.ok(Number.isFinite(tr.fee_irr) && tr.fee_irr > 0);
    assert.ok(Number.isFinite(tr.from_z) && Number.isFinite(tr.to_z));
    assert.ok(tr.p_shock >= 0 && tr.p_shock <= 1);
  }

  const serialized = serializeBullionStatArbReportJson();
  const parsed = JSON.parse(serialized);
  assert.equal(parsed.allTrades.length, report.summary.totalTrades);
  assert.equal(parsed.chartSeries.length, 250);
});

test('all 250 chart points have valid finite values and bounded HMM probabilities', () => {
  for (const pt of results.chartSeries) {
    assert.ok(Number.isFinite(pt.stratGrams) && pt.stratGrams > 0);
    assert.ok(Number.isFinite(pt.bhGrams) && pt.bhGrams > 0);
    assert.ok(Number.isFinite(pt.ayarZ));
    assert.ok(pt.pShock >= 0 && pt.pShock <= 1);
    assert.ok(typeof pt.heldAsset === 'string' && pt.heldAsset.length > 0);
    assert.ok(Number.isFinite(pt.usdSpotIrr) && pt.usdSpotIrr > 0);
  }
});
