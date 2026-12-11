import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exportMarketArchiveJson,
  importMarketArchiveJson,
  mergeMarketArchiveEntries,
  mergeRealMacroDatasets,
  summarizeMarketArchive,
} from './marketArchiveMerge';
import type { RealMacroDataset, RealUploadedSymbolEntry, SanitizedBar } from './types';

function makeBar(
  date: string,
  jDate: string,
  final: number,
  options?: { adjFinal?: number; volume?: number }
): SanitizedBar {
  const adjFinal = options?.adjFinal ?? final;
  return {
    date,
    jDate,
    open: final,
    high: final * 1.02,
    low: final * 0.98,
    close: final,
    final,
    adjFinal,
    adjClose: adjFinal,
    adjHigh: adjFinal * 1.02,
    adjLow: adjFinal * 0.98,
    adjFactor: final > 0 ? adjFinal / final : 1,
    volume: options?.volume ?? 1_500_000,
    value: (options?.volume ?? 1_500_000) * final,
    retailBuyVol: 700_000,
    instBuyVol: 800_000,
    retailSellVol: 800_000,
    instSellVol: 700_000,
    netReturn: 0,
    isLockedQueue: false,
    isMajmaEvent: false,
    dpsAmount: 0,
    unadjustedJumpFlag: false,
  };
}

test('mergeMarketArchiveEntries preserves omitted symbols, deduplicates dates, and rejects corrupted bars', () => {
  const existing: Record<string, RealUploadedSymbolEntry> = {
    عیار: {
      priceFileName: 'PRICE_عیار.csv',
      bars: [
        makeBar('2026-01-10', '1404-10-20', 40000),
        makeBar('2026-01-11', '1404-10-21', 41000),
      ],
    },
    فولاد: {
      priceFileName: 'PRICE_فولاد.csv',
      bars: [makeBar('2026-01-10', '1404-10-20', 3200)],
    },
  };

  // Partial incoming update: only updates عیار (with overlap on 2026-01-11 + invalid NaN bar + new 2026-01-12),
  // omits فولاد completely!
  const corruptedBar = { ...makeBar('2026-01-13', '1404-10-23', 42000), final: Number.NaN };
  const incoming: Record<string, RealUploadedSymbolEntry> = {
    عیار: {
      priceFileName: 'PRICE_عیار_new.csv',
      bars: [
        makeBar('2026-01-11', '1404-10-21', 41500),
        makeBar('2026-01-12', '1404-10-22', 42200),
        corruptedBar,
      ],
    },
  };

  const { mergedEntries, summary } = mergeMarketArchiveEntries(existing, incoming);

  // فولاد MUST still exist cleanly in archive!
  assert.equal(summary.totalSymbols, 2);
  assert.ok(mergedEntries['فولاد']);
  assert.equal(mergedEntries['فولاد'].bars.length, 1);
  assert.deepEqual(summary.symbolsPreserved, ['فولاد']);
  assert.deepEqual(summary.symbolsUpdated, ['عیار']);

  // عیار should have 3 clean bars (10, 11 updated to 41500, 12 added), corrupted 13 rejected
  assert.equal(mergedEntries['عیار'].bars.length, 3);
  assert.equal(mergedEntries['عیار'].bars[1].final, 41500);
  assert.equal(mergedEntries['عیار'].bars[2].final, 42200);
  assert.equal(summary.newBarsAdded, 1);
  assert.equal(summary.barsUpdated, 1);
  assert.equal(summary.rejectedAnomalies, 1);
  assert.equal(summary.latestDate, '2026-01-12');
});

test('mergeMarketArchiveEntries flags potential unadjusted Majma drop across batch boundary', () => {
  const existing: Record<string, RealUploadedSymbolEntry> = {
    فملی: {
      priceFileName: 'PRICE_فملی.csv',
      bars: [makeBar('2026-02-01', '1404-11-12', 5000)],
    },
  };
  const incoming: Record<string, RealUploadedSymbolEntry> = {
    فملی: {
      priceFileName: 'PRICE_فملی.csv',
      // -20% drop on both final and adjFinal (unadjusted ex-date drop!)
      bars: [makeBar('2026-02-02', '1404-11-13', 4000, { adjFinal: 4000 })],
    },
  };

  const { summary } = mergeMarketArchiveEntries(existing, incoming);
  assert.equal(summary.majmaGapAlerts.length, 1);
  assert.equal(summary.majmaGapAlerts[0].symbol, 'فملی');
  assert.ok(summary.majmaGapAlerts[0].rawDropPct <= -19.9);
});

test('mergeRealMacroDatasets and archive JSON export/import round-trip cleanly', () => {
  const m1: RealMacroDataset = {
    bars: [
      {
        date: '2026-01-10',
        jDate: '1404-10-20',
        akhzaAnnualRate: 0.34,
        fixedIncomeEtfRate: 0.31,
        cpiIndex: 450,
        usdFxRate: 65000,
        gasFeedstockUsd: 0.13,
        crackSpreadUsd: 18,
      },
    ],
    fileNames: { akhza: 'AKHZA.csv' },
    availability: { cpi: false, akhza: true, fx: false, gas: false, crack: false },
  };
  const m2: RealMacroDataset = {
    bars: [
      {
        date: '2026-01-11',
        jDate: '1404-10-21',
        akhzaAnnualRate: 0.35,
        fixedIncomeEtfRate: 0.32,
        cpiIndex: 452,
        usdFxRate: 65500,
        gasFeedstockUsd: 0.13,
        crackSpreadUsd: 18.5,
      },
    ],
    fileNames: { fx: 'FX.csv' },
    availability: { cpi: false, akhza: false, fx: true, gas: false, crack: false },
  };
  const mergedMacro = mergeRealMacroDatasets(m1, m2);
  assert.ok(mergedMacro);
  assert.equal(mergedMacro.bars.length, 2);
  assert.equal(mergedMacro.availability.akhza, true);
  assert.equal(mergedMacro.availability.fx, true);

  const entries: Record<string, RealUploadedSymbolEntry> = {
    عیار: {
      priceFileName: 'PRICE_عیار.csv',
      bars: [makeBar('2026-01-10', '1404-10-20', 40000)],
    },
  };
  const summary = summarizeMarketArchive(entries);
  assert.equal(summary.symbolCount, 1);
  assert.equal(summary.totalBars, 1);

  const json = exportMarketArchiveJson({
    schemaVersion: 1,
    savedAtIso: '2026-01-10T10:00:00Z',
    customEntries: entries,
    realMacro: mergedMacro,
    loadedSources: ['تلگرام'],
    goldBenchmarkMode: 'AVERAGE',
  });
  const imported = importMarketArchiveJson(json);
  assert.ok(imported.payload);
  assert.equal(imported.payload.customEntries['عیار'].bars.length, 1);

  const bad = importMarketArchiveJson('{"not": "valid"}');
  assert.ok(bad.error);
});
