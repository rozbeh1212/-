import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPreviewDrawdownAttribution,
  computePortfolioDrawdownAttribution,
  RISK_BUCKETS,
} from './riskAttribution';
import { prepareMarketContext, runV31Backtest } from './backtestEngine';
import { isoDateToJalali } from './jalali';
import {
  BacktestResult,
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_V31_CHECKBOXES,
  EquityPoint,
  RealUploadedSymbolEntry,
  SanitizedBar,
} from './types';

function makeDates(startIso: string, count: number): { date: string; jDate: string }[] {
  const out: { date: string; jDate: string }[] = [];
  const d = new Date(startIso + 'T00:00:00Z');
  while (out.length < count) {
    const dow = d.getUTCDay();
    if (dow !== 4 && dow !== 5) {
      const iso = d.toISOString().slice(0, 10);
      out.push({ date: iso, jDate: isoDateToJalali(iso) });
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function makeBars(
  dates: { date: string; jDate: string }[],
  priceFn: (i: number) => number,
  bprFn: (i: number) => number = () => 1.15
): SanitizedBar[] {
  return dates.map((d, i) => {
    const pRial = Math.max(1000, Math.round(priceFn(i) * 10));
    const vol = 12_000_000;
    const bpr = bprFn(i);
    const buyVol = Math.round(vol * 0.62);
    const sellVol = vol - buyVol;
    return {
      date: d.date,
      jDate: d.jDate,
      open: pRial,
      high: Math.round(pRial * 1.015),
      low: Math.round(pRial * 0.985),
      close: pRial,
      final: pRial,
      adjClose: pRial,
      adjFinal: pRial,
      adjHigh: Math.round(pRial * 1.015),
      adjLow: Math.round(pRial * 0.985),
      adjFactor: 1,
      netReturn: 0,
      volume: vol,
      value: vol * pRial,
      tradesCount: 1500,
      hasOwnData: true,
      retailBuyVol: buyVol,
      retailSellVol: sellVol,
      instBuyVol: sellVol * 0.4,
      instSellVol: buyVol * 0.4,
      retailBuyCount: Math.max(10, Math.round(buyVol / (bpr * 2500))),
      retailSellCount: Math.max(10, Math.round(sellVol / 2500)),
      instBuyCount: 8,
      instSellCount: 8,
      isLockedQueue: false,
      isMajmaEvent: false,
      dpsAmount: 0,
      unadjustedJumpFlag: false,
    };
  });
}

test('Risk Attribution #1: Exact additive drawdown identity on live V31 backtest (zero rebalance distortion)', () => {
  const dates = makeDates('2023-04-01', 360);
  const entries: Record<string, RealUploadedSymbolEntry> = {
    عیار: {
      bars: makeBars(dates, (i) => {
        const base = 22_000 * Math.pow(1.42, i / 242);
        // Introduce a gold pullback around days 180..210
        const dip = i >= 180 && i <= 210 ? 1 - 0.11 * Math.sin(((i - 180) / 30) * Math.PI) : 1;
        return base * dip;
      }),
      priceFileName: 'PRICE_عیار.csv',
      ownFileName: 'OWN_عیار.csv',
    },
    افران: {
      bars: makeBars(dates, (i) => 10_000 * Math.pow(1.34, i / 242)),
      priceFileName: 'PRICE_افران.csv',
      ownFileName: 'OWN_افران.csv',
    },
    متال: {
      bars: makeBars(
        dates,
        (i) => 10_000 * Math.pow(1.3, i / 242) * (1 + 0.25 * Math.sin(i / 22)),
        (i) => (Math.sin(i / 22) < -0.4 ? 1.8 : 0.9)
      ),
      priceFileName: 'PRICE_متال.csv',
      ownFileName: 'OWN_متال.csv',
    },
    فملی: {
      bars: makeBars(
        dates,
        (i) => 8_000 * Math.pow(1.32, i / 242) * (1 + 0.28 * Math.sin(i / 24 + 0.3)),
        (i) => (Math.sin(i / 24 + 0.3) < -0.4 ? 1.9 : 0.85)
      ),
      priceFileName: 'PRICE_فملی.csv',
      ownFileName: 'OWN_فملی.csv',
    },
  };

  const ctx = prepareMarketContext(entries);
  const res = runV31Backtest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: false,
    v31Checkboxes: { ...DEFAULT_V31_CHECKBOXES, enableIndividualStocks: true },
  });

  assert.equal(res.blocked, false);
  const report = computePortfolioDrawdownAttribution(res);

  assert.equal(report.hasData, true);
  assert.equal(report.isReconstructedFallback, false, 'V31 backtest must use exact bucketCumPnl');
  assert.equal(report.series.length, res.equityCurve.length);
  assert.equal(report.bucketSummaries.length, 4);

  // Verify exact additive identity on every single trading day
  for (const pt of report.series) {
    const sum = pt.bullionGold + pt.akhza + pt.sectorEtfs + pt.exportStocks + pt.other;
    assert.ok(
      Math.abs(sum - pt.totalDrawdownPct) <= 0.05,
      `Sum (${sum.toFixed(2)}%) must equal totalDrawdownPct (${pt.totalDrawdownPct.toFixed(2)}%) on ${pt.date}`
    );
    assert.ok(pt.totalDrawdownPct <= 0.01, `Drawdown must be <= 0 on ${pt.date}`);
  }

  // Max drawdown matches backtest maxDdPct within rounding
  assert.ok(
    Math.abs(Math.abs(report.maxDrawdownPct) - res.maxDdPct) <= 0.2,
    `Attributed max DD (${report.maxDrawdownPct}%) should match backtest maxDdPct (-${res.maxDdPct}%)`
  );

  // Downside risk share sums to 100% across the 4 buckets (when any downside exists)
  const riskShareSum = report.bucketSummaries.reduce((s, b) => s + b.downsideRiskSharePct, 0);
  if (report.maxDrawdownPct < -0.5) {
    assert.ok(
      Math.abs(riskShareSum - 100) <= 0.25,
      `Downside risk share across 4 buckets must sum to ~100%, got ${riskShareSum.toFixed(2)}%`
    );
  }
});

test('Risk Attribution #2: Exact Cushion vs Drag separation during equity crash with positive Akhza & Gold', () => {
  // Hand-crafted 5-day peak-to-trough test:
  // Day 0 (Peak = 100B): Gold=50B, Akhza=20B, Sector=15B, Stocks=15B
  // Day 2 (Trough = 92B, -8% DD): Gold +2B (+2%), Akhza +1B (+1%), Sector -5B (-5%), Stocks -6B (-6%) => Sum = -8%
  const curve: EquityPoint[] = [
    {
      date: '2025-01-01',
      jDate: '1403/10/12',
      totalEquity: 100_000_000_000,
      realEquity: 100_000_000_000,
      goldBenchmark: 100_000_000_000,
      realGoldBenchmark: 100_000_000_000,
      drawdownPct: 0,
      freeCash: 20_000_000_000,
      lockedReserve: 0,
      safeSkimVault: 0,
      goldShield: 50_000_000_000,
      cpiIndex: 100,
      bucketValues: {
        bullionGold: 50_000_000_000,
        akhza: 20_000_000_000,
        sectorEtfs: 15_000_000_000,
        exportStocks: 15_000_000_000,
        other: 0,
      },
      bucketCumPnl: { bullionGold: 0, akhza: 0, sectorEtfs: 0, exportStocks: 0, other: 0 },
    },
    {
      date: '2025-01-02',
      jDate: '1403/10/13',
      totalEquity: 96_000_000_000,
      realEquity: 96_000_000_000,
      goldBenchmark: 101_000_000_000,
      realGoldBenchmark: 101_000_000_000,
      drawdownPct: 4,
      freeCash: 20_500_000_000,
      lockedReserve: 0,
      safeSkimVault: 0,
      goldShield: 51_000_000_000,
      cpiIndex: 100,
      bucketValues: {
        bullionGold: 51_000_000_000,
        akhza: 20_500_000_000,
        sectorEtfs: 12_500_000_000,
        exportStocks: 12_000_000_000,
        other: 0,
      },
      bucketCumPnl: {
        bullionGold: 1_000_000_000,
        akhza: 500_000_000,
        sectorEtfs: -2_500_000_000,
        exportStocks: -3_000_000_000,
        other: 0,
      },
    },
    {
      date: '2025-01-03',
      jDate: '1403/10/14',
      totalEquity: 92_000_000_000,
      realEquity: 92_000_000_000,
      goldBenchmark: 102_000_000_000,
      realGoldBenchmark: 102_000_000_000,
      drawdownPct: 8,
      freeCash: 21_000_000_000,
      lockedReserve: 0,
      safeSkimVault: 0,
      goldShield: 52_000_000_000,
      cpiIndex: 100,
      bucketValues: {
        bullionGold: 52_000_000_000,
        akhza: 21_000_000_000,
        sectorEtfs: 10_000_000_000,
        exportStocks: 9_000_000_000,
        other: 0,
      },
      bucketCumPnl: {
        bullionGold: 2_000_000_000,
        akhza: 1_000_000_000,
        sectorEtfs: -5_000_000_000,
        exportStocks: -6_000_000_000,
        other: 0,
      },
    },
    {
      date: '2025-01-04',
      jDate: '1403/10/15',
      totalEquity: 101_000_000_000,
      realEquity: 101_000_000_000,
      goldBenchmark: 102_500_000_000,
      realGoldBenchmark: 102_500_000_000,
      drawdownPct: 0,
      freeCash: 21_500_000_000,
      lockedReserve: 0,
      safeSkimVault: 0,
      goldShield: 53_000_000_000,
      cpiIndex: 100,
      bucketValues: {
        bullionGold: 53_000_000_000,
        akhza: 21_500_000_000,
        sectorEtfs: 13_500_000_000,
        exportStocks: 13_000_000_000,
        other: 0,
      },
      bucketCumPnl: {
        bullionGold: 3_000_000_000,
        akhza: 1_500_000_000,
        sectorEtfs: -1_500_000_000,
        exportStocks: -2_000_000_000,
        other: 0,
      },
    },
  ];

  const report = computePortfolioDrawdownAttribution({
    blocked: false,
    equityCurve: curve,
    trades: [],
  } as unknown as BacktestResult);

  assert.equal(report.maxDrawdownPct, -8);
  assert.equal(report.maxDrawdownTroughIndex, 2);

  const trough = report.series[2];
  assert.equal(trough.bullionGold, 2);
  assert.equal(trough.akhza, 1);
  assert.equal(trough.sectorEtfs, -5);
  assert.equal(trough.exportStocks, -6);
  assert.equal(trough.bullionGold + trough.akhza + trough.sectorEtfs + trough.exportStocks, -8);

  assert.equal(report.topEpisodes.length, 1);
  assert.equal(report.topEpisodes[0].primaryDriver, 'exportStocks');
  assert.equal(report.topEpisodes[0].primaryCushion, 'bullionGold');
  assert.equal(report.topEpisodes[0].recoveryDate, '2025-01-04');
});

test('Risk Attribution #3: Legacy curve fallback reconstruction & blocked empty-state safety', () => {
  const preview = buildPreviewDrawdownAttribution();
  assert.equal(preview.hasData, true);
  assert.equal(preview.isPreviewData, true);
  assert.ok(preview.topEpisodes.length >= 2, 'Preview dataset must contain multiple drawdown episodes');
  assert.ok(preview.maxDrawdownPct < -5, `Expected realistic preview drawdown, got ${preview.maxDrawdownPct}%`);

  // Strip bucketValues / bucketCumPnl to test legacy fallback path
  const legacyCurve: EquityPoint[] = preview.series.map((p) => ({
    date: p.date,
    jDate: p.jDate,
    totalEquity: p.totalEquity,
    realEquity: p.totalEquity,
    goldBenchmark: p.totalEquity,
    realGoldBenchmark: p.totalEquity,
    drawdownPct: Math.abs(p.totalDrawdownPct),
    freeCash: Math.round(p.totalEquity * (p.weights.akhza / 100)),
    lockedReserve: 0,
    safeSkimVault: 0,
    goldShield: Math.round(p.totalEquity * (p.weights.bullionGold / 100)),
    cpiIndex: 100,
  }));

  const legacyReport = computePortfolioDrawdownAttribution({
    blocked: false,
    equityCurve: legacyCurve,
    trades: [],
  } as unknown as BacktestResult);

  assert.equal(legacyReport.hasData, true);
  assert.equal(legacyReport.isReconstructedFallback, true);
  assert.equal(legacyReport.series.length, legacyCurve.length);
  for (const pt of legacyReport.series) {
    assert.ok(Number.isFinite(pt.bullionGold));
    assert.ok(Number.isFinite(pt.akhza));
    assert.ok(Number.isFinite(pt.sectorEtfs));
    assert.ok(Number.isFinite(pt.exportStocks));
  }

  // Blocked result returns clean empty state
  const emptyReport = computePortfolioDrawdownAttribution({
    blocked: true,
    equityCurve: [],
    trades: [],
  } as unknown as BacktestResult);
  assert.equal(emptyReport.hasData, false);
  assert.equal(emptyReport.bucketSummaries.length, RISK_BUCKETS.length);
});
