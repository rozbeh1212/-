import { NextRequest, NextResponse } from 'next/server';
import {
  fetchLiveQuotesViaGoogleSearch,
  fetchTsetmcFastScrapeQuote,
  loadCachedLiveQuotesForSymbols,
  recordVerifiedLiveQuotesSnapshot,
  SEEDED_SYMBOL_INSCODES,
} from '@/lib/quant/liveMarketFallback';
import {
  DEFAULT_TSETMC_WATCHLIST,
  fetchTsetmcQuotesFromServer,
  sanitizeWatchlistSymbols,
  TsetmcFeedStatus,
  TsetmcGroundingSource,
  TsetmcTickerFeedResponse,
  TsetmcTickerQuote,
  validateTsetmcSymbolQuery,
} from '@/lib/quant/tsetmcService';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const fetchedAt = new Date().toISOString();
  try {
    const { searchParams } = req.nextUrl;
    const symbolsParam = searchParams.get('symbols');
    const refreshParam = searchParams.get('refresh');
    const forceRefresh = refreshParam === '1' || refreshParam === 'true';

    const requestedSymbols = symbolsParam
      ? symbolsParam
          .split(',')
          .slice(0, 20)
          .map((s) => validateTsetmcSymbolQuery(s))
          .filter((s): s is string => s !== null)
      : [...DEFAULT_TSETMC_WATCHLIST];

    const watchlist = sanitizeWatchlistSymbols(requestedSymbols);

    // TIER 1: Primary TSETMC JSON API with pre-seeded InsCodes, gentle concurrency=2,
    // single lightweight ClosingPriceInfo call per symbol (stops WAF throttling!), and 1 automatic retry
    const primary = await fetchTsetmcQuotesFromServer({
      symbols: watchlist,
      forceRefresh,
      timeoutMs: 3200,
      retries: 1,
      skipAuxiliaryCalls: true,
      seededInsCodes: SEEDED_SYMBOL_INSCODES,
    });

    const mergedBySymbol = new Map<string, TsetmcTickerQuote>();
    for (const q of primary.quotes) {
      mergedBySymbol.set(q.symbol, q);
    }

    let usedScrape = false;
    let usedGoogleSearch = false;
    let usedCachedSnapshot = false;
    let groundingSources: TsetmcGroundingSource[] = [];

    // TIER 1B: Classic TSETMC fast-text scraper (`old.tsetmc.com` / `tsetmc.com`) raced in parallel
    const missingAfterPrimary = watchlist.filter((s) => !mergedBySymbol.has(s));
    if (missingAfterPrimary.length > 0) {
      const scrapeCandidates = missingAfterPrimary.filter(
        (s) => Boolean(SEEDED_SYMBOL_INSCODES[s])
      );
      if (scrapeCandidates.length > 0) {
        const scrapedList = await Promise.all(
          scrapeCandidates.slice(0, 6).map((sym) =>
            fetchTsetmcFastScrapeQuote(
              sym,
              SEEDED_SYMBOL_INSCODES[sym].insCode,
              fetch,
              1800,
              fetchedAt
            )
          )
        );
        for (const q of scrapedList) {
          if (q && !mergedBySymbol.has(q.symbol)) {
            mergedBySymbol.set(q.symbol, q);
            usedScrape = true;
          }
        }
      }
    }

    // TIER 2: Server-Side Gemini Google Search Grounding (`gemini-4-hydrogen` + googleSearch)
    // Automatically fills missing today quotes when TSETMC direct endpoints are geo-blocked/down!
    const missingAfterScrape = watchlist.filter((s) => !mergedBySymbol.has(s));
    if (missingAfterScrape.length > 0) {
      const searchRes = await fetchLiveQuotesViaGoogleSearch(missingAfterScrape, {
        forceRefresh,
      });
      if (searchRes.quotes.length > 0) {
        for (const q of searchRes.quotes) {
          if (!mergedBySymbol.has(q.symbol)) {
            mergedBySymbol.set(q.symbol, q);
            usedGoogleSearch = true;
          }
        }
      }
      if (searchRes.sources.length > 0) {
        groundingSources = searchRes.sources;
      }
    }

    // Save any newly obtained real live quotes into the persistent server snapshot cache
    const freshLiveQuotes = Array.from(mergedBySymbol.values());
    if (freshLiveQuotes.length > 0) {
      recordVerifiedLiveQuotesSnapshot(freshLiveQuotes, groundingSources);
    }

    // TIER 3: Persistent Server Last-Known Live Snapshot Cache for any remaining missing symbols
    const missingAfterSearch = watchlist.filter((s) => !mergedBySymbol.has(s));
    if (missingAfterSearch.length > 0) {
      const cached = loadCachedLiveQuotesForSymbols(missingAfterSearch);
      for (const q of cached.quotes) {
        if (!mergedBySymbol.has(q.symbol)) {
          mergedBySymbol.set(q.symbol, q);
          usedCachedSnapshot = true;
        }
      }
      if (groundingSources.length === 0 && cached.groundingSources?.length) {
        groundingSources = cached.groundingSources;
      }
    }

    // Preserve watchlist ordering
    const finalQuotes: TsetmcTickerQuote[] = [];
    for (const sym of watchlist) {
      const q = mergedBySymbol.get(sym);
      if (q) finalQuotes.push(q);
    }

    let status: TsetmcFeedStatus = 'UNREACHABLE';
    let sourceLabelFa = 'عدم دسترسی موقت به تابلوی زنده';
    let fallbackTier: TsetmcTickerFeedResponse['fallbackTier'] = 'NONE';
    let errorMessageFa: string | undefined = primary.errorMessageFa;

    if (finalQuotes.length > 0) {
      status = finalQuotes.length === watchlist.length ? 'LIVE' : 'PARTIAL';
      errorMessageFa = undefined;

      if (primary.quotes.length === watchlist.length) {
        fallbackTier = 'TSETMC_DIRECT';
        sourceLabelFa = `تابلوی زنده TSETMC (${finalQuotes.length} نماد)`;
      } else if (usedGoogleSearch) {
        fallbackTier = 'GOOGLE_SEARCH';
        sourceLabelFa = `تابلوی زنده (جستجوی گوگل + TSETMC · ${finalQuotes.length} نماد)`;
      } else if (usedScrape) {
        fallbackTier = 'TSETMC_SCRAPE';
        sourceLabelFa = `تابلوی زنده (اسکرپینگ TSETMC · ${finalQuotes.length} نماد)`;
      } else if (usedCachedSnapshot && primary.quotes.length === 0) {
        fallbackTier = 'CACHED_SNAPSHOT';
        sourceLabelFa = `آخرین تابلوی زنده ذخیره‌شده (${finalQuotes.length} نماد)`;
      } else {
        fallbackTier = 'TSETMC_DIRECT';
        sourceLabelFa = `تابلوی زنده ترکیبی (${finalQuotes.length} از ${watchlist.length} نماد)`;
      }
    }

    const payload: TsetmcTickerFeedResponse = {
      status,
      sourceLabelFa,
      errorMessageFa,
      quotes: finalQuotes,
      fetchedAt,
      cacheHit: primary.cacheHit && !usedScrape && !usedGoogleSearch && !usedCachedSnapshot,
      upstreamBase: primary.upstreamBase,
      groundingSources: groundingSources.length > 0 ? groundingSources : undefined,
      fallbackTier,
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: 'UNREACHABLE',
        sourceLabelFa: 'خطای داخلی سرویس تابلوی زنده',
        errorMessageFa:
          err instanceof Error
            ? err.message
            : 'خطا در برقراری ارتباط با سرویس مظنه زنده.',
        quotes: [],
        fetchedAt,
        cacheHit: false,
        upstreamBase: process.env.TSETMC_API_BASE ?? 'https://cdn.tsetmc.com',
        fallbackTier: 'NONE',
      } satisfies TsetmcTickerFeedResponse,
      { status: 200 }
    );
  }
}
