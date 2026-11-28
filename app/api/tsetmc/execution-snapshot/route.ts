import { NextRequest, NextResponse } from 'next/server';
import {
  fetchTsetmcExecutionSnapshotFromServer,
  validateTsetmcSymbolQuery,
} from '@/lib/quant/tsetmcService';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const rawSymbol = searchParams.get('symbol');
  const validatedSymbol =
    rawSymbol === null || rawSymbol.trim() === ''
      ? 'عیار'
      : validateTsetmcSymbolQuery(rawSymbol);
  if (!validatedSymbol) {
    return NextResponse.json(
      { error: 'پارامتر نماد نامعتبر است.' },
      { status: 400 }
    );
  }
  const symbol = validatedSymbol;
  const refreshParam = searchParams.get('refresh');

  try {
    const payload = await fetchTsetmcExecutionSnapshotFromServer({
      symbol,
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
        sourceLabelFa: 'خطای داخلی سرویس اسنپ‌شات اجرا',
        errorMessageFa:
          err instanceof Error
            ? err.message
            : 'خطا در برقراری ارتباط با سرویس TSETMC.',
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
        fetchedAt: new Date().toISOString(),
        cacheHit: false,
        upstreamBase: process.env.TSETMC_API_BASE ?? 'https://cdn.tsetmc.com',
      },
      { status: 200 }
    );
  }
}
