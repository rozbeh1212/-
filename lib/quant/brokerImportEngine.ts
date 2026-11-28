import * as XLSX from 'xlsx';
import {
  applyBrokerReconciliation,
  getGoldStartAndLatestPrices,
  recordExternalCashFlow,
} from './accountingLedger';
import { PrecomputedMarket } from './backtestEngine';
import { isoDateToJalali, parseIranBrokerDate } from './jalali';
import { DEFAULT_GOLD_PRICE_TOMAN } from './persianFormat';
import { normalizeVaultState, recordPmsTrade } from './pmsEngine';
import { REGISTRY_MAP, resolveAssetSpec } from './registry';
import { CorporateActionEvent, VaultState } from './types';

export type BrokerReportType =
  | 'TRADES'
  | 'CASH_LEDGER'
  | 'PORTFOLIO_SNAPSHOT'
  | 'UNKNOWN';

export type BrokerPriceUnit = 'RIAL' | 'TOMAN';
export type BrokerPriceUnitOverride = 'AUTO' | BrokerPriceUnit;
export type BrokerRowStatus = 'NEW' | 'DUPLICATE' | 'IGNORED' | 'INVALID';

export interface RawSheetMatrix {
  fileName: string;
  sheetName: string;
  rows: string[][];
}

export interface ParsedTradeRow {
  kind: 'TRADE';
  rowIndex: number;
  isoDate: string;
  jDate: string;
  symbol: string;
  rawSymbol: string;
  side: 'BUY' | 'SELL';
  shares: number;
  priceToman: number;
  grossToman: number;
  feeToman?: number;
  brokerRefId?: string;
  mergedFillCount: number;
  fingerprint: string;
  status: BrokerRowStatus;
  statusReasonFa: string;
}

export interface ParsedCashRow {
  kind: 'CASH';
  rowIndex: number;
  isoDate: string;
  jDate: string;
  cashKind: 'DEPOSIT' | 'WITHDRAWAL' | 'DPS_DIVIDEND';
  amountToman: number;
  symbol?: string;
  descriptionFa: string;
  brokerRefId?: string;
  fingerprint: string;
  status: BrokerRowStatus;
  statusReasonFa: string;
}

export interface ParsedSnapshotRow {
  kind: 'SNAPSHOT';
  rowIndex: number;
  symbol: string;
  rawSymbol: string;
  brokerShares: number;
  ledgerShares: number;
  diffShares: number;
  avgCostToman?: number;
  fingerprint: string;
  status: BrokerRowStatus;
  statusReasonFa: string;
}

export type BrokerPreviewRow = ParsedTradeRow | ParsedCashRow | ParsedSnapshotRow;

export interface BrokerImportPreview {
  fileName: string;
  reportType: BrokerReportType;
  reportTypeLabelFa: string;
  detectedUnit: BrokerPriceUnit;
  appliedUnit: BrokerPriceUnit;
  headerRowIndex: number;
  detectedColumns: Record<string, string>;
  rows: BrokerPreviewRow[];
  newCount: number;
  duplicateCount: number;
  ignoredCount: number;
  invalidCount: number;
  coveredFromJDate?: string;
  coveredToJDate?: string;
  coveredFromIso?: string;
  coveredToIso?: string;
  holdingsSnapshotMap: Record<string, number>;
  detectedBrokerCashToman?: number;
  warningsFa: string[];
  consolidateSameDayFills: boolean;
}

export interface BrokerImportApplyResult {
  vault: VaultState;
  addedCount: number;
  skippedDuplicateCount: number;
  failedRows: { rowLabelFa: string; errorFa: string }[];
  summaryFa: string;
}

/**
 * Normalize Persian/Arabic characters, digits, invisible directional marks, and whitespace.
 */
export function normalizeBrokerText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '')
    .replace(/\u200c/g, ' ')
    .replace(/\u064a/g, '\u06cc') // Arabic yeh -> Persian yeh
    .replace(/\u0643/g, '\u06a9') // Arabic kaf -> Persian kaf
    .replace(/\u0629/g, '\u0647') // teh marbuta -> heh
    .replace(/\u0622|\u0623|\u0625/g, '\u0627') // alef variants -> alef (for header matching)
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Clean Persian symbol text while preserving legitimate Persian alef-madda (آذرین, آگاه).
 */
export function normalizeBrokerSymbol(raw: unknown): {
  canonical: string;
  rawClean: string;
} {
  const base = String(raw ?? '')
    .replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '')
    .replace(/\u064a/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .trim();

  if (!base) return { canonical: '', rawClean: '' };

  // Strip parenthetical descriptions like "عیار (صندوق طلا)" or trailing market suffixes like "فولاد1" / "فملی-عادی"
  const withoutParens = base.replace(/\([^)]*\)/g, '').trim();
  const primaryToken = withoutParens.split(/[-–—|]/)[0]?.trim() || withoutParens;
  const strippedDigits = primaryToken.replace(/\d+$/g, '').trim();
  const compactNoZwnj = strippedDigits.replace(/\u200c/g, '').replace(/\s+/g, '');

  const candidates = [
    base,
    withoutParens,
    primaryToken,
    strippedDigits,
    compactNoZwnj,
  ].filter(Boolean);

  for (const cand of candidates) {
    if (REGISTRY_MAP[cand]) {
      return { canonical: cand, rawClean: base };
    }
    const spec = resolveAssetSpec(cand);
    if (spec) {
      return { canonical: spec.symbol, rawClean: base };
    }
  }

  return { canonical: strippedDigits || primaryToken || base, rawClean: base };
}

/**
 * Parse brokerage numeric cell (handles Persian/Arabic digits, commas, currency words, parentheses negatives).
 */
export function parseBrokerNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const text = normalizeBrokerText(raw);
  if (!text || text === '-' || text === '—' || text === 'ن/م') return null;

  const isParenNegative = /^\(.*\)$/.test(text);
  const cleaned = text
    .replace(/[()]/g, '')
    .replace(/[,،٬\s]/g, '')
    .replace(/ریال|تومان|سهم|واحد|irr|irt|rial|toman/gi, '')
    .replace(/٫/g, '.')
    .trim();

  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return isParenNegative ? -Math.abs(num) : num;
}

/**
 * Decode text file buffer with BOM / UTF-8 / Windows-1256 (Persian legacy ANSI) auto-fallback.
 */
export function decodeBrokerTextBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes);
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!utf8.includes('\uFFFD')) return utf8;
  } catch {
    // Fall back to Windows-1256 for legacy Iranian brokerage CSV/HTML exports
  }
  try {
    return new TextDecoder('windows-1256').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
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
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseHtmlTableToMatrix(html: string): string[][] {
  const rows: string[][] = [];
  const trMatches = html.match(/<tr[\s\S]*?<\/tr>/gi);
  if (!trMatches) return rows;
  for (const tr of trMatches) {
    const cellMatches = tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi);
    if (!cellMatches) continue;
    const row = cellMatches.map((cell) =>
      cell
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
        .replace(/\s+/g, ' ')
        .trim()
    );
    if (row.some((c) => c.length > 0)) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Parse clipboard-pasted brokerage table text (tab-, comma-, or semicolon-delimited, or HTML table).
 */
export function parseBrokerPastedText(
  rawText: string,
  fileName: string = 'کپی مستقیم از کارگزاری'
): RawSheetMatrix {
  const trimmed = rawText.replace(/^\ufeff/, '').trim();
  if (!trimmed) {
    return { fileName, sheetName: 'Clipboard', rows: [] };
  }

  if (/<table[\s>]/i.test(trimmed) && /<tr[\s>]/i.test(trimmed)) {
    const htmlRows = parseHtmlTableToMatrix(trimmed);
    if (htmlRows.length > 0) {
      return { fileName, sheetName: 'HTMLTable', rows: htmlRows };
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { fileName, sheetName: 'Clipboard', rows: [] };
  }

  // Detect delimiter across first 10 lines
  const sample = lines.slice(0, 10);
  const countChar = (ch: string) =>
    sample.reduce((sum, l) => sum + (l.split(ch).length - 1), 0);

  const tabCount = countChar('\t');
  const semiCount = countChar(';');
  const commaCount = countChar(',');
  const delimiter =
    tabCount >= Math.max(commaCount, semiCount) && tabCount > 0
      ? '\t'
      : semiCount > commaCount && semiCount > 0
      ? ';'
      : ',';

  const rows = lines
    .map((line) => parseDelimitedLine(line, delimiter))
    .filter((r) => r.some((cell) => cell.length > 0));

  return { fileName, sheetName: 'Text', rows };
}

/**
 * Parse an uploaded Iranian brokerage file (.xlsx, .xls, HTML-disguised .xls, .csv, .tsv).
 */
export function parseBrokerWorkbookBuffer(
  buffer: ArrayBuffer,
  fileName: string
): RawSheetMatrix {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const decoded = decodeBrokerTextBuffer(buffer);
    return parseBrokerPastedText(decoded, fileName);
  }

  // Check if a .xls file is actually an HTML table (extremely common in Mofid/TadbirPardaz)
  const headText = decodeBrokerTextBuffer(buffer.slice(0, Math.min(2048, buffer.byteLength)));
  if (/<html|<table|<tr/i.test(headText)) {
    const fullText = decodeBrokerTextBuffer(buffer);
    const htmlRows = parseHtmlTableToMatrix(fullText);
    if (htmlRows.length > 0) {
      return { fileName, sheetName: 'HTMLReport', rows: htmlRows };
    }
  }

  try {
    const workbook = XLSX.read(new Uint8Array(buffer), {
      type: 'array',
      cellDates: false,
      raw: true,
    });
    const sheetName = workbook.SheetNames[0] ?? 'Sheet1';
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) {
      return { fileName, sheetName, rows: [] };
    }
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: true,
    });
    const rows = rawRows
      .map((r) =>
        (Array.isArray(r) ? r : []).map((cell) => {
          if (cell === null || cell === undefined) return '';
          if (cell instanceof Date) return cell.toISOString().slice(0, 10);
          return String(cell).trim();
        })
      )
      .filter((r) => r.some((cell) => cell.length > 0));

    return { fileName, sheetName, rows };
  } catch {
    // Fallback to text/CSV parser if spreadsheet binary parsing fails
    const decoded = decodeBrokerTextBuffer(buffer);
    return parseBrokerPastedText(decoded, fileName);
  }
}

type ColumnKey =
  | 'date'
  | 'symbol'
  | 'side'
  | 'shares'
  | 'price'
  | 'gross'
  | 'fee'
  | 'net'
  | 'refId'
  | 'debit'
  | 'credit'
  | 'description'
  | 'avgCost'
  | 'balance';

const COLUMN_SYNONYMS: Record<ColumnKey, string[]> = {
  date: [
    'تاریخ معامله',
    'تاریخ انجام',
    'تاریخ سند',
    'تاریخ ثبت',
    'تاریخ',
    'زمان معامله',
    'trade date',
    'date',
  ],
  symbol: [
    'نام نماد',
    'کد نماد',
    'نماد',
    'اوراق',
    'سهم',
    'symbol',
    'ticker',
    'instrument',
  ],
  side: [
    'نوع معامله',
    'جهت معامله',
    'جهت سفارش',
    'نوع سفارش',
    'خرید/فروش',
    'خرید یا فروش',
    'جهت',
    'سمت',
    'side',
    'action',
    'order side',
  ],
  shares: [
    'تعداد سهام',
    'تعداد معامله',
    'تعداد انجام شده',
    'حجم معامله',
    'تعداد کل',
    'تعداد قابل فروش',
    'موجودی سهام',
    'مانده سهام',
    'تعداد',
    'حجم',
    'موجودی',
    'دارایی',
    'quantity',
    'shares',
    'qty',
    'volume',
  ],
  price: [
    'قیمت انجام',
    'قیمت معامله',
    'قیمت واحد',
    'نرخ معامله',
    'میانگین قیمت انجام',
    'قیمت پایانی',
    'قیمت آخرین',
    'قیمت',
    'نرخ',
    'price',
    'rate',
  ],
  gross: [
    'ارزش معامله',
    'مبلغ ناخالص',
    'ارزش کل',
    'مبلغ کل',
    'ارزش روز',
    'ارزش',
    'gross',
    'total value',
  ],
  fee: [
    'کارمزد و مالیات',
    'مالیات و کارمزد',
    'کارمزد کل',
    'جمع کارمزد',
    'کارمزد',
    'هزینه معامله',
    'commission',
    'fee',
  ],
  net: ['مبلغ خالص', 'ارزش خالص', 'خالص معامله', 'خالص', 'net value', 'net'],
  refId: [
    'شماره اعلامیه',
    'شماره معامله',
    'کد پیگیری',
    'شماره پیگیری',
    'شماره سند',
    'شماره عطف',
    'شماره سفارش',
    'شناسه',
    'شماره',
    'ref',
    'reference',
    'order id',
    'trade id',
  ],
  debit: ['بدهکار', 'برداشت', 'مبلغ برداشت', 'خروجی', 'debit', 'withdrawal'],
  credit: ['بستانکار', 'واریز', 'مبلغ واریز', 'ورودی', 'credit', 'deposit'],
  description: ['شرح سند', 'شرح عملیات', 'توضیحات', 'شرح', 'بابت', 'عنوان', 'description', 'memo', 'note'],
  avgCost: [
    'قیمت سر به سر',
    'سر به سر',
    'سربه سر',
    'بهای تمام شده',
    'قیمت تمام شده',
    'میانگین خرید',
    'avg cost',
    'breakeven',
  ],
  balance: ['مانده حساب', 'مانده نقد', 'قدرت خرید', 'مانده', 'balance', 'cash'],
};

function scoreHeaderMatch(cellRaw: string): ColumnKey | null {
  const norm = normalizeBrokerText(cellRaw).toLowerCase();
  if (!norm || norm.length > 48) return null;

  // Prefer more specific keys first (e.g., avgCost before price, debit/credit before balance)
  const priorityOrder: ColumnKey[] = [
    'avgCost',
    'debit',
    'credit',
    'fee',
    'net',
    'gross',
    'refId',
    'side',
    'date',
    'symbol',
    'shares',
    'price',
    'description',
    'balance',
  ];

  // Exact match pass
  for (const key of priorityOrder) {
    for (const syn of COLUMN_SYNONYMS[key]) {
      if (norm === normalizeBrokerText(syn).toLowerCase()) {
        return key;
      }
    }
  }
  // Substring match pass
  for (const key of priorityOrder) {
    for (const syn of COLUMN_SYNONYMS[key]) {
      const sNorm = normalizeBrokerText(syn).toLowerCase();
      if (sNorm.length >= 3 && norm.includes(sNorm)) {
        return key;
      }
    }
  }
  return null;
}

function detectHeaderRow(rows: string[][]): {
  headerRowIndex: number;
  colIndex: Partial<Record<ColumnKey, number>>;
  detectedColumns: Record<string, string>;
} {
  let bestIdx = 0;
  let bestScore = -1;
  let bestMap: Partial<Record<ColumnKey, number>> = {};
  let bestLabels: Record<string, string> = {};

  const scanLimit = Math.min(rows.length, 20);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r];
    if (!row || row.length < 2) continue;
    const map: Partial<Record<ColumnKey, number>> = {};
    const labels: Record<string, string> = {};
    let score = 0;

    for (let c = 0; c < row.length; c++) {
      const matched = scoreHeaderMatch(row[c]);
      if (matched && map[matched] === undefined) {
        map[matched] = c;
        labels[matched] = row[c].trim();
        score += matched === 'symbol' || matched === 'date' || matched === 'side' ? 3 : 2;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
      bestMap = map;
      bestLabels = labels;
    }
  }

  return {
    headerRowIndex: bestIdx,
    colIndex: bestMap,
    detectedColumns: bestLabels,
  };
}

function parseTradeSide(raw: string): 'BUY' | 'SELL' | null {
  const norm = normalizeBrokerText(raw).toLowerCase();
  if (!norm) return null;
  if (
    norm.includes('خرید') ||
    norm === 'buy' ||
    norm === 'b' ||
    norm === 'خ' ||
    norm.includes('خریداری')
  ) {
    return 'BUY';
  }
  if (
    norm.includes('فروش') ||
    norm === 'sell' ||
    norm === 's' ||
    norm === 'ف'
  ) {
    return 'SELL';
  }
  return null;
}

function detectPriceUnit(params: {
  rows: string[][];
  headerRowIndex: number;
  sampleSymbolPrices: { symbol: string; rawPrice: number }[];
  ctx: PrecomputedMarket;
}): BrokerPriceUnit {
  const { rows, headerRowIndex, sampleSymbolPrices, ctx } = params;

  // 1. Check banner + header text for explicit unit mentions
  let mentionsToman = false;
  let mentionsRial = false;
  for (let r = 0; r <= Math.min(headerRowIndex, rows.length - 1); r++) {
    const joined = normalizeBrokerText((rows[r] ?? []).join(' ')).toLowerCase();
    if (joined.includes('تومان') || joined.includes('toman') || joined.includes('irt')) {
      mentionsToman = true;
    }
    if (joined.includes('ریال') || joined.includes('rial') || joined.includes('irr')) {
      mentionsRial = true;
    }
  }

  if (mentionsToman && !mentionsRial) return 'TOMAN';
  if (mentionsRial && !mentionsToman) return 'RIAL';

  // 2. Cross-check against real market datasets in ctx (all stored in Toman)
  const ratios: number[] = [];
  for (const item of sampleSymbolPrices) {
    const bars = ctx.datasets[item.symbol];
    const lastBar = bars?.[bars.length - 1];
    const mktToman = lastBar?.adjFinal ?? lastBar?.close ?? 0;
    if (mktToman > 0 && item.rawPrice > 0) {
      ratios.push(item.rawPrice / mktToman);
    }
  }

  if (ratios.length > 0) {
    ratios.sort((a, b) => a - b);
    const median = ratios[Math.floor(ratios.length / 2)];
    if (median >= 4.5 && median <= 22) return 'RIAL';
    if (median >= 0.4 && median <= 2.2) return 'TOMAN';
  }

  // 3. Iranian brokerages default to Rial
  return 'RIAL';
}

function isSummaryOrFooterRow(row: string[]): boolean {
  const firstCells = normalizeBrokerText(row.slice(0, 3).join(' ')).toLowerCase();
  if (!firstCells) return true;
  return (
    firstCells.startsWith('جمع') ||
    firstCells.startsWith('مجموع') ||
    firstCells.startsWith('کل') ||
    firstCells.startsWith('total') ||
    firstCells.includes('جمع کل')
  );
}

function buildTradeFingerprint(params: {
  isoDate: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  shares: number;
  priceToman: number;
  brokerRefId?: string;
}): string {
  const refPart = params.brokerRefId?.trim()
    ? normalizeBrokerText(params.brokerRefId).toLowerCase()
    : '';
  if (refPart) {
    return `TRD|${params.isoDate}|${params.symbol}|${params.side}|REF:${refPart}`;
  }
  return `TRD|${params.isoDate}|${params.symbol}|${params.side}|Q:${Math.round(
    params.shares
  )}|P:${Math.round(params.priceToman)}`;
}

function buildCashFingerprint(params: {
  isoDate: string;
  cashKind: 'DEPOSIT' | 'WITHDRAWAL' | 'DPS_DIVIDEND';
  amountToman: number;
  brokerRefId?: string;
  descSlug: string;
}): string {
  const refPart = params.brokerRefId?.trim()
    ? `REF:${normalizeBrokerText(params.brokerRefId).toLowerCase()}`
    : `DESC:${params.descSlug.slice(0, 24)}`;
  return `CASH|${params.isoDate}|${params.cashKind}|A:${Math.round(
    params.amountToman
  )}|${refPart}`;
}

function classifyCashDescription(
  descRaw: string,
  debit: number,
  credit: number
):
  | { kind: 'DEPOSIT' | 'WITHDRAWAL' | 'DPS_DIVIDEND'; amountRaw: number }
  | { kind: 'IGNORE_TRADE'; reasonFa: string }
  | null {
  const d = normalizeBrokerText(descRaw).toLowerCase();

  // Skip trade execution / settlement lines inside a brokerage cash ledger to prevent double counting
  const isTradeLine =
    (d.includes('خرید') || d.includes('فروش') || d.includes('کارمزد') || d.includes('مالیات')) &&
    !d.includes('سود نقدی') &&
    !d.includes('سود مجمع') &&
    !d.includes('واریز وجه') &&
    !d.includes('برداشت وجه') &&
    !d.includes('تقاضای وجه');

  if (isTradeLine) {
    return {
      kind: 'IGNORE_TRADE',
      reasonFa: 'ردیف تسویه معامله سهام است (برای جلوگیری از دوباره‌شماری در گردش حساب نادیده گرفته شد)',
    };
  }

  if (
    credit > 0 &&
    (d.includes('سود نقدی') ||
      d.includes('سود مجمع') ||
      d.includes('سود سهام') ||
      d.includes('تقسیم سود') ||
      d.includes('dps') ||
      d.includes('dividend'))
  ) {
    return { kind: 'DPS_DIVIDEND', amountRaw: credit };
  }

  if (credit > 0) {
    return { kind: 'DEPOSIT', amountRaw: credit };
  }
  if (debit > 0) {
    return { kind: 'WITHDRAWAL', amountRaw: debit };
  }
  return null;
}

function extractSymbolFromDescription(descRaw: string): string | undefined {
  const norm = normalizeBrokerText(descRaw);
  for (const sym of Object.keys(REGISTRY_MAP)) {
    if (norm.includes(sym)) return sym;
  }
  return undefined;
}

/**
 * Analyze a raw brokerage sheet matrix into a validated, deduplicated preview
 * ready for user confirmation and incremental commit.
 */
export function analyzeBrokerImport(
  matrix: RawSheetMatrix,
  options: {
    vault: VaultState;
    ctx: PrecomputedMarket;
    priceUnitOverride?: BrokerPriceUnitOverride;
    consolidateSameDayFills?: boolean;
  }
): BrokerImportPreview {
  const vault = normalizeVaultState(options.vault);
  const { ctx } = options;
  const consolidateSameDayFills = options.consolidateSameDayFills ?? true;
  const priceUnitOverride = options.priceUnitOverride ?? 'AUTO';
  const warningsFa: string[] = [];

  if (!matrix.rows || matrix.rows.length < 2) {
    return {
      fileName: matrix.fileName,
      reportType: 'UNKNOWN',
      reportTypeLabelFa: 'فایل خالی یا نامعتبر',
      detectedUnit: 'RIAL',
      appliedUnit: 'RIAL',
      headerRowIndex: 0,
      detectedColumns: {},
      rows: [],
      newCount: 0,
      duplicateCount: 0,
      ignoredCount: 0,
      invalidCount: 0,
      holdingsSnapshotMap: {},
      warningsFa: ['هیچ ردیف داده‌ای در فایل یا متن ورودی یافت نشد.'],
      consolidateSameDayFills,
    };
  }

  const { headerRowIndex, colIndex, detectedColumns } = detectHeaderRow(matrix.rows);
  const dataRows = matrix.rows.slice(headerRowIndex + 1);

  // Auto-detect report type from matched columns
  let reportType: BrokerReportType = 'UNKNOWN';
  if (
    colIndex.symbol !== undefined &&
    (colIndex.side !== undefined ||
      (colIndex.date !== undefined && colIndex.shares !== undefined && colIndex.price !== undefined))
  ) {
    reportType = 'TRADES';
  } else if (
    (colIndex.debit !== undefined || colIndex.credit !== undefined) &&
    colIndex.date !== undefined
  ) {
    reportType = 'CASH_LEDGER';
  } else if (
    colIndex.symbol !== undefined &&
    colIndex.shares !== undefined &&
    colIndex.side === undefined
  ) {
    reportType = 'PORTFOLIO_SNAPSHOT';
  }

  const reportTypeLabelFa =
    reportType === 'TRADES'
      ? 'تاریخچه معاملات کارگزاری (خرید و فروش)'
      : reportType === 'CASH_LEDGER'
      ? 'گردش حساب کارگزاری (واریز، برداشت و سود مجمع)'
      : reportType === 'PORTFOLIO_SNAPSHOT'
      ? 'پورتفوی لحظه‌ای کارگزاری (همگام‌سازی موجودی سهام)'
      : 'نوع گزارش شناسایی نشد';

  if (reportType === 'UNKNOWN') {
    warningsFa.push(
      'ستون‌های استاندارد خروجی کارگزاری (نماد، تاریخ، تعداد، قیمت یا بدهکار/بستانکار) پیدا نشد. لطفاً جدول خروجی مستقیم کارگزاری (مفید، آگاه، تدبیر، اکسیر) را آپلود یا کپی کنید.'
    );
    return {
      fileName: matrix.fileName,
      reportType,
      reportTypeLabelFa,
      detectedUnit: 'RIAL',
      appliedUnit: 'RIAL',
      headerRowIndex,
      detectedColumns,
      rows: [],
      newCount: 0,
      duplicateCount: 0,
      ignoredCount: 0,
      invalidCount: 0,
      holdingsSnapshotMap: {},
      warningsFa,
      consolidateSameDayFills,
    };
  }

  // Collect sample prices for unit detection
  const sampleSymbolPrices: { symbol: string; rawPrice: number }[] = [];
  if (colIndex.symbol !== undefined) {
    const pxIdx = colIndex.price ?? colIndex.avgCost;
    if (pxIdx !== undefined) {
      for (const r of dataRows.slice(0, 30)) {
        const sym = normalizeBrokerSymbol(r[colIndex.symbol]).canonical;
        const px = parseBrokerNumber(r[pxIdx]);
        if (sym && px && px > 0) {
          sampleSymbolPrices.push({ symbol: sym, rawPrice: px });
        }
      }
    }
  }

  const detectedUnit = detectPriceUnit({
    rows: matrix.rows,
    headerRowIndex,
    sampleSymbolPrices,
    ctx,
  });
  const appliedUnit: BrokerPriceUnit =
    priceUnitOverride === 'AUTO' ? detectedUnit : priceUnitOverride;
  const divisor = appliedUnit === 'RIAL' ? 10 : 1;

  // Existing fingerprints and refs for overlap-safe deduplication
  const existingTradeFingerprints = new Set<string>();
  const existingBrokerRefs = new Set<string>();
  for (const tr of vault.tradeHistory) {
    if (tr.importFingerprint) existingTradeFingerprints.add(tr.importFingerprint);
    if (tr.brokerRefId) {
      for (const part of tr.brokerRefId.split(',')) {
        const clean = normalizeBrokerText(part).toLowerCase();
        if (clean) existingBrokerRefs.add(clean);
      }
    }
  }

  const existingCashFingerprints = new Set<string>();
  for (const cf of vault.externalCashFlows ?? []) {
    if (cf.importFingerprint) existingCashFingerprints.add(cf.importFingerprint);
  }

  const previewRows: BrokerPreviewRow[] = [];
  const holdingsSnapshotMap: Record<string, number> = {};
  let detectedBrokerCashToman: number | undefined;

  if (reportType === 'TRADES') {
    interface RawParsedTrade {
      rowIndex: number;
      isoDate: string;
      jDate: string;
      symbol: string;
      rawSymbol: string;
      side: 'BUY' | 'SELL';
      shares: number;
      priceToman: number;
      feeToman?: number;
      brokerRefId?: string;
    }

    const validRawTrades: RawParsedTrade[] = [];

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];
      const absRow = headerRowIndex + 2 + i;
      if (!row || row.every((c) => !c.trim()) || isSummaryOrFooterRow(row)) continue;

      const rawSymCell = colIndex.symbol !== undefined ? row[colIndex.symbol] : '';
      const { canonical: symbol, rawClean: rawSymbol } = normalizeBrokerSymbol(rawSymCell);
      const parsedDate =
        colIndex.date !== undefined ? parseIranBrokerDate(row[colIndex.date]) : null;
      const sideRaw = colIndex.side !== undefined ? row[colIndex.side] : '';
      const side = parseTradeSide(sideRaw) ?? 'BUY';
      const sharesRaw =
        colIndex.shares !== undefined ? parseBrokerNumber(row[colIndex.shares]) : null;
      const priceRaw =
        colIndex.price !== undefined ? parseBrokerNumber(row[colIndex.price]) : null;
      const grossRaw =
        colIndex.gross !== undefined ? parseBrokerNumber(row[colIndex.gross]) : null;
      const feeRaw =
        colIndex.fee !== undefined ? parseBrokerNumber(row[colIndex.fee]) : null;
      const refRaw =
        colIndex.refId !== undefined ? normalizeBrokerText(row[colIndex.refId]) : '';

      const effectiveShares = sharesRaw !== null ? Math.abs(Math.round(sharesRaw)) : 0;
      const effectivePriceRaw =
        priceRaw !== null && priceRaw > 0
          ? priceRaw
          : grossRaw !== null && grossRaw > 0 && effectiveShares > 0
          ? grossRaw / effectiveShares
          : 0;

      if (!symbol || !parsedDate || effectiveShares <= 0 || effectivePriceRaw <= 0) {
        previewRows.push({
          kind: 'TRADE',
          rowIndex: absRow,
          isoDate: parsedDate?.isoDate ?? '',
          jDate: parsedDate?.jDate ?? (colIndex.date !== undefined ? row[colIndex.date] : '—'),
          symbol: symbol || rawSymbol || 'نامشخص',
          rawSymbol: rawSymbol || '—',
          side,
          shares: effectiveShares,
          priceToman: effectivePriceRaw > 0 ? effectivePriceRaw / divisor : 0,
          grossToman: 0,
          mergedFillCount: 1,
          fingerprint: `INVALID|${absRow}`,
          status: 'INVALID',
          statusReasonFa: !parsedDate
            ? 'تاریخ نامعتبر'
            : !symbol
            ? 'نماد خالی'
            : 'تعداد یا قیمت نامعتبر',
        });
        continue;
      }

      if (colIndex.side !== undefined && !parseTradeSide(sideRaw)) {
        previewRows.push({
          kind: 'TRADE',
          rowIndex: absRow,
          isoDate: parsedDate.isoDate,
          jDate: parsedDate.jDate,
          symbol,
          rawSymbol,
          side: 'BUY',
          shares: effectiveShares,
          priceToman: effectivePriceRaw / divisor,
          grossToman: (effectiveShares * effectivePriceRaw) / divisor,
          mergedFillCount: 1,
          fingerprint: `INVALID|${absRow}`,
          status: 'INVALID',
          statusReasonFa: `جهت معامله («${sideRaw}») قابل تشخیص نیست`,
        });
        continue;
      }

      validRawTrades.push({
        rowIndex: absRow,
        isoDate: parsedDate.isoDate,
        jDate: parsedDate.jDate,
        symbol,
        rawSymbol,
        side,
        shares: effectiveShares,
        priceToman: effectivePriceRaw / divisor,
        feeToman:
          feeRaw !== null && feeRaw >= 0 ? Math.abs(feeRaw) / divisor : undefined,
        brokerRefId: refRaw || undefined,
      });
    }

    // Optional same-day partial-fill VWAP consolidation
    interface ConsolidatedTrade {
      rowIndex: number;
      isoDate: string;
      jDate: string;
      symbol: string;
      rawSymbol: string;
      side: 'BUY' | 'SELL';
      shares: number;
      priceToman: number;
      feeToman?: number;
      brokerRefIds: string[];
      mergedFillCount: number;
    }

    const consolidated: ConsolidatedTrade[] = [];
    if (consolidateSameDayFills) {
      const grouped = new Map<string, ConsolidatedTrade & { weightedSum: number; hasFee: boolean; feeSum: number }>();
      for (const item of validRawTrades) {
        const key = `${item.isoDate}|${item.symbol}|${item.side}`;
        const existing = grouped.get(key);
        if (!existing) {
          grouped.set(key, {
            rowIndex: item.rowIndex,
            isoDate: item.isoDate,
            jDate: item.jDate,
            symbol: item.symbol,
            rawSymbol: item.rawSymbol,
            side: item.side,
            shares: item.shares,
            priceToman: item.priceToman,
            weightedSum: item.shares * item.priceToman,
            hasFee: item.feeToman !== undefined,
            feeSum: item.feeToman ?? 0,
            brokerRefIds: item.brokerRefId ? [item.brokerRefId] : [],
            mergedFillCount: 1,
          });
        } else {
          existing.shares += item.shares;
          existing.weightedSum += item.shares * item.priceToman;
          existing.priceToman = existing.weightedSum / existing.shares;
          if (item.feeToman !== undefined) {
            existing.hasFee = true;
            existing.feeSum += item.feeToman;
          }
          if (item.brokerRefId && !existing.brokerRefIds.includes(item.brokerRefId)) {
            existing.brokerRefIds.push(item.brokerRefId);
          }
          existing.mergedFillCount += 1;
        }
      }
      for (const g of grouped.values()) {
        consolidated.push({
          rowIndex: g.rowIndex,
          isoDate: g.isoDate,
          jDate: g.jDate,
          symbol: g.symbol,
          rawSymbol: g.rawSymbol,
          side: g.side,
          shares: g.shares,
          priceToman: Math.round(g.priceToman * 100) / 100,
          feeToman: g.hasFee ? Math.round(g.feeSum) : undefined,
          brokerRefIds: g.brokerRefIds.sort(),
          mergedFillCount: g.mergedFillCount,
        });
      }
    } else {
      for (const item of validRawTrades) {
        consolidated.push({
          rowIndex: item.rowIndex,
          isoDate: item.isoDate,
          jDate: item.jDate,
          symbol: item.symbol,
          rawSymbol: item.rawSymbol,
          side: item.side,
          shares: item.shares,
          priceToman: Math.round(item.priceToman * 100) / 100,
          feeToman: item.feeToman !== undefined ? Math.round(item.feeToman) : undefined,
          brokerRefIds: item.brokerRefId ? [item.brokerRefId] : [],
          mergedFillCount: 1,
        });
      }
    }

    // Deduplicate against vault.tradeHistory AND within file
    const seenInFile = new Set<string>();
    for (const t of consolidated) {
      const joinedRef = t.brokerRefIds.length > 0 ? t.brokerRefIds.join(',') : undefined;
      const fp = buildTradeFingerprint({
        isoDate: t.isoDate,
        symbol: t.symbol,
        side: t.side,
        shares: t.shares,
        priceToman: t.priceToman,
        brokerRefId: joinedRef,
      });

      const refAlreadyExists =
        t.brokerRefIds.length > 0 &&
        t.brokerRefIds.every((ref) =>
          existingBrokerRefs.has(normalizeBrokerText(ref).toLowerCase())
        );

      const semanticAlreadyExists = vault.tradeHistory.some(
        (existing) =>
          existing.date === t.isoDate &&
          existing.symbol === t.symbol &&
          existing.side === t.side &&
          Math.round(existing.shares) === Math.round(t.shares) &&
          Math.abs(existing.price - t.priceToman) <= 2
      );

      const isDup =
        existingTradeFingerprints.has(fp) ||
        refAlreadyExists ||
        semanticAlreadyExists ||
        seenInFile.has(fp);

      seenInFile.add(fp);

      previewRows.push({
        kind: 'TRADE',
        rowIndex: t.rowIndex,
        isoDate: t.isoDate,
        jDate: t.jDate,
        symbol: t.symbol,
        rawSymbol: t.rawSymbol,
        side: t.side,
        shares: t.shares,
        priceToman: t.priceToman,
        grossToman: Math.round(t.shares * t.priceToman),
        feeToman: t.feeToman,
        brokerRefId: joinedRef,
        mergedFillCount: t.mergedFillCount,
        fingerprint: fp,
        status: isDup ? 'DUPLICATE' : 'NEW',
        statusReasonFa: isDup
          ? 'قبلاً در دفتر حساب ثبت شده (به‌طور خودکار رد می‌شود)'
          : t.mergedFillCount > 1
          ? `جدید (${t.mergedFillCount} پله هم‌روز به میانگین VWAP تجمیع شد)`
          : 'معامله جدید آماده ثبت',
      });
    }

    // Sort preview rows newest first for clean visual inspection (apply sorts chronologically)
    previewRows.sort((a, b) => {
      if (a.kind === 'TRADE' && b.kind === 'TRADE') {
        return b.isoDate.localeCompare(a.isoDate);
      }
      return a.rowIndex - b.rowIndex;
    });
  } else if (reportType === 'CASH_LEDGER') {
    const seenInFile = new Set<string>();
    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];
      const absRow = headerRowIndex + 2 + i;
      if (!row || row.every((c) => !c.trim()) || isSummaryOrFooterRow(row)) continue;

      const parsedDate =
        colIndex.date !== undefined ? parseIranBrokerDate(row[colIndex.date]) : null;
      const debitRaw =
        colIndex.debit !== undefined ? Math.abs(parseBrokerNumber(row[colIndex.debit]) ?? 0) : 0;
      const creditRaw =
        colIndex.credit !== undefined ? Math.abs(parseBrokerNumber(row[colIndex.credit]) ?? 0) : 0;
      const descRaw =
        colIndex.description !== undefined ? String(row[colIndex.description] ?? '').trim() : '';
      const refRaw =
        colIndex.refId !== undefined ? normalizeBrokerText(row[colIndex.refId]) : '';

      if (!parsedDate || (debitRaw <= 0 && creditRaw <= 0)) {
        continue;
      }

      const classified = classifyCashDescription(descRaw, debitRaw, creditRaw);
      if (!classified) continue;

      if (classified.kind === 'IGNORE_TRADE') {
        previewRows.push({
          kind: 'CASH',
          rowIndex: absRow,
          isoDate: parsedDate.isoDate,
          jDate: parsedDate.jDate,
          cashKind: creditRaw > 0 ? 'DEPOSIT' : 'WITHDRAWAL',
          amountToman: Math.round((creditRaw > 0 ? creditRaw : debitRaw) / divisor),
          descriptionFa: descRaw || 'ردیف معامله',
          brokerRefId: refRaw || undefined,
          fingerprint: `IGN|${absRow}`,
          status: 'IGNORED',
          statusReasonFa: classified.reasonFa,
        });
        continue;
      }

      const amountToman = Math.round(classified.amountRaw / divisor);
      const descSlug = normalizeBrokerText(descRaw).replace(/\s+/g, '_').toLowerCase();
      const fp = buildCashFingerprint({
        isoDate: parsedDate.isoDate,
        cashKind: classified.kind,
        amountToman,
        brokerRefId: refRaw || undefined,
        descSlug,
      });

      const semanticExists =
        classified.kind === 'DPS_DIVIDEND'
          ? (vault.corporateActions ?? []).some(
              (ca) =>
                ca.type === 'DPS_DECLARED' &&
                ca.date === parsedDate.isoDate &&
                Math.abs((ca.expectedCashToman ?? 0) - amountToman) <= 5
            )
          : (vault.externalCashFlows ?? []).some(
              (cf) =>
                cf.date === parsedDate.isoDate &&
                cf.type === classified.kind &&
                Math.abs(cf.amountToman - amountToman) <= 5
            );

      const isDup =
        existingCashFingerprints.has(fp) || semanticExists || seenInFile.has(fp);
      seenInFile.add(fp);

      previewRows.push({
        kind: 'CASH',
        rowIndex: absRow,
        isoDate: parsedDate.isoDate,
        jDate: parsedDate.jDate,
        cashKind: classified.kind,
        amountToman,
        symbol:
          classified.kind === 'DPS_DIVIDEND'
            ? extractSymbolFromDescription(descRaw)
            : undefined,
        descriptionFa:
          descRaw ||
          (classified.kind === 'DEPOSIT'
            ? 'واریز وجه به کارگزاری'
            : classified.kind === 'DPS_DIVIDEND'
            ? 'واریز سود نقدی مجمع'
            : 'برداشت وجه از کارگزاری'),
        brokerRefId: refRaw || undefined,
        fingerprint: fp,
        status: isDup ? 'DUPLICATE' : 'NEW',
        statusReasonFa: isDup
          ? 'قبلاً در دفترکل ثبت شده (رد می‌شود)'
          : classified.kind === 'DPS_DIVIDEND'
          ? 'سود نقدی مجمع جدید (بدون خطا روی TWR%)'
          : classified.kind === 'DEPOSIT'
          ? 'واریز سرمایه جدید (صدور واحد GIPS)'
          : 'برداشت سرمایه جدید (ابطال واحد GIPS)',
      });
    }
  } else if (reportType === 'PORTFOLIO_SNAPSHOT') {
    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];
      const absRow = headerRowIndex + 2 + i;
      if (!row || row.every((c) => !c.trim()) || isSummaryOrFooterRow(row)) continue;

      const rawSym = colIndex.symbol !== undefined ? row[colIndex.symbol] : '';
      const normText = normalizeBrokerText(rawSym).toLowerCase();
      const sharesVal =
        colIndex.shares !== undefined ? parseBrokerNumber(row[colIndex.shares]) : null;
      const avgCostRaw =
        colIndex.avgCost !== undefined
          ? parseBrokerNumber(row[colIndex.avgCost])
          : colIndex.price !== undefined
          ? parseBrokerNumber(row[colIndex.price])
          : null;

      // Detect optional cash row inside portfolio snapshot
      if (
        normText.includes('مانده') ||
        normText.includes('قدرت خرید') ||
        normText.includes('نقد')
      ) {
        const cashRaw =
          colIndex.balance !== undefined
            ? parseBrokerNumber(row[colIndex.balance])
            : colIndex.gross !== undefined
            ? parseBrokerNumber(row[colIndex.gross])
            : sharesVal;
        if (cashRaw !== null && cashRaw >= 0) {
          detectedBrokerCashToman = Math.round(cashRaw / divisor);
        }
        continue;
      }

      const { canonical: symbol, rawClean } = normalizeBrokerSymbol(rawSym);
      if (!symbol || sharesVal === null || sharesVal < 0) continue;

      const brokerShares = Math.round(sharesVal);
      holdingsSnapshotMap[symbol] = (holdingsSnapshotMap[symbol] ?? 0) + brokerShares;

      const ledgerShares = Math.round(vault.positions[symbol]?.shares ?? 0);
      const diffShares = brokerShares - ledgerShares;
      const isMatched = diffShares === 0;

      previewRows.push({
        kind: 'SNAPSHOT',
        rowIndex: absRow,
        symbol,
        rawSymbol: rawClean,
        brokerShares,
        ledgerShares,
        diffShares,
        avgCostToman:
          avgCostRaw !== null && avgCostRaw > 0 ? Math.round(avgCostRaw / divisor) : undefined,
        fingerprint: `SNAP|${symbol}|${brokerShares}`,
        status: isMatched ? 'DUPLICATE' : 'NEW',
        statusReasonFa: isMatched
          ? 'تعداد سهام با دفتر حساب ۱۰۰٪ منطبق است'
          : diffShares > 0
          ? `افزایش +${diffShares.toLocaleString('en-US')} سهم در همگام‌سازی`
          : `کاهش ${diffShares.toLocaleString('en-US')} سهم در همگام‌سازی`,
      });
    }
  }

  // Compute date coverage across valid dated rows
  const datedRows = previewRows.filter(
    (r): r is ParsedTradeRow | ParsedCashRow =>
      (r.kind === 'TRADE' || r.kind === 'CASH') && Boolean(r.isoDate) && r.status !== 'INVALID'
  );
  let coveredFromIso: string | undefined;
  let coveredToIso: string | undefined;
  let coveredFromJDate: string | undefined;
  let coveredToJDate: string | undefined;
  if (datedRows.length > 0) {
    const sortedDates = [...datedRows].sort((a, b) => a.isoDate.localeCompare(b.isoDate));
    coveredFromIso = sortedDates[0].isoDate;
    coveredFromJDate = sortedDates[0].jDate;
    coveredToIso = sortedDates[sortedDates.length - 1].isoDate;
    coveredToJDate = sortedDates[sortedDates.length - 1].jDate;
  }

  const newCount = previewRows.filter((r) => r.status === 'NEW').length;
  const duplicateCount = previewRows.filter((r) => r.status === 'DUPLICATE').length;
  const ignoredCount = previewRows.filter((r) => r.status === 'IGNORED').length;
  const invalidCount = previewRows.filter((r) => r.status === 'INVALID').length;

  if (appliedUnit === 'RIAL') {
    warningsFa.push(
      'واحد مبالغ فایل «ریال کارگزاری» تشخیص داده شد و همه قیمت‌ها به‌طور خودکار به تومان (تقسیم بر ۱۰) تبدیل شدند. اگر فایل شما از قبل به تومان است، دکمه واحد را روی تومان بگذارید.'
    );
  }
  if (duplicateCount > 0 && newCount === 0) {
    warningsFa.push(
      'همه ردیف‌های این بازه قبلاً در سیستم ثبت شده‌اند — هیچ ردیف تکراری اضافه نخواهد شد.'
    );
  }

  return {
    fileName: matrix.fileName,
    reportType,
    reportTypeLabelFa,
    detectedUnit,
    appliedUnit,
    headerRowIndex,
    detectedColumns,
    rows: previewRows,
    newCount,
    duplicateCount,
    ignoredCount,
    invalidCount,
    coveredFromJDate,
    coveredToJDate,
    coveredFromIso,
    coveredToIso,
    holdingsSnapshotMap,
    detectedBrokerCashToman,
    warningsFa,
    consolidateSameDayFills,
  };
}

function diffCalendarDays(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 99;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Incrementally apply a verified BrokerImportPreview to VaultState with zero duplication.
 */
export function applyBrokerImportToVault(
  vault: VaultState,
  ctx: PrecomputedMarket,
  preview: BrokerImportPreview,
  options?: {
    safeSkimEnabled?: boolean;
    todayIsoDate?: string;
    todayJDate?: string;
    brokerTag?: string;
  }
): BrokerImportApplyResult {
  let workingVault = normalizeVaultState(vault);
  const safeSkimEnabled = options?.safeSkimEnabled ?? true;
  const lastCal = ctx.calendar[ctx.calendar.length - 1];
  const todayIso =
    options?.todayIsoDate ?? lastCal?.date ?? new Date().toISOString().slice(0, 10);
  const todayJDate =
    options?.todayJDate ??
    lastCal?.jDate?.replace(/-/g, '/') ??
    isoDateToJalali(todayIso).replace(/-/g, '/');
  const brokerTag = options?.brokerTag?.trim() || workingVault.defaultBrokerTag || 'کارگزاری اصلی';

  const { latestGoldPrice } = getGoldStartAndLatestPrices(ctx);
  const safeGoldPrice = latestGoldPrice > 0 ? latestGoldPrice : DEFAULT_GOLD_PRICE_TOMAN;
  const failedRows: { rowLabelFa: string; errorFa: string }[] = [];
  let addedCount = 0;

  if (preview.reportType === 'TRADES') {
    const newTrades = preview.rows
      .filter((r): r is ParsedTradeRow => r.kind === 'TRADE' && r.status === 'NEW')
      .sort((a, b) => {
        const cmp = a.isoDate.localeCompare(b.isoDate);
        if (cmp !== 0) return cmp;
        // Same day: execute BUY before SELL so intraday entries don't fail
        if (a.side !== b.side) return a.side === 'BUY' ? -1 : 1;
        return a.rowIndex - b.rowIndex;
      });

    for (const tr of newTrades) {
      const daysOld = diffCalendarDays(tr.isoDate, todayIso);
      const useTwoStep = tr.side === 'SELL' && daysOld <= 2 && daysOld >= 0;
      const barIdx = ctx.calendar.findIndex((c) => c.date >= tr.isoDate);
      const effectiveBarIdx = barIdx >= 0 ? barIdx : Math.max(0, ctx.calendar.length - 1);

      const res = recordPmsTrade(workingVault, {
        symbol: tr.symbol,
        side: tr.side,
        shares: tr.shares,
        price: tr.priceToman,
        date: tr.isoDate,
        jDate: tr.jDate,
        safeSkimEnabled,
        currentBarIdx: effectiveBarIdx,
        twoStepSettlement: useTwoStep,
        executionSource: 'MANUAL_REAL_PRICE',
        allowGoldParkDraw: true,
        goldRefPrice: safeGoldPrice,
        importFingerprint: tr.fingerprint,
        brokerRefId: tr.brokerRefId,
        actualFeeTomanOverride: tr.feeToman,
        brokerTagOverride: brokerTag,
        reasonOverride:
          tr.mergedFillCount > 1
            ? `ایمپورت خودکار کارگزاری (${tr.mergedFillCount} پله تجمیع‌شده) — ${preview.fileName}`
            : `ایمپورت خودکار کارگزاری — ${preview.fileName}`,
      });

      if (res.error) {
        const hint =
          tr.side === 'SELL' && res.error.includes('کافی نیست')
            ? `${res.error} (اگر خرید این نماد مربوط به قبل از بازه فایل است، ابتدا پورتفوی لحظه‌ای را آپلود کنید)`
            : res.error;
        failedRows.push({
          rowLabelFa: `${tr.jDate} · ${tr.side === 'BUY' ? 'خرید' : 'فروش'} ${tr.symbol} (${tr.shares.toLocaleString('en-US')} سهم)`,
          errorFa: hint,
        });
      } else {
        workingVault = res.vault;
        addedCount += 1;
      }
    }
  } else if (preview.reportType === 'CASH_LEDGER') {
    const newFlows = preview.rows
      .filter((r): r is ParsedCashRow => r.kind === 'CASH' && r.status === 'NEW')
      .sort((a, b) => a.isoDate.localeCompare(b.isoDate));

    for (const row of newFlows) {
      if (row.cashKind === 'DPS_DIVIDEND') {
        // Realized dividend from brokerage ledger -> credit freeCash + log settled CorporateAction (keeps GIPS TWR% intact!)
        const sym = row.symbol || 'سود مجمع';
        const baseShares = workingVault.positions[sym]?.shares ?? 0;
        const settledAction: CorporateActionEvent = {
          id: `CA-IMP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          date: row.isoDate,
          jDate: row.jDate,
          symbol: sym,
          type: 'DPS_DECLARED',
          status: 'SETTLED',
          settledDate: row.isoDate,
          settledJDate: row.jDate,
          expectedCashToman: row.amountToman,
          dpsPerShareToman: baseShares > 0 ? Math.round(row.amountToman / baseShares) : undefined,
          baseSharesAtExDate: baseShares,
          noteFa: `ایمپورت خودکار سود نقدی مجمع: ${row.descriptionFa}`,
        };
        workingVault = {
          ...workingVault,
          freeCash: workingVault.freeCash + row.amountToman,
          corporateActions: [settledAction, ...(workingVault.corporateActions ?? [])],
        };
        addedCount += 1;
      } else {
        const res = recordExternalCashFlow(workingVault, ctx, {
          type: row.cashKind,
          amountToman: row.amountToman,
          walletTarget: 'FREE_CASH',
          date: row.isoDate,
          jDate: row.jDate,
          noteFa: `ایمپورت کارگزاری: ${row.descriptionFa}`,
          brokerTag,
          importFingerprint: row.fingerprint,
        });
        if (res.error) {
          failedRows.push({
            rowLabelFa: `${row.jDate} · ${row.cashKind === 'DEPOSIT' ? 'واریز' : 'برداشت'} ${row.amountToman.toLocaleString('en-US')} ت`,
            errorFa: res.error,
          });
        } else {
          workingVault = res.vault;
          addedCount += 1;
        }
      }
    }
  } else if (preview.reportType === 'PORTFOLIO_SNAPSHOT') {
    const newSnaps = preview.rows.filter(
      (r): r is ParsedSnapshotRow => r.kind === 'SNAPSHOT' && r.status === 'NEW'
    );
    if (newSnaps.length > 0 || preview.detectedBrokerCashToman !== undefined) {
      const recon = applyBrokerReconciliation(workingVault, ctx, {
        brokerTag,
        brokerCashToman: preview.detectedBrokerCashToman ?? workingVault.freeCash,
        brokerSharesBySymbol: preview.holdingsSnapshotMap,
        date: todayIso,
        jDate: todayJDate,
        noteFa: `همگام‌سازی خودکار از فایل پورتفوی کارگزاری (${preview.fileName})`,
      });
      workingVault = recon.vault;
      addedCount = Math.max(newSnaps.length, recon.snapshot.positionDiffs.length);
    }
  }

  // Persist last sync metadata so the user always sees covered dates across overlapping uploads
  if (preview.reportType !== 'UNKNOWN') {
    workingVault = {
      ...workingVault,
      lastBrokerImportMeta: {
        importedAtIso: todayIso,
        importedAtJDate: todayJDate,
        fileName: preview.fileName,
        reportType: preview.reportType,
        coveredFromJDate: preview.coveredFromJDate,
        coveredToJDate: preview.coveredToJDate,
        addedCount,
        skippedDuplicateCount: preview.duplicateCount,
      },
    };
  }

  const summaryFa =
    addedCount > 0
      ? `آپدیت خودکار انجام شد: ${addedCount} ردیف جدید ثبت شد${
          preview.duplicateCount > 0
            ? ` و ${preview.duplicateCount} ردیف تکراری بدون دوباره‌شماری رد شد`
            : ''
        }${failedRows.length > 0 ? ` (${failedRows.length} ردیف نیازمند بررسی)` : ''}.`
      : preview.duplicateCount > 0
      ? `دفتر حساب شما کاملاً به‌روز بود — هر ${preview.duplicateCount} ردیف فایل قبلاً ثبت شده بودند و هیچ تکراری ایجاد نشد.`
      : failedRows.length > 0
      ? `هیچ ردیفی ثبت نشد (${failedRows.length} خطای اعتبارسنجی).`
      : 'ردیف جدیدی برای ثبت وجود نداشت.';

  return {
    vault: workingVault,
    addedCount,
    skippedDuplicateCount: preview.duplicateCount,
    failedRows,
    summaryFa,
  };
}

/**
 * Realistic Persian EasyTrader/Tadbir-style brokerage export sample (in Rials, Jalali dates,
 * with same-day partial fills so users can test safe incremental import & deduplication).
 */
export function generateSampleBrokerTradesCsv(practiceMode: boolean = false): string {
  const scale = practiceMode ? 1 : 50;
  const rows = [
    ['گزارش تاریخچه معاملات کارگزاری مفید (ایزی‌تریدر) — نمونه آزمایشی', '', '', '', '', '', ''],
    ['تاریخ معامله', 'نماد', 'نوع معامله', 'تعداد', 'قیمت (ریال)', 'کارمزد کل (ریال)', 'شماره اعلامیه'],
    ['1405/07/20', 'استیل', 'خرید', String(400 * scale), '43400', String(40280 * scale), 'MF-104501'],
    ['1405/07/20', 'استیل', 'خرید', String(600 * scale), '43500', String(60550 * scale), 'MF-104502'],
    ['1405/07/25', 'پالایش', 'خرید', String(500 * scale), '19500', String(22620 * scale), 'MF-104890'],
    ['1405/08/02', 'استیل', 'فروش', String(400 * scale), '46800', String(44460 * scale), 'MF-105112'],
  ];
  return rows.map((r) => r.join(',')).join('\n');
}
