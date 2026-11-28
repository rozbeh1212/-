import { NextRequest, NextResponse } from 'next/server';
import {
  fetchTsetmcHistoryFromServer,
  TSETMC_MICRO_DATA_STATUS,
  validateTsetmcSymbolQuery,
} from '@/lib/quant/tsetmcService';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const rawSym = searchParams.get('symbol');
  const validatedSym =
    rawSym === null || rawSym.trim() === ''
      ? 'عیار'
      : validateTsetmcSymbolQuery(rawSym);
  if (!validatedSym) {
    return NextResponse.json(
      { error: 'پارامتر نماد نامعتبر است.' },
      { status: 400 }
    );
  }
  const symbol = validatedSym;
  const rawLimit = Number(searchParams.get('limit') ?? '90');
  const refreshParam = searchParams.get('refresh');

  try {
    const payload = await fetchTsetmcHistoryFromServer({
      symbol,
      limit: Number.isFinite(rawLimit) ? rawLimit : 90,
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
        symbol,
        nameFa: symbol,
        sourceLabelFa: 'خطای داخلی سرویس تاریخچه TSETMC',
        errorMessageFa:
          err instanceof Error
            ? err.message
            : 'خطا در برقراری ارتباط با سرویس تاریخچه کندل TSETMC.',
        candles: [],
        microDataStatus: TSETMC_MICRO_DATA_STATUS,
        fetchedAt: new Date().toISOString(),
        cacheHit: false,
        upstreamBase: process.env.TSETMC_API_BASE ?? 'https://cdn.tsetmc.com',
      },
      { status: 200 }
    );
  }
}
