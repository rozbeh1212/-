import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareMarketContext } from './backtestEngine';
import { parsePriceCsv, sanitizeSplitAndDps } from './csvParser';
import {
  buildLocalFallbackDailyCandles,
  buildLocalFallbackTickerQuotes,
  clearTsetmcServiceCachesForTest,
  computeTickerChangePct,
  fetchTsetmcHistoryFromServer,
  fetchTsetmcQuotesFromServer,
  formatTsetmcDate,
  formatTsetmcTime,
  normalizePersianSymbol,
  parseClientTypeItem,
  parseClosingPriceDailyListPayload,
  parseClosingPricePayload,
  parseInstrumentSearchPayload,
  sanitizeWatchlistSymbols,
} from './tsetmcService';

test('1. TSETMC symbol normalization, formatting, and percent change math', () => {
  assert.equal(normalizePersianSymbol(' عيار '), 'عیار');
  assert.equal(normalizePersianSymbol('كگل'), 'کگل');
  assert.deepEqual(sanitizeWatchlistSymbols(['عیار', 'عيار', 'فملی']), [
    'عیار',
    'فملی',
  ]);

  assert.equal(formatTsetmcTime(93504), '09:35:04');
  assert.equal(formatTsetmcTime('122958'), '12:29:58');
  assert.equal(formatTsetmcTime(undefined), '--:--');
  assert.equal(formatTsetmcDate(20261118), '2026-11-18');

  // +2.5% gain & zero-division guard
  assert.ok(Math.abs(computeTickerChangePct(44_567, 43_480) - 2.5) < 0.01);
  assert.equal(computeTickerChangePct(43_480, 0), 0);
  assert.equal(computeTickerChangePct(43_480, -10), 0);
});

test('2. Parses TSETMC GetInstrumentSearch and GetClosingPriceInfo with canonical Rial->Toman conversion', () => {
  const searchParsed = parseInstrumentSearchPayload('عیار', {
    instrumentSearch: [
      {
        insCode: '999999',
        lVal18AFC: 'عیارح',
        lVal30: 'حذف اشتباه',
      },
      {
        insCode: '46700660505281786',
        lVal18AFC: 'عيار',
        lVal30: 'صندوق طلای عیار مفید',
      },
    ],
  });

  assert.ok(searchParsed);
  assert.equal(searchParsed.insCode, '46700660505281786');
  assert.equal(searchParsed.matchedSymbol, 'عیار');

  const quote = parseClosingPricePayload(
    'عیار',
    searchParsed.insCode,
    {
      closingPriceInfo: {
        pDrCotVal: 43_480, // Rials
        pClosing: 43_200, // Rials
        priceYesterday: 42_000, // Rials
        qTotTran5J: 12_500_000,
        qTotCap: 540_000_000_000,
        hEven: 122959,
        dEven: 20261118,
      },
    },
    {
      nameFa: searchParsed.nameFa,
      navRial: 43_100,
      fetchedAt: '2026-11-18T09:00:00.000Z',
    }
  );

  assert.ok(quote);
  assert.equal(quote.source, 'TSETMC_LIVE');
  assert.equal(quote.lastPriceRial, 43_480);
  assert.equal(quote.lastPriceToman, 4_348); // canonical rialToToman
  assert.equal(quote.finalPriceToman, 4_320);
  assert.equal(quote.hEvenStr, '12:29:59');
  assert.equal(quote.dEvenStr, '2026-11-18');
  assert.equal(quote.navRial, 43_100);
  assert.ok(Math.abs(quote.changePct - ((43_480 - 42_000) / 42_000) * 100) < 1e-6);
});

test('3. fetchTsetmcQuotesFromServer queries TSETMC endpoints, caches TTL hits, and handles unreachable timeouts gracefully', async () => {
  clearTsetmcServiceCachesForTest();
  let fetchCallCount = 0;

  const mockFetch = (async (input: string | URL) => {
    fetchCallCount += 1;
    const url = String(input);
    if (url.includes('GetInstrumentSearch')) {
      return new Response(
        JSON.stringify({
          instrumentSearch: [
            {
              insCode: '1122334455',
              lVal18AFC: 'عیار',
              lVal30: 'صندوق طلای عیار مفید',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('GetClosingPriceInfo/1122334455')) {
      return new Response(
        JSON.stringify({
          closingPriceInfo: {
            pDrCotVal: 45_000,
            pClosing: 44_800,
            priceYesterday: 44_000,
            qTotTran5J: 5_000_000,
            qTotCap: 225_000_000_000,
            hEven: 111530,
            dEven: 20261118,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('GetETFByInsCode/1122334455')) {
      return new Response(
        JSON.stringify({
          etf: { pRedemptionNav: 44_750 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('GetInstrumentInfo/1122334455')) {
      return new Response(
        JSON.stringify({
          instrumentInfo: {
            cGrValCot: 'A',
            staticThreshold: {
              psGelStaMin: 39_600,
              psGelStaMax: 48_400,
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  let currentMs = 1_700_000_000_000;
  const first = await fetchTsetmcQuotesFromServer({
    symbols: ['عیار'],
    apiBase: 'https://cdn.tsetmc.com',
    fetchFn: mockFetch,
    now: () => new Date(currentMs),
  });

  assert.equal(first.status, 'LIVE');
  assert.equal(first.cacheHit, false);
  assert.equal(first.quotes.length, 1);
  assert.equal(first.quotes[0].lastPriceToman, 4_500);
  assert.equal(first.quotes[0].navRial, 44_750);
  assert.equal(first.quotes[0].navBubblePct, 0.56);
  assert.equal(first.quotes[0].instrumentState, 'A');
  assert.equal(first.quotes[0].queueStatus, 'NORMAL');
  assert.equal(first.quotes[0].isNarrowBandCrisis, false);
  const callsAfterFirst = fetchCallCount;
  assert.equal(callsAfterFirst, 4); // Search + ClosingPrice + ETF NAV + InstrumentInfo

  // Within 15s TTL -> hits cache without hitting network
  currentMs += 5_000;
  const cached = await fetchTsetmcQuotesFromServer({
    symbols: ['عیار'],
    apiBase: 'https://cdn.tsetmc.com',
    fetchFn: mockFetch,
    now: () => new Date(currentMs),
  });
  assert.equal(cached.cacheHit, true);
  assert.equal(fetchCallCount, callsAfterFirst);

  // When upstream fails/times out for a fresh symbol, returns honest UNREACHABLE state (zero mock quotes)
  clearTsetmcServiceCachesForTest();
  const failingFetch = (async () => {
    throw new Error('ETIMEDOUT');
  }) as unknown as typeof fetch;

  const unreachable = await fetchTsetmcQuotesFromServer({
    symbols: ['فملی'],
    apiBase: 'https://cdn.tsetmc.com',
    fetchFn: failingFetch,
    forceRefresh: true,
  });

  assert.equal(unreachable.status, 'UNREACHABLE');
  assert.equal(unreachable.quotes.length, 0);
  assert.ok(unreachable.errorMessageFa && unreachable.errorMessageFa.length > 0);
});

test('4. buildLocalFallbackTickerQuotes creates accurate LOCAL_MARKET_FILE rows from real loaded bars', () => {
  const csv = [
    'Date,JDate,Open,High,Low,Close,Final,Adj Final,Volume,Value',
    '2026-10-27,1405-08-05,21000,21500,20800,21200,21000,21000,1000000,21000000000',
    '2026-10-28,1405-08-06,21200,21800,21100,21420,21300,21300,1200000,25704000000',
  ].join('\n');

  const sanitized = sanitizeSplitAndDps(parsePriceCsv(csv), []);
  const ctx = prepareMarketContext({
    استیل: {
      bars: sanitized,
      priceFileName: 'PRICE_استیل.csv',
    },
  });

  const fallback = buildLocalFallbackTickerQuotes(ctx, ['عیار', 'استیل']);
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].symbol, 'استیل');
  assert.equal(fallback[0].source, 'LOCAL_MARKET_FILE');
  assert.equal(fallback[0].lastPriceToman, 2_142);
  assert.equal(fallback[0].finalPriceToman, 2_130);
  // (2142 - 2100) / 2100 = +2.00%
  assert.ok(Math.abs(fallback[0].changePct - 2.0) < 0.01);

  const fallbackCandles = buildLocalFallbackDailyCandles(ctx, 'استیل', 30);
  assert.equal(fallbackCandles.length, 2);
  assert.equal(fallbackCandles[0].date, '2026-10-27');
  assert.equal(fallbackCandles[1].openToman, 2_120);
  assert.equal(fallbackCandles[1].highToman, 2_180);
  assert.equal(fallbackCandles[1].lowToman, 2_110);
  assert.equal(fallbackCandles[1].closeToman, 2_142);
  assert.equal(fallbackCandles[1].source, 'LOCAL_MARKET_FILE');
});

test('5. Parses real TSETMC pRedTran NAV and GetClosingPriceDailyList OHLCV candles cleanly', async () => {
  clearTsetmcServiceCachesForTest();

  // parseClosingPriceDailyListPayload handles newest-first input, deduplication, and zero-OHLC IPO day guard
  const parsed = parseClosingPriceDailyListPayload(
    {
      closingPriceDaily: [
        {
          dEven: 20261118,
          priceFirst: 651_900,
          priceMax: 657_700,
          priceMin: 651_550,
          pDrCotVal: 655_602,
          pClosing: 654_752,
          priceYesterday: 663_847,
          qTotTran5J: 41_648_100,
          qTotCap: 27_269_184_482_308,
          zTotTran: 61_228,
        },
        {
          dEven: 20180602,
          priceFirst: 0,
          priceMax: 0,
          priceMin: 0,
          pDrCotVal: 10_000,
          pClosing: 10_000,
          priceYesterday: 10_000,
          qTotTran5J: 0,
          qTotCap: 0,
          zTotTran: 0,
        },
      ],
    },
    { limit: 90 }
  );

  assert.equal(parsed.length, 2);
  // Sorted oldest -> newest
  assert.equal(parsed[0].date, '2018-06-02');
  assert.equal(parsed[0].jDate, '1397-03-12');
  // Zero IPO open/high/low safely clamp to pClosing (1000 T) so chart Y-axis never collapses to 0
  assert.equal(parsed[0].openToman, 1_000);
  assert.equal(parsed[0].highToman, 1_000);
  assert.equal(parsed[0].lowToman, 1_000);

  assert.equal(parsed[1].date, '2026-11-18');
  assert.equal(parsed[1].openToman, 65_190);
  assert.equal(parsed[1].highToman, 65_770);
  assert.equal(parsed[1].lowToman, 65_155);
  assert.equal(parsed[1].closeToman, 65_560.2);
  assert.equal(parsed[1].finalToman, 65_475.2);
  assert.equal(parsed[1].tradesCount, 61_228);

  let callCount = 0;
  const mockFetch = (async (input: string | URL) => {
    callCount += 1;
    const url = String(input);
    if (url.includes('GetInstrumentSearch')) {
      return new Response(
        JSON.stringify({
          instrumentSearch: [
            {
              insCode: '34144395039913458',
              lVal18AFC: 'عیار',
              lVal30: 'صندوق طلای عیار مفید',
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes('GetClosingPriceDailyList/34144395039913458/0')) {
      return new Response(
        JSON.stringify({
          closingPriceDaily: [
            {
              dEven: 20261118,
              priceFirst: 651_900,
              priceMax: 657_700,
              priceMin: 651_550,
              pDrCotVal: 655_602,
              pClosing: 654_752,
              priceYesterday: 663_847,
              qTotTran5J: 41_648_100,
              qTotCap: 27_269_184_482_308,
              zTotTran: 61_228,
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes('GetETFByInsCode/34144395039913458')) {
      return new Response(
        JSON.stringify({
          etf: { pRedTran: 663_527, pSubTran: 666_542 },
        }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  let currentMs = 1_700_000_000_000;
  const historyRes = await fetchTsetmcHistoryFromServer({
    symbol: 'عیار',
    limit: 60,
    apiBase: 'https://cdn.tsetmc.com',
    fetchFn: mockFetch,
    now: () => new Date(currentMs),
  });

  assert.equal(historyRes.status, 'LIVE');
  assert.equal(historyRes.cacheHit, false);
  assert.equal(historyRes.candles.length, 1);
  assert.equal(historyRes.latestNavRial, 663_527);
  assert.equal(historyRes.latestSubNavRial, 666_542);
  assert.equal(historyRes.microDataStatus.ticksAvailable, false);
  assert.equal(historyRes.microDataStatus.orderbookAvailable, false);
  assert.equal(callCount, 3);

  currentMs += 20_000;
  const cachedRes = await fetchTsetmcHistoryFromServer({
    symbol: 'عیار',
    limit: 60,
    apiBase: 'https://cdn.tsetmc.com',
    fetchFn: mockFetch,
    now: () => new Date(currentMs),
  });
  assert.equal(cachedRes.cacheHit, true);
  assert.equal(callCount, 3);
});

test('6. parseClientTypeItem accurately computes buyerPowerRatio for both live (buy_CountI) and history (buy_I_Count) payloads', () => {
  const histParsed = parseClientTypeItem(
    {
      recDate: 20261118,
      buy_I_Volume: 37_128_124,
      sell_I_Volume: 38_362_177,
      buy_I_Count: 23_609,
      sell_I_Count: 9_860,
      buy_N_Volume: 4_519_976,
      sell_N_Volume: 3_285_923,
    },
    true
  );
  assert.ok(histParsed);
  assert.equal(histParsed.buyIndividualCount, 23_609);
  assert.equal(histParsed.sellIndividualCount, 9_860);
  assert.equal(histParsed.recDate, '2026-11-18');
  assert.ok(
    Math.abs(histParsed.buyerPowerRatio - (37_128_124 / 23_609) / (38_362_177 / 9_860)) < 1e-6
  );

  const liveParsed = parseClientTypeItem(
    {
      buy_I_Volume: 20_000_000,
      sell_I_Volume: 10_000_000,
      buy_CountI: 500,
      sell_CountI: 1_000,
    },
    false
  );
  assert.ok(liveParsed);
  assert.equal(liveParsed.buyerPowerRatio, 4);
});


