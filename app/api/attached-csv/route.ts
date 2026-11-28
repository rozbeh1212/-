import { NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function GET() {
  try {
    const priceDiskName = 'PRICE_______f9fda61e.csv';
    const ownDiskName = 'OWN_______07c6debf.csv';
    const pricePath = path.join(process.cwd(), 'public/assets/aistudio', priceDiskName);
    const ownPath = path.join(process.cwd(), 'public/assets/aistudio', ownDiskName);

    const [priceCsv, ownCsv] = await Promise.all([
      fs.readFile(pricePath, 'utf8'),
      fs.readFile(ownPath, 'utf8'),
    ]);

    return NextResponse.json({
      symbol: 'استیل',
      priceFileName: `PRICE_استیل.csv (${priceDiskName})`,
      ownFileName: `OWN_استیل.csv (${ownDiskName})`,
      priceCsv,
      ownCsv,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load attached CSVs' },
      { status: 500 }
    );
  }
}
