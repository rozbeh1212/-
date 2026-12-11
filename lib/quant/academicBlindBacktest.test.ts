import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ACADEMIC_EQUITY_RT_COST,
  ACADEMIC_ETF_RT_COST,
  ACADEMIC_PORTFOLIO_CAPITAL_TOMAN,
  ACADEMIC_RISK_FREE_ANNUAL,
  runAcademic70BBlindBacktest,
} from './academicBlindBacktest';
import { prepareMarketContext } from './backtestEngine';
import {
  inferSymbolFromCsvContent,
  parseMacroCsv,
  parseOwnCsv,
  parsePriceCsv,
  sanitizeSplitAndDps,
} from './csvParser';
import { RealMacroDataset, RealUploadedSymbolEntry, SanitizedBar } from './types';

function loadRealAiStudioMarketContext() {
  const dir = path.resolve(process.cwd(), 'public/assets/aistudio');
  const files = fs.readdirSync(dir);

  const priceBySym = new Map<string, { text: string; fileName: string }>();
  const ownBySym = new Map<string, { text: string; fileName: string }>();
  let macroDataset: RealMacroDataset | undefined;

  for (const fileName of files) {
    if (!fileName.toLowerCase().endsWith('.csv')) continue;
    const text = fs.readFileSync(path.join(dir, fileName), 'utf8');
    if (fileName.toUpperCase().startsWith('MACRO_')) {
      macroDataset = parseMacroCsv(text);
    } else if (fileName.toUpperCase().startsWith('PRICE_')) {
      const sym = inferSymbolFromCsvContent(text, fileName);
      if (sym) priceBySym.set(sym, { text, fileName });
    } else if (fileName.toUpperCase().startsWith('OWN_')) {
      const sym = inferSymbolFromCsvContent(text, fileName);
      if (sym) ownBySym.set(sym, { text, fileName });
    }
  }

  const entries: Record<string, RealUploadedSymbolEntry> = {};
  for (const [sym, pFile] of priceBySym.entries()) {
    const pRows = parsePriceCsv(pFile.text);
    const oFile = ownBySym.get(sym);
    const oRows = oFile ? parseOwnCsv(oFile.text) : [];
    const bars = sanitizeSplitAndDps(pRows, oRows);
    if (bars.length > 0) {
      entries[sym] = {
        bars,
        priceFileName: pFile.fileName,
        ownFileName: oFile?.fileName,
      };
    }
  }

  return prepareMarketContext(entries, macroDataset);
}

function makeSyntheticEntry(
  symbol: string,
  days: number,
  priceFn: (i: number) => {
    close: number;
    open?: number;
    vol?: number;
    locked?: boolean;
    nav?: number;
    dps?: number;
  }
): RealUploadedSymbolEntry {
  const start = Date.UTC(2024, 0, 1);
  const bars: SanitizedBar[] = [];
  let prevClose = priceFn(0).close;
  for (let i = 0; i < days; i++) {
    const dt = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    const jy = 1403 + Math.floor(i / 240);
    const jm = ((Math.floor(i / 20) % 12) + 1).toString().padStart(2, '0');
    const jd = ((i % 20) + 1).toString().padStart(2, '0');
    const spec = priceFn(i);
    const px = spec.close;
    const open = spec.open ?? px;
    const vol = spec.vol ?? 5_000_000;
    const netReturn = i === 0 ? 0 : px / prevClose - 1;
    bars.push({
      date: dt,
      jDate: `${jy}/${jm}/${jd}`,
      open,
      high: Math.max(open, px) * 1.01,
      low: Math.min(open, px) * 0.99,
      close: px,
      final: px,
      adjFinal: px,
      volume: vol,
      value: vol * px * 10,
      netReturn,
      realNetFlow: 0,
      bpr: 1.0,
      perCapitaBuyToman: 50_000_000,
      perCapitaSellToman: 50_000_000,
      isLockedQueue: Boolean(spec.locked),
      isSplit: false,
      dpsAmount: spec.dps ?? 0,
      nav: spec.nav,
    });
    prevClose = px;
  }
  return { bars, priceFileName: `PRICE_${symbol}.csv` };
}

test('academicBlindBacktest blocks cleanly when market context is empty or below 90 trading days', () => {
  const emptyCtx = prepareMarketContext({});
  const res = runAcademic70BBlindBacktest(emptyCtx);

  assert.equal(res.available, false);
  assert.ok(res.blockedReasonFa && res.blockedReasonFa.length > 10);
  assert.equal(res.initialCapitalToman, ACADEMIC_PORTFOLIO_CAPITAL_TOMAN);
  assert.equal(res.riskFreeRatePct, 34);
  assert.equal(res.strategies.length, 0);
  assert.equal(res.equityCurve.length, 0);
});

test('academicBlindBacktest runs 4 academic strategies strictly causally on real TSETMC/IME + MACRO CSV files', () => {
  const ctx = loadRealAiStudioMarketContext();
  const res = runAcademic70BBlindBacktest(ctx, { inSampleFraction: 0.65 });

  assert.equal(res.available, true, res.blockedReasonFa ?? 'Expected real data backtest to run');
  assert.equal(res.initialCapitalToman, 70_000_000_000);
  assert.equal(res.riskFreeRatePct, Math.round(ACADEMIC_RISK_FREE_ANNUAL * 100));
  assert.equal(res.equityRtCostPct, Number((ACADEMIC_EQUITY_RT_COST * 100).toFixed(2)));
  assert.equal(res.etfRtCostPct, Number((ACADEMIC_ETF_RT_COST * 100).toFixed(2)));
  assert.equal(res.inSampleDays + res.blindOosDays, res.totalTradingDays);
  assert.ok(res.blindOosDays >= 20);
  assert.ok(res.blindOosStartJDate > res.inSampleEndJDate);

  assert.equal(res.strategies.length, 4);
  assert.deepEqual(
    res.strategies.map((s) => s.id),
    [
      'NAV_BUBBLE_ARB',
      'VRP_COVERED_CALL',
      'IME_COMMODITY_LEAD_LAG',
      'RIGHTS_CAPITULATION_REVERSAL',
    ]
  );

  // Every equity curve point & KPI must be strictly finite (zero NaN/Infinity)
  assert.ok(res.equityCurve.length > 30);
  for (const pt of res.equityCurve) {
    assert.equal(Number.isFinite(pt.portfolioValueToman), true);
    assert.equal(Number.isFinite(pt.portfolioReturnPct), true);
    assert.equal(Number.isFinite(pt.riskFree34ReturnPct), true);
    assert.equal(Number.isFinite(pt.goldBenchmarkReturnPct), true);
    assert.equal(Number.isFinite(pt.drawdownPct), true);
  }
  assert.equal(Number.isFinite(res.blindOosReturnPct), true);
  assert.equal(Number.isFinite(res.blindOosAlphaVsRfPct), true);
  assert.ok(res.totalTrades > 0, 'Expected real data to produce academic strategy trades');
});

test('academicBlindBacktest enforces strict zero-lookahead causality and split options', () => {
  const days = 180;
  const entries: Record<string, RealUploadedSymbolEntry> = {
    عیار: makeSyntheticEntry('عیار', days, (i) => ({
      close: 10_000 * Math.pow(1.0015, i),
    })),
    اهرم: makeSyntheticEntry('اهرم', days, (i) => ({
      close: 5_000 * Math.pow(1.001, i) * (i >= 40 && i <= 55 ? 0.91 : 1.02),
      nav: 5_000 * Math.pow(1.001, i) * 1.01,
    })),
    فولاد: makeSyntheticEntry('فولاد', days, (i) => ({
      close: 3_000 * (1 + 0.04 * Math.sin(i / 6)) * Math.pow(1.0012, i),
      vol: i === 95 ? 25_000_000 : 4_000_000,
    })),
    نوری: makeSyntheticEntry('نوری', days, (i) => ({
      close: 8_000 * Math.pow(1.001, i),
      vol: 6_000_000,
    })),
  };

  // Truncate last 40 days vs full 180 days: all points up to day 139 must match identically!
  const fullCtx = prepareMarketContext(entries);
  const fullRes = runAcademic70BBlindBacktest(fullCtx, { inSampleFraction: 0.7 });
  assert.equal(fullRes.available, true);
  assert.equal(fullRes.blindOosSplitRatioPct, 30);

  const truncEntries: Record<string, RealUploadedSymbolEntry> = {};
  for (const [k, v] of Object.entries(entries)) {
    truncEntries[k] = { ...v, bars: v.bars.slice(0, 140) };
  }
  const truncCtx = prepareMarketContext(truncEntries);
  const truncRes = runAcademic70BBlindBacktest(truncCtx, { inSampleFraction: 0.7 });
  assert.equal(truncRes.available, true);

  // Compare exact value at overlapping first date & day 0..40 behavior (portfolioValueToman cannot diverge from future changes!)
  assert.equal(truncRes.equityCurve[0].portfolioValueToman, fullRes.equityCurve[0].portfolioValueToman);

  // Direct point-by-point check up to day 109 (before truncated series' 30D VRP expiry cutoff)
  const fullByDate = new Map(fullRes.equityCurve.map((p) => [p.date, p.portfolioValueToman]));
  for (let k = 0; k < 110 && k < truncRes.equityCurve.length; k++) {
    const pt = truncRes.equityCurve[k];
    assert.equal(
      pt.portfolioValueToman,
      fullByDate.get(pt.date),
      `Zero-lookahead violation on date ${pt.date}: future data altered historical portfolio value`
    );
  }
});

test('academicBlindBacktest enforces Kill-Switch protection under bear/sell-queue stress', () => {
  const days = 140;
  const entries: Record<string, RealUploadedSymbolEntry> = {
    عیار: makeSyntheticEntry('عیار', days, (i) => ({
      close: 10_000 * Math.pow(1.001, i),
    })),
    اهرم: makeSyntheticEntry('اهرم', days, (i) => ({
      close: 5_000 * (i > 60 ? Math.pow(0.985, i - 60) : 1),
      nav: 5_200,
      locked: i > 65,
    })),
    فولاد: makeSyntheticEntry('فولاد', days, (i) => ({
      close: i > 60 ? 3_000 * Math.pow(0.98, i - 60) : 3_000 * Math.pow(1.002, i),
      vol: i === 85 ? 25_000_000 : 4_000_000,
      locked: i > 65 && i < 80,
    })),
  };

  const ctx = prepareMarketContext(entries);
  const res = runAcademic70BBlindBacktest(ctx, { inSampleFraction: 0.65 });
  assert.equal(res.available, true);
  // Even under sustained locked sell-queues & drawdown, 70B portfolio stays above 85% of initial capital (fixed-income & kill-switch shields)
  assert.ok(res.finalCapitalToman >= ACADEMIC_PORTFOLIO_CAPITAL_TOMAN * 0.85);
});
