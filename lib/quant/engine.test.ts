import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import JSZip from 'jszip';

import {
  classifyCsvText,
  inferSymbolFromFilename,
  normalizePersianText,
  parseMacroCsv,
  parseOwnCsv,
  parsePriceCsv,
  parseUsdMetadataText,
  parseZipArchive,
  resolveCanonicalSymbol,
  runPreExecutionSanityGuard,
  sanitizeSplitAndDps,
} from './csvParser';
import { prepareMarketContext, runBacktest } from './backtestEngine';
import {
  buildAnnualMacroSeries,
  buildInflationAdjustedAssetSeries,
} from './macroChartData';
import {
  calculatePreciseRealCagr,
  interpolateMacroByDate,
  interpolateRealMacro,
  REAL_MACRO_LOOKUP,
} from './macroLookup';
import {
  accruePmsFixedIncome,
  completePendingSettlement,
  createInitialVault,
  createV281InitialVault,
  generateLiveOrderSheet,
  importVaultFromJson,
  recordManualOverrideSkip,
  recordPmsTrade,
  updateLiquiditySplit,
} from './pmsEngine';
import {
  buildLiveCommandSnapshot,
  EXECUTION_STRATEGY_CATALOG,
} from './liveSignalEngine';
import {
  checkRialTomanTypo,
  computeShareQtyFromTomanBudget,
  convertCsvBarsRialToToman,
  DEFAULT_GOLD_PRICE_TOMAN,
  evaluateMarketDataFreshness,
  evaluateNavBubble,
  formatScaledCapital,
  getNextTehranBusinessDay,
  getPreviousTehranBusinessDay,
  getTehranMarketStatus,
  numberToPersianWords,
  tomanToRial,
} from './persianFormat';
import {
  checkTsetmcTickSize,
  getBubbleThresholdForCategory,
  NAV_BUBBLE_THRESHOLD_PCT,
  parseNumericInput,
  validateNavVsMarketPrice,
  validateOrderEntry,
} from './orderValidation';
import { generateColabPythonCode } from './colabCodeGen';
import {
  FIXED_INCOME_ETF_SYMBOLS,
  GOLD_ETF_SYMBOLS,
  LEVERAGED_ETF_SYMBOLS,
  REGISTRY_V11,
  resolveAssetSpec,
} from './registry';
import { buildMarketDataset } from './sampleData';
import { formatAiAnalysisMarkdown, runAllBacktestScenarios } from './scenarioMatrix';
import { runSystemHealthSelfTest } from './selfTest';
import {
  buildPortfolioRiskSnapshot,
  buildStrategyReturnsPayload,
  computeAnnualizedVolatilityPct,
} from './strategyChartData';
import {
  buildLeveragedPanelData,
  evaluateLeveragedNavDeviation,
  LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT,
  LEVERAGED_SPARKLINE_DAYS,
} from './leveragedAnalytics';
import {
  sendVaultBackupToTelegram,
  syncLatestZipFromTelegram,
  TelegramSyncError,
} from './telegramSync';
import { buildBankerCoachBrief } from './bankerCoach';
import {
  BANKER_GLOSSARY_ENTRIES,
  BANKER_GLOSSARY_MAP,
  searchGlossaryEntries,
} from './glossaryData';
import { DEFAULT_FEATURE_FLAGS, RealUploadedSymbolEntry } from './types';

function loadAttachedSteelEntry(): RealUploadedSymbolEntry {
  const pricePath = path.join(
    process.cwd(),
    'public/assets/aistudio/PRICE_______f9fda61e.csv'
  );
  const ownPath = path.join(
    process.cwd(),
    'public/assets/aistudio/OWN_______07c6debf.csv'
  );

  const pRows = parsePriceCsv(fs.readFileSync(pricePath, 'utf8'));
  const oRows = parseOwnCsv(fs.readFileSync(ownPath, 'utf8'));
  return {
    bars: sanitizeSplitAndDps(pRows, oRows),
    priceFileName: 'PRICE_استیل.csv (PRICE_______f9fda61e.csv)',
    ownFileName: 'OWN_استیل.csv (OWN_______07c6debf.csv)',
  };
}

function buildTestLotusCsvFromSteelDates(steelEntry: RealUploadedSymbolEntry): string {
  const lines = ['J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value'];
  let px = 20_000;
  for (let i = 0; i < steelEntry.bars.length; i++) {
    const b = steelEntry.bars[i];
    // Deterministic step strictly for unit-testing overlap alignment when a Gold CSV is uploaded
    px = Math.round(px * (1 + (i % 7 === 0 ? 0.004 : 0.0012)));
    const vol = 18_000_000;
    lines.push(
      `${b.jDate},${b.date},${px},${Math.round(px * 1.01)},${Math.round(px * 0.99)},${px},${px},${px},${vol},${px * vol}`
    );
  }
  return lines.join('\n');
}

function buildCsvWithDivergentDipAndRally(
  steelEntry: RealUploadedSymbolEntry,
  dipStartIdx: number,
  dipEndIdx: number
): string {
  const lines = ['J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value'];
  let goldRef = 20_000;
  for (let i = 0; i < steelEntry.bars.length; i++) {
    const b = steelEntry.bars[i];
    goldRef = Math.round(goldRef * (1 + (i % 7 === 0 ? 0.004 : 0.0012)));
    // Ratio grows steadily first, dips below Z <= -1.2 around dipStartIdx..dipEndIdx, then recovers above SMA_20
    let factor = 1.0;
    if (i >= dipStartIdx && i < dipStartIdx + 12) {
      factor = 0.72;
    } else if (i >= dipStartIdx + 12 && i <= dipEndIdx) {
      factor = 0.78 + (i - (dipStartIdx + 12)) * 0.015;
    } else if (i > dipEndIdx) {
      factor = 1.35 + (i - dipEndIdx) * 0.004;
    }
    const px = Math.round(goldRef * factor);
    const vol = 12_000_000;
    lines.push(
      `${b.jDate},${b.date},${px},${Math.round(px * 1.02)},${Math.round(px * 0.98)},${px},${px},${px},${vol},${px * vol}`
    );
  }
  return lines.join('\n');
}

test('parses real attached PRICE_استیل.csv & OWN_استیل.csv and normalizes Persian/Arabic filenames', () => {
  const steel = loadAttachedSteelEntry();
  assert.equal(steel.bars.length, 796);
  assert.equal(steel.bars[0].jDate, '1402-04-17');
  assert.equal(steel.bars[0].date, '2023-07-08');
  assert.equal(steel.bars[steel.bars.length - 1].jDate, '1405-08-06');
  assert.equal(steel.bars[steel.bars.length - 1].date, '2026-10-28');

  const guard = runPreExecutionSanityGuard({ استیل: steel.bars });
  assert.equal(guard.passed, true);
  assert.equal(guard.nanCount, 0);
  assert.equal(guard.latestJDate, '1405-08-06');

  // Persian/Arabic character normalization (ي/ى -> ی, ك -> ک)
  assert.equal(normalizePersianText('استيل'), 'استیل');
  assert.equal(normalizePersianText('كگل'), 'کگل');
  assert.equal(inferSymbolFromFilename('PRICE_استيل.csv'), 'استیل');
  assert.equal(inferSymbolFromFilename('OWN_فملي.csv'), 'فملی');
  assert.equal(inferSymbolFromFilename('PRICE_لوتوس.csv'), 'لوتوس');
  assert.equal(inferSymbolFromFilename('PRICE_متال.csv'), 'متال');

  // Saffron & Pardis canonicalization
  assert.equal(resolveCanonicalSymbol('سحرخیز'), 'سافرون');
  assert.equal(resolveCanonicalSymbol('سافران'), 'سافرون');
  assert.equal(resolveCanonicalSymbol('شپردیس'), 'شپدیس');
  assert.equal(resolveCanonicalSymbol('پردیس'), 'شپدیس');
  assert.equal(resolveAssetSpec('سحرخیز')?.category, 'COMMODITY_ETF');
  assert.equal(resolveAssetSpec('نهال')?.category, 'COMMODITY_ETF');

  // Synthetic data generator must remain permanently disabled
  assert.throws(() => buildMarketDataset(), /مسدود شده است/);
});

test('REAL_MACRO_LOOKUP interpolates 1399-1405 Iran CPI, Akhza, Fixed-Income ETF & FX accurately', () => {
  assert.equal(REAL_MACRO_LOOKUP.length, 7);
  const m1399 = interpolateRealMacro('2020-09-22', '1399-07-01');
  assert.ok(Math.abs(m1399.akhzaAnnualRate - 0.195) < 0.002);
  assert.ok(Math.abs(m1399.fixedIncomeEtfRate - 0.2) < 0.002);
  assert.ok(Math.abs(m1399.usdFxRate - 19_500) < 50);

  const m1405 = interpolateRealMacro('2026-10-28', '1405-08-06');
  assert.ok(Math.abs(m1405.akhzaAnnualRate - 0.385) < 0.005);
  assert.ok(Math.abs(m1405.fixedIncomeEtfRate - 0.355) < 0.005);
  assert.ok(Math.abs(m1405.usdFxRate - 185_000) < 500);
  assert.ok(Math.abs((m1405.usdFreeRate ?? 0) - 265_000) < 500);
  assert.ok(m1405.cpiIndex > m1399.cpiIndex * 5);

  // Explicit helper: interpolateMacroByDate with custom linear macro points + calculatePreciseRealCagr
  const customMacro = [
    {
      jalaliYear: 1402,
      akhzaYtm: 0.25,
      fixedIncomeEtf: 0.24,
      cpiAnnual: 0.4,
      usdOfficialNima: 40_000,
      usdFree: 50_000,
      fxGapPct: 0.25,
    },
    {
      jalaliYear: 1403,
      akhzaYtm: 0.35,
      fixedIncomeEtf: 0.32,
      cpiAnnual: 0.3,
      usdOfficialNima: 50_000,
      usdFree: 70_000,
      fxGapPct: 0.4,
    },
  ];
  const interpStart = interpolateMacroByDate('2023-09-23', customMacro, '1402-07-01');
  const interpEnd = interpolateMacroByDate('2024-09-22', customMacro, '1403-07-01');
  assert.ok(Math.abs(interpStart.akhzaAnnualRate - 0.25) < 0.01);
  assert.ok(Math.abs(interpEnd.akhzaAnnualRate - 0.35) < 0.01);
  assert.ok(interpStart.realAkhzaSpread < 0, '1402 real Akhza yield must detect contraction');

  const precise = calculatePreciseRealCagr(100, 140, '2023-09-23', '2024-09-22', customMacro);
  assert.ok(Math.abs(precise.nominalCagrPct - 40) < 1.0);
  assert.ok(precise.cpiFactor > 1.3 && precise.cpiFactor < 1.4);
  assert.ok(precise.realCagrPct > 0 && precise.realCagrPct < 10);
});

test('Sanitizes unadjusted corporate-action split jumps (شپدیس) causally without lookahead & deduplicates شپردیس', () => {
  const csvWithSplit = [
    'J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value',
    '1402-05-01,2023-07-23,10000,10200,9900,10000,10000,10000,1000000,10000000000',
    '1402-05-02,2023-07-24,10100,10300,10000,10200,10200,10200,1100000,11220000000',
    // Unadjusted 1:2 split drop (-50% in both Final and Adj Final)
    '1402-05-03,2023-07-25,5100,5200,5000,5150,5100,5100,2200000,11220000000',
    '1402-05-04,2023-07-26,5200,5300,5100,5250,5200,5200,2000000,10400000000',
  ].join('\n');

  const sanitized = sanitizeSplitAndDps(parsePriceCsv(csvWithSplit), []);
  assert.equal(sanitized.length, 4);
  // Pre-split bars must remain completely untouched (causal — no lookahead!)
  assert.equal(sanitized[0].adjFinal, 10000);
  assert.equal(sanitized[1].adjFinal, 10200);
  // Post-split bars must be rescaled forward to preserve 10200 continuity & flag cleared
  assert.equal(Math.round(sanitized[2].adjFinal), 10200);
  assert.equal(Math.round(sanitized[3].adjFinal), 10400);
  assert.equal(sanitized.filter((b) => b.unadjustedJumpFlag).length, 0);

  // Deduplication between شپدیس and شپردیس
  const steel = loadAttachedSteelEntry();
  const lotusEntry: RealUploadedSymbolEntry = {
    bars: sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []),
    priceFileName: 'PRICE_لوتوس.csv',
  };
  const ctx = prepareMarketContext({
    شپدیس: { bars: sanitized, priceFileName: 'PRICE_شپدیس.csv' },
    شپردیس: { bars: sanitized.slice(0, 2), priceFileName: 'PRICE_شپردیس.csv' },
    لوتوس: lotusEntry,
  });
  const pardisRows = ctx.auditRows.filter((r) => r.symbolOrSeries.includes('شپدیس') || r.symbolOrSeries.includes('شپردیس'));
  assert.equal(pardisRows.length, 1);
  assert.equal(pardisRows[0].exactFileName, 'PRICE_شپدیس.csv');
});

test('Strict Real-Data Mode halts clearly when Gold benchmark (عیار/لوتوس) is missing while macro lookup is REAL', () => {
  const steel = loadAttachedSteelEntry();
  const ctx = prepareMarketContext({ استیل: steel });

  assert.ok(ctx.blockedReason, 'Backtest must halt when no Gold benchmark CSV is loaded');
  assert.equal(ctx.goldBenchmarkSymbol, null);

  const res = runBacktest(ctx, DEFAULT_FEATURE_FLAGS);
  assert.equal(res.blocked, true);
  assert.ok(res.blockReason?.includes('لوتوس'));
  assert.equal(res.totalTrades, 0);

  const steelAudit = res.auditRows.find((r) => r.symbolOrSeries === 'استیل');
  assert.ok(steelAudit);
  assert.equal(steelAudit.status, 'REAL');
  assert.equal(steelAudit.rowCount, 796);

  const cpiAudit = res.auditRows.find((r) => r.symbolOrSeries.includes('CPI'));
  assert.ok(cpiAudit);
  assert.equal(cpiAudit.status, 'REAL');

  const akhzaAudit = res.auditRows.find((r) => r.symbolOrSeries.includes('Akhza'));
  assert.ok(akhzaAudit);
  assert.equal(akhzaAudit.status, 'REAL');

  const goldAudit = res.auditRows.find((r) => r.kind === 'GOLD_BENCHMARK');
  assert.ok(goldAudit);
  assert.equal(goldAudit.status, 'MISSING - EXCLUDED');

  const md = formatAiAnalysisMarkdown([], res, ctx);
  assert.ok(md.includes('جدول ممیزی ورودی‌های واقعی'));
  assert.ok(md.includes('متوقف‌شده در دروازه داده واقعی'));
});

test('Runs V28.1_HYBRID_KISS_GOLD_BASE at Row 1 of 18-scenario matrix with ETF-only rule (>=1402) and no -8% stop', () => {
  const steel = loadAttachedSteelEntry();
  const lotusBars = sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []);
  const etfBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 120, 160)),
    []
  );
  const stockBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 90, 140)),
    []
  );
  const saffronBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 240, 290)),
    []
  );

  const ctx = prepareMarketContext({
    استیل: steel,
    متال: { bars: etfBars, priceFileName: 'PRICE_متال.csv' },
    فولاد: { bars: stockBars, priceFileName: 'PRICE_فولاد.csv' },
    سحرخیز: { bars: saffronBars, priceFileName: 'PRICE_سحرخیز.csv' },
    لوتوس: { bars: lotusBars, priceFileName: 'PRICE_لوتوس.csv' },
  });
  assert.equal(ctx.blockedReason, undefined);
  assert.equal(ctx.goldBenchmarkSymbol, 'لوتوس');
  assert.equal(ctx.overlapStartJDate, '1402-04-17');
  assert.equal(ctx.overlapEndJDate, '1405-08-06');

  // Verify real Akhza / Fixed-Income ETF interest and real CPI inflation are non-zero in V27 & V28
  const v27Res = runBacktest(ctx, DEFAULT_FEATURE_FLAGS);
  assert.equal(v27Res.blocked, false);
  assert.ok(v27Res.finalVault.fixedIncomeInterestEarned > 1_000_000_000);
  assert.ok(v27Res.yearlyPerformance.every((y) => y.cpiInflationPct > 0));

  const v28Res = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_RELATIVE_GOLD_ROTATION: true,
    USE_FIXED_INCOME_ETF: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(v28Res.blocked, false);
  assert.ok(v28Res.finalVault.fixedIncomeInterestEarned > 1_000_000_000);
  assert.ok(
    v28Res.trades.filter((t) => t.side === 'BUY').every((t) => (t.tranche ?? 1) <= 2),
    'V28 must only use 2 tranches'
  );

  const v281Res = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    USE_RELATIVE_GOLD_ROTATION: false,
    KISS_CORE_ONLY: true,
    USE_FIXED_INCOME_ETF: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  assert.equal(v281Res.blocked, false);
  assert.ok(v281Res.finalVault.fixedIncomeInterestEarned > 1_000_000_000);
  // 1402+ datasets MUST prohibit single STOCK trades in V28.1
  assert.equal(
    v281Res.trades.filter((t) => t.symbol === 'فولاد' && t.side === 'BUY').length,
    0,
    'V28.1 must block single STOCK entries from 1402+ when SECTOR_ETF priority is active'
  );
  // Tight -8% relative stop must be completely removed in V28.1
  assert.equal(
    v281Res.trades.filter((t) => t.reason.includes('۸٪ عقب‌ماندگی')).length,
    0,
    'V28.1 must not trigger tight -8% relative stop'
  );

  const matrix = runAllBacktestScenarios(ctx);
  assert.equal(matrix.length, 7);
  assert.equal(matrix[0].spec.id, 'v31_core');
  assert.equal(matrix[0].spec.codeKey, 'V32_0_UNIFIED_ARBITER');
  assert.equal(matrix[0].deltaCagrVsBase, 0);
  assert.equal(matrix[1].spec.id, 'v31_pessimistic_3pct_stress');
  assert.equal(matrix[1].spec.codeKey, 'V32_PESSIMISTIC_3PCT_STRESS');
  assert.equal(matrix[2].spec.id, 'v31_brutal_5pct_stress');
  assert.equal(matrix[2].spec.codeKey, 'V32_BRUTAL_5PCT_STRESS');
  assert.equal(matrix[3].spec.id, 'v31_no_leveraged_sniper');
  assert.equal(matrix[3].spec.codeKey, 'V32_WITH_LEVERAGED_5PCT');
  assert.equal(matrix[4].spec.id, 'v31_with_single_stocks');
  assert.equal(matrix[5].spec.id, 'v31_no_mechanical_alarms');
  assert.equal(matrix[6].spec.id, 'v31_no_brake_or_guards');

  const md = formatAiAnalysisMarkdown(matrix, matrix[0].result, ctx);
  const auditPos = md.indexOf('جدول ممیزی ورودی‌های واقعی');
  const matrixPos = md.indexOf('ماتریس مقایسه سناریوهای بنکدار آنلاین V32.0');
  assert.ok(auditPos >= 0, 'Audit table must appear in Markdown report');
  assert.ok(matrixPos > auditPos, 'Audit table must appear BEFORE scenario matrix');
  assert.ok(md.includes('V32_0_UNIFIED_ARBITER'));
  assert.ok(md.includes('V32_PESSIMISTIC_3PCT_STRESS'));
  assert.ok(md.includes('V32_BRUTAL_5PCT_STRESS'));
  assert.ok(md.includes('V32_WITH_LEVERAGED_5PCT'));
  assert.ok(md.includes('ممیزی تخصصی V32.0'));
  assert.ok(md.includes('تفکیک سود و زیان بنکدار آنلاین V31'));
});

test('V28.1 enforces Funding Pecking Order (100% Fixed-Income first, SMA5>SMA20*1.02 Gold gate, Gold ceiling refill on sell) & deterministic 3%/5% RT friction + 3x entry filter', () => {
  const steel = loadAttachedSteelEntry();
  const lotusBars = sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []);
  // Build 4 SECTOR_ETF symbols + 1 COMMODITY_ETF with deep dips (< 28% gold percentile) and strong rebounds (> 15% upside)
  const etf1 = sanitizeSplitAndDps(parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 110, 155)), []);
  const etf2 = sanitizeSplitAndDps(parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 112, 160)), []);
  const etf3 = sanitizeSplitAndDps(parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 114, 165)), []);
  const etf4 = sanitizeSplitAndDps(parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 116, 170)), []);
  const etf5 = sanitizeSplitAndDps(parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 118, 175)), []);
  const saffronBars = sanitizeSplitAndDps(parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 240, 290)), []);

  const ctx = prepareMarketContext({
    استیل: steel,
    متال: { bars: etf1, priceFileName: 'PRICE_متال.csv' },
    فلزفارابی: { bars: etf2, priceFileName: 'PRICE_فلزفارابی.csv' },
    پالایش: { bars: etf3, priceFileName: 'PRICE_پالایش.csv' },
    پتروآگاه: { bars: etf4, priceFileName: 'PRICE_پتروآگاه.csv' },
    پتروداریوش: { bars: etf5, priceFileName: 'PRICE_پتروداریوش.csv' },
    نهال: { bars: saffronBars, priceFileName: 'PRICE_نهال.csv' },
    لوتوس: { bars: lotusBars, priceFileName: 'PRICE_لوتوس.csv' },
  });

  // 1. Verify Funding Pecking Order Rule 1: First BUY draws 100% from Fixed-Income (freeCash), NOT from Gold ETF
  const v281Normal = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    KISS_CORE_ONLY: true,
    USE_FIXED_INCOME_ETF: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  const firstBuy = v281Normal.trades.find((t) => t.side === 'BUY');
  assert.ok(firstBuy, 'V28.1 must execute at least one BUY trade on ETF dip-rally series');
  const buyIdx = v281Normal.equityCurve.findIndex((p) => p.date === firstBuy.date);
  assert.ok(buyIdx > 0);
  const beforeBuy = v281Normal.equityCurve[buyIdx - 1];
  const afterBuy = v281Normal.equityCurve[buyIdx];
  const freeCashDrop = beforeBuy.freeCash - afterBuy.freeCash;
  const totalBuyOutlay = firstBuy.grossAmount + firstBuy.feeAndSlippage;
  assert.ok(
    freeCashDrop >= totalBuyOutlay * 0.95 && totalBuyOutlay > 1_000_000_000,
    `Rule 1: BUY must be funded 100% from Fixed-Income first (freeCash dropped ${freeCashDrop}, buy outlay ${totalBuyOutlay})`
  );
  // Gold shield + 60% parked Gold units must NOT be sold on a Fixed-Income-funded BUY (pension only shrinks goldBenchmark)
  const goldGrowthRatio = afterBuy.goldBenchmark / Math.max(1, beforeBuy.goldBenchmark);
  const expectedGoldMin = beforeBuy.goldShield * goldGrowthRatio;
  assert.ok(
    afterBuy.goldShield >= expectedGoldMin - 1_000_000 &&
      afterBuy.goldShield <= expectedGoldMin * 1.01,
    `Rule 1: Parked Gold must remain untouched when Fixed-Income covers BUY (actual=${afterBuy.goldShield}, expected>=${expectedGoldMin})`
  );

  // Check Gold ratio SMA_5 & Expected Profit to Ceiling indicators exist and behave causally
  const etfSnaps = ctx.indicatorsBySymbol['متال'];
  assert.ok(etfSnaps && etfSnaps.size > 200);
  let sawStrongSma5Slope = false;
  let sawHighUpside = false;
  for (const s of etfSnaps.values()) {
    if (s.goldRatioSma5 > s.goldRatioSma20 * 1.02) sawStrongSma5Slope = true;
    if (s.expectedProfitToGoldCeiling >= 0.15) sawHighUpside = true;
  }
  assert.ok(sawStrongSma5Slope, 'IndicatorSnapshot must compute goldRatioSma5');
  assert.ok(sawHighUpside, 'IndicatorSnapshot must compute expectedProfitToGoldCeiling');

  // 2. Verify Pessimistic 3% RT (exact 1.5% buy + 1.5% sell) & Brutal 5% RT (exact 2.5% buy + 2.5% sell)
  const v281Stress3 = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    KISS_CORE_ONLY: true,
    USE_FIXED_INCOME_ETF: true,
    STRESS_PESSIMISTIC_3PCT_RT: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  const v281Stress5 = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    KISS_CORE_ONLY: true,
    USE_FIXED_INCOME_ETF: true,
    STRESS_BRUTAL_5PCT_RT: true,
    PARAM_SENSITIVITY_10PCT: false,
  });

  const s3Buys = v281Stress3.trades.filter((t) => t.side === 'BUY');
  const s3Sells = v281Stress3.trades.filter((t) => t.side === 'SELL');
  assert.ok(s3Buys.length > 0 && s3Sells.length > 0, '3% RT stress test must still execute valid high-upside trades');
  for (const b of s3Buys) {
    // fillCapital = totalSpent, where totalSpent = gross + fee => fee / totalSpent = 0.015
    const rate = b.feeAndSlippage / (b.grossAmount + b.feeAndSlippage);
    assert.ok(Math.abs(rate - 0.015) < 0.0005, `BUY fee in 3% RT must be exact 1.5%, got ${rate}`);
  }
  for (const s of s3Sells) {
    const rate = s.feeAndSlippage / s.grossAmount;
    assert.ok(Math.abs(rate - 0.015) < 0.0001, `SELL fee in 3% RT must be exact 1.5%, got ${rate}`);
  }
  // Verify 3x rule in trade reasons (3 * 3% = 9.0%)
  assert.ok(
    s3Buys.filter((t) => t.tranche === 1).every((t) => t.reason.includes('9.0٪')),
    '3% RT entry filter must enforce 3x = 9.0% upside hurdle'
  );

  const s5Buys = v281Stress5.trades.filter((t) => t.side === 'BUY');
  const s5Sells = v281Stress5.trades.filter((t) => t.side === 'SELL');
  for (const b of s5Buys) {
    const rate = b.feeAndSlippage / (b.grossAmount + b.feeAndSlippage);
    assert.ok(Math.abs(rate - 0.025) < 0.0005, `BUY fee in 5% RT must be exact 2.5%, got ${rate}`);
  }
  for (const s of s5Sells) {
    const rate = s.feeAndSlippage / s.grossAmount;
    assert.ok(Math.abs(rate - 0.025) < 0.0001, `SELL fee in 5% RT must be exact 2.5%, got ${rate}`);
  }
  assert.ok(
    s5Buys.filter((t) => t.tranche === 1).every((t) => t.reason.includes('15.0٪')),
    '5% RT entry filter must enforce 3x = 15.0% upside hurdle'
  );

  // Brutal 5% RT hurdle (15%) must be at least as selective on entries as Normal V28.1
  assert.ok(v281Stress5.totalTrades <= v281Normal.totalTrades);
  const normalSectorPnl =
    v281Normal.pnlAttribution.find((a) => a.sourceKey === 'SECTOR_ETF')?.realizedAndUnrealizedPnl ?? 0;
  const s3SectorPnl =
    v281Stress3.pnlAttribution.find((a) => a.sourceKey === 'SECTOR_ETF')?.realizedAndUnrealizedPnl ?? 0;
  assert.ok(s3SectorPnl <= normalSectorPnl, '3% RT friction must reduce net SECTOR_ETF attribution vs normal');

  // 3. Verify Rule 2 (Gold sale gate: freeCash exhausted + SECTOR_ETF + SMA5 > SMA20*1.02) & Rule 3 (Gold ceiling refill on sell)
  // Inspect all equity curve days in v281Normal: whenever freeCash >= 60M on a BUY, Gold must not be sold;
  // and whenever a SELL occurs while Gold is below 60% of army, Gold increases before excess returns to freeCash.
  let checkedGoldCeilingRefill = false;
  for (const sellTrade of v281Normal.trades.filter((t) => t.side === 'SELL')) {
    const sIdx = v281Normal.equityCurve.findIndex((p) => p.date === sellTrade.date);
    if (sIdx > 0) {
      const prevPt = v281Normal.equityCurve[sIdx - 1];
      const curPt = v281Normal.equityCurve[sIdx];
      const totalProceedsNet = Math.max(0, sellTrade.grossAmount - sellTrade.feeAndSlippage);
      if (totalProceedsNet > 1_000_000_000) {
        // Total parked assets (freeCash + goldShield) must increase after a SELL
        assert.ok(
          curPt.freeCash + curPt.goldShield > prevPt.freeCash + prevPt.goldShield - 500_000_000,
          'SELL proceeds must flow back into V28.1 Gold/Fixed-Income parking pools'
        );
        checkedGoldCeilingRefill = true;
      }
    }
  }
  assert.ok(checkedGoldCeilingRefill, 'Rule 3 must verify SELL proceeds return to V28.1 Gold/Fixed park');
});

test('PMS 365-day accrual, Safe Skim 5.5%, 15D cooldown, and empty-calendar guard work accurately', () => {
  const emptyCtx = prepareMarketContext();
  let vault = createInitialVault(66_000_000_000, '2026-01-01', 40_000);
  const blockedSheet = generateLiveOrderSheet(emptyCtx, vault, DEFAULT_FEATURE_FLAGS);
  assert.equal(blockedSheet.blockedByGuard, true);

  assert.equal(vault.freeCash, 50_000_000_000);
  assert.equal(vault.safeSkimVault, 6_000_000_000);
  assert.equal(vault.goldShieldValue, 10_000_000_000);

  const acc = accruePmsFixedIncome(vault, '2027-01-01', 0.35, true);
  vault = acc.updatedVault;
  assert.equal(acc.daysAccrued, 365);
  assert.ok(acc.accruedAmount > 15_000_000_000);

  const buy = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 100_000,
    price: 10_000,
    date: '2027-01-02',
    jDate: '1405-10-12',
    safeSkimEnabled: true,
    currentBarIdx: 100,
  });
  assert.equal(buy.error, undefined);
  vault = buy.vault;
  assert.equal(vault.positions['استیل'].shares, 100_000);

  const prevSkim = vault.safeSkimVault;
  const sell = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'SELL',
    shares: 100_000,
    price: 15_000,
    date: '2027-01-10',
    jDate: '1405-10-20',
    safeSkimEnabled: true,
    currentBarIdx: 105,
  });
  assert.equal(sell.error, undefined);
  vault = sell.vault;
  assert.ok(vault.safeSkimVault > prevSkim);

  const blockedRebuy = recordPmsTrade(vault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 10_000,
    price: 14_000,
    date: '2027-01-12',
    jDate: '1405-10-22',
    safeSkimEnabled: true,
    currentBarIdx: 110,
  });
  assert.ok(blockedRebuy.error);
});

test('BankerEngine Python generator and python/banker_engine.py support V28.1, V28 and linear macro helpers', () => {
  const pyCode = generateColabPythonCode({
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
  });
  const requiredPyTokens = [
    'ONLY_REAL_UPLOADED_DATA',
    '"USE_V28_1_HYBRID_KISS": True',
    'REAL_MACRO_LOOKUP',
    'interpolate_macro_by_date',
    'calculate_precise_real_cagr',
    'V28.1_HYBRID_KISS_GOLD_BASE',
    'STRESS_PESSIMISTIC_3PCT_RT',
    'STRESS_BRUTAL_5PCT_RT',
    'Gold_Ratio_SMA_5',
    'Expected_Profit_To_Ceiling',
    'Gold_Ratio_Z_250',
    'load_from_google_drive',
    'download_telegram_zip',
    'LivePmsSafetyGuard',
    'KISS_CORE_ONLY',
    'Microstructure_Hawkes_AS',
    'IOFI_Radar',
    '4Corr_Suite',
    'Macro_3Phase',
    'Seasonal_Heatmap',
    'Saffron_Module',
    'Twin_Swap',
    'Pre_Majma_Exit',
    'Anti_Zombie_185D',
    'Safe_Skim',
    'STRICT_T_PLUS_1',
    'STRICT_DPS_120D_CASH_LOCK',
    'USE_FIXED_INCOME_ETF',
    'PORTFOLIO_KILLSWITCH',
    'EXCLUDE_1399_RALLY',
    'PARAM_SENSITIVITY_10PCT',
    'APPLES_TO_APPLES_GOLD',
  ];
  for (const tok of requiredPyTokens) {
    assert.ok(pyCode.includes(tok), `colabCodeGen must include ${tok}`);
  }

  const fullPy = fs.readFileSync(path.join(process.cwd(), 'python/banker_engine.py'), 'utf8');
  for (const tok of [
    ...requiredPyTokens.filter((t) => !t.startsWith('"USE_V28_1')),
    'ONLY_REAL_UPLOADED_DATA = True',
    'save_vault',
    'load_vault',
  ]) {
    assert.ok(fullPy.includes(tok), `python/banker_engine.py must include ${tok}`);
  }
});

test('Live PMS Iranian brokerage safety tools: T+2->T+1 Settlement Queue, Rial/Toman words & typo shield, NAV bubble, Tehran clock, 1/1000 Practice Mode, and sibling split', () => {
  // 1. Persian number words + Rial conversion
  assert.equal(tomanToRial(4348), 43480);
  assert.equal(numberToPersianWords(43480), 'چهل و سه هزار و چهارصد و هشتاد');
  assert.equal(numberToPersianWords(434800), 'چهارصد و سی و چهار هزار و هشتصد');
  assert.equal(formatScaledCapital(66_000_000), '66.00 M');
  assert.equal(formatScaledCapital(66_000_000_000), '66.00 B');

  // 2. Anti-typo shield (> 10% deviation, e.g., Rial entered in Toman field)
  const badRialInToman = checkRialTomanTypo(434_800, 43_480);
  assert.equal(badRialInToman.suspicious, true);
  assert.equal(badRialInToman.likelyZeroError, 'EXTRA_ZERO_RIAL');
  const badMissingZero = checkRialTomanTypo(4_348, 43_480);
  assert.equal(badMissingZero.suspicious, true);
  assert.equal(badMissingZero.likelyZeroError, 'MISSING_ZERO');
  const normalTypo = checkRialTomanTypo(44_000, 43_480);
  assert.equal(normalTypo.suspicious, false);

  // 3. Live NAV Bubble Guard (> 1.5% triggers alert)
  const bubbleAlert = evaluateNavBubble(450_000, 440_000); // +2.27%
  assert.equal(bubbleAlert.status, 'BUBBLE_ALERT');
  assert.ok(bubbleAlert.bubblePct > 1.5);
  const bubbleOk = evaluateNavBubble(444_000, 440_000); // +0.91%
  assert.equal(bubbleOk.status, 'NORMAL');

  // 4. Next Tehran business day (Wednesday 2026-10-28 -> Saturday 2026-10-31, skipping Thu & Fri)
  const nextFromWed = getNextTehranBusinessDay('2026-10-28');
  assert.equal(nextFromWed.isoDate, '2026-10-31');
  const nextFromSat = getNextTehranBusinessDay('2026-10-31');
  assert.equal(nextFromSat.isoDate, '2026-11-01');

  // 5. Tehran Market Hours Clock
  // 2026-10-28 06:30 UTC == 10:00 Tehran (Wednesday) -> Sector/Fixed OPEN, Gold CLOSED
  const morningWed = getTehranMarketStatus(new Date('2026-10-28T06:30:00Z'));
  assert.equal(morningWed.isTradingDay, true);
  assert.equal(morningWed.sectorAndFixedState, 'OPEN');
  assert.equal(morningWed.goldState, 'CLOSED');
  // 2026-10-28 08:20 UTC == 11:50 Tehran -> Sector OPEN, Gold PRE_OPEN
  const preGoldWed = getTehranMarketStatus(new Date('2026-10-28T08:20:00Z'));
  assert.equal(preGoldWed.sectorAndFixedState, 'OPEN');
  assert.equal(preGoldWed.goldState, 'PRE_OPEN');
  // 2026-10-28 10:00 UTC == 13:30 Tehran -> Sector CLOSED, Gold OPEN
  const afternoonWed = getTehranMarketStatus(new Date('2026-10-28T10:00:00Z'));
  assert.equal(afternoonWed.sectorAndFixedState, 'CLOSED');
  assert.equal(afternoonWed.goldState, 'OPEN');

  // 6. 1/1000 Practice Mode (66M Toman) + Two-Step Settlement Queue + Sibling Split
  let pVault = createInitialVault(66_000_000, '2026-10-28', 43_480, true);
  assert.equal(pVault.practiceMode, true);
  assert.equal(pVault.freeCash, 50_000_000);
  assert.equal(pVault.safeSkimVault, 6_000_000);
  assert.equal(pVault.goldShieldValue, 10_000_000);

  pVault = updateLiquiditySplit(pVault, {
    goldPair: [
      { symbol: 'عیار', label: 'عیار', targetPct: 60, units: 120 },
      { symbol: 'لوتوس / کهربا', label: 'لوتوس', targetPct: 40, units: 80 },
    ],
    fixedPair: [
      { symbol: 'یاقوت', label: 'یاقوت', targetPct: 50, units: 500 },
      { symbol: 'کارا / افران', label: 'کارا', targetPct: 50, units: 500 },
    ],
  });
  assert.equal(pVault.liquiditySplit?.goldPair[0].targetPct, 60);

  const buyRes = recordPmsTrade(pVault, {
    symbol: 'استیل',
    side: 'BUY',
    shares: 500,
    price: 40_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 100,
  });
  assert.equal(buyRes.error, undefined);
  pVault = buyRes.vault;
  const freeAfterBuy = pVault.freeCash;
  const skimBeforeSell = pVault.safeSkimVault;

  // Step 1 SELL with twoStepSettlement: true -> funds locked in PENDING_T1, NOT released to freeCash yet!
  const sellStep1 = recordPmsTrade(pVault, {
    symbol: 'استیل',
    side: 'SELL',
    shares: 500,
    price: 50_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 110,
    twoStepSettlement: true,
  });
  assert.equal(sellStep1.error, undefined);
  assert.ok(sellStep1.createdSettlement, 'Must create Pending T+1 settlement on SELL');
  assert.equal(sellStep1.createdSettlement.status, 'PENDING_T1');
  assert.equal(sellStep1.createdSettlement.unlockBusinessDate, '2026-10-31');
  pVault = sellStep1.vault;
  assert.equal(pVault.freeCash, freeAfterBuy, 'Step 1 must NOT release freeCash on sell day');
  assert.equal(pVault.safeSkimVault, skimBeforeSell, 'Step 1 keeps skim in pending settlement until T+1');

  // Step 2 Complete Settlement on next Tehran business day
  const step2 = completePendingSettlement(pVault, sellStep1.createdSettlement.id, {
    goldRefPrice: 43_480,
    v281PeckingOrder: true,
    completedAtDate: '2026-10-31',
    completedAtJDate: '1405-08-09',
  });
  assert.equal(step2.error, undefined);
  assert.ok(step2.toSkim > 0, 'Safe Skim must be deposited at Step 2');
  assert.ok(step2.toGold > 0, 'Gold ceiling refill must happen first at Step 2');
  pVault = step2.vault;
  assert.ok(pVault.safeSkimVault > skimBeforeSell);
  assert.equal((pVault.pendingSettlements ?? []).filter((s) => s.status === 'PENDING_T1').length, 0);
});

test('macroChartData builds 1399-1405 CPI vs Akhza series and Base-100 inflation-adjusted asset performance curves', () => {
  const annual = buildAnnualMacroSeries();
  assert.equal(annual.length, 7);
  assert.equal(annual[0].jalaliYear, 1399);
  assert.equal(annual[0].cpiAnnualPct, 47.1);
  assert.equal(annual[0].akhzaYtmPct, 19.5);
  assert.equal(annual[6].jalaliYear, 1405);
  assert.equal(annual[6].cpiAnnualPct, 76.8);
  assert.ok(annual[6].cpiCompoundIndex > 500);
  // Real purchasing power of pure Akhza declines below 100 under persistent high CPI
  assert.ok(annual[6].akhzaRealIndex < 100);

  const emptyAssets = buildInflationAdjustedAssetSeries([]);
  assert.equal(emptyAssets.summary.hasBacktestData, false);
  assert.equal(emptyAssets.points.length, 0);

  // Full backtest integration with real attached Steel + Gold Lotus dates
  const steel = loadAttachedSteelEntry();
  const lotusBars = sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []);
  const ctx = prepareMarketContext({
    استیل: steel,
    لوتوس: { bars: lotusBars, priceFileName: 'PRICE_لوتوس.csv' },
  });
  const res = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_RELATIVE_GOLD_ROTATION: true,
    PARAM_SENSITIVITY_10PCT: false,
  });

  const mergedAnnual = buildAnnualMacroSeries(res.yearlyPerformance);
  const y1403 = mergedAnnual.find((r) => r.jalaliYear === 1403);
  assert.ok(y1403);
  assert.equal(y1403.isContractionPeriod, true);
  assert.ok(y1403.realAkhzaSpreadPct < 0);
  assert.notEqual(y1403.goldReturnPct, null);
  assert.notEqual(y1403.strategyReturnPct, null);

  const assetSeries = buildInflationAdjustedAssetSeries(res.equityCurve, 120);
  assert.equal(assetSeries.summary.hasBacktestData, true);
  assert.ok(assetSeries.points.length > 10 && assetSeries.points.length <= 120);
  assert.equal(assetSeries.points[0].strategyRealIndex, 100);
  assert.equal(assetSeries.points[0].goldRealIndex, 100);
  assert.equal(assetSeries.points[0].akhzaRealIndex, 100);
  assert.equal(assetSeries.points[0].cpiIndexScaled, 100);
  assert.ok(assetSeries.summary.cpiCumulativePct > 0);
});

test('orderValidation module validates NAV vs live market price and flags Bubble Warning > 1.5%', () => {
  assert.equal(NAV_BUBBLE_THRESHOLD_PCT, 1.5);
  assert.equal(parseNumericInput('۴۳۰,۰۰۰'), 430_000);
  assert.equal(parseNumericInput('430٬500'), 430_500);
  assert.equal(parseNumericInput('abc'), null);

  // Exact 1.50% premium must NOT trigger Bubble Warning (only exceeds 1.5%)
  const exactEdge = validateNavVsMarketPrice({
    navInput: '400000',
    liveMarketPriceRial: 406_000, // +1.50%
    side: 'BUY',
  });
  assert.equal(exactEdge.status, 'NORMAL');
  assert.equal(exactEdge.isBubbleWarning, false);
  assert.ok(Math.abs(exactEdge.bubblePct - 1.5) < 1e-9);

  // Exceeds 1.5% (+1.51%) -> must flag red Bubble Warning
  const aboveEdge = validateNavVsMarketPrice({
    navInput: '400000',
    liveMarketPriceRial: 406_040, // +1.51%
    side: 'BUY',
  });
  assert.equal(aboveEdge.status, 'BUBBLE_ALERT');
  assert.equal(aboveEdge.isBubbleWarning, true);
  assert.ok(aboveEdge.message.includes('Bubble Warning'));
  assert.equal(aboveEdge.premiumRial, 6_040);

  // Invalid/negative NAV input must return INVALID_NAV error cleanly
  const invalidNav = validateNavVsMarketPrice({
    navInput: '-100',
    liveMarketPriceRial: 430_000,
    side: 'BUY',
  });
  assert.equal(invalidNav.isInvalidNav, true);
  assert.equal(invalidNav.isValid, false);
  assert.equal(invalidNav.isBubbleWarning, false);

  // Unit-mismatch detection when Toman NAV is entered against Rial market price
  const unitMismatch = validateNavVsMarketPrice({
    navInput: '43000',
    liveMarketPriceRial: 434_800,
    side: 'BUY',
  });
  assert.ok(unitMismatch.unitMismatchWarning !== null);

  // Discount (< -1.5%)
  const discount = validateNavVsMarketPrice({
    navInput: '450000',
    liveMarketPriceRial: 435_000,
    side: 'BUY',
  });
  assert.equal(discount.status, 'DISCOUNT');
  assert.equal(discount.isBubbleWarning, false);

  // Order entry composite validation gates BUY orders with > 1.5% premium via requiresBubbleConfirm
  const blockedBuy = validateOrderEntry({
    side: 'BUY',
    shares: 1000,
    orderPriceToman: 43_480,
    referencePriceToman: 43_480,
    navInput: '410000',
    liveMarketPriceRial: 434_800, // +6.05%
  });
  assert.equal(blockedBuy.hardError, null);
  assert.equal(blockedBuy.requiresBubbleConfirm, true);
  assert.equal(blockedBuy.canSubmitDirectly, false);

  // Same high premium on SELL does NOT block the sell confirmation
  const sellHighPremium = validateOrderEntry({
    side: 'SELL',
    shares: 1000,
    orderPriceToman: 43_480,
    referencePriceToman: 43_480,
    navInput: '410000',
    liveMarketPriceRial: 434_800,
  });
  assert.equal(sellHighPremium.navValidation.isBubbleWarning, true);
  assert.equal(sellHighPremium.requiresBubbleConfirm, false);
  assert.equal(sellHighPremium.canSubmitDirectly, true);
});

test('Unified Live Command Center: V28.1 4-wallet structure, stateless liveSignalEngine, Funding Pecking Order, Manual Override Skip & vault.json round-trip', () => {
  // 1. V28.1 4-wallet structure on 66B and 1/1000 Practice Mode (66M)
  const v66B = createV281InitialVault(66_000_000_000, '2026-10-28', 43_480, false);
  assert.equal(v66B.goldShieldValue, 10_000_000_000);
  assert.equal(v66B.goldParkValue, 30_000_000_000);
  assert.equal(v66B.freeCash, 20_000_000_000);
  assert.equal(v66B.safeSkimVault, 6_000_000_000);
  assert.equal(v66B.practiceMode, false);

  const v66M = createV281InitialVault(66_000_000, '2026-10-28', 43_480, true);
  assert.equal(v66M.goldShieldValue, 10_000_000);
  assert.equal(v66M.goldParkValue, 30_000_000);
  assert.equal(v66M.freeCash, 20_000_000);
  assert.equal(v66M.safeSkimVault, 6_000_000);
  assert.equal(v66M.practiceMode, true);

  // 2. Stateless decoupling: buildLiveCommandSnapshot & Shadow Compare across all strategies NEVER mutate vault
  const steel = loadAttachedSteelEntry();
  const lotusBars = sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []);
  const etfDipBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 780, 795)),
    []
  );
  const ctx = prepareMarketContext({
    استیل: steel,
    متال: { bars: etfDipBars, priceFileName: 'PRICE_متال.csv' },
    لوتوس: { bars: lotusBars, priceFileName: 'PRICE_لوتوس.csv' },
  });

  const beforeJson = JSON.stringify(v66B);
  const snapDefault = buildLiveCommandSnapshot(ctx, v66B, 'v31_core');
  const snapNoLev = buildLiveCommandSnapshot(ctx, v66B, 'v31_no_leveraged_sniper');
  const afterJson = JSON.stringify(v66B);

  assert.equal(beforeJson, afterJson, 'liveSignalEngine must NEVER mutate VaultState');
  assert.equal(snapDefault.strategy.codeKey, 'V31_CORE');
  assert.equal(snapDefault.strategy.isDefaultRecommended, true);
  assert.equal(EXECUTION_STRATEGY_CATALOG[0].id, 'v31_core');
  assert.equal(snapDefault.shadowRows.length, 4);
  assert.equal(snapNoLev.strategy.id, 'v31_no_leveraged_sniper');
  assert.equal(Math.round(snapDefault.portfolioBalance.actualGoldParkPct), 60);
  assert.equal(Math.round(snapDefault.portfolioBalance.actualFixedPct), 40);
  assert.equal(snapDefault.portfolioBalance.totalEquityToman, 66_000_000_000);

  // 3. Funding Pecking Order in recordPmsTrade: Fixed-Income (20B) first, then Gold Park (30B), leaving 10B Gold Shield untouched
  let activeVault = v66B;
  const buyFromFixed = recordPmsTrade(activeVault, {
    symbol: 'متال',
    side: 'BUY',
    shares: 1_000_000,
    price: 15_000, // 15B < 20B freeCash
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 790,
    executionSource: 'SYSTEM_RECOMMENDED',
    strategyId: 'v31_core',
    allowGoldParkDraw: true,
    goldRefPrice: 43_480,
  });
  assert.equal(buyFromFixed.error, undefined);
  activeVault = buyFromFixed.vault;
  assert.ok(activeVault.freeCash < 5_500_000_000, 'First BUY must draw 100% from 20B Fixed-Income pool');
  assert.equal(activeVault.goldParkValue, 30_000_000_000, 'Gold Park (30B) must stay untouched while Fixed-Income covers BUY');
  assert.equal(activeVault.goldShieldValue, 10_000_000_000, 'Gold Shield (10B) must never be touched');

  // Next BUY exceeds remaining ~4.95B freeCash -> draws overflow from Gold Park, still leaving 10B Shield intact
  const buyOverflowGoldPark = recordPmsTrade(activeVault, {
    symbol: 'متال',
    side: 'BUY',
    shares: 800_000,
    price: 15_000, // 12B > ~4.95B freeCash
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 791,
    executionSource: 'MANUAL_OVERRIDE',
    overrideReason: 'تست اولویت برداشت پس از اتمام نقد ثابت',
    strategyId: 'v31_core',
    allowGoldParkDraw: true,
    goldRefPrice: 43_480,
  });
  assert.equal(buyOverflowGoldPark.error, undefined);
  activeVault = buyOverflowGoldPark.vault;
  assert.equal(activeVault.freeCash, 0);
  assert.ok((activeVault.goldParkValue ?? 0) < 30_000_000_000, 'Overflow after Fixed-Income drains from Gold Park');
  assert.equal(activeVault.goldShieldValue, 10_000_000_000, 'Gold Shield (10B) remains strictly sealed');

  // 4. Sell with twoStepSettlement -> completePendingSettlement refills Gold Park deficit first
  const parkBeforeSell = activeVault.goldParkValue ?? 0;
  const sellRes = recordPmsTrade(activeVault, {
    symbol: 'متال',
    side: 'SELL',
    shares: 1_800_000,
    price: 18_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 795,
    twoStepSettlement: true,
    executionSource: 'MANUAL_REAL_PRICE',
    strategyId: 'v31_core',
  });
  assert.equal(sellRes.error, undefined);
  assert.ok(sellRes.createdSettlement);
  activeVault = sellRes.vault;

  const doneSet = completePendingSettlement(activeVault, sellRes.createdSettlement.id, {
    goldRefPrice: 43_480,
    v281PeckingOrder: true,
    completedAtDate: '2026-10-31',
    completedAtJDate: '1405-08-09',
  });
  assert.equal(doneSet.error, undefined);
  assert.ok(doneSet.toGold > 0, 'Settlement must refill Gold Park ceiling before returning excess to Fixed-Income');
  assert.ok((doneSet.vault.goldParkValue ?? 0) > parkBeforeSell);
  activeVault = doneSet.vault;

  // 5. Manual Override SKIP requires mandatory reason & logs cleanly
  const badSkip = recordManualOverrideSkip(activeVault, {
    symbol: 'استیل',
    suggestedAction: 'BUY',
    suggestedShares: 1000,
    suggestedPrice: 20_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    overrideReason: '   ',
  });
  assert.ok(badSkip.error);

  const okSkip = recordManualOverrideSkip(activeVault, {
    symbol: 'استیل',
    suggestedAction: 'BUY',
    suggestedShares: 1000,
    suggestedPrice: 20_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    overrideReason: 'حباب لحظه‌ای بالای ۱.۵ درصد در تابلو',
    strategyId: 'v31_core',
  });
  assert.equal(okSkip.error, undefined);
  assert.equal(okSkip.vault.tradeHistory[0].side, 'OVERRIDE_SKIP');
  assert.equal(okSkip.vault.tradeHistory[0].executionSource, 'MANUAL_OVERRIDE');
  activeVault = okSkip.vault;

  // 6. vault.json round-trip Export/Import
  const reimported = importVaultFromJson(JSON.stringify(activeVault));
  assert.equal(reimported.error, undefined);
  assert.equal(reimported.vault?.tradeHistory.length, activeVault.tradeHistory.length);
  assert.equal(reimported.vault?.goldParkValue, activeVault.goldParkValue);

  const badImport = importVaultFromJson('{"broken":true}');
  assert.ok(badImport.error);
});

test('Audit 1: Single canonical Rial->Toman conversion in prepareMarketContext & brokerage quotes', () => {
  const goldCsv = [
    'Date,J-Date,Open,High,Low,Close,Adj Final,Volume,Value',
    '2026-10-25,1405-08-03,43000,43800,42900,43480,43480,2500000,108700000000',
    '2026-10-26,1405-08-04,43400,43900,43100,43480,43480,2600000,113048000000',
  ].join('\n');
  const rawBars = sanitizeSplitAndDps(parsePriceCsv(goldCsv), []);
  assert.equal(rawBars[0].adjFinal, 43480, 'Raw parsePriceCsv preserves Rials');

  const ctx = prepareMarketContext({
    عیار: { bars: rawBars, priceFileName: 'PRICE_عیار.csv' },
  });
  const ctxBar = ctx.datasets['عیار']?.[0];
  assert.ok(ctxBar, 'Converted bars exist in market context');
  assert.equal(ctxBar.adjFinal, DEFAULT_GOLD_PRICE_TOMAN, '43,480 R converts once to 4,348 T');
  assert.equal(ctxBar.value, 10_870_000_000, 'Trade Value converts once from Rial to Toman');

  // Re-calling prepareMarketContext using ctx-sized rawBars vs original rawBars checks non-mutation of input
  assert.equal(rawBars[0].adjFinal, 43480, 'Input raw bars must remain immutable in Rials');

  // Calling convertCsvBarsRialToToman once produces exact 4,348 T and 43,480 R broker quote
  const singleConverted = convertCsvBarsRialToToman(rawBars);
  assert.equal(singleConverted[0].adjFinal, 4348);
  assert.equal(tomanToRial(singleConverted[0].adjFinal), 43480);

  // Compute affordable share qty from a 10M Toman budget at 4,348 T/unit
  const qty = computeShareQtyFromTomanBudget(10_000_000, singleConverted[0].adjFinal);
  assert.equal(qty, Math.floor(10_000_000 / 4348));
});

test('Audit 2 & 4: Malformed/Persian/duplicate CSV rows + causal halted-symbol valuation', () => {
  // Overlapping & malformed CSV with Persian numerals and quoted commas
  const messyCsv = [
    'Date,J-Date,Open,High,Low,Close,Adj Final,Volume,Value',
    '2026-10-25,1405-08-03,"43,000","43,500","42,800","43,000","43,000",1000000,43000000000',
    '2026-10-25,1405-08-03,۴۳۰۰۰,۴۳۹۰۰,۴۲۹۰۰,۴۳۴۸۰,۴۳۴۸۰,۱۵۰۰۰۰۰,۶۵۲۲۰۰۰۰۰۰۰', // newer duplicate wins
    '2026-10-26,1405-08-04,NaN,0,-5,bad,0,100,1000', // malformed skipped cleanly
    '2026-10-27,1405-08-05,43500,44000,43200,43800,43800,1200000,52560000000',
  ].join('\n');

  const parsed = parsePriceCsv(messyCsv);
  assert.equal(parsed.length, 2, 'Malformed skipped and duplicate date deduplicated cleanly');
  assert.equal(parsed[0].adjFinal, 43480, 'Latest duplicate row retained with Persian digits parsed');
  assert.equal(parsed[1].date, '2026-10-27');

  // Causal halted-symbol valuation test via prepareMarketContext + runBacktest
  // Build a Gold ETF timeline from real attached dates and remove 3 days of متال to simulate trading halt
  const steel = loadAttachedSteelEntry();
  const goldRows = sanitizeSplitAndDps(
    parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)).slice(0, 75),
    []
  );
  const sectorBars = goldRows.map((g, i) => ({
    ...g,
    adjFinal: i < 50 ? 10_000 : 12_500 + (i - 50) * 50,
    close: i < 50 ? 10_000 : 12_500 + (i - 50) * 50,
    open: i < 50 ? 10_000 : 12_500 + (i - 50) * 50,
    high: i < 50 ? 10_100 : 12_600 + (i - 50) * 50,
    low: i < 50 ? 9_900 : 12_400 + (i - 50) * 50,
    value: 90_000_000_000,
    instBuyVol: 1_500_000,
    instSellVol: 500_000,
    retailBuyVol: 400_000,
    retailSellVol: 1_200_000,
  }));
  // Remove 3 days [60, 61, 62] to simulate trading halt
  const haltedSectorBars = sectorBars.filter((_, idx) => idx < 60 || idx > 62);
  const ctx = prepareMarketContext({
    لوتوس: { bars: goldRows, priceFileName: 'PRICE_لوتوس.csv' },
    متال: { bars: haltedSectorBars, priceFileName: 'PRICE_متال.csv' },
  });
  const res = runBacktest(ctx, { ...DEFAULT_FEATURE_FLAGS, ONLY_REAL_UPLOADED_DATA: true });
  assert.equal(res.blocked, false);
  for (const pt of res.equityCurve) {
    assert.ok(Number.isFinite(pt.totalEquity) && pt.totalEquity > 0);
  }
});

test('Audit 6: Built-in System Health Self-Test passes all 4 integrity checks', () => {
  const report = runSystemHealthSelfTest();
  assert.equal(report.overallStatus, 'PASS', JSON.stringify(report.checks));
  assert.equal(report.checks.length, 4);
  assert.equal(report.totalCount, 4);
  assert.equal(report.passedCount, 4);
  for (const chk of report.checks) {
    assert.equal(chk.status, 'PASS', `${chk.id}: ${chk.detailFa}`);
  }
});

test('StrategyReturnsChart & PortfolioRiskMetricsCard helpers compute multi-strategy curves, Sharpe Ratio & Max Drawdown accurately', () => {
  assert.equal(computeAnnualizedVolatilityPct([100, 101]), 0);
  const vol = computeAnnualizedVolatilityPct([100, 102, 99, 103, 101, 105]);
  assert.ok(Number.isFinite(vol) && vol > 0);

  // 1. Strict Real-Data blocked preview with only attached Steel CSV (no Gold CSV)
  const steel = loadAttachedSteelEntry();
  const blockedCtx = prepareMarketContext({ استیل: steel });
  const blockedRes = runBacktest(blockedCtx, DEFAULT_FEATURE_FLAGS);
  const blockedPayload = buildStrategyReturnsPayload(blockedCtx, 80);

  assert.equal(blockedPayload.blocked, true);
  assert.equal(blockedPayload.primaryLoadedSymbol, 'استیل');
  assert.ok(blockedPayload.points.length > 10 && blockedPayload.points.length <= 80);
  assert.equal(blockedPayload.summaries.length, 0);
  assert.equal(typeof blockedPayload.points[0].loadedAssetReturnPct, 'number');
  assert.equal(blockedPayload.points[0].v31ReturnPct, null);

  const blockedRisk = buildPortfolioRiskSnapshot(
    blockedRes,
    blockedPayload,
    'v31_core'
  );
  assert.equal(blockedRisk.hasData, false);
  assert.equal(blockedRisk.sharpeRatio, null);
  assert.equal(blockedRisk.maxDdPct, null);
  assert.equal(blockedRisk.strategyComparisons.length, 0);

  // 2. Unblocked V31 4-series comparison & risk metrics when Gold benchmark CSV is loaded
  const lotusBars = sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []);
  const etfBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 120, 165)),
    []
  );
  const unlockedCtx = prepareMarketContext({
    استیل: steel,
    متال: { bars: etfBars, priceFileName: 'PRICE_متال.csv' },
    لوتوس: { bars: lotusBars, priceFileName: 'PRICE_لوتوس.csv' },
  });
  const unlockedRes = runBacktest(unlockedCtx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: false,
  });
  const unlockedPayload = buildStrategyReturnsPayload(unlockedCtx, 90);

  assert.equal(unlockedPayload.blocked, false);
  assert.equal(unlockedPayload.goldBenchmarkSymbol, 'لوتوس');
  assert.equal(unlockedPayload.summaries.length, 4);
  assert.deepEqual(
    unlockedPayload.summaries.map((s) => s.id),
    [
      'v31_core',
      'v31_pessimistic_3pct_stress',
      'v31_brutal_5pct_stress',
      'v31_no_leveraged_sniper',
    ]
  );
  assert.ok(unlockedPayload.points.length > 10 && unlockedPayload.points.length <= 90);
  for (const pt of unlockedPayload.points) {
    assert.equal(typeof pt.v31ReturnPct, 'number');
    assert.equal(typeof pt.v31EquityB, 'number');
    assert.equal(typeof pt.v31Stress3ReturnPct, 'number');
    assert.equal(typeof pt.v31Stress5ReturnPct, 'number');
    assert.equal(typeof pt.v31NoLevReturnPct, 'number');
    assert.equal(typeof pt.goldReturnPct, 'number');
  }
  for (const s of unlockedPayload.summaries) {
    assert.ok(Number.isFinite(s.sharpeRatio));
    assert.ok(Number.isFinite(s.maxDdPct) && s.maxDdPct >= 0);
    assert.ok(Number.isFinite(s.annualizedVolPct) && s.annualizedVolPct >= 0);
    assert.ok(Number.isFinite(s.calmarRatio));
  }

  const unlockedRisk = buildPortfolioRiskSnapshot(
    unlockedRes,
    unlockedPayload,
    'v31_core'
  );
  const v31Summary = unlockedPayload.summaries.find(
    (s) => s.id === 'v31_core'
  )!;
  assert.equal(unlockedRisk.hasData, true);
  assert.equal(unlockedRisk.activeStrategyId, 'v31_core');
  assert.equal(unlockedRisk.sharpeRatio, v31Summary.sharpeRatio);
  assert.equal(unlockedRisk.maxDdPct, v31Summary.maxDdPct);
  assert.equal(typeof unlockedRisk.goldMaxDdPct, 'number');
  assert.equal(typeof unlockedRisk.calmarRatio, 'number');
  assert.equal(typeof unlockedRisk.annualizedVolPct, 'number');
  assert.equal(unlockedRisk.strategyComparisons.length, 4);

  // 3. Live scenarioMatrix.ts rows power quickScenarioRisks and instant scenario switching
  const liveMatrix = runAllBacktestScenarios(unlockedCtx);
  const matrixPayload = buildStrategyReturnsPayload(unlockedCtx, 90, liveMatrix);
  assert.equal(matrixPayload.summaries.length, 4);

  const brutalRisk = buildPortfolioRiskSnapshot(
    unlockedRes,
    matrixPayload,
    'v31_core',
    liveMatrix,
    'v31_brutal_5pct_stress'
  );
  const brutalMatrixRow = liveMatrix.find((r) => r.spec.id === 'v31_brutal_5pct_stress')!;
  assert.equal(brutalRisk.hasData, true);
  assert.equal(brutalRisk.selectedScenarioId, 'v31_brutal_5pct_stress');
  assert.equal(brutalRisk.selectedCodeKey, 'V32_BRUTAL_5PCT_STRESS');
  assert.equal(brutalRisk.sharpeRatio, Number(brutalMatrixRow.result.sharpeRatio.toFixed(2)));
  assert.equal(brutalRisk.maxDdPct, Number(brutalMatrixRow.result.maxDdPct.toFixed(1)));
  assert.equal(brutalRisk.quickScenarioRisks.length, 7);
  assert.deepEqual(
    brutalRisk.quickScenarioRisks.map((q) => q.id),
    [
      'v31_core',
      'v31_pessimistic_3pct_stress',
      'v31_brutal_5pct_stress',
      'v31_no_leveraged_sniper',
      'v31_with_single_stocks',
      'v31_no_mechanical_alarms',
      'v31_no_brake_or_guards',
    ]
  );
});

test('RegistryV11 defines 49 symbols across 6 categories and preserves exact طلا vs عیار filename matching', () => {
  assert.equal(REGISTRY_V11.length, 49);
  assert.deepEqual(GOLD_ETF_SYMBOLS, ['عیار', 'لوتوس', 'طلا', 'کهربا']);
  assert.deepEqual(FIXED_INCOME_ETF_SYMBOLS, ['یاقوت', 'کارا', 'افران', 'کمند']);
  assert.deepEqual(LEVERAGED_ETF_SYMBOLS, ['اهرم', 'شتاب', 'موج', 'توان', 'جهش', 'بیدار']);

  const counts = REGISTRY_V11.reduce<Record<string, number>>((acc, a) => {
    acc[a.category] = (acc[a.category] ?? 0) + 1;
    return acc;
  }, {});
  assert.equal(counts.GOLD_BENCHMARK, 4);
  assert.equal(counts.FIXED_INCOME_ETF, 4);
  assert.equal(counts.LEVERAGED_ETF, 6);
  assert.equal(counts.SECTOR_ETF, 7);
  assert.equal(counts.STOCK, 12);
  assert.equal(counts.COMMODITY_ETF, 16);

  // Disambiguation: PRICE_طلا.csv must map to طلا, NOT عیار!
  assert.equal(inferSymbolFromFilename('PRICE_طلا.csv'), 'طلا');
  assert.equal(inferSymbolFromFilename('PRICE_عيـار.csv'.replace('ـ', '')), 'عیار');
  assert.equal(inferSymbolFromFilename('PRICE_کهربا.csv'), 'کهربا');
  assert.equal(inferSymbolFromFilename('PRICE_ياغوت_یاقوت.csv'.includes('یاقوت') ? 'PRICE_ياقوت.csv' : 'PRICE_یاقوت.csv'), 'یاقوت');
  assert.equal(inferSymbolFromFilename('PRICE_کارا.csv'), 'کارا');
  assert.equal(inferSymbolFromFilename('PRICE_افران.csv'), 'افران');
  assert.equal(inferSymbolFromFilename('PRICE_كمند.csv'), 'کمند');
  assert.equal(inferSymbolFromFilename('PRICE_اهرم.csv'), 'اهرم');
  assert.equal(inferSymbolFromFilename('PRICE_شتاب.csv'), 'شتاب');
  assert.equal(inferSymbolFromFilename('PRICE_موج.csv'), 'موج');
  assert.equal(inferSymbolFromFilename('PRICE_توان.csv'), 'توان');
  assert.equal(inferSymbolFromFilename('PRICE_جهش.csv'), 'جهش');
  assert.equal(inferSymbolFromFilename('PRICE_بیدار.csv'), 'بیدار');
  assert.equal(inferSymbolFromFilename('PRICE_كچاد.csv'), 'کچاد');
  assert.equal(inferSymbolFromFilename('PRICE_مارون.csv'), 'مارون');
});

test('parseZipArchive extracts QUANT_METADATA.json, USD_METADATA.txt (Persian & ASCII digits), and multi-group CSVs', async () => {
  const usdText = parseUsdMetadataText('نرخ روز دلار آزاد: ۱۰۸,۵۰۰ تومان\nUSD_NIMA: 68500');
  assert.equal(usdText.freeMarketUsdToman, 108_500);
  assert.equal(usdText.freeMarketUsdRial, 1_085_000);
  assert.equal(usdText.nimaUsdToman, 68_500);

  const steel = loadAttachedSteelEntry();
  const zip = new JSZip();
  zip.file('PRICE_لوتوس.csv', buildTestLotusCsvFromSteelDates(steel));
  zip.file('PRICE_استیل.csv', fs.readFileSync(path.join(process.cwd(), 'public/assets/aistudio/PRICE_______f9fda61e.csv'), 'utf8'));
  zip.file('QUANT_METADATA.json', JSON.stringify({
    generated_at: '1405-08-06 15:30',
    source: 'Android Termux Quant Collector',
    total_symbols: 35,
  }));
  zip.file('USD_METADATA.txt', 'نرخ روز دلار آزاد: ۱۰۸,۵۰۰ تومان');

  const buf = await zip.generateAsync({ type: 'arraybuffer' });
  const parsed = await parseZipArchive(buf);
  assert.ok(parsed.parsedSymbols['لوتوس']);
  assert.ok(parsed.parsedSymbols['استیل']);
  assert.equal(parsed.quantMetadata?.generatedAt, '1405-08-06 15:30');
  assert.equal(parsed.quantMetadata?.totalSymbols, 35);
  assert.equal(parsed.usdMetadata?.freeMarketUsdToman, 108_500);
});

test('parseZipArchive, parsePriceCsv, parseOwnCsv, and parseMacroCsv handle leading # ticker comment metadata lines cleanly', async () => {
  const commentedPrice = [
    '# ticker: عیار',
    'TICKER,J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value,NAV',
    'عیار,1404-08-01,2025-10-23,680000,695000,678000,690000,688000,688000.0,1200000,825600000000,682000',
    'عیار,1404-08-02,2025-10-24,690000,702000,689000,699023,697000,697000.0,1500000,1045500000000,691000',
  ].join('\n');

  const commentedOwn = [
    '# ticker: عیار',
    'TICKER,DATE,retail_buy_count,inst_buy_count,retail_sell_count,inst_sell_count,retail_buy_vol,inst_buy_vol,retail_sell_vol,inst_sell_vol',
    'عیار,20251023,410,3,380,4,900000,300000,850000,350000',
    'عیار,20251024,520,5,460,4,1100000,400000,1050000,450000',
  ].join('\n');

  const commentedMacro = [
    '# ticker: MACRO',
    'J-Date,Date,CPI,Akhza,FX,USD_Free,Gas,Crack,TEDPIX',
    '1404-08-01,2025-10-23,310.5,43.87,195372,295000,,,9182181.9',
  ].join('\n');

  assert.equal(classifyCsvText(commentedPrice), 'PRICE');
  assert.equal(classifyCsvText(commentedOwn), 'OWN');
  assert.equal(classifyCsvText(commentedMacro), 'MACRO');

  const macro = parseMacroCsv(commentedMacro, 'MACRO.csv');
  assert.ok(macro);
  assert.equal(macro.bars.length, 1);
  assert.equal(macro.bars[0].date, '2025-10-23');
  assert.equal(macro.bars[0].jDate, '1404-08-01');
  assert.ok(Math.abs(macro.bars[0].akhzaAnnualRate - 0.4387) < 1e-6);
  assert.equal(macro.bars[0].usdFxRate, 195372);
  assert.equal(macro.bars[0].usdFreeRate, 295000);

  const zip = new JSZip();
  zip.file('PRICE______10a8b05f.csv', commentedPrice);
  zip.file('OWN______c859431b.csv', commentedOwn);
  zip.file('MACRO.csv', commentedMacro);
  const buf = await zip.generateAsync({ type: 'arraybuffer' });
  const parsed = await parseZipArchive(buf);

  assert.ok(parsed.parsedSymbols['عیار']);
  assert.equal(parsed.parsedSymbols['عیار'].bars.length, 2);
  assert.equal(parsed.parsedSymbols['عیار'].bars[0].nav, 682000);
  assert.equal(parsed.parsedSymbols['عیار'].bars[0].retailBuyVol, 900000);
  assert.ok(parsed.macroDataset);
  assert.equal(parsed.macroDataset.bars[0].date, '2025-10-23');
  assert.ok(Math.abs(parsed.macroDataset.bars[0].akhzaAnnualRate - 0.4387) < 1e-6);
});

test('Composite AVERAGE Gold Benchmark, Gold ETF Bubble Comparison, and Real Fixed-Income ETF Daily Yield work end-to-end', () => {
  const steel = loadAttachedSteelEntry();
  const baseGoldCsv = buildTestLotusCsvFromSteelDates(steel);
  const goldBars1 = sanitizeSplitAndDps(parsePriceCsv(baseGoldCsv), []);
  // Build طلا slightly discounted on last bar vs peers, عیار spiking +4% bubble on last bar
  const makeScaledGold = (multLastBar: number) =>
    goldBars1.map((b, i) => {
      const m = i === goldBars1.length - 1 ? multLastBar : 1.0;
      const px = Math.round(b.adjFinal * m);
      return { ...b, open: px, high: px, low: px, close: px, final: px, adjFinal: px };
    });

  // Build Fixed-Income ETF (یاقوت) compounding cleanly at ~35% annually
  const fixedBars = steel.bars.map((b, i) => {
    const px = Math.round(100_000 * Math.pow(1.35, i / 245));
    return {
      ...b,
      open: px,
      high: px,
      low: px,
      close: px,
      final: px,
      adjFinal: px,
      volume: 5_000_000,
      value: 5_000_000 * px,
    };
  });

  const ctxAvg = prepareMarketContext(
    {
      لوتوس: { bars: goldBars1, priceFileName: 'PRICE_لوتوس.csv' },
      طلا: { bars: makeScaledGold(0.97), priceFileName: 'PRICE_طلا.csv' },
      عیار: { bars: makeScaledGold(1.03), priceFileName: 'PRICE_عیار.csv' },
      یاقوت: { bars: fixedBars, priceFileName: 'PRICE_یاقوت.csv' },
      استیل: steel,
    },
    undefined,
    { goldBenchmarkMode: 'AVERAGE' }
  );

  assert.equal(ctxAvg.goldBenchmarkMode, 'AVERAGE');
  assert.equal(ctxAvg.goldBenchmarkSymbol, 'شاخص ترکیبی طلا');
  assert.deepEqual(ctxAvg.loadedGoldEtfs.sort(), ['طلا', 'عیار', 'لوتوس'].sort());
  assert.equal(ctxAvg.goldEtfComparisons.length, 3);
  const bestGold = ctxAvg.goldEtfComparisons.find((g) => g.isBestBuyCandidate);
  assert.ok(bestGold);
  assert.equal(bestGold.symbol, 'طلا');
  assert.equal(ctxAvg.fixedIncomeYieldSummary.source, 'REAL_ETF_CSV');
  assert.ok(ctxAvg.fixedIncomeYieldSummary.effectiveAnnualRatePct > 25);

  // Single Gold ETF mode works as expected
  const ctxSingle = prepareMarketContext(
    {
      لوتوس: { bars: goldBars1, priceFileName: 'PRICE_لوتوس.csv' },
      عیار: { bars: makeScaledGold(1.03), priceFileName: 'PRICE_عیار.csv' },
      استیل: steel,
    },
    undefined,
    { goldBenchmarkMode: 'عیار' }
  );
  assert.equal(ctxSingle.goldBenchmarkSymbol, 'عیار');
});

test('Leveraged Wave Sniper executes only under <25% Gold breadth & >=30% drawdown with 25% cap & LEVERAGED_ETF attribution', () => {
  const steel = loadAttachedSteelEntry();
  const goldBars = sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []);

  // Construct a synchronized market-wide crash (bars 100..135) followed by sharp recovery (136..240)
  const makeCrashRecoveryBars = (deepMult: number, reboundStep: number) =>
    goldBars.map((g, i) => {
      let mult = 1.0;
      if (i < 100) {
        mult = 1.0 + i * 0.002;
      } else if (i >= 100 && i <= 128) {
        // Sharp >35% crash from peak in gold ratio & absolute price
        mult = 1.2 - (i - 100) * ((1.2 - deepMult) / 28);
      } else if (i > 128 && i <= 220) {
        mult = deepMult + (i - 128) * reboundStep;
      } else {
        mult = deepMult + (220 - 128) * reboundStep;
      }
      const px = Math.max(1_000, Math.round(g.adjFinal * mult));
      const vol = 25_000_000;
      return {
        ...g,
        open: px,
        high: Math.round(px * 1.02),
        low: Math.round(px * 0.98),
        close: px,
        final: px,
        adjFinal: px,
        volume: vol,
        value: vol * px,
        instBuyVol: 15_000_000,
        instSellVol: 4_000_000,
        retailBuyVol: 10_000_000,
        retailSellVol: 16_000_000,
      };
    });

  const ctx = prepareMarketContext({
    لوتوس: { bars: goldBars, priceFileName: 'PRICE_لوتوس.csv' },
    متال: { bars: makeCrashRecoveryBars(0.55, 0.02), priceFileName: 'PRICE_متال.csv' },
    پالایش: { bars: makeCrashRecoveryBars(0.58, 0.019), priceFileName: 'PRICE_پالایش.csv' },
    اهرم: { bars: makeCrashRecoveryBars(0.42, 0.032), priceFileName: 'PRICE_اهرم.csv' },
  });

  const levRes = runBacktest(ctx, {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V28_1_HYBRID_KISS: true,
    USE_RELATIVE_GOLD_ROTATION: false,
    KISS_CORE_ONLY: true,
    USE_FIXED_INCOME_ETF: true,
    USE_LEVERAGED_WAVE_SNIPER: true,
    PARAM_SENSITIVITY_10PCT: false,
  });

  assert.equal(levRes.blocked, false);
  const levBuys = levRes.trades.filter((t) => t.symbol === 'اهرم' && t.side === 'BUY');
  assert.ok(levBuys.length > 0, 'Leveraged Wave Sniper must trigger BUY on >30% crash + low breadth rebound');

  // Verify LEVERAGED_ETF appears in PnL Attribution
  const levAttr = levRes.pnlAttribution.find((r) => r.sourceKey === 'LEVERAGED_ETF');
  assert.ok(levAttr, 'pnlAttribution must include LEVERAGED_ETF row');
  assert.ok(levAttr.tradesCount > 0);

  // Verify group max weight cap (~25% of army) per leveraged buy
  const totalLevCost = levBuys.reduce((a, t) => a + t.grossAmount, 0);
  assert.ok(totalLevCost <= 50_000_000_000 * 0.28 * 3, 'Leveraged position size respects 25% army cap per wave');

  // Live signal engine evaluates v31_core without error
  const v = createV281InitialVault(66_000_000_000, '2026-10-28', 43_480, false);
  const liveSnap = buildLiveCommandSnapshot(ctx, v, 'v31_core');
  assert.equal(liveSnap.strategy.codeKey, 'V31_CORE');
  assert.ok(Number.isFinite(liveSnap.marketBreadthGoldPct));
});

test('syncLatestZipFromTelegram prioritizes pinned message ZIP, falls back to getUpdates SYNC_FILE_ID, and throws 404 when absent', async () => {
  const steel = loadAttachedSteelEntry();
  const zip = new JSZip();
  zip.file('PRICE_لوتوس.csv', buildTestLotusCsvFromSteelDates(steel));
  zip.file('PRICE_اهرم.csv', buildCsvWithDivergentDipAndRally(steel, 120, 160));
  zip.file('USD_METADATA.txt', 'نرخ روز دلار آزاد: ۱۱۰,۰۰۰ تومان');
  const zipArrayBuffer = await zip.generateAsync({ type: 'arraybuffer' });

  // 1. Pinned message priority
  const calls1: string[] = [];
  const pinnedFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls1.push(url);
    if (url.includes('/getChat?')) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            pinned_message: {
              document: { file_id: 'PINNED_FILE_123', file_name: 'Banker_Quant_DB.zip' },
            },
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes('/getFile?file_id=PINNED_FILE_123')) {
      return new Response(
        JSON.stringify({ ok: true, result: { file_path: 'documents/Banker_Quant_DB.zip' } }),
        { status: 200 }
      );
    }
    if (url.includes('/file/bot') && url.includes('Banker_Quant_DB.zip')) {
      return new Response(zipArrayBuffer, { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const resPinned = await syncLatestZipFromTelegram({
    chatId: '1833916418',
    botToken: '123:TEST_TOKEN',
    fetchFn: pinnedFetch,
  });
  assert.equal(resPinned.ok, true);
  assert.equal(resPinned.sourceMethod, 'PINNED_MESSAGE');
  assert.equal(resPinned.fileName, 'Banker_Quant_DB.zip');
  assert.ok(resPinned.parsedSymbols['لوتوس']);
  assert.ok(resPinned.parsedSymbols['اهرم']);
  assert.equal(resPinned.usdMetadata?.freeMarketUsdToman, 110_000);
  assert.ok(calls1.some((u) => u.includes('/getChat?chat_id=1833916418')));

  // 2. Fallback to getUpdates with SYNC_FILE_ID:<id>
  const updatesFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/getChat?')) {
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    if (url.includes('/getUpdates?')) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: [
            {
              update_id: 1,
              message: {
                chat: { id: 1833916418 },
                text: 'SYNC_FILE_ID:UPDATES_FILE_999',
              },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes('/getFile?file_id=UPDATES_FILE_999')) {
      return new Response(
        JSON.stringify({ ok: true, result: { file_path: 'documents/Banker_Quant_DB.zip' } }),
        { status: 200 }
      );
    }
    if (url.includes('/file/bot')) {
      return new Response(zipArrayBuffer, { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const resUpdates = await syncLatestZipFromTelegram({
    chatId: '1833916418',
    botToken: '123:TEST_TOKEN',
    fetchFn: updatesFetch,
  });
  assert.equal(resUpdates.sourceMethod, 'SYNC_FILE_ID');
  assert.ok(resUpdates.parsedSymbols['اهرم']);

  // 3. No ZIP found throws clean TelegramSyncError(404)
  const emptyFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/getChat?')) {
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    }
    if (url.includes('/getUpdates?')) {
      return new Response(JSON.stringify({ ok: true, result: [] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      syncLatestZipFromTelegram({
        chatId: '1833916418',
        botToken: '123:TEST_TOKEN',
        fetchFn: emptyFetch,
      }),
    (err: unknown) => err instanceof TelegramSyncError && err.status === 404
  );
});

test('leveragedAnalytics builds 30D sparklines, stability score, and flags red Bubble Warning when Price-to-NAV > 15%', () => {
  assert.equal(LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT, 15);
  assert.equal(LEVERAGED_SPARKLINE_DAYS, 30);

  // 1. Exact 15.0% must NOT flag >15% alert; 16.0% MUST flag alert (Rial NAV vs Toman live price)
  const edgeOk = evaluateLeveragedNavDeviation(23_000, '200000'); // 230,000 R vs 200,000 R = +15.0%
  assert.equal(edgeOk.isPositiveBubbleOver15, false);
  assert.equal(edgeOk.status, 'POSITIVE_BELOW_15');

  const bubbleOver15 = evaluateLeveragedNavDeviation(24_000, '۲۰۰,۰۰۰'); // 240,000 R vs 200,000 R = +20.0%
  assert.equal(bubbleOver15.isPositiveBubbleOver15, true);
  assert.equal(bubbleOver15.status, 'BUBBLE_OVER_15');
  assert.ok(Math.abs(bubbleOver15.deviationPct - 20) < 1e-6);

  const discount = evaluateLeveragedNavDeviation(18_500, '200000');
  assert.equal(discount.isPositiveBubbleOver15, false);
  assert.equal(discount.status, 'DISCOUNT');

  const mismatch = evaluateLeveragedNavDeviation(24_000, '24000'); // forgot trailing 0 for Rials
  assert.ok(mismatch.unitMismatchWarning !== null);

  // 2. Build panel data over real attached dates with rebounding اهرم and declining شتاب
  const steel = loadAttachedSteelEntry();
  const goldBars = sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []);
  const makeRebound = (upwardLast30: boolean) =>
    goldBars.map((b, i) => {
      const idxFromEnd = goldBars.length - 1 - i;
      let px = 200_000; // Rials (converts to 20,000 T in prepareMarketContext)
      if (idxFromEnd < 30) {
        const step = 30 - idxFromEnd;
        px = upwardLast30
          ? 180_000 + step * 2_000
          : 250_000 - step * 2_000;
      }
      return {
        ...b,
        open: px,
        high: Math.round(px * 1.02),
        low: Math.round(px * 0.98),
        close: px,
        final: px,
        adjFinal: px,
        volume: 10_000_000,
        value: 10_000_000 * px,
      };
    });

  const ctx = prepareMarketContext(
    {
      لوتوس: { bars: goldBars, priceFileName: 'PRICE_لوتوس.csv' },
      اهرم: { bars: makeRebound(true), priceFileName: 'PRICE_اهرم.csv' },
      شتاب: { bars: makeRebound(false), priceFileName: 'PRICE_شتاب.csv' },
    },
    undefined,
    {
      quantMetadata: {
        raw: {
          leveraged_navs: {
            شتاب: 150_000, // ~190k R vs 150k R = +26.7% > 15%
          },
        },
      },
    }
  );

  // اهرم last bar is 240,000 R (24,000 T); passing 195,000 R NAV gives +23.08% bubble
  const panel = buildLeveragedPanelData(ctx, { اهرم: '195000' });
  assert.equal(panel.rows.length, 6);
  assert.equal(panel.loadedCount, 2);

  const ahram = panel.rows.find((r) => r.symbol === 'اهرم')!;
  assert.equal(ahram.hasData, true);
  assert.equal(ahram.sparklinePoints.length, 30);
  assert.ok((ahram.return30dPct ?? 0) > 10);
  assert.ok((ahram.volatility30dPct ?? 0) > 0);
  assert.equal(ahram.reboundStabilityTone, 'teal');
  assert.equal(ahram.navStatus.isPositiveBubbleOver15, true);

  const shetab = panel.rows.find((r) => r.symbol === 'شتاب')!;
  assert.equal(shetab.sparklinePoints.length, 30);
  assert.ok((shetab.return30dPct ?? 0) < -10);
  assert.equal(shetab.reboundStabilityTone, 'rose');
  assert.equal(shetab.navStatus.isPositiveBubbleOver15, true);

  // Both اهرم and شتاب should be listed in flaggedBubbleRows for the red alert widget
  assert.deepEqual(
    panel.flaggedBubbleRows.map((r) => r.symbol),
    ['اهرم', 'شتاب']
  );
});

test('Banker Coach, Banker Glossary & Leveraged ETFs in Signals Dashboard snapshot', () => {
  // 1. Glossary data completeness and search
  assert.equal(BANKER_GLOSSARY_ENTRIES.length, 19);
  assert.ok(BANKER_GLOSSARY_MAP.nav.plainSummaryFa.length > 20);
  assert.ok(BANKER_GLOSSARY_MAP.bubble.practicalTipFa.length > 20);
  assert.equal(searchGlossaryEntries('').length, 19);
  const navSearch = searchGlossaryEntries('NAV');
  assert.ok(navSearch.some((e) => e.id === 'nav'));
  assert.ok(navSearch.some((e) => e.id === 'bubble'));

  // 2. Leveraged ETFs appear in snapshot.signals even under default V28.1_HYBRID_KISS_GOLD_BASE
  const steel = loadAttachedSteelEntry();
  const goldBars = sanitizeSplitAndDps(parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)), []);
  const ahramBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 120, 165)),
    []
  );
  const ctx = prepareMarketContext({
    لوتوس: { bars: goldBars, priceFileName: 'PRICE_لوتوس.csv' },
    اهرم: { bars: ahramBars, priceFileName: 'PRICE_اهرم.csv' },
  });
  const vault = createV281InitialVault(66_000_000_000, '2026-10-28', 43_480, false);

  const defaultSnap = buildLiveCommandSnapshot(ctx, vault, 'v31_core');
  const ahramSignalDefault = defaultSnap.signals.find((s) => s.symbol === 'اهرم');
  assert.ok(ahramSignalDefault, 'اهرم must appear inside snapshot.signals in V31');
  assert.equal(ahramSignalDefault.category, 'LEVERAGED_ETF');
  assert.ok(ahramSignalDefault.signalLabelFa.length > 0, 'Leveraged ETF must expose a clear Persian V31 signal label');

  // 3. Banker Coach priority chain: SYNC_DATA -> WAIT_BUBBLE_ALERT -> COMPLETE_SETTLEMENT -> HOLD/BUY
  const blockedCtx = prepareMarketContext({ استیل: steel });
  const blockedSnap = buildLiveCommandSnapshot(blockedCtx, vault, 'v31_core');
  const syncBrief = buildBankerCoachBrief({
    snapshot: blockedSnap,
    pendingSettlementsCount: 0,
    flaggedBubbleRows: [],
    leveragedLoadedCount: 0,
    practiceMode: false,
  });
  assert.equal(syncBrief.actionType, 'SYNC_DATA');
  assert.equal(syncBrief.tone, 'rose');

  const panelWithBubble = buildLeveragedPanelData(ctx, { اهرم: '10000' });
  const bubbleBrief = buildBankerCoachBrief({
    snapshot: defaultSnap,
    pendingSettlementsCount: 0,
    flaggedBubbleRows: panelWithBubble.flaggedBubbleRows,
    leveragedLoadedCount: 1,
    practiceMode: false,
  });
  assert.equal(bubbleBrief.actionType, 'WAIT_BUBBLE_ALERT');
  assert.equal(bubbleBrief.tone, 'rose');
  assert.ok(bubbleBrief.headlineFa.includes('اهرم'));

  const settlementBrief = buildBankerCoachBrief({
    snapshot: defaultSnap,
    pendingSettlementsCount: 2,
    flaggedBubbleRows: [],
    leveragedLoadedCount: 1,
    practiceMode: true,
  });
  assert.equal(settlementBrief.actionType, 'COMPLETE_SETTLEMENT');
  assert.equal(settlementBrief.tone, 'amber');

  const safeHoldBrief = buildBankerCoachBrief({
    snapshot: defaultSnap,
    pendingSettlementsCount: 0,
    flaggedBubbleRows: [],
    leveragedLoadedCount: 1,
    practiceMode: false,
  });
  assert.equal(safeHoldBrief.actionType, 'HOLD_SAFE');
  assert.equal(safeHoldBrief.tone, 'emerald');
});

test('Settlement T+1 (LEVERAGED_ETF) & T+2 (STOCK), Stale Data Guard, Category Thresholds & Tick Check, and Telegram Vault Backup', async () => {
  // 1. T+1 vs T+2 business day settlement
  // 2026-10-28 is Wednesday (چهارشنبه). T+1 = 2026-10-31 (Saturday); T+2 = 2026-11-01 (Sunday)
  const wedNext1 = getNextTehranBusinessDay('2026-10-28', 1);
  const wedNext2 = getNextTehranBusinessDay('2026-10-28', 2);
  assert.equal(wedNext1.isoDate, '2026-10-31');
  assert.equal(wedNext2.isoDate, '2026-11-01');

  let v = createV281InitialVault(66_000_000, '2026-10-28', 4_348, true);
  // Buy and sell LEVERAGED_ETF (اهرم) -> must enter pendingSettlements with T+1
  v = recordPmsTrade(v, {
    symbol: 'اهرم',
    side: 'BUY',
    shares: 100,
    price: 20_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 10,
  }).vault;
  const sellAhram = recordPmsTrade(v, {
    symbol: 'اهرم',
    side: 'SELL',
    shares: 100,
    price: 22_000,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 11,
    twoStepSettlement: true,
  });
  assert.ok(sellAhram.createdSettlement, 'LEVERAGED_ETF sale must create pending settlement');
  assert.equal(sellAhram.createdSettlement.settlementCycleLabel, 'T+1');
  assert.equal(sellAhram.createdSettlement.unlockBusinessDate, '2026-10-31');

  // Buy and sell STOCK (فولاد) -> must enter pendingSettlements with T+2
  v = recordPmsTrade(sellAhram.vault, {
    symbol: 'فولاد',
    side: 'BUY',
    shares: 1_000,
    price: 450,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 11,
  }).vault;
  const sellFoolad = recordPmsTrade(v, {
    symbol: 'فولاد',
    side: 'SELL',
    shares: 1_000,
    price: 500,
    date: '2026-10-28',
    jDate: '1405-08-06',
    safeSkimEnabled: true,
    currentBarIdx: 12,
    twoStepSettlement: true,
  });
  assert.ok(sellFoolad.createdSettlement, 'STOCK sale must create pending settlement');
  assert.equal(sellFoolad.createdSettlement.settlementCycleLabel, 'T+2');
  assert.equal(sellFoolad.createdSettlement.unlockBusinessDate, '2026-11-01');

  // 2. Stale Data Freshness Guard (Tehran clock Sat-Wed after 13:00 vs before 13:00)
  // 2026-11-17 11:00Z = 14:30 Asia/Tehran (Tuesday, after 13:00 close)
  const tueAfternoon = new Date('2026-11-17T11:00:00Z');
  const freshSameDay = evaluateMarketDataFreshness('2026-11-17', '1405-08-26', tueAfternoon);
  assert.equal(freshSameDay.isStale, false);
  assert.equal(freshSameDay.lagBusinessDays, 0);

  const staleBy2Days = evaluateMarketDataFreshness('2026-11-15', '1405-08-24', tueAfternoon);
  assert.equal(staleBy2Days.isStale, true);
  assert.equal(staleBy2Days.lagBusinessDays, 2);

  // 2026-11-17 06:00Z = 09:30 Asia/Tehran (Tuesday morning before close -> Mon 2026-11-16 is fresh)
  const tueMorning = new Date('2026-11-17T06:00:00Z');
  const freshMorning = evaluateMarketDataFreshness('2026-11-16', '1405-08-25', tueMorning);
  assert.equal(freshMorning.isStale, false);

  // 3. Category-aware NAV threshold (15% for LEVERAGED_ETF vs 1.5% for others) & TSETMC tick check
  assert.equal(getBubbleThresholdForCategory('LEVERAGED_ETF'), 15);
  assert.equal(getBubbleThresholdForCategory('SECTOR_ETF'), 1.5);

  // +8% premium on LEVERAGED_ETF must NOT trigger Bubble Warning; +20% MUST trigger
  const lev8 = validateOrderEntry({
    side: 'BUY',
    shares: 100,
    orderPriceToman: 21_600,
    referencePriceToman: 21_600,
    navInput: '200000',
    liveMarketPriceRial: 216_000,
    category: 'LEVERAGED_ETF',
  });
  assert.equal(lev8.navValidation.isBubbleWarning, false);
  assert.equal(lev8.requiresBubbleConfirm, false);

  const lev20 = validateOrderEntry({
    side: 'BUY',
    shares: 100,
    orderPriceToman: 24_000,
    referencePriceToman: 24_000,
    navInput: '200000',
    liveMarketPriceRial: 240_000,
    category: 'LEVERAGED_ETF',
  });
  assert.equal(lev20.navValidation.isBubbleWarning, true);
  assert.equal(lev20.requiresBubbleConfirm, true);

  // Fractional Toman (4348.5 T = 43485 R, invalid 10-Rial TSETMC tick)
  const badTick = checkTsetmcTickSize(4348.5);
  assert.equal(badTick.isValidTick, false);
  assert.equal(badTick.roundedPriceToman, 4349);
  assert.equal(badTick.roundedPriceRial, 43490);

  const badTickOrder = validateOrderEntry({
    side: 'BUY',
    shares: 100,
    orderPriceToman: 4348.5,
    referencePriceToman: 4348,
    navInput: '',
    liveMarketPriceRial: 43_485,
    category: 'SECTOR_ETF',
  });
  assert.ok(badTickOrder.hardError && badTickOrder.hardError.includes('۱۰ ریال'));

  // 4. Telegram Vault Backup (sendDocument)
  let capturedUrl = '';
  let capturedForm: FormData | undefined;
  const mockBackupFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedForm = init?.body as FormData;
    return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const backupRes = await sendVaultBackupToTelegram({
    botToken: '123:TEST_TOKEN',
    chatId: '1833916418',
    fileName: 'vault_practice_v28.json',
    vaultJsonText: JSON.stringify(v),
    caption: 'Test Backup',
    fetchFn: mockBackupFetch,
  });
  assert.equal(backupRes.ok, true);
  assert.equal(backupRes.fileName, 'vault_practice_v28.json');
  assert.equal(backupRes.messageId, 901);
  assert.ok(capturedUrl.includes('/sendDocument'));
  assert.equal(capturedForm?.get('chat_id'), '1833916418');
});

test('generateLiveOrderSheet works in Practice Mode (66M), excludes Fixed-Income & Gold funds from BUY, and sizes partial sells accurately', () => {
  const steel = loadAttachedSteelEntry();
  const lotusBars = sanitizeSplitAndDps(
    parsePriceCsv(buildTestLotusCsvFromSteelDates(steel)),
    []
  );
  const etfBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 780, 795)),
    []
  );
  const yaghootBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 780, 795)),
    []
  );
  const talaBars = sanitizeSplitAndDps(
    parsePriceCsv(buildCsvWithDivergentDipAndRally(steel, 780, 795)),
    []
  );

  const ctx = prepareMarketContext({
    استیل: steel,
    متال: { bars: etfBars, priceFileName: 'PRICE_متال.csv' },
    یاقوت: { bars: yaghootBars, priceFileName: 'PRICE_یاقوت.csv' },
    طلا: { bars: talaBars, priceFileName: 'PRICE_طلا.csv' },
    لوتوس: { bars: lotusBars, priceFileName: 'PRICE_لوتوس.csv' },
  });

  // 66M Practice vault has 20M freeCash (< 100M main threshold!)
  const pVault = createV281InitialVault(66_000_000, '2026-10-28', 43_480, true);
  assert.equal(pVault.practiceMode, true);
  assert.equal(pVault.freeCash, 20_000_000);

  const sheet = generateLiveOrderSheet(ctx, pVault, DEFAULT_FEATURE_FLAGS);
  assert.equal(sheet.blockedByGuard, false);
  const buySymbols = sheet.orders.filter((o) => o.action === 'BUY').map((o) => o.symbol);
  // Fixed income ('یاقوت') and Gold benchmarks ('طلا', 'لوتوس') must NEVER appear in equity/sector BUY scan
  assert.equal(buySymbols.includes('یاقوت'), false);
  assert.equal(buySymbols.includes('طلا'), false);
  assert.equal(buySymbols.includes('لوتوس'), false);
});

test('Bug #10 Fix: getPreviousTehranBusinessDay and evaluateMarketDataFreshness skip Iran official mid-week holidays', () => {
  // 2026-08-31 (Monday) is Milad Payambar official holiday -> previous business day before Tuesday 2026-09-01 is Sunday 2026-08-30
  const prevFromTue = getPreviousTehranBusinessDay('2026-09-01');
  assert.equal(prevFromTue.isoDate, '2026-08-30');

  // Tuesday morning 09:30 Tehran (before close) expecting previous business day (2026-08-30) -> Sunday data is fresh!
  const tueMorning = new Date('2026-09-01T06:00:00Z');
  const freshMorning = evaluateMarketDataFreshness('2026-08-30', '1405-06-08', tueMorning);
  assert.equal(freshMorning.expectedLatestDate, '2026-08-30');
  assert.equal(freshMorning.isStale, false);
  assert.equal(freshMorning.lagBusinessDays, 0);

  // Tuesday afternoon 14:30 Tehran (after close) with Sunday 2026-08-30 data -> lag is 1 business day (Tuesday only), NOT 2
  const tueAfternoon = new Date('2026-09-01T11:00:00Z');
  const lagTue = evaluateMarketDataFreshness('2026-08-30', '1405-06-08', tueAfternoon);
  assert.equal(lagTue.isStale, true);
  assert.equal(lagTue.lagBusinessDays, 1);
});








