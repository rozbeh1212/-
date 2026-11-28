import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { PrecomputedMarket } from './backtestEngine';
import {
  analyzeBrokerImport,
  applyBrokerImportToVault,
  generateSampleBrokerTradesCsv,
  normalizeBrokerSymbol,
  parseBrokerPastedText,
  parseBrokerWorkbookBuffer,
  ParsedTradeRow,
} from './brokerImportEngine';
import { jalaliToGregorian, parseIranBrokerDate } from './jalali';
import { createV281InitialVault, importVaultFromJson } from './pmsEngine';
import { computeGipsPerformanceSummary } from './accountingLedger';

function createTestMarket(): PrecomputedMarket {
  return {
    datasets: {
      عیار: [
        {
          symbol: 'عیار',
          date: '2026-10-12',
          jDate: '1405-07-20',
          open: 16200,
          high: 16500,
          low: 16100,
          close: 16400,
          adjFinal: 16400,
          volume: 20_000_000,
          isLockedQueue: false,
        },
        {
          symbol: 'عیار',
          date: '2026-10-28',
          jDate: '1405-08-06',
          open: 16500,
          high: 16800,
          low: 16400,
          close: 16600,
          adjFinal: 16600,
          volume: 22_000_000,
          isLockedQueue: false,
        },
      ],
      استیل: [
        {
          symbol: 'استیل',
          date: '2026-10-28',
          jDate: '1405-08-06',
          open: 4300,
          high: 4700,
          low: 4250,
          close: 4650,
          adjFinal: 4650,
          volume: 5_000_000,
          isLockedQueue: false,
        },
      ],
      پالایش: [
        {
          symbol: 'پالایش',
          date: '2026-10-28',
          jDate: '1405-08-06',
          open: 1920,
          high: 2010,
          low: 1900,
          close: 1980,
          adjFinal: 1980,
          volume: 15_000_000,
          isLockedQueue: false,
        },
      ],
      فولاد: [
        {
          symbol: 'فولاد',
          date: '2026-10-28',
          jDate: '1405-08-06',
          open: 510,
          high: 530,
          low: 505,
          close: 520,
          adjFinal: 520,
          volume: 50_000_000,
          isLockedQueue: false,
        },
      ],
    },
    calendar: [
      { date: '2026-10-12', jDate: '1405-07-20', jYear: 1405, jMonth: 7, jDay: 20 },
      { date: '2026-10-17', jDate: '1405-07-25', jYear: 1405, jMonth: 7, jDay: 25 },
      { date: '2026-10-24', jDate: '1405-08-02', jYear: 1405, jMonth: 8, jDay: 2 },
      { date: '2026-10-28', jDate: '1405-08-06', jYear: 1405, jMonth: 8, jDay: 6 },
    ],
    macro: [
      { date: '2026-10-12', akhzaAnnualRate: 0.38, cpiIndex: 100 },
      { date: '2026-10-17', akhzaAnnualRate: 0.38, cpiIndex: 100.5 },
      { date: '2026-10-24', akhzaAnnualRate: 0.38, cpiIndex: 101 },
      { date: '2026-10-28', akhzaAnnualRate: 0.38, cpiIndex: 101.5 },
    ],
    indicatorsBySymbol: {},
    goldBenchmarkSymbol: 'عیار',
    goldBenchmarkMethod: 'SINGLE_ETF',
    loadedGoldEtfs: ['عیار'],
    goldEtfComparisons: [],
    goldBreadthByDate: new Map(),
    leveragedBreadthByDate: new Map(),
    dataHealth: {
      totalFilesLoaded: 4,
      goldFilesLoaded: 1,
      equityFilesLoaded: 3,
      missingCriticalSymbols: [],
      hasRealData: true,
    },
  };
}

test('jalaliToGregorian and parseIranBrokerDate accurately convert Jalali, Persian digits, Gregorian, and Excel serials', () => {
  // Nowruz 1404/01/01 == 2025-03-21
  assert.equal(jalaliToGregorian(1404, 1, 1), '2025-03-21');
  // 1403/12/30 (leap Jalali year 1403) == 2025-03-20
  assert.equal(jalaliToGregorian(1403, 12, 30), '2025-03-20');

  const persianParsed = parseIranBrokerDate('۱۴۰۴/۰۱/۰۱ 10:15:00');
  assert.deepEqual(persianParsed, { isoDate: '2025-03-21', jDate: '1404/01/01' });

  const dmyParsed = parseIranBrokerDate('01/01/1404');
  assert.deepEqual(dmyParsed, { isoDate: '2025-03-21', jDate: '1404/01/01' });

  const compactParsed = parseIranBrokerDate('14040101');
  assert.deepEqual(compactParsed, { isoDate: '2025-03-21', jDate: '1404/01/01' });

  const isoParsed = parseIranBrokerDate('2025-03-21');
  assert.deepEqual(isoParsed, { isoDate: '2025-03-21', jDate: '1404/01/01' });

  // Excel serial 45737 == 2025-03-21
  const excelParsed = parseIranBrokerDate(45737);
  assert.deepEqual(excelParsed, { isoDate: '2025-03-21', jDate: '1404/01/01' });
});

test('normalizeBrokerSymbol handles Arabic yeh/kaf, trailing suffixes, and parenthetical labels', () => {
  assert.equal(normalizeBrokerSymbol('فولاد1').canonical, 'فولاد');
  assert.equal(normalizeBrokerSymbol('استيل (صندوق بخشي)').canonical, 'استیل');
  assert.equal(normalizeBrokerSymbol('پالايش-عادي').canonical, 'پالایش');
});

test('parses binary .xlsx workbooks and HTML-disguised .xls exports cleanly', () => {
  const aoa = [
    ['گزارش تاریخچه معاملات کارگزاری آگاه', '', '', '', '', ''],
    ['تاریخ معامله', 'نماد', 'نوع معامله', 'تعداد', 'قیمت (ریال)', 'شماره اعلامیه'],
    ['1405/07/20', 'فولاد1', 'خرید', 10000, 5200, 'AG-901'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Trades');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsedXlsx = parseBrokerWorkbookBuffer(buf, 'agah_trades.xlsx');
  assert.equal(parsedXlsx.rows.length, 3);
  assert.equal(parsedXlsx.rows[2][1], 'فولاد1');

  // HTML-disguised .xls (very common in Mofid / TadbirPardaz)
  const html = `<html><body><table>
    <tr><th>تاریخ</th><th>نماد</th><th>جهت</th><th>تعداد</th><th>قیمت (ریال)</th></tr>
    <tr><td>1405/07/25</td><td>پالایش</td><td>خرید</td><td>5,000</td><td>19,800</td></tr>
  </table></body></html>`;
  const htmlBytes = new TextEncoder().encode(html);
  const htmlBuf = htmlBytes.buffer.slice(
    htmlBytes.byteOffset,
    htmlBytes.byteOffset + htmlBytes.byteLength
  );
  const parsedHtml = parseBrokerWorkbookBuffer(htmlBuf, 'mofid_report.xls');
  assert.equal(parsedHtml.rows.length, 2);
  assert.equal(parsedHtml.rows[1][1], 'پالایش');
});

test('consolidates same-day partial fills with VWAP, converts Rial to Toman, and enforces zero-duplication across overlapping exports', () => {
  const ctx = createTestMarket();
  const initialVault = createV281InitialVault(66_000_000, '2026-10-12', 16400, true);

  // First import: sample EasyTrader CSV (4 rows -> 3 consolidated trades: 2 partial fills on استیل merged to 1000 @ 4346 Toman)
  const sampleCsv = generateSampleBrokerTradesCsv(true);
  const matrix1 = parseBrokerPastedText(sampleCsv, 'mofid_week1.csv');
  const preview1 = analyzeBrokerImport(matrix1, {
    vault: initialVault,
    ctx,
    priceUnitOverride: 'AUTO',
    consolidateSameDayFills: true,
  });

  assert.equal(preview1.reportType, 'TRADES');
  assert.equal(preview1.appliedUnit, 'RIAL');
  assert.equal(preview1.newCount, 3);
  assert.equal(preview1.duplicateCount, 0);

  const mergedBuy = preview1.rows.find(
    (r): r is ParsedTradeRow =>
      r.kind === 'TRADE' && r.symbol === 'استیل' && r.side === 'BUY'
  );
  assert.ok(mergedBuy, 'Consolidated استیل BUY row should exist');
  assert.equal(mergedBuy.shares, 1000);
  assert.equal(mergedBuy.mergedFillCount, 2);
  // VWAP: (400 * 4340 + 600 * 4350) / 1000 = 4346 Toman
  assert.equal(mergedBuy.priceToman, 4346);

  const applied1 = applyBrokerImportToVault(initialVault, ctx, preview1, {
    safeSkimEnabled: true,
    todayIsoDate: '2026-10-28',
    todayJDate: '1405/08/06',
  });

  assert.equal(applied1.addedCount, 3);
  assert.equal(applied1.failedRows.length, 0);
  assert.equal(applied1.vault.positions['استیل']?.shares, 600); // 1000 bought - 400 sold
  assert.equal(applied1.vault.positions['پالایش']?.shares, 500);
  // Sell on 1405/08/02 (2026-10-24) is 4 days before today (2026-10-28) -> settled immediately (no pending T+1 lock)
  assert.equal((applied1.vault.pendingSettlements ?? []).length, 0);
  assert.equal(applied1.vault.lastBrokerImportMeta?.addedCount, 3);

  // Second import: OVERLAPPING date range (all 4 old rows + 1 brand new BUY on فولاد)
  const overlappingCsv = `${sampleCsv}\n1405/08/05,فولاد,خرید,2000,5200,38584,MF-105999`;
  const matrix2 = parseBrokerPastedText(overlappingCsv, 'mofid_week2_overlap.csv');
  const preview2 = analyzeBrokerImport(matrix2, {
    vault: applied1.vault,
    ctx,
    priceUnitOverride: 'AUTO',
    consolidateSameDayFills: true,
  });

  assert.equal(preview2.newCount, 1, 'Only the brand-new فولاد trade should be marked NEW');
  assert.equal(preview2.duplicateCount, 3, 'All 3 previously imported trades must be skipped as DUPLICATE');

  const applied2 = applyBrokerImportToVault(applied1.vault, ctx, preview2, {
    safeSkimEnabled: true,
    todayIsoDate: '2026-10-28',
    todayJDate: '1405/08/06',
  });
  assert.equal(applied2.addedCount, 1);
  assert.equal(applied2.skippedDuplicateCount, 3);
  assert.equal(applied2.vault.positions['فولاد']?.shares, 2000);
  assert.equal(applied2.vault.positions['استیل']?.shares, 600); // Unchanged!
  assert.equal(applied2.vault.tradeHistory.length, 4);

  // Verify JSON export/import preserves lastBrokerImportMeta
  const jsonRoundTrip = importVaultFromJson(JSON.stringify(applied2.vault));
  assert.ok(jsonRoundTrip.vault, 'Vault JSON import must succeed');
  assert.equal(
    jsonRoundTrip.vault?.lastBrokerImportMeta?.fileName,
    'mofid_week2_overlap.csv'
  );
  assert.equal(jsonRoundTrip.vault?.lastBrokerImportMeta?.skippedDuplicateCount, 3);
});

test('recent SELL (within 2 days) enters pending T+1/T+2 settlement queue while same-day BUY runs before SELL', () => {
  const ctx = createTestMarket();
  const vault = createV281InitialVault(66_000_000, '2026-10-28', 16600, true);

  // Intentionally put SELL row BEFORE BUY row on the same day in the pasted brokerage table
  const pastedTsv = [
    'تاریخ\tنماد\tنوع معامله\tتعداد\tقیمت (ریال)',
    '1405/08/06\tپالایش\tفروش\t200\t20000',
    '1405/08/06\tپالایش\tخرید\t500\t19500',
  ].join('\n');

  const matrix = parseBrokerPastedText(pastedTsv, 'intraday_paste.tsv');
  const preview = analyzeBrokerImport(matrix, { vault, ctx });
  assert.equal(preview.newCount, 2);

  const applied = applyBrokerImportToVault(vault, ctx, preview, {
    safeSkimEnabled: true,
    todayIsoDate: '2026-10-28',
    todayJDate: '1405/08/06',
  });
  assert.equal(applied.addedCount, 2);
  assert.equal(applied.failedRows.length, 0);
  assert.equal(applied.vault.positions['پالایش']?.shares, 300);
  // Sell happened today (0 days old) -> enters pending T+1 settlement queue
  assert.equal((applied.vault.pendingSettlements ?? []).length, 1);
  assert.equal(applied.vault.pendingSettlements?.[0].status, 'PENDING_T1');
});

test('CASH_LEDGER auto-imports deposits, withdrawals, and DPS dividends while ignoring trade-settlement rows and preventing duplicates', () => {
  const ctx = createTestMarket();
  const vault = createV281InitialVault(66_000_000, '2026-10-12', 16400, true);
  const gipsBefore = computeGipsPerformanceSummary(vault, ctx);

  const cashCsv = [
    'تاریخ سند,شرح سند,بدهکار (ریال),بستانکار (ریال),شماره سند',
    '1405/07/20,واریز وجه آنلاین به حساب کارگزاری,0,100000000,DOC-1',
    '1405/07/21,خرید سهام استیل بابت اعلامیه ۱۰۴۵۰۱,43400000,0,DOC-2',
    '1405/07/24,واریز سود نقدی مجمع فولاد سجام,0,20000000,DOC-3',
    '1405/07/26,برداشت وجه به حساب بانکی,30000000,0,DOC-4',
  ].join('\n');

  const matrix = parseBrokerPastedText(cashCsv, 'mofid_cash_ledger.csv');
  const preview = analyzeBrokerImport(matrix, { vault, ctx });

  assert.equal(preview.reportType, 'CASH_LEDGER');
  assert.equal(preview.appliedUnit, 'RIAL');
  assert.equal(preview.newCount, 3, 'Deposit, DPS dividend, and Withdrawal should be NEW');
  assert.equal(preview.ignoredCount, 1, 'Stock purchase settlement row must be IGNORED');

  const applied = applyBrokerImportToVault(vault, ctx, preview, {
    todayIsoDate: '2026-10-28',
    todayJDate: '1405/08/06',
  });
  assert.equal(applied.addedCount, 3);
  // FreeCash delta: +10M deposit + 2M DPS - 3M withdrawal = +9M Toman
  assert.equal(Math.round(applied.vault.freeCash - vault.freeCash), 9_000_000);
  // GIPS TWR should reflect +2M dividend gain on ~76M NAV (positive TWR, NOT distorted by +10M deposit!)
  const gipsAfter = computeGipsPerformanceSummary(applied.vault, ctx);
  assert.ok(
    gipsAfter.twrPct > gipsBefore.twrPct + 1 && gipsAfter.twrPct < 6,
    `TWR should reflect only the real DPS return (~2.6%), got ${gipsAfter.twrPct.toFixed(2)}%`
  );

  // Re-importing the exact same cash ledger -> 0 new, 3 duplicates
  const previewDup = analyzeBrokerImport(matrix, { vault: applied.vault, ctx });
  assert.equal(previewDup.newCount, 0);
  assert.equal(previewDup.duplicateCount, 3);
});

test('PORTFOLIO_SNAPSHOT syncs holdings accurately via broker reconciliation', () => {
  const ctx = createTestMarket();
  const vault = createV281InitialVault(66_000_000, '2026-10-28', 16600, true);

  const snapshotCsv = [
    'نماد,موجودی سهام,قیمت سر به سر (ریال)',
    'فولاد,12000,5100',
    'پالایش,3000,19200',
  ].join('\n');

  const matrix = parseBrokerPastedText(snapshotCsv, 'portfolio_snapshot.csv');
  const preview = analyzeBrokerImport(matrix, { vault, ctx });

  assert.equal(preview.reportType, 'PORTFOLIO_SNAPSHOT');
  assert.equal(preview.newCount, 2);

  const applied = applyBrokerImportToVault(vault, ctx, preview, {
    todayIsoDate: '2026-10-28',
    todayJDate: '1405/08/06',
  });
  assert.equal(applied.vault.positions['فولاد']?.shares, 12000);
  assert.equal(applied.vault.positions['پالایش']?.shares, 3000);
  assert.equal((applied.vault.reconciliationHistory ?? []).length, 1);

  // Re-uploading identical snapshot shows 0 diffs (all matched)
  const preview2 = analyzeBrokerImport(matrix, { vault: applied.vault, ctx });
  assert.equal(preview2.newCount, 0);
  assert.equal(preview2.duplicateCount, 2);
});
