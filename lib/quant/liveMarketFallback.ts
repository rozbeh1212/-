import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { rialToToman } from './persianFormat';
import { resolveAssetSpec } from './registry';
import type { TsetmcGroundingSource, TsetmcTickerQuote } from './tsetmcService';

/**
 * Live-verified TSETMC InsCodes for core Tehran Stock Exchange & Commodity ETF symbols.
 * Every InsCode below was directly verified against `cdn.tsetmc.com/api/Instrument/GetInstrumentSearch`
 * & `GetInstrumentInfo` (`lVal18AFC` exact match). Unverified symbols are intentionally omitted so
 * `GetInstrumentSearch` resolves them dynamically without risking symbol cross-contamination.
 */
export const SEEDED_SYMBOL_INSCODES: Record<string, { insCode: string; nameFa: string }> = {
  عیار: { insCode: '34144395039913458', nameFa: 'صندوق طلای عیار مفید' },
  اهرم: { insCode: '17914401175772326', nameFa: 'صندوق س سهامی کاریزما- اهرمی' },
  طلا: { insCode: '46700660505281786', nameFa: 'صندوق طلای لوتوس / طلا' },
  کهربا: { insCode: '25559236668122210', nameFa: 'صندوق س. کالای کهربا' },
  یاقوت: { insCode: '1438514795814416', nameFa: 'صندوق س یاقوت آگاه-ثابت' },
  کارا: { insCode: '71843282162462661', nameFa: 'صندوق س. کارا -د' },
  کمند: { insCode: '34718633636164421', nameFa: 'صندوق س. با درآمد ثابت کمند' },
  افران: { insCode: '3846143218462419', nameFa: 'صندوق س افرا نماد پایدار-ثابت' },
  شتاب: { insCode: '64216772923447100', nameFa: 'صندوق س سهامی شتاب آگاه-اهرمی' },
  استیل: { insCode: '24907784641855842', nameFa: 'صندوق س صنایع مفید1- بخشی' },
  فولاد: { insCode: '46348559193224090', nameFa: 'فولاد مبارکه اصفهان' },
  فملی: { insCode: '35425587644337450', nameFa: 'ملی صنایع مس ایران' },
  فخوز: { insCode: '28864540805361867', nameFa: 'فولاد خوزستان' },
  شپنا: { insCode: '7745894403636165', nameFa: 'پالایش نفت اصفهان' },
  شبندر: { insCode: '35366681030756042', nameFa: 'پالایش نفت بندرعباس' },
  پالایش: { insCode: '67675656072510693', nameFa: 'صندوق پالایشی یکم-بخشی' },
  کچاد: { insCode: '18027801615184692', nameFa: 'معدنی و صنعتی چادرملو' },
  خودرو: { insCode: '65883838195688438', nameFa: 'ایران خودرو' },
  شپدیس: { insCode: '20562694899904339', nameFa: 'پتروشیمی پردیس' },
  نوری: { insCode: '19040514831923530', nameFa: 'پتروشیمی نوری' },
  سیلور: { insCode: '18156575395080321', nameFa: 'صندوق س.بازده نقره نوا' },
  سیمین: { insCode: '33761569293467411', nameFa: 'صندوق س.نقره سیمین هوبر' },
  نقراتی: { insCode: '63283084239560679', nameFa: 'صندوق س.کالای آرمان آتی1' },
  نقران: { insCode: '41483334879559487', nameFa: 'صندوق س.کالای نقران' },
  نهال: { insCode: '12913156843322499', nameFa: 'صندوق س.کالای نوویرا' },
};

const SNAPSHOT_FILE_PATH = path.join(os.tmpdir(), 'banker_tsetmc_live_snapshot_v2.json');

interface PersistedLiveSnapshot {
  updatedAtIso: string;
  quotesBySymbol: Record<string, TsetmcTickerQuote>;
  groundingSources?: TsetmcGroundingSource[];
}

const memoryLiveSnapshot = new Map<string, TsetmcTickerQuote>();
let lastGroundingCache: {
  expiresAt: number;
  key: string;
  quotes: TsetmcTickerQuote[];
  sources: TsetmcGroundingSource[];
} | null = null;
let googleSearchQuotaBlockedUntilMs = 0;

export function clearLiveMarketFallbackCachesForTest(): void {
  memoryLiveSnapshot.clear();
  lastGroundingCache = null;
  googleSearchQuotaBlockedUntilMs = 0;
}

/**
 * Tier 1B: Parses the classic TSETMC `instinfofast.aspx` semicolon/comma fast-text response:
 * Format: `hEven,state,lastPrice,finalPrice,firstPrice,yesterdayPrice,high,low,tradesCount,volume,value,?,dEven,hEven;...`
 */
export function parseTsetmcInstInfoFastText(
  symbol: string,
  insCode: string,
  rawText: string,
  options?: { nameFa?: string; fetchedAt?: string }
): TsetmcTickerQuote | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const firstSegment = rawText.trim().split(';')[0] ?? '';
  const parts = firstSegment.split(',').map((s) => s.trim());
  if (parts.length < 11) return null;

  const hEvenRaw = parts[0] ?? '';
  const stateCode = parts[1] ?? '';
  const lastRial = Number(parts[2] ?? 0);
  const finalRial = Number(parts[3] ?? 0);
  const yesterdayRial = Number(parts[5] ?? 0);
  const volume = Number(parts[9] ?? 0);
  const valueRial = Number(parts[10] ?? 0);
  const dEvenRaw = parts[12] ?? '';

  const effectiveLast = lastRial > 0 ? lastRial : finalRial;
  if (!Number.isFinite(effectiveLast) || effectiveLast <= 0) return null;
  const effectiveFinal = finalRial > 0 ? finalRial : effectiveLast;
  const effectiveYesterday = yesterdayRial > 0 ? yesterdayRial : effectiveFinal;
  const changePct =
    effectiveYesterday > 0
      ? Number((((effectiveLast - effectiveYesterday) / effectiveYesterday) * 100).toFixed(2))
      : 0;

  const paddedTime = hEvenRaw.replace(/\D/g, '').padStart(6, '0');
  const hEvenStr =
    paddedTime.length === 6
      ? `${paddedTime.slice(0, 2)}:${paddedTime.slice(2, 4)}:${paddedTime.slice(4, 6)}`
      : '--:--:--';
  const cleanDate = dEvenRaw.replace(/\D/g, '');
  const dEvenStr =
    cleanDate.length === 8
      ? `${cleanDate.slice(0, 4)}-${cleanDate.slice(4, 6)}-${cleanDate.slice(6, 8)}`
      : '';

  const spec = resolveAssetSpec(symbol);
  return {
    symbol,
    nameFa: options?.nameFa || spec?.nameFa || SEEDED_SYMBOL_INSCODES[symbol]?.nameFa || symbol,
    category: spec?.category,
    insCode,
    lastPriceRial: Math.round(effectiveLast),
    finalPriceRial: Math.round(effectiveFinal),
    yesterdayPriceRial: Math.round(effectiveYesterday),
    lastPriceToman: rialToToman(effectiveLast),
    finalPriceToman: rialToToman(effectiveFinal),
    changePct,
    volume: Number.isFinite(volume) && volume > 0 ? Math.round(volume) : 0,
    valueRial: Number.isFinite(valueRial) && valueRial > 0 ? Math.round(valueRial) : 0,
    hEvenStr,
    dEvenStr,
    instrumentState: stateCode || undefined,
    source: 'TSETMC_SCRAPE',
    fetchedAt: options?.fetchedAt ?? new Date().toISOString(),
  };
}

/**
 * Fetches TSETMC classic fast-text endpoints as a secondary mirror when primary JSON API fails.
 */
export async function fetchTsetmcFastScrapeQuote(
  symbol: string,
  insCode: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs = 1800,
  fetchedAt = new Date().toISOString()
): Promise<TsetmcTickerQuote | null> {
  const mirrorUrls = [
    `https://old.tsetmc.com/tsev2/data/instinfofast.aspx?i=${insCode}&c=0+`,
    `https://tsetmc.com/tsev2/data/instinfofast.aspx?i=${insCode}&c=0+`,
  ];

  try {
    return await Promise.any(
      mirrorUrls.map(async (url) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetchFn(url, {
            method: 'GET',
            signal: controller.signal,
            headers: {
              Accept: 'text/plain, */*',
              Referer: 'https://tsetmc.com/',
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
            },
            cache: 'no-store',
          });
          if (!res.ok) throw new Error(`HTTP_${res.status}`);
          const text = await res.text();
          const parsed = parseTsetmcInstInfoFastText(symbol, insCode, text, {
            fetchedAt,
          });
          if (!parsed) throw new Error('EMPTY_PARSE');
          return parsed;
        } finally {
          clearTimeout(timer);
        }
      })
    );
  } catch {
    return null;
  }
}

interface RawSearchQuoteRow {
  symbol?: string;
  last_price?: number | string | null;
  final_price?: number | string | null;
  unit?: string;
  change_pct?: number | string | null;
  volume?: number | string | null;
  trade_date?: string | null;
}

/**
 * Pure parser & sanity validator for Gemini Google Search Grounding quote responses.
 * Strictly rejects out-of-bounds, non-numeric, or unrequested symbols so fake numbers never enter.
 */
export function parseGoogleSearchQuotesJson(
  rawText: string,
  requestedSymbols: string[],
  fetchedAt = new Date().toISOString()
): TsetmcTickerQuote[] {
  if (!rawText || typeof rawText !== 'string') return [];

  // Extract JSON array or object cleanly from response text
  const stripped = rawText
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  let parsedPayload: unknown = null;
  const arrayMatch = stripped.match(/\[[\s\S]*\]/);
  const objMatch = stripped.match(/\{[\s\S]*\}/);
  const candidateJson = arrayMatch?.[0] ?? objMatch?.[0];
  if (!candidateJson) return [];

  try {
    parsedPayload = JSON.parse(candidateJson);
  } catch {
    return [];
  }

  const rows: RawSearchQuoteRow[] = Array.isArray(parsedPayload)
    ? parsedPayload
    : Array.isArray((parsedPayload as { quotes?: unknown[] })?.quotes)
      ? ((parsedPayload as { quotes: RawSearchQuoteRow[] }).quotes)
      : [];

  const requestedSet = new Set(requestedSymbols.map((s) => s.trim()));
  const out: TsetmcTickerQuote[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const sym = String(row.symbol ?? '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .trim();
    if (!sym || !requestedSet.has(sym) || seen.has(sym)) continue;

    const rawLast = Number(row.last_price ?? 0);
    const rawFinal = Number(row.final_price ?? 0);
    const primaryRaw = Number.isFinite(rawLast) && rawLast > 0 ? rawLast : rawFinal;
    if (!Number.isFinite(primaryRaw) || primaryRaw <= 0) continue;

    const unit = String(row.unit ?? 'RIAL').toUpperCase();
    const isToman = unit.includes('TOMAN') || unit.includes('تومان');

    const lastRial = isToman ? Math.round(primaryRaw * 10) : Math.round(primaryRaw);
    const finalRial =
      Number.isFinite(rawFinal) && rawFinal > 0
        ? isToman
          ? Math.round(rawFinal * 10)
          : Math.round(rawFinal)
        : lastRial;

    const lastToman = rialToToman(lastRial);
    const finalToman = rialToToman(finalRial);

    // Sanity bounds for Tehran Stock Exchange shares & ETFs (100 Toman to 50,000,000 Toman)
    if (lastToman < 50 || lastToman > 50_000_000) continue;

    const rawChg = Number(row.change_pct ?? 0);
    const changePct =
      Number.isFinite(rawChg) && Math.abs(rawChg) <= 25
        ? Number(rawChg.toFixed(2))
        : 0;

    const yesterdayRial =
      Math.abs(changePct) > 0.001
        ? Math.round(lastRial / (1 + changePct / 100))
        : finalRial;

    const rawVol = Number(row.volume ?? 0);
    const volume = Number.isFinite(rawVol) && rawVol > 0 ? Math.round(rawVol) : 0;

    const spec = resolveAssetSpec(sym);
    const seeded = SEEDED_SYMBOL_INSCODES[sym];

    seen.add(sym);
    out.push({
      symbol: sym,
      nameFa: spec?.nameFa || seeded?.nameFa || sym,
      category: spec?.category,
      insCode: seeded?.insCode,
      lastPriceRial: lastRial,
      finalPriceRial: finalRial,
      yesterdayPriceRial: yesterdayRial,
      lastPriceToman: lastToman,
      finalPriceToman: finalToman,
      changePct,
      volume,
      valueRial: volume > 0 ? Math.round(volume * lastRial) : 0,
      hEvenStr: 'جستجوی زنده',
      dEvenStr:
        typeof row.trade_date === 'string' && row.trade_date.trim()
          ? row.trade_date.trim().slice(0, 10)
          : fetchedAt.slice(0, 10),
      source: 'GOOGLE_SEARCH_LIVE',
      fetchedAt,
    });
  }

  return out;
}

/**
 * Tier 2: Server-Side Gemini Google Search Grounding Fallback (`gemini-4-hydrogen` + googleSearch).
 * Runs ONLY when direct TSETMC JSON and fast-text endpoints fail (e.g. geo-blocking / upstream outage).
 */
export async function fetchLiveQuotesViaGoogleSearch(
  symbols: string[],
  options?: { forceRefresh?: boolean; nowMs?: number }
): Promise<{
  quotes: TsetmcTickerQuote[];
  sources: TsetmcGroundingSource[];
  errorFa?: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || symbols.length === 0) {
    return {
      quotes: [],
      sources: [],
      errorFa: !apiKey ? 'کلید سرویس جستجوی زنده در سرور پیکربندی نشده است.' : undefined,
    };
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (nowMs < googleSearchQuotaBlockedUntilMs) {
    return {
      quotes: [],
      sources: [],
      errorFa: 'محدودیت موقت سهمیه جستجوی گوگل — استفاده از TSETMC و کش زنده.',
    };
  }

  const key = [...symbols].sort().join(',');
  if (
    !options?.forceRefresh &&
    lastGroundingCache &&
    lastGroundingCache.key === key &&
    lastGroundingCache.expiresAt > nowMs
  ) {
    return {
      quotes: lastGroundingCache.quotes,
      sources: lastGroundingCache.sources,
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const symbolList = symbols.slice(0, 15).join('، ');
    const prompt = [
      `Search Google right now for the latest real Tehran Stock Exchange (بورس تهران / TSETMC / رهاورد۳۶۵ / tgju / بورس۲۴ / فیپیران) closing or live price for these Iranian tickers: ${symbolList}.`,
      `Return ONLY a valid JSON array with no explanation. Each item must have exact keys:`,
      `{"symbol": "exact Persian symbol from input", "last_price": number or null, "final_price": number or null, "unit": "RIAL" or "TOMAN", "change_pct": number or null, "volume": number or null, "trade_date": "YYYY-MM-DD" or null}.`,
      `STRICT RULES:`,
      `- ONLY include prices actually found in live web search results. If a ticker's current price is not found, omit it or set last_price to null. NEVER guess or invent prices.`,
      `- Specify "RIAL" if the source reports Iranian Rials (like TSETMC/Rahavard) or "TOMAN" if reported in Toman.`,
    ].join('\n');

    const response = await Promise.race([
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          temperature: 0.1,
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('SEARCH_TIMEOUT')), 8000)
      ),
    ]);

    const text = response.text ?? '';
    const fetchedAt = new Date(nowMs).toISOString();
    const quotes = parseGoogleSearchQuotesJson(text, symbols, fetchedAt);

    const rawChunks =
      response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const sources: TsetmcGroundingSource[] = [];
    const seenUrls = new Set<string>();
    for (const chunk of rawChunks) {
      const uri = chunk.web?.uri;
      if (uri && !seenUrls.has(uri)) {
        seenUrls.add(uri);
        sources.push({
          title: chunk.web?.title || new URL(uri).hostname,
          url: uri,
        });
      }
    }

    lastGroundingCache = {
      expiresAt: nowMs + (quotes.length > 0 ? 120_000 : 45_000),
      key,
      quotes,
      sources,
    };

    return { quotes, sources };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      // Back off Gemini Search for 3 minutes when quota is exhausted so polling stays fast
      googleSearchQuotaBlockedUntilMs = nowMs + 180_000;
    }
    return {
      quotes: [],
      sources: [],
      errorFa: msg
        ? `خطا در دریافت مظنه از جستجوی گوگل: ${msg.slice(0, 120)}`
        : 'جستجوی زنده گوگل در دسترس نبود.',
    };
  }
}

/**
 * Tier 3: Persistent Server-Side Last-Known Live Snapshot Cache (Memory + /tmp JSON).
 * Ensures the Live Board never drops to empty during brief network hiccups.
 */
export function recordVerifiedLiveQuotesSnapshot(
  quotes: TsetmcTickerQuote[],
  groundingSources?: TsetmcGroundingSource[]
): void {
  const realLive = quotes.filter(
    (q) =>
      q.source === 'TSETMC_LIVE' ||
      q.source === 'TSETMC_SCRAPE' ||
      q.source === 'GOOGLE_SEARCH_LIVE'
  );
  if (realLive.length === 0) return;

  for (const q of realLive) {
    memoryLiveSnapshot.set(q.symbol, q);
  }

  try {
    const existing = loadPersistedSnapshotRaw();
    const merged: Record<string, TsetmcTickerQuote> = {
      ...(existing?.quotesBySymbol ?? {}),
    };
    for (const q of realLive) {
      merged[q.symbol] = q;
    }
    const payload: PersistedLiveSnapshot = {
      updatedAtIso: new Date().toISOString(),
      quotesBySymbol: merged,
      groundingSources:
        groundingSources && groundingSources.length > 0
          ? groundingSources
          : existing?.groundingSources,
    };
    fs.writeFileSync(SNAPSHOT_FILE_PATH, JSON.stringify(payload), 'utf-8');
  } catch {
    // Non-fatal in read-only filesystems; memory cache still works
  }
}

function loadPersistedSnapshotRaw(): PersistedLiveSnapshot | null {
  try {
    if (!fs.existsSync(SNAPSHOT_FILE_PATH)) return null;
    const txt = fs.readFileSync(SNAPSHOT_FILE_PATH, 'utf-8');
    const parsed = JSON.parse(txt) as PersistedLiveSnapshot;
    if (parsed && parsed.quotesBySymbol && typeof parsed.quotesBySymbol === 'object') {
      return parsed;
    }
  } catch {
    // Ignore corrupt temp file
  }
  return null;
}

export function loadCachedLiveQuotesForSymbols(
  symbols: string[],
  options?: { allowDisk?: boolean }
): { quotes: TsetmcTickerQuote[]; groundingSources?: TsetmcGroundingSource[] } {
  const disk = options?.allowDisk === false ? null : loadPersistedSnapshotRaw();
  const out: TsetmcTickerQuote[] = [];

  for (const sym of symbols) {
    const q = memoryLiveSnapshot.get(sym) ?? disk?.quotesBySymbol?.[sym];
    if (q && q.lastPriceToman > 0) {
      out.push({
        ...q,
        source: 'CACHED_LIVE_SNAPSHOT',
      });
    }
  }

  return {
    quotes: out,
    groundingSources: disk?.groundingSources,
  };
}
