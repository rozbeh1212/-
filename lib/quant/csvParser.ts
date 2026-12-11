import { isoDateToJalali } from './jalali';
import { REGISTRY_V11 } from './registry';
import {
  MacroBar,
  QuantPackageMetadata,
  RawOwnRow,
  RawPriceRow,
  RealMacroDataset,
  RealUploadedSymbolEntry,
  SanitizedBar,
  SanityCheckResult,
  UsdMetadata,
} from './types';

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Normalizes Persian/Arabic characters (ي/ى -> ی, ك -> ک), strips ZWNJ/tatweel, and trims.
 */
export function normalizePersianText(input: string): string {
  return input
    .replace(/\u064a/g, '\u06cc') // Arabic Yeh -> Persian Yeh
    .replace(/\u0649/g, '\u06cc') // Alef Maksura -> Persian Yeh
    .replace(/\u0643/g, '\u06a9') // Arabic Kaf -> Persian Kaf
    .replace(/[\u200c\u200d\u0640]/g, '') // ZWNJ, ZWJ, Tatweel
    .trim();
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

const PERSIAN_DIGITS_CSV = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS_CSV = '٠١٢٣٤٥٦٧٨٩';

function parseCsvNumber(raw: string | undefined): number {
  if (!raw) return Number.NaN;
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  let normalized = '';
  for (const ch of trimmed) {
    const pIdx = PERSIAN_DIGITS_CSV.indexOf(ch);
    if (pIdx >= 0) {
      normalized += String(pIdx);
      continue;
    }
    const aIdx = ARABIC_DIGITS_CSV.indexOf(ch);
    if (aIdx >= 0) {
      normalized += String(aIdx);
      continue;
    }
    if (ch === ',' || ch === '٬' || ch === '_' || ch === ' ') {
      continue;
    }
    if (ch === '٫') {
      normalized += '.';
      continue;
    }
    normalized += ch;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : Number.NaN;
}

function normalizeDateStr(raw: string): string {
  let s = '';
  for (const ch of raw.trim()) {
    const pIdx = PERSIAN_DIGITS_CSV.indexOf(ch);
    if (pIdx >= 0) {
      s += String(pIdx);
      continue;
    }
    const aIdx = ARABIC_DIGITS_CSV.indexOf(ch);
    if (aIdx >= 0) {
      s += String(aIdx);
      continue;
    }
    s += ch;
  }
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(s)) {
    return s.replace(/\//g, '-');
  }
  return s;
}

function dedupeAndSortByDate<T extends { date: string }>(rows: T[]): T[] {
  const map = new Map<string, T>();
  for (const row of rows) {
    map.set(row.date, row);
  }
  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Finds the first non-empty, non-comment CSV header line (skipping leading `# ...` or `// ...` metadata lines).
 */
export function extractCsvHeaderInfo(csvText: string): {
  lines: string[];
  headerIndex: number;
  headerLine: string;
} {
  const clean = stripBom(csvText).trim();
  if (!clean) {
    return { lines: [], headerIndex: -1, headerLine: '' };
  }
  const lines = clean.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
    return {
      lines,
      headerIndex: i,
      headerLine: normalizePersianText(trimmed).toLowerCase(),
    };
  }
  return { lines, headerIndex: -1, headerLine: '' };
}

export type CsvFileKind = 'PRICE' | 'OWN' | 'MACRO' | 'UNKNOWN';

/**
 * Classifies a CSV file by inspecting its true header row (ignoring leading `# ticker:` comment lines).
 */
export function classifyCsvText(csvText: string): CsvFileKind {
  const { headerIndex, headerLine } = extractCsvHeaderInfo(csvText);
  if (headerIndex < 0 || !headerLine) return 'UNKNOWN';
  if (
    headerLine.includes('adj final') ||
    (headerLine.includes('j-date') && headerLine.includes('close')) ||
    (headerLine.includes('date') && headerLine.includes('close') && headerLine.includes('volume')) ||
    (headerLine.includes('date') && headerLine.includes('close'))
  ) {
    return 'PRICE';
  }
  if (headerLine.includes('retail_buy_vol') || headerLine.includes('inst_buy_vol')) {
    return 'OWN';
  }
  if (
    headerLine.includes('date') &&
    (headerLine.includes('cpi') ||
      headerLine.includes('akhza') ||
      headerLine.includes('fx') ||
      headerLine.includes('usd') ||
      headerLine.includes('nima') ||
      headerLine.includes('gas') ||
      headerLine.includes('crack') ||
      headerLine.includes('تورم') ||
      headerLine.includes('اخزا') ||
      headerLine.includes('دلار'))
  ) {
    return 'MACRO';
  }
  return 'UNKNOWN';
}

export function parsePriceCsv(csvText: string): RawPriceRow[] {
  const { lines, headerIndex } = extractCsvHeaderInfo(csvText);
  if (headerIndex < 0 || lines.length <= headerIndex + 1) return [];

  const header = splitCsvLine(lines[headerIndex]).map((h) => normalizePersianText(h).toLowerCase());
  const idx = {
    jDate: header.findIndex((h) => h.includes('j-date') || h === 'jdate' || h === 'jalali'),
    date: header.findIndex((h) => h === 'date' || h === 'timestamp'),
    open: header.findIndex((h) => h === 'open'),
    high: header.findIndex((h) => h === 'high'),
    low: header.findIndex((h) => h === 'low'),
    close: header.findIndex((h) => h === 'close'),
    final: header.findIndex((h) => h === 'final'),
    adjFinal: header.findIndex((h) => h.includes('adj')),
    volume: header.findIndex((h) => h === 'volume' || h === 'vol'),
    value: header.findIndex((h) => h === 'value' || h === 'val'),
    nav: header.findIndex(
      (h) => h === 'nav' || h === 'inav' || h === 'predtran' || h === 'cancel_nav' || h === 'ابطال'
    ),
  };

  if (idx.date < 0 && idx.jDate < 0) return [];

  const rows: RawPriceRow[] = [];
  for (let i = headerIndex + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitCsvLine(line);
    const date = idx.date >= 0 ? normalizeDateStr(cols[idx.date] ?? '') : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    const rawClose = idx.close >= 0 ? parseCsvNumber(cols[idx.close]) : Number.NaN;
    const rawFinal = idx.final >= 0 ? parseCsvNumber(cols[idx.final]) : Number.NaN;
    const rawAdj = idx.adjFinal >= 0 ? parseCsvNumber(cols[idx.adjFinal]) : Number.NaN;

    const basePrice =
      Number.isFinite(rawFinal) && rawFinal > 0
        ? rawFinal
        : Number.isFinite(rawClose) && rawClose > 0
        ? rawClose
        : Number.isFinite(rawAdj) && rawAdj > 0
        ? rawAdj
        : Number.NaN;

    if (!Number.isFinite(basePrice) || basePrice <= 0) continue;

    const close = Number.isFinite(rawClose) && rawClose > 0 ? rawClose : basePrice;
    const final = Number.isFinite(rawFinal) && rawFinal > 0 ? rawFinal : close;
    const adjFinal = Number.isFinite(rawAdj) && rawAdj > 0 ? rawAdj : final;
    const rawOpen = idx.open >= 0 ? parseCsvNumber(cols[idx.open]) : Number.NaN;
    const rawHigh = idx.high >= 0 ? parseCsvNumber(cols[idx.high]) : Number.NaN;
    const rawLow = idx.low >= 0 ? parseCsvNumber(cols[idx.low]) : Number.NaN;

    const open = Number.isFinite(rawOpen) && rawOpen > 0 ? rawOpen : final;
    const high = Number.isFinite(rawHigh) && rawHigh > 0 ? rawHigh : final;
    const low = Number.isFinite(rawLow) && rawLow > 0 ? rawLow : final;

    const rawVol = idx.volume >= 0 ? parseCsvNumber(cols[idx.volume]) : 0;
    const volume = Number.isFinite(rawVol) && rawVol >= 0 ? rawVol : 0;
    const rawValue = idx.value >= 0 ? parseCsvNumber(cols[idx.value]) : Number.NaN;
    const value =
      Number.isFinite(rawValue) && rawValue >= 0 ? rawValue : Math.max(0, volume * final);

    const rawJDate = idx.jDate >= 0 ? normalizeDateStr(cols[idx.jDate] ?? '') : '';
    const jDate = /^\d{4}-\d{2}-\d{2}$/.test(rawJDate) ? rawJDate : isoDateToJalali(date);

    const rawNav = idx.nav >= 0 ? parseCsvNumber(cols[idx.nav]) : Number.NaN;
    const nav = Number.isFinite(rawNav) && rawNav > 0 ? rawNav : undefined;

    rows.push({
      jDate,
      date,
      open,
      high,
      low,
      close,
      final,
      adjFinal,
      volume,
      value,
      ...(nav !== undefined ? { nav } : {}),
    });
  }

  return dedupeAndSortByDate(rows);
}

export function parseOwnCsv(csvText: string): RawOwnRow[] {
  const { lines, headerIndex } = extractCsvHeaderInfo(csvText);
  if (headerIndex < 0 || lines.length <= headerIndex + 1) return [];

  const header = splitCsvLine(lines[headerIndex]).map((h) => h.trim().toLowerCase());
  const idx = {
    date: header.findIndex((h) => h === 'date'),
    retailBuyCount: header.findIndex((h) => h === 'retail_buy_count'),
    instBuyCount: header.findIndex((h) => h === 'inst_buy_count'),
    retailSellCount: header.findIndex((h) => h === 'retail_sell_count'),
    instSellCount: header.findIndex((h) => h === 'inst_sell_count'),
    retailBuyVol: header.findIndex((h) => h === 'retail_buy_vol'),
    instBuyVol: header.findIndex((h) => h === 'inst_buy_vol'),
    retailSellVol: header.findIndex((h) => h === 'retail_sell_vol'),
    instSellVol: header.findIndex((h) => h === 'inst_sell_vol'),
  };

  if (idx.date < 0) return [];

  const safeNonNeg = (raw: string | undefined): number => {
    const n = parseCsvNumber(raw);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  const rows: RawOwnRow[] = [];
  for (let i = headerIndex + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitCsvLine(line);
    const date = normalizeDateStr(cols[idx.date] ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    rows.push({
      date,
      retailBuyCount: safeNonNeg(cols[idx.retailBuyCount]),
      instBuyCount: safeNonNeg(cols[idx.instBuyCount]),
      retailSellCount: safeNonNeg(cols[idx.retailSellCount]),
      instSellCount: safeNonNeg(cols[idx.instSellCount]),
      retailBuyVol: safeNonNeg(cols[idx.retailBuyVol]),
      instBuyVol: safeNonNeg(cols[idx.instBuyVol]),
      retailSellVol: safeNonNeg(cols[idx.retailSellVol]),
      instSellVol: safeNonNeg(cols[idx.instSellVol]),
    });
  }

  return dedupeAndSortByDate(rows);
}

export function parseMacroCsv(csvText: string, fileName: string): RealMacroDataset | null {
  const { lines, headerIndex } = extractCsvHeaderInfo(csvText);
  if (headerIndex < 0 || lines.length <= headerIndex + 1) return null;

  const header = splitCsvLine(lines[headerIndex]).map((h) => normalizePersianText(h).toLowerCase());
  const jDateIdx = header.findIndex((h) => h.includes('j-date') || h === 'jdate' || h === 'jalali');
  let dateIdx = header.findIndex(
    (h) => h === 'date' || h === 'timestamp' || h === 'g-date' || h === 'gdate'
  );
  if (dateIdx < 0) {
    dateIdx = header.findIndex(
      (h) => h.includes('date') && !h.includes('j-date') && !h.includes('jdate') && !h.includes('jalali')
    );
  }
  const cpiIdx = header.findIndex((h) => h.includes('cpi') || h.includes('تورم'));
  const akhzaIdx = header.findIndex((h) => h.includes('akhza') || h.includes('اخزا') || h.includes('rate'));
  const usdFreeIdx = header.findIndex(
    (h) =>
      h.includes('usd_free') ||
      h.includes('usdfree') ||
      h.includes('free_usd') ||
      h.includes('آزاد')
  );
  let fxIdx = header.findIndex(
    (h, idx) =>
      idx !== usdFreeIdx &&
      (h === 'fx' || h.includes('nima') || h.includes('توافق') || h.includes('fx'))
  );
  if (fxIdx < 0) {
    fxIdx = header.findIndex(
      (h, idx) => idx !== usdFreeIdx && (h.includes('usd') || h.includes('دلار'))
    );
  }
  const gasIdx = header.findIndex((h) => h.includes('gas') || h.includes('گاز'));
  const crackIdx = header.findIndex((h) => h.includes('crack') || h.includes('کرک'));

  if (
    dateIdx < 0 ||
    (cpiIdx < 0 && akhzaIdx < 0 && fxIdx < 0 && usdFreeIdx < 0 && gasIdx < 0 && crackIdx < 0)
  ) {
    return null;
  }

  const safeVal = (colIdx: number, cols: string[]): number => {
    if (colIdx < 0) return 0;
    const n = parseCsvNumber(cols[colIdx]);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  const bars: MacroBar[] = [];
  for (let i = headerIndex + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const cols = splitCsvLine(line);
    const date = normalizeDateStr(cols[dateIdx] ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const rawJ = jDateIdx >= 0 ? normalizeDateStr(cols[jDateIdx] ?? '') : '';
    const jDate = /^\d{4}-\d{2}-\d{2}$/.test(rawJ) ? rawJ : isoDateToJalali(date);
    const rawAkhza = safeVal(akhzaIdx, cols);
    const akhzaVal = rawAkhza > 1.5 ? rawAkhza / 100 : rawAkhza;
    const fxVal = safeVal(fxIdx, cols);
    const usdFreeVal = safeVal(usdFreeIdx, cols);
    bars.push({
      date,
      jDate,
      cpiIndex: safeVal(cpiIdx, cols),
      akhzaAnnualRate: akhzaVal,
      fixedIncomeEtfRate: akhzaVal > 0 ? Math.max(0.15, akhzaVal - 0.015) : 0,
      usdFxRate: fxVal > 0 ? fxVal : usdFreeVal,
      ...(usdFreeVal > 0 ? { usdFreeRate: usdFreeVal } : {}),
      gasFeedstockUsd: safeVal(gasIdx, cols),
      crackSpreadUsd: safeVal(crackIdx, cols),
    });
  }

  const deduped = dedupeAndSortByDate(bars);
  const effectiveFxIdx = fxIdx >= 0 ? fxIdx : usdFreeIdx;
  return {
    bars: deduped,
    fileNames: {
      cpi: cpiIdx >= 0 ? fileName : undefined,
      akhza: akhzaIdx >= 0 ? fileName : undefined,
      fx: effectiveFxIdx >= 0 ? fileName : undefined,
      gas: gasIdx >= 0 ? fileName : undefined,
      crack: crackIdx >= 0 ? fileName : undefined,
    },
    availability: {
      cpi: cpiIdx >= 0 && deduped.some((b) => b.cpiIndex > 0),
      akhza: akhzaIdx >= 0 && deduped.some((b) => b.akhzaAnnualRate > 0),
      fx: effectiveFxIdx >= 0 && deduped.some((b) => b.usdFxRate > 0),
      gas: gasIdx >= 0 && deduped.some((b) => b.gasFeedstockUsd > 0),
      crack: crackIdx >= 0 && deduped.some((b) => b.crackSpreadUsd > 0),
    },
  };
}

/**
 * Point-in-Time Split & DPS Sanitizer:
 * Uses strictly causal (t-1 -> t) adjustment factors so future dividends/splits never leak backwards.
 */
export function sanitizeSplitAndDps(
  priceRows: RawPriceRow[],
  ownRows: RawOwnRow[]
): SanitizedBar[] {
  const ownMap = new Map<string, RawOwnRow>();
  for (const r of ownRows) {
    ownMap.set(r.date, r);
  }

  const result: SanitizedBar[] = [];
  let cumulativeFactor = 1.0;
  let unadjGapScale = 1.0;
  let prevAdjScaled = 0;

  for (let i = 0; i < priceRows.length; i++) {
    const p = priceRows[i];
    const own = ownMap.get(p.date);

    const safeFinal = Number.isFinite(p.final) && p.final > 0 ? p.final : p.close;
    const safeAdjFinal =
      Number.isFinite(p.adjFinal) && p.adjFinal > 0 ? p.adjFinal : safeFinal;
    const ratioToAdj = safeFinal > 0 ? safeAdjFinal / safeFinal : 1.0;

    let netReturn = 0;
    let isMajmaEvent = false;
    let dpsAmount = 0;
    const unadjustedJumpFlag = false;

    if (i > 0) {
      const prev = priceRows[i - 1];
      const prevFinal = prev.final > 0 ? prev.final : prev.close;
      const prevAdj = prev.adjFinal > 0 ? prev.adjFinal : prevFinal;

      const rawDropRatio = prevFinal > 0 ? safeFinal / prevFinal : 1;
      const adjRatio = prevAdj > 0 ? safeAdjFinal / prevAdj : 1;

      if (rawDropRatio < 0.88 && Math.abs(adjRatio - rawDropRatio) > 0.08) {
        isMajmaEvent = true;
        dpsAmount = Math.max(0, prevFinal - safeFinal) * unadjGapScale;
        if (prevAdj > 0 && safeAdjFinal > 0) {
          cumulativeFactor *= (safeAdjFinal / safeFinal) / (prevAdj / prevFinal || 1);
        }
      } else if (
        ((rawDropRatio < 0.72 || adjRatio < 0.70 || adjRatio > 1.45) &&
          Math.abs(adjRatio - rawDropRatio) < 0.03 &&
          adjRatio > 0)
      ) {
        // Causal Point-in-Time Corporate-Action / Unadjusted Split Gap Sanitizer (fixes شپدیس / پردیس jumps)
        unadjGapScale *= 1 / adjRatio;
      }
    }

    const scaledOpen = (p.open || safeFinal) * unadjGapScale;
    const scaledHigh = (p.high || safeFinal) * unadjGapScale;
    const scaledLow = (p.low || safeFinal) * unadjGapScale;
    const scaledClose = (p.close || safeFinal) * unadjGapScale;
    const scaledFinal = safeFinal * unadjGapScale;
    const scaledAdjFinal = safeAdjFinal * unadjGapScale;
    const scaledVolume = unadjGapScale > 0 ? p.volume / unadjGapScale : p.volume;

    if (i > 0 && prevAdjScaled > 0) {
      netReturn = scaledAdjFinal / prevAdjScaled - 1;
    }
    prevAdjScaled = scaledAdjFinal;

    const adjClose = scaledClose * ratioToAdj;
    const adjHigh = scaledHigh * ratioToAdj;
    const adjLow = scaledLow * ratioToAdj;

    let scaledNav: number | undefined;
    if (p.nav !== undefined && Number.isFinite(p.nav) && p.nav > 0) {
      let navPreAdjScale = 1.0;
      if (Math.abs(ratioToAdj - 1) > 0.05 && safeFinal > 0 && safeAdjFinal > 0) {
        const distToFinal = Math.abs(p.nav - safeFinal) / safeFinal;
        const distToAdj = Math.abs(p.nav - safeAdjFinal) / safeAdjFinal;
        navPreAdjScale = distToAdj + 0.05 < distToFinal ? 1.0 : ratioToAdj;
      }
      scaledNav = p.nav * navPreAdjScale * unadjGapScale;
    }

    const rangePct = scaledFinal > 0 ? (scaledHigh - scaledLow) / scaledFinal : 0;
    const isLockedQueue =
      p.volume === 0 || (rangePct < 0.0008 && p.volume < 250_000);

    const rawBoardOpen = p.open > 0 ? p.open : safeFinal;
    const rawBoardHigh = p.high > 0 ? p.high : safeFinal;
    const rawBoardLow = p.low > 0 ? p.low : safeFinal;
    const rawBoardClose = p.close > 0 ? p.close : safeFinal;

    result.push({
      ...p,
      open: scaledOpen,
      high: scaledHigh,
      low: scaledLow,
      close: scaledClose,
      final: scaledFinal,
      adjFinal: scaledAdjFinal,
      volume: scaledVolume,
      ...(scaledNav !== undefined ? { nav: scaledNav } : {}),
      retailBuyVol: own?.retailBuyVol ?? 0,
      instBuyVol: own?.instBuyVol ?? 0,
      retailSellVol: own?.retailSellVol ?? 0,
      instSellVol: own?.instSellVol ?? 0,
      retailBuyCount: own?.retailBuyCount ?? 0,
      instBuyCount: own?.instBuyCount ?? 0,
      retailSellCount: own?.retailSellCount ?? 0,
      instSellCount: own?.instSellCount ?? 0,
      adjClose,
      adjHigh,
      adjLow,
      adjFactor: ratioToAdj * cumulativeFactor * unadjGapScale,
      netReturn,
      isLockedQueue,
      isMajmaEvent,
      dpsAmount,
      unadjustedJumpFlag,
      rawBoardOpen,
      rawBoardHigh,
      rawBoardLow,
      rawBoardClose,
      rawBoardFinal: safeFinal,
      boardScaleFactor: unadjGapScale,
    });
  }

  return result;
}

/**
 * Reconstructs `boardScaleFactor` (`unadjGapScale`) and true unscaled Tehran board prices
 * (`rawBoard*`) for legacy `SanitizedBar[]` arrays that were persisted to IndexedDB before
 * those fields existed.
 *
 * Mathematical proof:
 *   sanitizeSplitAndDps sets `adjFactor = ratioToAdj * cumulativeFactor * unadjGapScale`,
 *   where `ratioToAdj = adjFinal / final` (invariant under scaling) and `cumulativeFactor`
 *   updates exclusively on bars with `isMajmaEvent === true`.
 *   Therefore `unadjGapScale = adjFactor / (ratioToAdj * cumulativeFactor)` is exact even
 *   for already-persisted archives without requiring the user to re-upload their Telegram ZIP.
 */
export function backfillBoardScaleMetadata(bars: SanitizedBar[]): SanitizedBar[] {
  if (!Array.isArray(bars) || bars.length === 0) return bars;
  const needsBackfill = bars.some(
    (b) =>
      !(Number.isFinite(b.rawBoardFinal) && (b.rawBoardFinal ?? 0) > 0) ||
      !(Number.isFinite(b.boardScaleFactor) && (b.boardScaleFactor ?? 0) > 0)
  );
  if (!needsBackfill) return bars;

  let cumulativeFactor = 1.0;
  let prevRatioToAdj = 1.0;

  return bars.map((bar, idx) => {
    const safeFinal = Number.isFinite(bar.final) && bar.final > 0 ? bar.final : bar.close;
    const safeAdjFinal =
      Number.isFinite(bar.adjFinal) && bar.adjFinal > 0 ? bar.adjFinal : safeFinal;
    const ratioToAdj = safeFinal > 0 ? safeAdjFinal / safeFinal : 1.0;

    if (idx > 0 && bar.isMajmaEvent && prevRatioToAdj > 0 && ratioToAdj > 0) {
      cumulativeFactor *= ratioToAdj / prevRatioToAdj;
    }
    prevRatioToAdj = ratioToAdj > 0 ? ratioToAdj : 1.0;

    if (
      Number.isFinite(bar.rawBoardFinal) &&
      (bar.rawBoardFinal ?? 0) > 0 &&
      Number.isFinite(bar.boardScaleFactor) &&
      (bar.boardScaleFactor ?? 0) > 0
    ) {
      return bar;
    }

    const denom = ratioToAdj * cumulativeFactor;
    const rawScale =
      Number.isFinite(bar.adjFactor) && bar.adjFactor > 0 && denom > 0
        ? bar.adjFactor / denom
        : 1.0;
    const scale =
      Number.isFinite(rawScale) && rawScale > 0.05 && Math.abs(rawScale - 1) >= 0.02
        ? rawScale
        : 1.0;

    const inv = scale > 0 ? 1 / scale : 1;
    const rawFinal = safeFinal * inv;
    const rawClose = (bar.close > 0 ? bar.close : safeFinal) * inv;
    const rawOpen = (bar.open > 0 ? bar.open : safeFinal) * inv;
    const rawHigh = (bar.high > 0 ? bar.high : safeFinal) * inv;
    const rawLow = (bar.low > 0 ? bar.low : safeFinal) * inv;

    return {
      ...bar,
      rawBoardOpen: rawOpen,
      rawBoardHigh: rawHigh,
      rawBoardLow: rawLow,
      rawBoardClose: rawClose,
      rawBoardFinal: rawFinal,
      boardScaleFactor: scale,
    };
  });
}

export function runPreExecutionSanityGuard(
  datasets: Record<string, SanitizedBar[]>,
  referenceLatestDate?: string
): SanityCheckResult {
  let latestDate = '';
  let latestJDate = '';
  let nanCount = 0;
  let unadjustedJumpCount = 0;
  let totalRowsChecked = 0;
  const warnings: string[] = [];
  const errors: string[] = [];

  const symbols = Object.keys(datasets);
  if (symbols.length === 0) {
    return {
      passed: false,
      latestDate: '-',
      latestJDate: '-',
      nanCount: 0,
      unadjustedJumpCount: 0,
      totalRowsChecked: 0,
      warnings: [],
      errors: ['هیچ دیتای واقعی معتبری برای بررسی یافت نشد.'],
    };
  }

  for (const sym of symbols) {
    const bars = datasets[sym];
    if (!bars || bars.length === 0) continue;

    for (const bar of bars) {
      totalRowsChecked++;
      const nums = [
        bar.open,
        bar.high,
        bar.low,
        bar.close,
        bar.final,
        bar.adjFinal,
        bar.volume,
      ];
      if (nums.some((v) => !Number.isFinite(v) || v < 0)) {
        nanCount++;
      }
      if (bar.unadjustedJumpFlag) {
        unadjustedJumpCount++;
        warnings.push(
          `جهش تعدیل‌نشده احتمالی در نماد ${sym} در تاریخ ${bar.jDate || bar.date}`
        );
      }
    }

    const last = bars[bars.length - 1];
    if (last.date > latestDate) {
      latestDate = last.date;
      latestJDate = last.jDate;
    }
  }

  if (nanCount > 0) {
    errors.push(`تعداد ${nanCount} مقدار نامعتبر (NaN یا منفی) در داده‌های قیمتی یافت شد.`);
  }
  if (unadjustedJumpCount > 3) {
    errors.push(
      `تعداد ${unadjustedJumpCount} جهش تعدیل‌نشده مجمع در داده‌ها شناسایی شد؛ سفارش‌گذاری متوقف شد.`
    );
  }
  if (referenceLatestDate && latestDate && latestDate < referenceLatestDate) {
    warnings.push(
      `تاریخ آخرین کندل (${latestJDate || latestDate}) قدیمی‌تر از تاریخ مرجع (${referenceLatestDate}) است.`
    );
  }

  return {
    passed: errors.length === 0,
    latestDate,
    latestJDate,
    nanCount,
    unadjustedJumpCount,
    totalRowsChecked,
    warnings: warnings.slice(0, 8),
    errors,
  };
}

const KNOWN_FILENAME_ALIASES: Record<string, string> = {
  // Gold ETFs (Group 1)
  لوتوس: 'لوتوس',
  lotus: 'لوتوس',
  عیار: 'عیار',
  ayar: 'عیار',
  طلا: 'طلا',
  tala: 'طلا',
  کهربا: 'کهربا',
  kahroba: 'کهربا',
  kahrobaa: 'کهربا',
  gold: 'عیار',
  // Fixed-Income ETFs (Group 2)
  یاقوت: 'یاقوت',
  yaghoot: 'یاقوت',
  yaghot: 'یاقوت',
  کارا: 'کارا',
  kara: 'کارا',
  افران: 'افران',
  afran: 'افران',
  کمند: 'کمند',
  kamand: 'کمند',
  // Leveraged ETFs (Group 3)
  اهرم: 'اهرم',
  ahrom: 'اهرم',
  شتاب: 'شتاب',
  shetab: 'شتاب',
  موج: 'موج',
  moj: 'موج',
  توان: 'توان',
  tavan: 'توان',
  جهش: 'جهش',
  jahesh: 'جهش',
  بیدار: 'بیدار',
  bidar: 'بیدار',
  // Sector ETFs (Group 4)
  فلزفارابی: 'فلزفارابی',
  felezfarabi: 'فلزفارابی',
  متال: 'متال',
  metal: 'متال',
  آذرین: 'آذرین',
  azarin: 'آذرین',
  استیل: 'استیل',
  steel: 'استیل',
  پتروآگاه: 'پتروآگاه',
  petroagah: 'پتروآگاه',
  پتروداریوش: 'پتروداریوش',
  petrodarioush: 'پتروداریوش',
  پالایش: 'پالایش',
  palayesh: 'پالایش',
  // Export Leader Stocks (Group 5)
  فملی: 'فملی',
  femeli: 'فملی',
  فولاد: 'فولاد',
  foolad: 'فولاد',
  foulad: 'فولاد',
  فخوز: 'فخوز',
  fkhoz: 'فخوز',
  کگل: 'کگل',
  kegol: 'کگل',
  کچاد: 'کچاد',
  kchad: 'کچاد',
  kechad: 'کچاد',
  نوری: 'نوری',
  nouri: 'نوری',
  شپدیس: 'شپدیس',
  شپردیس: 'شپدیس',
  پردیس: 'شپدیس',
  shpdis: 'شپدیس',
  pardis: 'شپدیس',
  زاگرس: 'زاگرس',
  zagros: 'زاگرس',
  شاراک: 'شاراک',
  sharak: 'شاراک',
  مارون: 'مارون',
  maroon: 'مارون',
  marun: 'مارون',
  شپنا: 'شپنا',
  shapna: 'شپنا',
  شبندر: 'شبندر',
  shabandar: 'شبندر',
  // Commodity / Saffron ETFs (Group 6)
  سافرون: 'سافرون',
  سافران: 'سافرون',
  سحرخیز: 'سافرون',
  زعفران: 'سافرون',
  saffron: 'سافرون',
  saharkhiz: 'سافرون',
  نهال: 'نهال',
  nahal: 'نهال',
  // Verified Iranian Silver ETFs & IME Silver Bullion Certificate (Group 7)
  نقران: 'نقران',
  noghran: 'نقران',
  سیلور: 'سیلور',
  silver: 'سیلور',
  نقرآبی: 'نقرآبی',
  noghrabi: 'نقرآبی',
  نقرما: 'نقرما',
  noghrma: 'نقرما',
  نقراتی: 'نقراتی',
  noghrati: 'نقراتی',
  سیمین: 'سیمین',
  simin: 'سیمین',
  نقره: 'نقره',
  noghreh: 'نقره',
  noghre: 'نقره',
  ماه: 'ماه',
  آرژان: 'آرژان',
  arzhan: 'آرژان',
  سیوان: 'سیوان',
  sivan: 'سیوان',
  سپید: 'سپید',
  sepid: 'سپید',
  ناب: 'ناب',
  شمس: 'شمس',
  shams: 'شمس',
  silverbar: 'SilverBar',
  cd1sib0001: 'SilverBar',
  'شمش نقره': 'SilverBar',
};

export function resolveCanonicalSymbol(rawSym: string): string {
  const norm = normalizePersianText(rawSym);
  if (KNOWN_FILENAME_ALIASES[norm]) return KNOWN_FILENAME_ALIASES[norm];
  const lower = norm.toLowerCase();
  if (KNOWN_FILENAME_ALIASES[lower]) return KNOWN_FILENAME_ALIASES[lower];
  return norm;
}

const SORTED_REGISTRY_SYMBOLS = [
  ...REGISTRY_V11.map((a) => normalizePersianText(a.symbol)),
  'شپردیس',
  'پردیس',
  'سحرخیز',
  'سافران',
].sort((a, b) => b.length - a.length);

export function inferSymbolFromFilename(filename: string): string {
  const base = filename.split('/').pop() ?? filename;
  const normalizedBase = normalizePersianText(base)
    .replace(/\.csv$/i, '')
    .replace(/^PRICE[_\-\s]*/i, '')
    .replace(/^OWN[_\-\s]*/i, '')
    .replace(/[_\-\s]+(PRICE|OWN)$/i, '')
    .replace(/_+[a-f0-9]{6,}$/i, '')
    .trim();

  const lowerStem = normalizedBase.toLowerCase();
  if (KNOWN_FILENAME_ALIASES[normalizedBase]) {
    return KNOWN_FILENAME_ALIASES[normalizedBase];
  }
  if (KNOWN_FILENAME_ALIASES[lowerStem]) {
    return KNOWN_FILENAME_ALIASES[lowerStem];
  }

  for (const sym of SORTED_REGISTRY_SYMBOLS) {
    if (normalizedBase === sym || normalizedBase.includes(sym)) {
      return resolveCanonicalSymbol(sym);
    }
  }

  for (const [alias, canonical] of Object.entries(KNOWN_FILENAME_ALIASES)) {
    if (lowerStem.includes(alias.toLowerCase())) {
      return canonical;
    }
  }

  return normalizedBase || base.replace(/\.csv$/i, '');
}

const KNOWN_INSCODE_TO_SYMBOL: Record<string, string> = {
  '46348559193224090': 'فولاد',
  '35425587644337450': 'فملی',
  '778253364357513': 'وبملت',
  '44891482026867833': 'شپنا',
  '7745894403636165': 'شبندر',
  '65883838195688438': 'خودرو',
  '57616105980228781': 'کگل',
  '18027801615184692': 'کچاد',
  '39644200637836707': 'شپدیس',
  '51617145873056483': 'نوری',
  '17914401175772326': 'عیار',
  '46700660505281786': 'طلا',
  '35700344742885862': 'لوتوس',
  '47302318535715632': 'کهربا',
  '4507558419857064': 'اهرم',
  '34900733999749865': 'یاقوت',
  '59337596688685161': 'کمند',
  '55254206302462116': 'افران',
  '25559236668122210': 'کارا',
  '71957984642204570': 'پالایش',
  '68635710163497089': 'فخوز',
};

/**
 * Filename-sanitization resilient symbol resolver (V30 Protocol):
 * Inspects internal CSV headers (<TICKER>, ticker, symbol, نماد, InsCode) FIRST
 * so mangled uploads like `PRICE_____.csv` still resolve cleanly, falling back
 * to filename matching only when internal metadata is absent.
 */
export function inferSymbolFromCsvContent(csvText: string, filename: string): string {
  const clean = stripBom(csvText).trim();
  if (clean) {
    const lines = clean.split(/\r?\n/);

    // 1. Check optional leading comment metadata lines (# ticker: استیل / # inscode: ...)
    let headerIdx = 0;
    while (headerIdx < Math.min(lines.length, 6)) {
      const l = lines[headerIdx].trim();
      if (!l) {
        headerIdx++;
        continue;
      }
      if (l.startsWith('#') || l.startsWith('//')) {
        const m = l.match(/(?:ticker|symbol|نماد|inscode|ins_code)\s*[:=]\s*([^\s,;]+)/i);
        if (m && m[1]) {
          const rawVal = m[1].replace(/['"]/g, '').trim();
          if (KNOWN_INSCODE_TO_SYMBOL[rawVal]) return KNOWN_INSCODE_TO_SYMBOL[rawVal];
          const resolved = resolveCanonicalSymbol(rawVal);
          if (resolved && !/^_+$/.test(resolved)) return resolved;
        }
        headerIdx++;
        continue;
      }
      break;
    }

    // 2. Inspect <TICKER> / ticker / symbol / نماد / inscode columns in first non-empty data row
    if (headerIdx + 1 < lines.length) {
      const headers = splitCsvLine(lines[headerIdx]).map((h) =>
        normalizePersianText(h).replace(/[<>]/g, '').toLowerCase()
      );
      const tickerCol = headers.findIndex(
        (h) => h === 'ticker' || h === 'symbol' || h === 'نماد' || h === 'lval18afc'
      );
      const insCol = headers.findIndex(
        (h) => h === 'inscode' || h === 'ins_code' || h === 'isin'
      );
      for (let r = headerIdx + 1; r < Math.min(lines.length, headerIdx + 5); r++) {
        const rowLine = lines[r].trim();
        if (!rowLine) continue;
        const cols = splitCsvLine(rowLine);
        if (tickerCol >= 0 && cols[tickerCol]) {
          const rawTicker = cols[tickerCol].replace(/['"]/g, '').trim();
          if (rawTicker && !/^_+$/.test(rawTicker)) {
            const resolved = resolveCanonicalSymbol(rawTicker);
            if (resolved) return resolved;
          }
        }
        if (insCol >= 0 && cols[insCol]) {
          const rawIns = cols[insCol].replace(/['"\s]/g, '');
          if (KNOWN_INSCODE_TO_SYMBOL[rawIns]) {
            return KNOWN_INSCODE_TO_SYMBOL[rawIns];
          }
        }
        break;
      }
    }
  }

  return inferSymbolFromFilename(filename);
}

export function parseUsdMetadataText(rawText: string): UsdMetadata {
  const cleaned = stripBom(rawText).trim();
  if (!cleaned) return {};
  let freeMarketUsdToman: number | undefined;
  let freeMarketUsdRial: number | undefined;
  let nimaUsdToman: number | undefined;
  let updatedAt: string | undefined;

  // Try JSON first in case USD_METADATA.txt stores JSON
  try {
    const obj = JSON.parse(cleaned) as Record<string, unknown>;
    const rawFree = Number(
      obj.freeMarketUsdToman ??
        obj.usd_free_toman ??
        obj.usd_toman ??
        obj.usd_free ??
        obj.USD_TOMAN ??
        obj.price_toman
    );
    const rawRial = Number(obj.freeMarketUsdRial ?? obj.usd_free_rial ?? obj.usd_rial);
    const rawNima = Number(obj.nimaUsdToman ?? obj.usd_nima_toman ?? obj.nima);
    if (Number.isFinite(rawFree) && rawFree > 1_000) {
      freeMarketUsdToman = rawFree > 5_000_000 ? Math.round(rawFree / 10) : Math.round(rawFree);
      freeMarketUsdRial = freeMarketUsdToman * 10;
    } else if (Number.isFinite(rawRial) && rawRial > 10_000) {
      freeMarketUsdRial = Math.round(rawRial);
      freeMarketUsdToman = Math.round(rawRial / 10);
    }
    if (Number.isFinite(rawNima) && rawNima > 1_000) {
      nimaUsdToman = rawNima > 5_000_000 ? Math.round(rawNima / 10) : Math.round(rawNima);
    }
    if (typeof obj.updatedAt === 'string' || typeof obj.date === 'string') {
      updatedAt = String(obj.updatedAt ?? obj.date);
    }
  } catch {
    // Plain key=value or text format (e.g. "USD_FREE=265000" or "نرخ روز دلار آزاد: ۶۸,۵۰۰ تومان")
    const toLatinDigits = (s: string) =>
      s
        .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    const lines = cleaned.split(/\r?\n/);
    for (const line of lines) {
      const norm = toLatinDigits(normalizePersianText(line));
      const lower = norm.toLowerCase();
      const numMatches = norm.replace(/[,،]/g, '').match(/\d{4,9}/g);
      if (numMatches && numMatches.length > 0) {
        const val = Number(numMatches[numMatches.length - 1]);
        if (Number.isFinite(val) && val > 1_000) {
          const isRial = lower.includes('rial') || norm.includes('ریال');
          const tomanVal = isRial || val > 2_000_000 ? Math.round(val / 10) : Math.round(val);
          if (lower.includes('nima') || norm.includes('نیما') || norm.includes('توافق')) {
            nimaUsdToman = tomanVal;
          } else if (freeMarketUsdToman === undefined) {
            freeMarketUsdToman = tomanVal;
            freeMarketUsdRial = tomanVal * 10;
          }
        }
      }
      const dateMatch = norm.match(/(20\d{2}-\d{2}-\d{2}|14\d{2}[-\/]\d{2}[-\/]\d{2})/);
      if (dateMatch && !updatedAt) updatedAt = dateMatch[1];
    }
  }

  return {
    freeMarketUsdToman,
    freeMarketUsdRial,
    nimaUsdToman,
    updatedAt,
    rawText: cleaned,
  };
}

export interface ZipParseOutput {
  parsedSymbols: Record<string, RealUploadedSymbolEntry>;
  macroDataset?: RealMacroDataset;
  quantMetadata?: QuantPackageMetadata;
  usdMetadata?: UsdMetadata;
  matchedFiles: string[];
  unmatchedFiles: string[];
}

export async function parseZipArchive(buffer: ArrayBuffer): Promise<ZipParseOutput> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);
  const priceFiles = new Map<string, { csv: string; fileName: string }>();
  const ownFiles = new Map<string, { csv: string; fileName: string }>();
  let macroDataset: RealMacroDataset | undefined;
  let quantMetadata: QuantPackageMetadata | undefined;
  let usdMetadata: UsdMetadata | undefined;
  const matchedFiles: string[] = [];
  const unmatchedFiles: string[] = [];

  const allFiles = Object.values(zip.files).filter((f) => !f.dir);

  for (const entry of allFiles) {
    const baseName = entry.name.split('/').pop() ?? entry.name;
    const lowerName = baseName.toLowerCase();

    if (lowerName === 'quant_metadata.json' || (lowerName.endsWith('.json') && lowerName.includes('metadata'))) {
      try {
        const txt = stripBom(await entry.async('string'));
        const raw = JSON.parse(txt) as Record<string, unknown>;
        quantMetadata = {
          generatedAt:
            typeof raw.generated_at === 'string'
              ? raw.generated_at
              : typeof raw.generatedAt === 'string'
              ? raw.generatedAt
              : undefined,
          source: typeof raw.source === 'string' ? raw.source : undefined,
          totalSymbols:
            typeof raw.total_symbols === 'number'
              ? raw.total_symbols
              : typeof raw.totalSymbols === 'number'
              ? raw.totalSymbols
              : undefined,
          latestDate:
            typeof raw.latest_date === 'string'
              ? raw.latest_date
              : typeof raw.latestDate === 'string'
              ? raw.latestDate
              : undefined,
          latestJDate:
            typeof raw.latest_jdate === 'string'
              ? raw.latest_jdate
              : typeof raw.latestJDate === 'string'
              ? raw.latestJDate
              : undefined,
          raw,
        };
        matchedFiles.push(`${baseName} -> QUANT_METADATA`);
      } catch {
        unmatchedFiles.push(baseName);
      }
      continue;
    }

    if (lowerName === 'usd_metadata.txt' || (lowerName.endsWith('.txt') && lowerName.includes('usd'))) {
      const txt = await entry.async('string');
      usdMetadata = parseUsdMetadataText(txt);
      matchedFiles.push(
        usdMetadata.freeMarketUsdToman
          ? `${baseName} -> USD (${usdMetadata.freeMarketUsdToman.toLocaleString('en-US')} T)`
          : `${baseName} -> USD_METADATA`
      );
      continue;
    }

    if (!lowerName.endsWith('.csv')) continue;

    const content = await entry.async('string');
    const kind = classifyCsvText(content);

    if (kind === 'PRICE') {
      const sym = inferSymbolFromCsvContent(content, baseName);
      const existing = priceFiles.get(sym);
      if (!existing || content.length > existing.csv.length) {
        priceFiles.set(sym, { csv: content, fileName: baseName });
      }
      matchedFiles.push(`${baseName} -> PRICE (${sym})`);
    } else if (kind === 'OWN') {
      const sym = inferSymbolFromCsvContent(content, baseName);
      const existing = ownFiles.get(sym);
      if (!existing || content.length > existing.csv.length) {
        ownFiles.set(sym, { csv: content, fileName: baseName });
      }
      matchedFiles.push(`${baseName} -> OWN (${sym})`);
    } else {
      const macro = parseMacroCsv(content, baseName);
      if (macro && macro.bars.length > 0) {
        macroDataset = macro;
        matchedFiles.push(`${baseName} -> MACRO (${macro.bars.length} ردیف)`);
      } else {
        unmatchedFiles.push(baseName);
      }
    }
  }

  const parsedSymbols: Record<string, RealUploadedSymbolEntry> = {};
  for (const [sym, priceEntry] of priceFiles.entries()) {
    const pRows = parsePriceCsv(priceEntry.csv);
    if (pRows.length === 0) continue;
    const ownEntry = ownFiles.get(sym);
    const oRows = ownEntry ? parseOwnCsv(ownEntry.csv) : [];
    parsedSymbols[sym] = {
      bars: sanitizeSplitAndDps(pRows, oRows),
      priceFileName: priceEntry.fileName,
      ownFileName: ownEntry?.fileName,
    };
  }

  return {
    parsedSymbols,
    macroDataset,
    quantMetadata,
    usdMetadata,
    matchedFiles,
    unmatchedFiles,
  };
}
