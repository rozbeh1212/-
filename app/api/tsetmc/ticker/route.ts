import { NextRequest, NextResponse } from 'next/server';
import {
  fetchTsetmcQuotesFromServer,
  validateTsetmcSymbolQuery,
} from '@/lib/quant/tsetmcService';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;
    const symbolsParam = searchParams.get('symbols');
    const refreshParam = searchParams.get('refresh');

    const symbols = symbolsParam
      ? symbolsParam
          .split(',')
          .slice(0, 20)
          .map((s) => validateTsetmcSymbolQuery(s))
          .filter((s): s is string => s !== null)
      : undefined;

    const payload = await fetchTsetmcQuotesFromServer({
      symbols,
      forceRefresh: refreshParam === '1' || refreshParam === 'true',
    });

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
        sourceLabelFa: 'خطای داخلی سرویس TSETMC',
        errorMessageFa:
          err instanceof Error
            ? err.message
            : 'خطا در برقراری ارتباط با سرویس مظنه TSETMC.',
        quotes: [],
        fetchedAt: new Date().toISOString(),
        cacheHit: false,
        upstreamBase: process.env.TSETMC_API_BASE ?? 'https://cdn.tsetmc.com',
      },
      { status: 200 }
    );
  }
}
