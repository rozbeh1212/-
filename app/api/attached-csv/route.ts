import { NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const priceDiskName = 'PRICE_______f9fda61e.csv';
    const ownDiskName = 'OWN_______07c6debf.csv';
    const pricePath = path.join(process.cwd(), 'public/assets/aistudio', priceDiskName);
    const ownPath = path.join(process.cwd(), 'public/assets/aistudio', ownDiskName);

    const [priceCsv, ownCsv] = await Promise.all([
      fs.readFile(pricePath, 'utf8'),
      fs.readFile(ownPath, 'utf8').catch(() => null),
    ]);

    return NextResponse.json(
      {
        symbol: 'استیل',
        priceFileName: `PRICE_استیل.csv (${priceDiskName})`,
        ownFileName: ownCsv ? `OWN_استیل.csv (${ownDiskName})` : null,
        priceCsv,
        ownCsv,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        symbol: null,
        priceFileName: null,
        ownFileName: null,
        priceCsv: null,
        ownCsv: null,
        warning: err instanceof Error ? err.message : 'Attached sample CSV not found',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }
}
