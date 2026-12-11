import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearLiveMarketFallbackCachesForTest,
  loadCachedLiveQuotesForSymbols,
  parseGoogleSearchQuotesJson,
  parseTsetmcInstInfoFastText,
  recordVerifiedLiveQuotesSnapshot,
  SEEDED_SYMBOL_INSCODES,
} from './liveMarketFallback';
import {
  clearTsetmcServiceCachesForTest,
  fetchTsetmcQuotesFromServer,
  isLiveOrFreshQuote,
} from './tsetmcService';

test('1. Pre-seeded InsCode dictionary covers core watchlist symbols to bypass fragile search endpoint', () => {
  for (const sym of ['عیار', 'طلا', 'کهربا', 'یاقوت', 'کارا', 'اهرم', 'فولاد', 'فملی']) {
    assert.ok(SEEDED_SYMBOL_INSCODES[sym]?.insCode, `Missing InsCode for ${sym}`);
    assert.match(SEEDED_SYMBOL_INSCODES[sym].insCode, /^\d+$/);
  }
});

test('2. Tier 1B parses classic TSETMC instinfofast.aspx text cleanly into TSETMC_SCRAPE quote', () => {
  const sampleText =
    '122955,A ,44500,44100,43900,43200,44600,43500,8200,15200000,670000000000,0,20260510,122955;extra';
  const quote = parseTsetmcInstInfoFastText('عیار', '17914401175772326', sampleText, {
    fetchedAt: '2026-05-10T09:00:00.000Z',
  });
  assert.ok(quote);
  assert.equal(quote.symbol, 'عیار');
  assert.equal(quote.source, 'TSETMC_SCRAPE');
  assert.equal(quote.lastPriceRial, 44500);
  assert.equal(quote.lastPriceToman, 4450);
  assert.equal(quote.finalPriceToman, 4410);
  assert.equal(quote.hEvenStr, '12:29:55');
  assert.equal(quote.dEvenStr, '2026-05-10');
  assert.ok(Math.abs(quote.changePct - 3.01) < 0.05);
  assert.equal(isLiveOrFreshQuote(quote), true);
});

test('3. Tier 2 Google Search JSON parser converts Rial/Toman cleanly and rejects invalid or unrequested rows', () => {
  const rawModelText = `\`\`\`json
[
  {"symbol": "عیار", "last_price": 45200, "final_price": 44900, "unit": "RIAL", "change_pct": 2.4, "volume": 12000000, "trade_date": "2026-05-10"},
  {"symbol": "فولاد", "last_price": 512, "final_price": 510, "unit": "TOMAN", "change_pct": -1.1, "volume": 95000000},
  {"symbol": "نماد_ناموجود", "last_price": 10000, "unit": "RIAL"},
  {"symbol": "طلا", "last_price": null, "unit": "RIAL"},
  {"symbol": "کهربا", "last_price": 99999999999, "unit": "TOMAN"}
]
\`\`\``;

  const quotes = parseGoogleSearchQuotesJson(
    rawModelText,
    ['عیار', 'فولاد', 'طلا', 'کهربا'],
    '2026-05-10T09:30:00.000Z'
  );

  assert.equal(quotes.length, 2);
  const ayar = quotes.find((q) => q.symbol === 'عیار');
  const foolad = quotes.find((q) => q.symbol === 'فولاد');
  assert.ok(ayar);
  assert.ok(foolad);
  assert.equal(ayar.source, 'GOOGLE_SEARCH_LIVE');
  assert.equal(ayar.lastPriceToman, 4520);
  assert.equal(ayar.finalPriceToman, 4490);
  assert.equal(foolad.lastPriceToman, 512);
  assert.equal(foolad.lastPriceRial, 5120);
  assert.equal(isLiveOrFreshQuote(ayar), true);
});

test('4. Tier 3 persistent live snapshot cache preserves verified quotes during transient outages', () => {
  clearLiveMarketFallbackCachesForTest();
  const sample = parseTsetmcInstInfoFastText(
    'فملی',
    SEEDED_SYMBOL_INSCODES['فملی'].insCode,
    '121500,A,8500,8420,8300,8200,8600,8250,5000,25000000,210000000000,0,20260510,121500;'
  );
  assert.ok(sample);

  recordVerifiedLiveQuotesSnapshot([sample]);
  const cached = loadCachedLiveQuotesForSymbols(['فملی'], { allowDisk: false });
  assert.equal(cached.quotes.length, 1);
  assert.equal(cached.quotes[0].symbol, 'فملی');
  assert.equal(cached.quotes[0].source, 'CACHED_LIVE_SNAPSHOT');
  assert.equal(cached.quotes[0].lastPriceToman, 850);
  assert.equal(isLiveOrFreshQuote(cached.quotes[0]), true);
  assert.equal(isLiveOrFreshQuote({ source: 'LOCAL_MARKET_FILE' }), false);
});

test('5. All SEEDED_SYMBOL_INSCODES are strictly unique and map عیار, اهرم, and کهربا to their verified TSETMC insCodes', () => {
  assert.equal(SEEDED_SYMBOL_INSCODES['عیار'].insCode, '34144395039913458');
  assert.equal(SEEDED_SYMBOL_INSCODES['اهرم'].insCode, '17914401175772326');
  assert.equal(SEEDED_SYMBOL_INSCODES['کهربا'].insCode, '25559236668122210');

  const seenCodes = new Map<string, string>();
  for (const [sym, entry] of Object.entries(SEEDED_SYMBOL_INSCODES)) {
    assert.ok(
      !seenCodes.has(entry.insCode),
      `Duplicate insCode ${entry.insCode} shared by ${seenCodes.get(entry.insCode)} and ${sym}`
    );
    seenCodes.set(entry.insCode, sym);
  }
});

test('6. fetchTsetmcQuotesFromServer rejects a quote when GetInstrumentInfo returns a mismatched lVal18AFC symbol', async () => {
  clearTsetmcServiceCachesForTest();
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('GetClosingPriceInfo')) {
      return new Response(
        JSON.stringify({
          closingPriceInfo: {
            pDrCotVal: 115700,
            pClosing: 114900,
            priceYesterday: 113650,
            qTotTran5J: 1000000,
            qTotCap: 100000000000,
            hEven: 102000,
            dEven: 20261209,
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes('GetInstrumentInfo')) {
      return new Response(
        JSON.stringify({
          instrumentInfo: {
            lVal18AFC: 'اهرم',
            lVal30: 'صندوق س سهامي كاريزما- اهرمي',
          },
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };

  const res = await fetchTsetmcQuotesFromServer({
    symbols: ['عیار'],
    seededInsCodes: {
      عیار: { insCode: '17914401175772326', nameFa: 'صندوق طلای عیار مفید' },
    },
    fetchFn: fakeFetch,
    forceRefresh: true,
  });

  // Must reject the mismatched اهرم quote instead of poisoning عیار with -83% price!
  assert.equal(res.quotes.length, 0);
});
