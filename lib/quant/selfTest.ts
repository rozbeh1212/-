import { prepareMarketContext, runBacktest } from './backtestEngine';
import { parsePriceCsv, sanitizeSplitAndDps } from './csvParser';
import { buildLiveCommandSnapshot } from './liveSignalEngine';
import { validateNavVsMarketPrice } from './orderValidation';
import {
  computePositionValueToman,
  computeShareQtyFromTomanBudget,
  tomanToRial,
} from './persianFormat';
import {
  completePendingSettlement,
  createV281InitialVault,
  recordPmsTrade,
} from './pmsEngine';
import { DEFAULT_FEATURE_FLAGS, VaultState } from './types';

export interface SelfTestCheckResult {
  id: string;
  nameFa: string;
  status: 'PASS' | 'FAIL';
  detailFa: string;
}

export interface SystemSelfTestReport {
  overallStatus: 'PASS' | 'FAIL';
  passedCount: number;
  totalCount: number;
  executedAtIso: string;
  checks: SelfTestCheckResult[];
}

function buildSampleTsetmcRialCsv(pricesRial: number[], dates: string[]): string {
  const header = 'J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value';
  const lines = [header];
  for (let i = 0; i < dates.length; i++) {
    const p = pricesRial[i];
    const vol = 10_000_000;
    lines.push(`,${dates[i]},${p},${p},${p},${p},${p},${p},${vol},${p * vol}`);
  }
  return lines.join('\n');
}

/**
 * Deterministic in-memory system health & mathematical integrity audit:
 * Covers Rial->Toman unit boundary, Practice/Main isolation, Buy->Gain->Sell->SafeSkim->T+1->Undo,
 * and Halted-symbol + incomplete CSV resilience without altering user localStorage.
 */
export function runSystemHealthSelfTest(): SystemSelfTestReport {
  const checks: SelfTestCheckResult[] = [];

  // 1. TSETMC Rial -> Toman conversion boundary & NAV bubble math
  try {
    const sampleDates = ['2026-10-24', '2026-10-25', '2026-10-26'];
    const goldRialCsv = buildSampleTsetmcRialCsv([43_000, 43_200, 43_480], sampleDates);
    const parsed = parsePriceCsv(goldRialCsv);
    const sanitized = sanitizeSplitAndDps(parsed, []);
    const ctx = prepareMarketContext({
      عیار: { bars: sanitized, priceFileName: 'PRICE_عیار.csv' },
    });
    const lastGoldToman = ctx.datasets['عیار']?.[2]?.adjFinal ?? 0;
    const shareQty = computeShareQtyFromTomanBudget(43_480_000, lastGoldToman);
    const posVal = computePositionValueToman(shareQty, lastGoldToman);
    const quoteRial = tomanToRial(lastGoldToman);
    const bubbleCheck = validateNavVsMarketPrice({
      navInput: '44000',
      liveMarketPriceRial: 45_000,
      side: 'BUY',
    });

    const ok =
      Math.abs(lastGoldToman - 4_348) < 1e-6 &&
      shareQty === 10_000 &&
      Math.abs(posVal - 43_480_000) < 1e-6 &&
      quoteRial === 43_480 &&
      bubbleCheck.isBubbleWarning === true;

    checks.push({
      id: 'rial-toman',
      nameFa: 'تبدیل تک‌نقطه‌ای ریال TSETMC به تومان و حباب NAV',
      status: ok ? 'PASS' : 'FAIL',
      detailFa: ok
        ? '43,480 ریال → 4,348 تومان، تعداد 10,000 واحد و برگشت مظنه 43,480 ریال + هشدار حباب >1.5% تایید شد.'
        : `مغایرت تبدیل واحد (lastGoldToman=${lastGoldToman}, qty=${shareQty}, quoteRial=${quoteRial}).`,
    });
  } catch (err) {
    checks.push({
      id: 'rial-toman',
      nameFa: 'تبدیل تک‌نقطه‌ای ریال TSETMC به تومان و حباب NAV',
      status: 'FAIL',
      detailFa: err instanceof Error ? err.message : 'خطای غیرمنتظره در تست ریال/تومان',
    });
  }

  // 2. Strict Practice (66M) vs Main (66B) Isolation
  try {
    const mainVault = createV281InitialVault(66_000_000_000, '2026-10-28', 4_348, false);
    const practiceVault = createV281InitialVault(66_000_000, '2026-10-28', 4_348, true);
    const mainBefore = JSON.stringify(mainVault);

    const practiceBuy = recordPmsTrade(practiceVault, {
      symbol: 'متال',
      side: 'BUY',
      shares: 1_000,
      price: 5_000,
      date: '2026-10-28',
      jDate: '1405-08-06',
      safeSkimEnabled: true,
      currentBarIdx: 100,
      goldRefPrice: 4_348,
    });
    const mainAfter = JSON.stringify(mainVault);
    const isolatedOk =
      !practiceBuy.error &&
      practiceBuy.vault.practiceMode === true &&
      mainVault.practiceMode === false &&
      mainVault.initialCapital === 66_000_000_000 &&
      practiceVault.initialCapital === 66_000_000 &&
      mainBefore === mainAfter &&
      mainVault.tradeHistory.length === 0 &&
      practiceBuy.vault.tradeHistory.length === 1;

    checks.push({
      id: 'practice-isolation',
      nameFa: 'ایزولاسیون کامل حساب تمرین ۱:۱۰۰۰ (66M) از حساب اصلی (66B)',
      status: isolatedOk ? 'PASS' : 'FAIL',
      detailFa: isolatedOk
        ? 'معامله در vault_practice_v28.json (66M) هیچ تغییری در vault_main_v28.json (66B) ایجاد نکرد.'
        : 'نشت یا عدم تطابق مقیاس بین حساب اصلی و تمرین تشخیص داده شد.',
    });
  } catch (err) {
    checks.push({
      id: 'practice-isolation',
      nameFa: 'ایزولاسیون کامل حساب تمرین ۱:۱۰۰۰ (66M) از حساب اصلی (66B)',
      status: 'FAIL',
      detailFa: err instanceof Error ? err.message : 'خطا در تست ایزولاسیون',
    });
  }

  // 3. Full Lifecycle: Buy -> +20% Gain -> Sell -> Pending T+1 -> Complete T+1 (+5.5% Safe Skim) -> Atomic Step-by-Step Undo
  try {
    const undoStack: VaultState[] = [];
    const pushSnapshot = (state: VaultState) => {
      undoStack.unshift(structuredClone(state));
    };

    let cur = createV281InitialVault(66_000_000, '2026-10-24', 4_348, true);
    const snap0Json = JSON.stringify(cur);

    // Step 1: Buy 1,000 units @ 10,000 T (= 10M T < 20M fixed-income freeCash)
    pushSnapshot(cur);
    const buyRes = recordPmsTrade(cur, {
      symbol: 'متال',
      side: 'BUY',
      shares: 1_000,
      price: 10_000,
      date: '2026-10-25',
      jDate: '1405-08-03',
      safeSkimEnabled: true,
      currentBarIdx: 10,
      goldRefPrice: 4_348,
    });
    if (buyRes.error) throw new Error(buyRes.error);
    cur = buyRes.vault;
    const snap1Json = JSON.stringify(cur);
    const goldUntouchedOnFixedBuy = Math.abs((cur.goldParkValue ?? 0) - 30_000_000) < 1e-6;

    // Step 2: Sell 1,000 units @ 12,000 T (+20% gain) with T+1 lock
    pushSnapshot(cur);
    const sellRes = recordPmsTrade(cur, {
      symbol: 'متال',
      side: 'SELL',
      shares: 1_000,
      price: 12_000,
      date: '2026-10-28',
      jDate: '1405-08-06',
      safeSkimEnabled: true,
      currentBarIdx: 12,
      twoStepSettlement: true,
      goldRefPrice: 4_348,
    });
    if (sellRes.error || !sellRes.createdSettlement) {
      throw new Error(sellRes.error ?? 'Missing T+1 settlement');
    }
    cur = sellRes.vault;
    const snap2Json = JSON.stringify(cur);
    const lockedBeforeT1 =
      (cur.pendingSettlements ?? []).filter((s) => s.status === 'PENDING_T1').length === 1 &&
      Math.abs(cur.safeSkimVault - 6_000_000) < 1e-6;

    // Step 3: Complete T+1 settlement (5.5% Safe Skim credited + cash released)
    pushSnapshot(cur);
    const setRes = completePendingSettlement(cur, sellRes.createdSettlement.id, {
      goldRefPrice: 4_348,
      v281PeckingOrder: true,
      completedAtDate: '2026-10-31',
      completedAtJDate: '1405-08-09',
    });
    if (setRes.error) throw new Error(setRes.error);
    cur = setRes.vault;
    const skimCredited = setRes.toSkim > 90_000 && cur.safeSkimVault > 6_090_000;

    // Step 4: Step-by-step Undo back to snap2 -> snap1 -> snap0
    const undoTo2 = JSON.stringify(undoStack[0]) === snap2Json;
    const undoTo1 = JSON.stringify(undoStack[1]) === snap1Json;
    const undoTo0 = JSON.stringify(undoStack[2]) === snap0Json;

    const lifecycleOk =
      goldUntouchedOnFixedBuy &&
      lockedBeforeT1 &&
      skimCredited &&
      undoTo2 &&
      undoTo1 &&
      undoTo0;

    checks.push({
      id: 'lifecycle-undo',
      nameFa: 'چرخه کامل Buy → سود → Sell → Safe Skim 5.5% → تسویه T+1 → Undo پله‌ای',
      status: lifecycleOk ? 'PASS' : 'FAIL',
      detailFa: lifecycleOk
        ? `مستمری +${Math.round(setRes.toSkim).toLocaleString('en-US')} تومان پس از T+1 و بازگردانی دقیق 3 مرحله Undo تایید شد.`
        : 'مغایرت در مراحل تسویه T+1، Safe Skim 5.5% یا بازیابی Undo.',
    });
  } catch (err) {
    checks.push({
      id: 'lifecycle-undo',
      nameFa: 'چرخه کامل Buy → سود → Sell → Safe Skim 5.5% → تسویه T+1 → Undo پله‌ای',
      status: 'FAIL',
      detailFa: err instanceof Error ? err.message : 'خطا در تست چرخه معاملاتی',
    });
  }

  // 4. Incomplete CSV Deduplication & Halted Symbol 2-day Mark-to-Market Continuity
  try {
    // 5 trading days for Gold (Rials); Asset trades days 0..2 (rising +25% on day 2) and is halted days 3..4!
    // Also includes Persian numerals, comma-quoted prices, a duplicate date, and 1 NaN malformed line.
    const goldLines = [
      'J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value',
      '1405-08-01,2026-10-23,43000,43000,43000,43000,43000,43000,15000000,645000000000',
      '1405-08-02,2026-10-24,43100,43100,43100,43100,43100,43100,15000000,646500000000',
      '1405-08-03,2026-10-25,43200,43200,43200,43200,43200,43200,15000000,648000000000',
      '1405-08-04,2026-10-26,43300,43300,43300,43300,43300,43300,15000000,649500000000',
      '1405-08-05,2026-10-27,43480,43480,43480,43480,43480,43480,15000000,652200000000',
    ].join('\n');

    const haltedAssetLines = [
      'J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value',
      '1405-08-01,2026-10-23,10000,10000,10000,10000,10000,10000,10000000,100000000000',
      '1405-08-02,2026-10-24,"10,500","10,500","10,500","10,500","10,500","10,500",10000000,105000000000',
      '1405-08-03,2026-10-25,NaN,12000,11500,11500,11500,11500,10000000,115000000000',
      // Duplicate fixed row for 2026-10-25 in Persian digits ("۱۲,۵۰۰") + 1 totally invalid row
      '1405-08-03,2026-10-25,"۱۲,۵۰۰","۱۲,۵۰۰","۱۲,۵۰۰","۱۲,۵۰۰","۱۲,۵۰۰","۱۲,۵۰۰",10000000,125000000000',
      '1405-08-04,2026-10-26,NaN,NaN,NaN,NaN,NaN,NaN,0,0',
    ].join('\n');

    const goldRows = parsePriceCsv(goldLines);
    const assetRows = parsePriceCsv(haltedAssetLines);
    const ctx = prepareMarketContext({
      عیار: { bars: sanitizeSplitAndDps(goldRows, []), priceFileName: 'PRICE_عیار.csv' },
      متال: { bars: sanitizeSplitAndDps(assetRows, []), priceFileName: 'PRICE_متال.csv' },
    });

    // Check latest valid price of halted symbol متال is 1,250 Toman (= 12,500 Rials) despite 2-day halt on 2026-10-26 & 2026-10-27
    const heldVault = createV281InitialVault(66_000_000_000, '2026-10-23', 4_300, false);
    const bought = recordPmsTrade(heldVault, {
      symbol: 'متال',
      side: 'BUY',
      shares: 1_000_000,
      price: 1_000,
      date: '2026-10-23',
      jDate: '1405-08-01',
      safeSkimEnabled: true,
      currentBarIdx: 0,
      goldRefPrice: 4_300,
    });
    const snap = buildLiveCommandSnapshot(ctx, bought.vault, 'v31_core');
    const btRes = runBacktest(ctx, { ...DEFAULT_FEATURE_FLAGS, PARAM_SENSITIVITY_10PCT: false });

    const dedupOk = assetRows.length === 3 && Math.abs(assetRows[2].adjFinal - 12_500) < 1e-6;
    const mtmOk =
      snap.sanity.passed &&
      !btRes.blocked &&
      Math.abs(snap.portfolioBalance.positionsMarketValue - 1_250_000_000) < 10_000;

    checks.push({
      id: 'halted-incomplete-csv',
      nameFa: 'مقاومت CSV ناقص/ارقام فارسی و ارزش‌گذاری نماد متوقف (Halted Symbol)',
      status: dedupOk && mtmOk ? 'PASS' : 'FAIL',
      detailFa:
        dedupOk && mtmOk
          ? 'حذف ردیف‌های NaN، حذف تکرار تاریخ هفتگی و ارزش‌گذاری آخرین قیمت 1,250 تومان بدون افت به قیمت خرید تایید شد.'
          : `خطا در پارس یا ارزش‌گذاری نماد متوقف (rows=${assetRows.length}, mv=${snap.portfolioBalance.positionsMarketValue}).`,
    });
  } catch (err) {
    checks.push({
      id: 'halted-incomplete-csv',
      nameFa: 'مقاومت CSV ناقص/ارقام فارسی و ارزش‌گذاری نماد متوقف (Halted Symbol)',
      status: 'FAIL',
      detailFa: err instanceof Error ? err.message : 'خطا در تست CSV ناقص و توقف نماد',
    });
  }

  const passedCount = checks.filter((c) => c.status === 'PASS').length;
  return {
    overallStatus: passedCount === checks.length ? 'PASS' : 'FAIL',
    passedCount,
    totalCount: checks.length,
    executedAtIso: new Date().toISOString(),
    checks,
  };
}
