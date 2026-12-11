import { PrecomputedMarket } from './backtestEngine';
import {
  computeNavBubblePct,
  detectQueueAndBandStatus,
  interpretTsetmcInstrumentState,
  QueueLockStatus,
} from './iranMarketIntel';
import { isoDateToJalali } from './jalali';
import { getTrueBoardBarOhlcToman, rialToToman } from './persianFormat';
import { resolveAssetSpec } from './registry';
import { AssetCategory } from './types';

export const DEFAULT_TSETMC_WATCHLIST = [
  'عیار',
  'طلا',
  'کهربا',
  'یاقوت',
  'کارا',
  'اهرم',
  'شتاب',
  'فملی',
  'فولاد',
  'استیل',
] as const;

export type TsetmcQuoteSource =
  | 'TSETMC_LIVE'
  | 'TSETMC_SCRAPE'
  | 'GOOGLE_SEARCH_LIVE'
  | 'CACHED_LIVE_SNAPSHOT'
  | 'LOCAL_MARKET_FILE';

export function isLiveOrFreshQuote(
  q: Pick<TsetmcTickerQuote, 'source'> | null | undefined
): boolean {
  if (!q) return false;
  return (
    q.source === 'TSETMC_LIVE' ||
    q.source === 'TSETMC_SCRAPE' ||
    q.source === 'GOOGLE_SEARCH_LIVE' ||
    q.source === 'CACHED_LIVE_SNAPSHOT'
  );
}

export interface TsetmcGroundingSource {
  title: string;
  url: string;
}

export type TsetmcFeedStatus =
  | 'LIVE'
  | 'PARTIAL'
  | 'UNREACHABLE'
  | 'LOADING';

export interface TsetmcTickerQuote {
  symbol: string;
  nameFa: string;
  category?: AssetCategory;
  insCode?: string;
  lastPriceRial: number;
  finalPriceRial: number;
  yesterdayPriceRial: number;
  lastPriceToman: number;
  finalPriceToman: number;
  changePct: number;
  volume: number;
  valueRial: number;
  hEvenStr: string;
  dEvenStr: string;
  navRial?: number;
  subNavRial?: number;
  navBubblePct?: number;
  instrumentState?: string;
  instrumentStateLabelFa?: string;
  isHalted?: boolean;
  staticMinRial?: number;
  staticMaxRial?: number;
  queueStatus?: QueueLockStatus;
  dailyBandPct?: number;
  isNarrowBandCrisis?: boolean;
  source: TsetmcQuoteSource;
  fetchedAt: string;
}

export interface TsetmcTickerFeedResponse {
  status: TsetmcFeedStatus;
  sourceLabelFa: string;
  errorMessageFa?: string;
  quotes: TsetmcTickerQuote[];
  fetchedAt: string;
  cacheHit: boolean;
  upstreamBase: string;
  groundingSources?: TsetmcGroundingSource[];
  fallbackTier?:
    | 'TSETMC_DIRECT'
    | 'TSETMC_SCRAPE'
    | 'GOOGLE_SEARCH'
    | 'CACHED_SNAPSHOT'
    | 'NONE';
}

interface RawSearchItem {
  insCode?: string | number;
  lVal18AFC?: string;
  lVal30?: string;
  cSecVal?: string;
  flow?: number;
}

interface RawSearchPayload {
  instrumentSearch?: RawSearchItem[];
}

interface RawClosingPriceInfo {
  pDrCotVal?: number;
  pClosing?: number;
  priceYesterday?: number;
  priceMin?: number;
  priceMax?: number;
  priceFirst?: number;
  qTotTran5J?: number;
  qTotCap?: number;
  zTotTran?: number;
  hEven?: number | string;
  dEven?: number | string;
  instrumentState?: {
    cEtaval?: string;
    cEtavalTitle?: string;
  };
}

interface RawClosingPricePayload {
  closingPriceInfo?: RawClosingPriceInfo;
}

interface RawEtfPayload {
  etf?: {
    pRedTran?: number;
    pSubTran?: number;
    pRedemptionNav?: number;
    pSubNav?: number;
  };
}

interface RawDailyClosingItem {
  dEven?: number | string;
  hEven?: number | string;
  priceFirst?: number;
  priceMax?: number;
  priceMin?: number;
  pDrCotVal?: number;
  pClosing?: number;
  priceYesterday?: number;
  qTotTran5J?: number;
  qTotCap?: number;
  zTotTran?: number;
}

interface RawDailyListPayload {
  closingPriceDaily?: RawDailyClosingItem[];
}

export interface TsetmcDailyCandle {
  date: string;
  jDate: string;
  openToman: number;
  highToman: number;
  lowToman: number;
  closeToman: number;
  finalToman: number;
  yesterdayToman: number;
  volume: number;
  valueRial: number;
  tradesCount: number;
  changePct: number;
  source: TsetmcQuoteSource;
}

export interface TsetmcMicroDataStatus {
  ticksAvailable: boolean;
  orderbookAvailable: boolean;
  ownHistoryAvailable: boolean;
  summaryFa: string;
}

export interface TsetmcHistoryResponse {
  status: TsetmcFeedStatus;
  symbol: string;
  nameFa: string;
  insCode?: string;
  sourceLabelFa: string;
  errorMessageFa?: string;
  candles: TsetmcDailyCandle[];
  latestNavRial?: number;
  latestSubNavRial?: number;
  microDataStatus: TsetmcMicroDataStatus;
  fetchedAt: string;
  cacheHit: boolean;
  upstreamBase: string;
}

export const TSETMC_MICRO_DATA_STATUS: TsetmcMicroDataStatus = {
  ticksAvailable: false,
  orderbookAvailable: false,
  ownHistoryAvailable: true,
  summaryFa:
    'کندل روزانه OHLCV، مظنه لحظه‌ای، NAV ابطال و سابقه حقیقی/حقوقی زنده دریافت می‌شوند؛ ریزمعاملات تیک (502/Timeout) و صف ۵ مظنه (404) در سرور TSETMC غیرفعال هستند و برای داده‌های تجمیعی و تعدیل‌اسپیلیت بکتست از ZIP تلگرام استفاده کنید.',
};

interface RawClientTypeItem {
  recDate?: number | string;
  buy_I_Volume?: number;
  buy_N_Volume?: number;
  buy_CountI?: number;
  buy_CountN?: number;
  buy_I_Count?: number;
  buy_N_Count?: number;
  sell_I_Volume?: number;
  sell_N_Volume?: number;
  sell_CountI?: number;
  sell_CountN?: number;
  sell_I_Count?: number;
  sell_N_Count?: number;
}

interface RawClientTypeSinglePayload {
  clientType?: RawClientTypeItem;
}

interface RawClientTypeHistoryPayload {
  clientType?: RawClientTypeItem[];
}

interface RawInstrumentInfoPayload {
  instrumentInfo?: {
    lVal18AFC?: string;
    lVal30?: string;
    baseVol?: number;
    underSupervision?: number;
    qTotTran5JAvg?: number;
    cGrValCot?: string;
    yVal?: string;
    instrumentState?: {
      cEtaval?: string;
      cEtavalTitle?: string;
    };
    staticThreshold?: {
      psGelStaMax?: number;
      psGelStaMin?: number;
    };
  };
}

export interface TsetmcClientTypeStats {
  buyIndividualVolume: number;
  sellIndividualVolume: number;
  buyIndividualCount: number;
  sellIndividualCount: number;
  buyLegalVolume: number;
  sellLegalVolume: number;
  /** (Buy_I_Vol / Buy_CountI) / (Sell_I_Vol / Sell_CountI) */
  buyerPowerRatio: number;
  /** Positive = real individual net inflow (shares), Negative = outflow */
  netIndividualVolume: number;
  isFromHistoryFallback: boolean;
  recDate?: string;
}

export interface TsetmcExecutionSnapshot {
  status: TsetmcFeedStatus;
  symbol: string;
  nameFa: string;
  category?: AssetCategory;
  insCode?: string;
  sourceLabelFa: string;
  errorMessageFa?: string;
  lastPriceRial: number;
  finalPriceRial: number;
  yesterdayPriceRial: number;
  dayHighRial: number;
  dayLowRial: number;
  todayVolume: number;
  todayValueRial: number;
  hEvenStr: string;
  dEvenStr: string;
  navRial?: number;
  subNavRial?: number;
  staticThresholdMinRial?: number;
  staticThresholdMaxRial?: number;
  baseVolume?: number;
  underSupervision?: boolean;
  fiveDayAvgVolume?: number;
  adv20Shares: number;
  adv20ValueToman: number;
  advDaysUsed: number;
  clientType?: TsetmcClientTypeStats;
  fetchedAt: string;
  cacheHit: boolean;
  upstreamBase: string;
}

export function normalizePersianSymbol(raw: string): string {
  return raw
    .trim()
    .replace(/\u064a/g, '\u06cc') // Arabic Yeh -> Persian Yeh
    .replace(/\u0643/g, '\u06a9') // Arabic Kaf -> Persian Kaf
    .replace(/\u200c/g, '');
}

/**
 * Strict input sanitization for API routes (prevents URL path traversal, SSRF, or oversized queries).
 */
export function validateTsetmcSymbolQuery(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = normalizePersianSymbol(raw).replace(/\s+/g, '');
  if (!cleaned || cleaned.length > 32) return null;
  // Allow only Persian/Arabic letters, ASCII alphanumerics, digits, dash, underscore
  if (!/^[\u0600-\u06FFa-zA-Z0-9_-]+$/.test(cleaned)) return null;
  return cleaned;
}

export function sanitizeWatchlistSymbols(symbols?: string[]): string[] {
  const input = symbols && symbols.length > 0 ? symbols : [...DEFAULT_TSETMC_WATCHLIST];
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const s of input) {
    const clean = normalizePersianSymbol(s);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    deduped.push(clean);
    if (deduped.length >= 12) break;
  }
  return deduped;
}

export function formatTsetmcTime(hEven?: number | string): string {
  if (hEven === undefined || hEven === null) return '--:--';
  const digits = String(hEven).replace(/\D/g, '');
  if (!digits) return '--:--';
  const padded = digits.padStart(6, '0').slice(-6);
  return `${padded.slice(0, 2)}:${padded.slice(2, 4)}:${padded.slice(4, 6)}`;
}

export function formatTsetmcDate(dEven?: number | string): string {
  if (dEven === undefined || dEven === null) return '';
  const digits = String(dEven).replace(/\D/g, '');
  if (digits.length !== 8) return digits;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

export function computeTickerChangePct(
  currentPriceRial: number,
  yesterdayPriceRial: number
): number {
  if (
    !Number.isFinite(currentPriceRial) ||
    !Number.isFinite(yesterdayPriceRial) ||
    yesterdayPriceRial <= 0
  ) {
    return 0;
  }
  return ((currentPriceRial - yesterdayPriceRial) / yesterdayPriceRial) * 100;
}

export function parseInstrumentSearchPayload(
  symbol: string,
  payload: RawSearchPayload | null | undefined
): { insCode: string; matchedSymbol: string; nameFa: string } | null {
  const list = payload?.instrumentSearch;
  if (!Array.isArray(list) || list.length === 0) return null;

  const target = normalizePersianSymbol(symbol);
  const exact = list.find(
    (item) => normalizePersianSymbol(String(item.lVal18AFC ?? '')) === target
  );
  const candidate = exact ?? list[0];
  const insCode = candidate?.insCode !== undefined ? String(candidate.insCode).trim() : '';
  if (!insCode || !/^\d+$/.test(insCode)) return null;

  const spec = resolveAssetSpec(target);
  return {
    insCode,
    matchedSymbol: normalizePersianSymbol(String(candidate.lVal18AFC ?? symbol)),
    nameFa: String(candidate.lVal30 ?? spec?.nameFa ?? symbol).trim(),
  };
}

export function parseClosingPricePayload(
  symbol: string,
  insCode: string,
  payload: RawClosingPricePayload | null | undefined,
  options?: {
    nameFa?: string;
    navRial?: number;
    subNavRial?: number;
    instrumentState?: string;
    staticMinRial?: number;
    staticMaxRial?: number;
    fetchedAt?: string;
  }
): TsetmcTickerQuote | null {
  const info = payload?.closingPriceInfo;
  if (!info) return null;

  const lastPriceRial = Number(info.pDrCotVal ?? 0);
  const finalPriceRial = Number(info.pClosing ?? 0);
  const yesterdayPriceRial = Number(info.priceYesterday ?? 0);

  const effectivePriceRial = lastPriceRial > 0 ? lastPriceRial : finalPriceRial;
  if (!Number.isFinite(effectivePriceRial) || effectivePriceRial <= 0) {
    return null;
  }

  const normalizedSym = normalizePersianSymbol(symbol);
  const spec = resolveAssetSpec(normalizedSym);
  const navRial =
    options?.navRial && Number.isFinite(options.navRial) && options.navRial > 0
      ? options.navRial
      : undefined;
  const subNavRial =
    options?.subNavRial && Number.isFinite(options.subNavRial) && options.subNavRial > 0
      ? options.subNavRial
      : undefined;
  const navBubblePct = computeNavBubblePct(effectivePriceRial, navRial);
  const stateInfo = interpretTsetmcInstrumentState(options?.instrumentState);
  const effectiveYesterdayRial =
    yesterdayPriceRial > 0 ? yesterdayPriceRial : effectivePriceRial;
  const queueBand = detectQueueAndBandStatus({
    lastPriceRial: effectivePriceRial,
    yesterdayPriceRial: effectiveYesterdayRial,
    staticMinRial: options?.staticMinRial,
    staticMaxRial: options?.staticMaxRial,
    category: spec?.category,
  });

  return {
    symbol: normalizedSym,
    nameFa: options?.nameFa ?? spec?.nameFa ?? normalizedSym,
    category: spec?.category,
    insCode,
    lastPriceRial: effectivePriceRial,
    finalPriceRial: finalPriceRial > 0 ? finalPriceRial : effectivePriceRial,
    yesterdayPriceRial: effectiveYesterdayRial,
    lastPriceToman: rialToToman(effectivePriceRial),
    finalPriceToman: rialToToman(finalPriceRial > 0 ? finalPriceRial : effectivePriceRial),
    changePct: computeTickerChangePct(effectivePriceRial, yesterdayPriceRial),
    volume: Number.isFinite(Number(info.qTotTran5J)) ? Number(info.qTotTran5J) : 0,
    valueRial: Number.isFinite(Number(info.qTotCap)) ? Number(info.qTotCap) : 0,
    hEvenStr: formatTsetmcTime(info.hEven),
    dEvenStr: formatTsetmcDate(info.dEven),
    navRial,
    subNavRial,
    navBubblePct,
    instrumentState: stateInfo.code,
    instrumentStateLabelFa: stateInfo.labelFa,
    isHalted: stateInfo.isHalted,
    staticMinRial: options?.staticMinRial,
    staticMaxRial: options?.staticMaxRial,
    queueStatus: queueBand.queueStatus,
    dailyBandPct: queueBand.dailyBandPct,
    isNarrowBandCrisis: queueBand.isNarrowBandCrisis,
    source: 'TSETMC_LIVE',
    fetchedAt: options?.fetchedAt ?? new Date().toISOString(),
  };
}

/**
 * Builds fallback quotes strictly from real market bars currently loaded in PrecomputedMarket
 * (never fabricating simulated prices). Used only when upstream TSETMC CDN is unreachable.
 */
export function buildLocalFallbackTickerQuotes(
  ctx: PrecomputedMarket | undefined,
  requestedSymbols?: string[]
): TsetmcTickerQuote[] {
  if (!ctx || !ctx.datasets) return [];
  const watchlist = sanitizeWatchlistSymbols(requestedSymbols);
  const loadedKeys = Object.keys(ctx.datasets);
  const orderedSymbols: string[] = [];
  const seen = new Set<string>();

  for (const sym of watchlist) {
    if (ctx.datasets[sym] && !seen.has(sym)) {
      orderedSymbols.push(sym);
      seen.add(sym);
    }
  }
  for (const sym of loadedKeys) {
    if (sym === '__GOLD_COMPOSITE__') continue;
    if (!seen.has(sym)) {
      orderedSymbols.push(sym);
      seen.add(sym);
    }
    if (orderedSymbols.length >= 12) break;
  }

  const out: TsetmcTickerQuote[] = [];
  for (const sym of orderedSymbols) {
    const bars = ctx.datasets[sym];
    if (!bars || bars.length === 0) continue;
    const latest = bars[bars.length - 1];
    const prev = bars.length > 1 ? bars[bars.length - 2] : latest;
    const latestOhlc = getTrueBoardBarOhlcToman(latest);
    const prevOhlc = getTrueBoardBarOhlcToman(prev);
    const lastPriceToman = Math.round(latestOhlc.close || latestOhlc.final);
    const finalPriceToman = Math.round(latestOhlc.final || latestOhlc.close);
    const yesterdayToman = Math.round(prevOhlc.final || prevOhlc.close || lastPriceToman);
    const lastPriceRial = lastPriceToman * 10;
    const finalPriceRial = finalPriceToman * 10;
    const yesterdayPriceRial = yesterdayToman * 10;
    const spec = resolveAssetSpec(sym);

    out.push({
      symbol: sym,
      nameFa: spec?.nameFa ?? sym,
      category: spec?.category,
      lastPriceRial,
      finalPriceRial,
      yesterdayPriceRial,
      lastPriceToman,
      finalPriceToman,
      changePct: computeTickerChangePct(lastPriceToman, yesterdayToman),
      volume: Math.round((latest.volume || 0) * latestOhlc.scaleFactor),
      valueRial: Math.round((latest.value || 0) * 10),
      hEvenStr: latest.jDate || latest.date,
      dEvenStr: latest.date,
      source: 'LOCAL_MARKET_FILE',
      fetchedAt: new Date().toISOString(),
    });
  }

  return out;
}

export type FetchLike = typeof fetch;

export interface FetchTsetmcQuotesOptions {
  symbols?: string[];
  apiBase?: string;
  timeoutMs?: number;
  forceRefresh?: boolean;
  fetchFn?: FetchLike;
  now?: () => Date;
  seededInsCodes?: Record<string, { insCode: string; nameFa: string }>;
  retries?: number;
  skipAuxiliaryCalls?: boolean;
}

const DEFAULT_CACHE_TTL_MS = 25_000;
const HISTORY_CACHE_TTL_MS = 60_000;
const UNREACHABLE_COOLDOWN_MS = 10_000;

const insCodeCache = new Map<string, { insCode: string; nameFa: string }>();
const feedCache = new Map<
  string,
  { expiresAt: number; response: TsetmcTickerFeedResponse }
>();
const historyCache = new Map<
  string,
  { expiresAt: number; response: TsetmcHistoryResponse }
>();
const executionSnapshotCache = new Map<
  string,
  { expiresAt: number; response: TsetmcExecutionSnapshot }
>();
const inFlightExecutionSnapshots = new Map<string, Promise<TsetmcExecutionSnapshot>>();

export function clearTsetmcServiceCachesForTest(): void {
  insCodeCache.clear();
  feedCache.clear();
  historyCache.clear();
  executionSnapshotCache.clear();
  inFlightExecutionSnapshots.clear();
}

export function parseClientTypeItem(
  item: RawClientTypeItem | null | undefined,
  isFromHistoryFallback = false
): TsetmcClientTypeStats | undefined {
  if (!item) return undefined;
  const buyIVol = Math.max(0, Number(item.buy_I_Volume ?? 0));
  const sellIVol = Math.max(0, Number(item.sell_I_Volume ?? 0));
  const buyICnt = Math.max(0, Number(item.buy_CountI ?? item.buy_I_Count ?? 0));
  const sellICnt = Math.max(0, Number(item.sell_CountI ?? item.sell_I_Count ?? 0));
  const buyNVol = Math.max(0, Number(item.buy_N_Volume ?? 0));
  const sellNVol = Math.max(0, Number(item.sell_N_Volume ?? 0));

  if (buyIVol + sellIVol + buyNVol + sellNVol <= 0) return undefined;

  const avgBuy = buyICnt > 0 ? buyIVol / buyICnt : 0;
  const avgSell = sellICnt > 0 ? sellIVol / sellICnt : 0;
  const buyerPowerRatio = avgBuy > 0 && avgSell > 0 ? avgBuy / avgSell : 1;

  return {
    buyIndividualVolume: buyIVol,
    sellIndividualVolume: sellIVol,
    buyIndividualCount: buyICnt,
    sellIndividualCount: sellICnt,
    buyLegalVolume: buyNVol,
    sellLegalVolume: sellNVol,
    buyerPowerRatio,
    netIndividualVolume: buyIVol - sellIVol,
    isFromHistoryFallback,
    recDate: item.recDate ? formatTsetmcDate(item.recDate) : undefined,
  };
}

export function sanitizeHistoryLimit(rawLimit?: number): number {
  if (!Number.isFinite(rawLimit) || !rawLimit || rawLimit <= 0) return 90;
  return Math.max(10, Math.min(365, Math.round(rawLimit)));
}

export function parseClosingPriceDailyListPayload(
  payload: RawDailyListPayload | null | undefined,
  options?: { limit?: number }
): TsetmcDailyCandle[] {
  const rows = payload?.closingPriceDaily;
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const byDate = new Map<string, TsetmcDailyCandle>();

  for (const row of rows) {
    const date = formatTsetmcDate(row.dEven);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    const closeRial = Number(row.pDrCotVal ?? 0);
    const finalRial = Number(row.pClosing ?? 0);
    const effectiveCloseRial = closeRial > 0 ? closeRial : finalRial;
    if (!Number.isFinite(effectiveCloseRial) || effectiveCloseRial <= 0) continue;

    const effectiveFinalRial =
      finalRial > 0 ? finalRial : effectiveCloseRial;

    const closeToman = rialToToman(effectiveCloseRial);
    const finalToman = rialToToman(effectiveFinalRial);

    const rawFirst = Number(row.priceFirst ?? 0);
    const rawMax = Number(row.priceMax ?? 0);
    const rawMin = Number(row.priceMin ?? 0);
    const rawYest = Number(row.priceYesterday ?? 0);

    const openToman =
      Number.isFinite(rawFirst) && rawFirst > 0
        ? rialToToman(rawFirst)
        : closeToman;
    const rawHighToman =
      Number.isFinite(rawMax) && rawMax > 0 ? rialToToman(rawMax) : closeToman;
    const rawLowToman =
      Number.isFinite(rawMin) && rawMin > 0 ? rialToToman(rawMin) : closeToman;

    const highToman = Math.max(rawHighToman, openToman, closeToman);
    const lowToman = Math.min(rawLowToman, openToman, closeToman);
    const yesterdayToman =
      Number.isFinite(rawYest) && rawYest > 0
        ? rialToToman(rawYest)
        : closeToman;

    const volume = Number.isFinite(Number(row.qTotTran5J))
      ? Math.max(0, Number(row.qTotTran5J))
      : 0;
    const valueRial = Number.isFinite(Number(row.qTotCap))
      ? Math.max(0, Number(row.qTotCap))
      : 0;
    const tradesCount = Number.isFinite(Number(row.zTotTran))
      ? Math.max(0, Math.round(Number(row.zTotTran)))
      : 0;

    byDate.set(date, {
      date,
      jDate: isoDateToJalali(date),
      openToman,
      highToman,
      lowToman,
      closeToman,
      finalToman,
      yesterdayToman,
      volume,
      valueRial,
      tradesCount,
      changePct: computeTickerChangePct(effectiveCloseRial, rawYest),
      source: 'TSETMC_LIVE',
    });
  }

  const sorted = Array.from(byDate.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  // Fill changePct from previous candle if yesterdayRial was omitted
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].changePct === 0 && sorted[i].yesterdayToman === sorted[i].closeToman) {
      const prevFinal = sorted[i - 1].finalToman || sorted[i - 1].closeToman;
      sorted[i].changePct = computeTickerChangePct(sorted[i].closeToman, prevFinal);
    }
  }

  const limit = sanitizeHistoryLimit(options?.limit);
  return sorted.slice(-limit);
}

/**
 * Fallback candles strictly from real loaded local market CSV/ZIP bars (never synthetic).
 */
export function buildLocalFallbackDailyCandles(
  ctx: PrecomputedMarket | undefined,
  symbol: string,
  limit = 90
): TsetmcDailyCandle[] {
  if (!ctx || !ctx.datasets) return [];
  const cleanSym = normalizePersianSymbol(symbol);
  const bars = ctx.datasets[cleanSym];
  if (!bars || bars.length === 0) return [];

  const sliced = bars.slice(-sanitizeHistoryLimit(limit));
  return sliced.map((bar, idx) => {
    const prev = idx > 0 ? sliced[idx - 1] : bar;
    const ohlc = getTrueBoardBarOhlcToman(bar);
    const prevOhlc = getTrueBoardBarOhlcToman(prev);
    const closeToman = Math.round(ohlc.close || ohlc.final);
    const finalToman = Math.round(ohlc.final || ohlc.close);
    const openToman = Math.round(ohlc.open > 0 ? ohlc.open : closeToman);
    const highToman = Math.max(
      Math.round(ohlc.high > 0 ? ohlc.high : closeToman),
      openToman,
      closeToman
    );
    const lowToman = Math.min(
      Math.round(ohlc.low > 0 ? ohlc.low : closeToman),
      openToman,
      closeToman
    );
    const yesterdayToman = Math.round(prevOhlc.final || prevOhlc.close || closeToman);

    return {
      date: bar.date,
      jDate: bar.jDate || isoDateToJalali(bar.date),
      openToman,
      highToman,
      lowToman,
      closeToman,
      finalToman,
      yesterdayToman,
      volume: Math.round((bar.volume || 0) * ohlc.scaleFactor),
      valueRial: Math.round((bar.value || 0) * 10),
      tradesCount: 0,
      changePct: idx === 0 ? 0 : computeTickerChangePct(closeToman, yesterdayToman),
      source: 'LOCAL_MARKET_FILE',
    };
  });
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;

  async function runNext(): Promise<void> {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current]);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () =>
    runNext()
  );
  await Promise.all(runners);
  return results;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  fetchFn: FetchLike,
  timeoutMs: number,
  retries = 0
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'fa-IR,fa;q=0.9,en-US;q=0.8,en;q=0.7',
          Referer: 'https://tsetmc.com/',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        },
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 180 + Math.floor(Math.random() * 140)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export async function fetchTsetmcQuotesFromServer(
  options: FetchTsetmcQuotesOptions = {}
): Promise<TsetmcTickerFeedResponse> {
  const watchlist = sanitizeWatchlistSymbols(options.symbols);
  const rawBase = (
    options.apiBase ??
    process.env.TSETMC_API_BASE ??
    'https://cdn.tsetmc.com'
  ).trim();
  const apiBase = (rawBase || 'https://cdn.tsetmc.com').replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 3500;
  const fetchFn = options.fetchFn ?? fetch;
  const nowDate = (options.now ?? (() => new Date()))();
  const fetchedAt = nowDate.toISOString();
  const cacheKey = `${apiBase}::${watchlist.join(',')}`;

  if (!options.forceRefresh) {
    const cached = feedCache.get(cacheKey);
    if (cached && cached.expiresAt > nowDate.getTime()) {
      return {
        ...cached.response,
        cacheHit: true,
      };
    }
  }

  let reachableCount = 0;
  let networkErrorCount = 0;

  const retries = options.retries ?? 0;
  const skipAux = Boolean(options.skipAuxiliaryCalls);
  const concurrency = skipAux ? 2 : 4;

  const quoteResults = await mapWithConcurrency(watchlist, concurrency, async (symbol) => {
    try {
      let resolved = insCodeCache.get(symbol) ?? options.seededInsCodes?.[symbol];
      if (!resolved) {
        const searchUrl = `${apiBase}/api/Instrument/GetInstrumentSearch/${encodeURIComponent(
          symbol
        )}`;
        const searchPayload = await fetchJsonWithTimeout<RawSearchPayload>(
          searchUrl,
          fetchFn,
          timeoutMs,
          retries
        );
        const parsedSearch = parseInstrumentSearchPayload(symbol, searchPayload);
        if (parsedSearch) {
          resolved = {
            insCode: parsedSearch.insCode,
            nameFa: parsedSearch.nameFa,
          };
          insCodeCache.set(symbol, resolved);
        }
      }

      if (!resolved) {
        return null;
      }

      const spec = resolveAssetSpec(symbol);
      const isFund = Boolean(
        spec &&
          (spec.category === 'GOLD_BENCHMARK' ||
            spec.category === 'FIXED_INCOME_ETF' ||
            spec.category === 'LEVERAGED_ETF' ||
            spec.category === 'SECTOR_ETF' ||
            spec.category === 'COMMODITY_ETF')
      );

      const closingUrl = `${apiBase}/api/ClosingPrice/GetClosingPriceInfo/${resolved.insCode}`;
      const etfUrl = `${apiBase}/api/Fund/GetETFByInsCode/${resolved.insCode}`;
      const instUrl = `${apiBase}/api/Instrument/GetInstrumentInfo/${resolved.insCode}`;

      const [closingRes, etfRes, instRes] = await Promise.allSettled([
        fetchJsonWithTimeout<RawClosingPricePayload>(
          closingUrl,
          fetchFn,
          timeoutMs,
          retries
        ),
        !skipAux && isFund
          ? fetchJsonWithTimeout<RawEtfPayload>(etfUrl, fetchFn, Math.min(2000, timeoutMs))
          : Promise.resolve(null),
        !skipAux
          ? fetchJsonWithTimeout<RawInstrumentInfoPayload>(
              instUrl,
              fetchFn,
              Math.min(1800, timeoutMs)
            )
          : Promise.resolve(null),
      ]);

      if (closingRes.status !== 'fulfilled') {
        throw closingRes.reason;
      }
      const closingPayload = closingRes.value;
      reachableCount += 1;

      let navRial: number | undefined;
      let subNavRial: number | undefined;
      if (etfRes.status === 'fulfilled' && etfRes.value?.etf) {
        const rawNav = Number(
          etfRes.value.etf.pRedTran ??
            etfRes.value.etf.pRedemptionNav ??
            etfRes.value.etf.pSubTran ??
            etfRes.value.etf.pSubNav ??
            0
        );
        const rawSub = Number(
          etfRes.value.etf.pSubTran ?? etfRes.value.etf.pSubNav ?? 0
        );
        if (Number.isFinite(rawNav) && rawNav > 0) navRial = rawNav;
        if (Number.isFinite(rawSub) && rawSub > 0) subNavRial = rawSub;
      }

      let instrumentState: string | undefined =
        closingPayload?.closingPriceInfo?.instrumentState?.cEtaval?.trim() || undefined;
      let staticMinRial: number | undefined;
      let staticMaxRial: number | undefined;
      if (instRes.status === 'fulfilled' && instRes.value?.instrumentInfo) {
        const ii = instRes.value.instrumentInfo;
        // Guard against mismatched insCode returning another symbol's price (e.g. اهرم vs عیار)
        if (typeof ii.lVal18AFC === 'string' && ii.lVal18AFC.trim()) {
          const actualSym = normalizePersianSymbol(ii.lVal18AFC);
          const expectedSym = normalizePersianSymbol(symbol);
          if (actualSym && expectedSym && actualSym !== expectedSym) {
            insCodeCache.delete(symbol);
            return null;
          }
        }
        const stCode = ii.instrumentState?.cEtaval;
        if (typeof stCode === 'string' && stCode.trim()) {
          instrumentState = stCode.trim();
        }
        const sMin = Number(ii.staticThreshold?.psGelStaMin ?? 0);
        const sMax = Number(ii.staticThreshold?.psGelStaMax ?? 0);
        if (Number.isFinite(sMin) && sMin > 0) staticMinRial = Math.round(sMin);
        if (Number.isFinite(sMax) && sMax > 0) staticMaxRial = Math.round(sMax);
      }

      return parseClosingPricePayload(symbol, resolved.insCode, closingPayload, {
        nameFa: resolved.nameFa,
        navRial,
        subNavRial,
        instrumentState,
        staticMinRial,
        staticMaxRial,
        fetchedAt,
      });
    } catch {
      networkErrorCount += 1;
      return null;
    }
  });

  const quotes = quoteResults.filter((q): q is TsetmcTickerQuote => q !== null);

  let status: TsetmcFeedStatus = 'UNREACHABLE';
  let sourceLabelFa = 'عدم دسترسی به سرور TSETMC';
  let errorMessageFa: string | undefined;

  if (quotes.length === watchlist.length && quotes.length > 0) {
    status = 'LIVE';
    sourceLabelFa = 'دیتای زنده TSETMC';
  } else if (quotes.length > 0) {
    status = 'PARTIAL';
    sourceLabelFa = `اتصال ناقص TSETMC (${quotes.length} از ${watchlist.length})`;
  } else if (reachableCount > 0) {
    status = 'PARTIAL';
    sourceLabelFa = 'پاسخ TSETMC بدون مظنه معتبر';
    errorMessageFa =
      'سرور TSETMC پاسخ داد ولی مظنه فعال قیمتی برای نمادهای دیده‌بان دریافت نشد.';
  } else if (networkErrorCount > 0) {
    status = 'UNREACHABLE';
    sourceLabelFa = 'عدم دسترسی مستقیم به TSETMC';
    errorMessageFa =
      'اتصال مستقیم سرور به cdn.tsetmc.com برقرار نشد (محدودیت جغرافیایی یا وقفه شبکه).';
  }

  const response: TsetmcTickerFeedResponse = {
    status,
    sourceLabelFa,
    errorMessageFa,
    quotes,
    fetchedAt,
    cacheHit: false,
    upstreamBase: apiBase,
  };

  feedCache.set(cacheKey, {
    expiresAt:
      nowDate.getTime() +
      (quotes.length > 0 ? DEFAULT_CACHE_TTL_MS : UNREACHABLE_COOLDOWN_MS),
    response,
  });

  return response;
}

export interface FetchTsetmcHistoryOptions {
  symbol?: string;
  limit?: number;
  apiBase?: string;
  timeoutMs?: number;
  forceRefresh?: boolean;
  fetchFn?: FetchLike;
  now?: () => Date;
}

export async function fetchTsetmcHistoryFromServer(
  options: FetchTsetmcHistoryOptions = {}
): Promise<TsetmcHistoryResponse> {
  const symbol = normalizePersianSymbol(options.symbol || 'عیار') || 'عیار';
  const limit = sanitizeHistoryLimit(options.limit);
  const rawBase = (
    options.apiBase ??
    process.env.TSETMC_API_BASE ??
    'https://cdn.tsetmc.com'
  ).trim();
  const apiBase = (rawBase || 'https://cdn.tsetmc.com').replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 5000;
  const fetchFn = options.fetchFn ?? fetch;
  const nowDate = (options.now ?? (() => new Date()))();
  const fetchedAt = nowDate.toISOString();
  const cacheKey = `${apiBase}::${symbol}::${limit}`;

  if (!options.forceRefresh) {
    const cached = historyCache.get(cacheKey);
    if (cached && cached.expiresAt > nowDate.getTime()) {
      return {
        ...cached.response,
        cacheHit: true,
      };
    }
  }

  const spec = resolveAssetSpec(symbol);
  let resolved = insCodeCache.get(symbol);

  try {
    if (!resolved) {
      const searchUrl = `${apiBase}/api/Instrument/GetInstrumentSearch/${encodeURIComponent(
        symbol
      )}`;
      const searchPayload = await fetchJsonWithTimeout<RawSearchPayload>(
        searchUrl,
        fetchFn,
        timeoutMs
      );
      const parsedSearch = parseInstrumentSearchPayload(symbol, searchPayload);
      if (parsedSearch) {
        resolved = {
          insCode: parsedSearch.insCode,
          nameFa: parsedSearch.nameFa,
        };
        insCodeCache.set(symbol, resolved);
      }
    }

    if (!resolved) {
      return {
        status: 'UNREACHABLE',
        symbol,
        nameFa: spec?.nameFa ?? symbol,
        sourceLabelFa: 'نماد در TSETMC یافت نشد',
        errorMessageFa: `شناسه رسمی TSETMC برای نماد «${symbol}» دریافت نشد.`,
        candles: [],
        microDataStatus: TSETMC_MICRO_DATA_STATUS,
        fetchedAt,
        cacheHit: false,
        upstreamBase: apiBase,
      };
    }

    const dailyUrl = `${apiBase}/api/ClosingPrice/GetClosingPriceDailyList/${resolved.insCode}/0`;
    const dailyPayload = await fetchJsonWithTimeout<RawDailyListPayload>(
      dailyUrl,
      fetchFn,
      timeoutMs
    );
    const candles = parseClosingPriceDailyListPayload(dailyPayload, { limit });

    let latestNavRial: number | undefined;
    let latestSubNavRial: number | undefined;
    if (
      spec &&
      (spec.category === 'GOLD_BENCHMARK' ||
        spec.category === 'FIXED_INCOME_ETF' ||
        spec.category === 'LEVERAGED_ETF' ||
        spec.category === 'SECTOR_ETF' ||
        spec.category === 'COMMODITY_ETF')
    ) {
      try {
        const etfUrl = `${apiBase}/api/Fund/GetETFByInsCode/${resolved.insCode}`;
        const etfPayload = await fetchJsonWithTimeout<RawEtfPayload>(
          etfUrl,
          fetchFn,
          Math.min(2500, timeoutMs)
        );
        const red = Number(
          etfPayload?.etf?.pRedTran ?? etfPayload?.etf?.pRedemptionNav ?? 0
        );
        const sub = Number(
          etfPayload?.etf?.pSubTran ?? etfPayload?.etf?.pSubNav ?? 0
        );
        if (Number.isFinite(red) && red > 0) latestNavRial = red;
        if (Number.isFinite(sub) && sub > 0) latestSubNavRial = sub;
      } catch {
        // Optional NAV enrichment
      }
    }

    const status: TsetmcFeedStatus = candles.length > 0 ? 'LIVE' : 'PARTIAL';
    const response: TsetmcHistoryResponse = {
      status,
      symbol,
      nameFa: resolved.nameFa,
      insCode: resolved.insCode,
      sourceLabelFa:
        candles.length > 0
          ? 'کندل روزانه زنده TSETMC'
          : 'پاسخ TSETMC بدون سابقه روزانه',
      errorMessageFa:
        candles.length === 0
          ? `سرور TSETMC تاریخچه کندل روزانه معتبری برای «${symbol}» برنگرداند.`
          : undefined,
      candles,
      latestNavRial,
      latestSubNavRial,
      microDataStatus: TSETMC_MICRO_DATA_STATUS,
      fetchedAt,
      cacheHit: false,
      upstreamBase: apiBase,
    };

    historyCache.set(cacheKey, {
      expiresAt:
        nowDate.getTime() +
        (candles.length > 0 ? HISTORY_CACHE_TTL_MS : UNREACHABLE_COOLDOWN_MS),
      response,
    });

    return response;
  } catch {
    const response: TsetmcHistoryResponse = {
      status: 'UNREACHABLE',
      symbol,
      nameFa: resolved?.nameFa ?? spec?.nameFa ?? symbol,
      insCode: resolved?.insCode,
      sourceLabelFa: 'عدم دسترسی به سرور TSETMC',
      errorMessageFa:
        'ارتباط با سرور کندل روزانه cdn.tsetmc.com برقرار نشد؛ در صورت وجود فایل محلی، سابقه واقعی فایل جایگزین می‌شود.',
      candles: [],
      microDataStatus: TSETMC_MICRO_DATA_STATUS,
      fetchedAt,
      cacheHit: false,
      upstreamBase: apiBase,
    };
    historyCache.set(cacheKey, {
      expiresAt: nowDate.getTime() + UNREACHABLE_COOLDOWN_MS,
      response,
    });
    return response;
  }
}

export interface FetchTsetmcExecutionSnapshotOptions {
  symbol?: string;
  apiBase?: string;
  timeoutMs?: number;
  forceRefresh?: boolean;
  fetchFn?: FetchLike;
  now?: () => Date;
}

export async function fetchTsetmcExecutionSnapshotFromServer(
  options: FetchTsetmcExecutionSnapshotOptions = {}
): Promise<TsetmcExecutionSnapshot> {
  const symbol = normalizePersianSymbol(options.symbol || 'عیار') || 'عیار';
  const rawBase = (
    options.apiBase ??
    process.env.TSETMC_API_BASE ??
    'https://cdn.tsetmc.com'
  ).trim();
  const apiBase = (rawBase || 'https://cdn.tsetmc.com').replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 4500;
  const fetchFn = options.fetchFn ?? fetch;
  const nowDate = (options.now ?? (() => new Date()))();
  const fetchedAt = nowDate.toISOString();
  const cacheKey = `${apiBase}::${symbol}`;

  if (!options.forceRefresh) {
    const cached = executionSnapshotCache.get(cacheKey);
    if (cached && cached.expiresAt > nowDate.getTime()) {
      return { ...cached.response, cacheHit: true };
    }
    const existingInFlight = inFlightExecutionSnapshots.get(cacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const runPromise = (async (): Promise<TsetmcExecutionSnapshot> => {
  const spec = resolveAssetSpec(symbol);
  let resolved = insCodeCache.get(symbol);

  try {
    if (!resolved) {
      const searchUrl = `${apiBase}/api/Instrument/GetInstrumentSearch/${encodeURIComponent(
        symbol
      )}`;
      const searchPayload = await fetchJsonWithTimeout<RawSearchPayload>(
        searchUrl,
        fetchFn,
        timeoutMs
      );
      const parsedSearch = parseInstrumentSearchPayload(symbol, searchPayload);
      if (parsedSearch) {
        resolved = { insCode: parsedSearch.insCode, nameFa: parsedSearch.nameFa };
        insCodeCache.set(symbol, resolved);
      }
    }

    if (!resolved) {
      return {
        status: 'UNREACHABLE',
        symbol,
        nameFa: spec?.nameFa ?? symbol,
        category: spec?.category,
        sourceLabelFa: 'نماد در TSETMC یافت نشد',
        errorMessageFa: `شناسه رسمی TSETMC برای نماد «${symbol}» دریافت نشد.`,
        lastPriceRial: 0,
        finalPriceRial: 0,
        yesterdayPriceRial: 0,
        dayHighRial: 0,
        dayLowRial: 0,
        todayVolume: 0,
        todayValueRial: 0,
        hEvenStr: '--:--',
        dEvenStr: '',
        adv20Shares: 0,
        adv20ValueToman: 0,
        advDaysUsed: 0,
        fetchedAt,
        cacheHit: false,
        upstreamBase: apiBase,
      };
    }

    const isFund =
      spec &&
      (spec.category === 'GOLD_BENCHMARK' ||
        spec.category === 'FIXED_INCOME_ETF' ||
        spec.category === 'LEVERAGED_ETF' ||
        spec.category === 'SECTOR_ETF' ||
        spec.category === 'COMMODITY_ETF');

    const [closingRes, dailyRes, etfRes, clientRes, instInfoRes] = await Promise.allSettled([
      fetchJsonWithTimeout<RawClosingPricePayload>(
        `${apiBase}/api/ClosingPrice/GetClosingPriceInfo/${resolved.insCode}`,
        fetchFn,
        timeoutMs
      ),
      fetchJsonWithTimeout<RawDailyListPayload>(
        `${apiBase}/api/ClosingPrice/GetClosingPriceDailyList/${resolved.insCode}/0`,
        fetchFn,
        Math.max(timeoutMs, 6500)
      ),
      isFund
        ? fetchJsonWithTimeout<RawEtfPayload>(
            `${apiBase}/api/Fund/GetETFByInsCode/${resolved.insCode}`,
            fetchFn,
            Math.min(2500, timeoutMs)
          )
        : Promise.resolve(null),
      fetchJsonWithTimeout<RawClientTypeSinglePayload>(
        `${apiBase}/api/ClientType/GetClientType/${resolved.insCode}/1/0`,
        fetchFn,
        Math.min(2500, timeoutMs)
      ),
      fetchJsonWithTimeout<RawInstrumentInfoPayload>(
        `${apiBase}/api/Instrument/GetInstrumentInfo/${resolved.insCode}`,
        fetchFn,
        Math.min(2500, timeoutMs)
      ),
    ]);

    const info =
      closingRes.status === 'fulfilled' ? closingRes.value?.closingPriceInfo : undefined;
    const candles =
      dailyRes.status === 'fulfilled'
        ? parseClosingPriceDailyListPayload(dailyRes.value, { limit: 25 })
        : [];
    const lastCandle = candles.length > 0 ? candles[candles.length - 1] : undefined;

    const lastPriceRial = Number(info?.pDrCotVal ?? 0) || (lastCandle ? Math.round(lastCandle.closeToman * 10) : 0);
    const finalPriceRial = Number(info?.pClosing ?? 0) || (lastCandle ? Math.round(lastCandle.finalToman * 10) : lastPriceRial);
    const yesterdayPriceRial =
      Number(info?.priceYesterday ?? 0) || (lastCandle ? Math.round(lastCandle.yesterdayToman * 10) : finalPriceRial);
    const dayHighRial =
      Number(info?.priceMax ?? 0) || (lastCandle ? Math.round(lastCandle.highToman * 10) : lastPriceRial);
    const dayLowRial =
      Number(info?.priceMin ?? 0) || (lastCandle ? Math.round(lastCandle.lowToman * 10) : lastPriceRial);
    const todayVolume = Number(info?.qTotTran5J ?? 0) || (lastCandle?.volume ?? 0);
    const todayValueRial = Number(info?.qTotCap ?? 0) || (lastCandle?.valueRial ?? 0);

    // Compute real ADV20 strictly from active daily bars with volume > 0
    const activeBars = candles.filter((c) => c.volume > 0).slice(-20);
    const advDaysUsed = activeBars.length;
    const adv20Shares =
      advDaysUsed > 0
        ? Math.round(activeBars.reduce((acc, c) => acc + c.volume, 0) / advDaysUsed)
        : todayVolume;
    const adv20ValueToman =
      advDaysUsed > 0
        ? Math.round(
            activeBars.reduce(
              (acc, c) => acc + (c.valueRial > 0 ? rialToToman(c.valueRial) : c.volume * c.finalToman),
              0
            ) / advDaysUsed
          )
        : Math.round(rialToToman(todayValueRial));

    let navRial: number | undefined;
    let subNavRial: number | undefined;
    if (etfRes.status === 'fulfilled' && etfRes.value?.etf) {
      const red = Number(
        etfRes.value.etf.pRedTran ?? etfRes.value.etf.pRedemptionNav ?? 0
      );
      const sub = Number(
        etfRes.value.etf.pSubTran ?? etfRes.value.etf.pSubNav ?? 0
      );
      if (Number.isFinite(red) && red > 0) navRial = red;
      if (Number.isFinite(sub) && sub > 0) subNavRial = sub;
    }

    let clientType =
      clientRes.status === 'fulfilled'
        ? parseClientTypeItem(clientRes.value?.clientType, false)
        : undefined;

    // Outside active session (e.g., weekend/closed), fallback cleanly to latest real day from ClientTypeHistory
    if (!clientType) {
      try {
        const ctHist = await fetchJsonWithTimeout<RawClientTypeHistoryPayload>(
          `${apiBase}/api/ClientType/GetClientTypeHistory/${resolved.insCode}`,
          fetchFn,
          Math.min(2500, timeoutMs)
        );
        const list = ctHist?.clientType;
        if (Array.isArray(list) && list.length > 0) {
          const validRow = list.find(
            (r) => Number(r.buy_I_Volume ?? 0) + Number(r.sell_I_Volume ?? 0) > 0
          );
          clientType = parseClientTypeItem(validRow, true);
        }
      } catch {
        // Optional ClientType enrichment
      }
    }

    let staticThresholdMinRial: number | undefined;
    let staticThresholdMaxRial: number | undefined;
    let baseVolume: number | undefined;
    let underSupervision: boolean | undefined;
    let fiveDayAvgVolume: number | undefined;
    if (instInfoRes.status === 'fulfilled' && instInfoRes.value?.instrumentInfo) {
      const ii = instInfoRes.value.instrumentInfo;
      const minLim = Number(ii.staticThreshold?.psGelStaMin ?? 0);
      const maxLim = Number(ii.staticThreshold?.psGelStaMax ?? 0);
      const bVol = Number(ii.baseVol ?? 0);
      const avg5 = Number(ii.qTotTran5JAvg ?? 0);
      if (Number.isFinite(minLim) && minLim > 0) staticThresholdMinRial = Math.round(minLim);
      if (Number.isFinite(maxLim) && maxLim > 0) staticThresholdMaxRial = Math.round(maxLim);
      if (Number.isFinite(bVol) && bVol > 0) baseVolume = Math.round(bVol);
      if (Number.isFinite(avg5) && avg5 > 0) fiveDayAvgVolume = Math.round(avg5);
      if (typeof ii.underSupervision === 'number') {
        underSupervision = ii.underSupervision > 0;
      }
    }

    const effectiveAdv20Shares =
      adv20Shares > 0 ? adv20Shares : fiveDayAvgVolume ?? todayVolume;
    const effectiveAdv20ValueToman =
      adv20ValueToman > 0
        ? adv20ValueToman
        : effectiveAdv20Shares > 0 && lastPriceRial > 0
        ? Math.round(effectiveAdv20Shares * rialToToman(lastPriceRial))
        : 0;

    const hasValidPrice = lastPriceRial > 0 || finalPriceRial > 0;
    const response: TsetmcExecutionSnapshot = {
      status: hasValidPrice ? 'LIVE' : 'UNREACHABLE',
      symbol,
      nameFa: resolved.nameFa,
      category: spec?.category,
      insCode: resolved.insCode,
      sourceLabelFa: hasValidPrice
        ? 'داده زنده TSETMC (تابلو + دامنه نوسان + ADV20 + حقیقی/حقوقی)'
        : 'پاسخ TSETMC بدون مظنه معتبر',
      errorMessageFa: hasValidPrice
        ? undefined
        : 'مظنه معتبری از سرور TSETMC برای این نماد دریافت نشد.',
      lastPriceRial,
      finalPriceRial,
      yesterdayPriceRial,
      dayHighRial,
      dayLowRial,
      todayVolume,
      todayValueRial,
      hEvenStr: formatTsetmcTime(info?.hEven),
      dEvenStr: formatTsetmcDate(info?.dEven) || (lastCandle?.date ?? ''),
      navRial,
      subNavRial,
      staticThresholdMinRial,
      staticThresholdMaxRial,
      baseVolume,
      underSupervision,
      fiveDayAvgVolume,
      adv20Shares: effectiveAdv20Shares,
      adv20ValueToman: effectiveAdv20ValueToman,
      advDaysUsed,
      clientType,
      fetchedAt,
      cacheHit: false,
      upstreamBase: apiBase,
    };

    executionSnapshotCache.set(cacheKey, {
      expiresAt:
        nowDate.getTime() +
        (hasValidPrice ? DEFAULT_CACHE_TTL_MS : UNREACHABLE_COOLDOWN_MS),
      response,
    });

    return response;
  } catch {
    const response: TsetmcExecutionSnapshot = {
      status: 'UNREACHABLE',
      symbol,
      nameFa: resolved?.nameFa ?? spec?.nameFa ?? symbol,
      category: spec?.category,
      insCode: resolved?.insCode,
      sourceLabelFa: 'عدم دسترسی به سرور TSETMC',
      errorMessageFa:
        'اتصال مستقیم به cdn.tsetmc.com برقرار نشد؛ در صورت وجود فایل محلی، محاسبه با میانگین حجم فایل انجام می‌شود.',
      lastPriceRial: 0,
      finalPriceRial: 0,
      yesterdayPriceRial: 0,
      dayHighRial: 0,
      dayLowRial: 0,
      todayVolume: 0,
      todayValueRial: 0,
      hEvenStr: '--:--',
      dEvenStr: '',
      adv20Shares: 0,
      adv20ValueToman: 0,
      advDaysUsed: 0,
      fetchedAt,
      cacheHit: false,
      upstreamBase: apiBase,
    };
    executionSnapshotCache.set(cacheKey, {
      expiresAt: nowDate.getTime() + UNREACHABLE_COOLDOWN_MS,
      response,
    });
    return response;
  }
  })();

  if (!options.forceRefresh) {
    inFlightExecutionSnapshots.set(cacheKey, runPromise);
  }
  try {
    return await runPromise;
  } finally {
    inFlightExecutionSnapshots.delete(cacheKey);
  }
}
