import { normalizePersianText, resolveCanonicalSymbol } from './csvParser';
import {
  MacroBar,
  QuantPackageMetadata,
  RealMacroDataset,
  RealUploadedSymbolEntry,
  SanitizedBar,
  UsdMetadata,
} from './types';

export interface MajmaGapAlert {
  symbol: string;
  date: string;
  jDate: string;
  prevFinal: number;
  currFinal: number;
  rawDropPct: number;
  adjReturnPct: number;
  messageFa: string;
}

export interface ArchiveMergeSummary {
  totalSymbols: number;
  totalBars: number;
  symbolsAdded: string[];
  symbolsUpdated: string[];
  symbolsPreserved: string[];
  newBarsAdded: number;
  barsUpdated: number;
  rejectedAnomalies: number;
  latestDate: string;
  latestJDate: string;
  earliestDate: string;
  earliestJDate: string;
  majmaGapAlerts: MajmaGapAlert[];
}

export interface PersistedMarketArchivePayload {
  schemaVersion: 1;
  savedAtIso: string;
  customEntries: Record<string, RealUploadedSymbolEntry>;
  realMacro?: RealMacroDataset;
  quantMetadata?: QuantPackageMetadata;
  usdMetadata?: UsdMetadata;
  loadedSources: string[];
  goldBenchmarkMode: string;
}

export function normalizeArchiveSymbol(rawSymbol: string): string {
  const normalized = normalizePersianText(String(rawSymbol ?? ''));
  if (!normalized) return '';
  return resolveCanonicalSymbol(normalized);
}

function isValidSanitizedBar(bar: SanitizedBar | undefined): bar is SanitizedBar {
  if (!bar || typeof bar.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(bar.date)) {
    return false;
  }
  if (!Number.isFinite(bar.final) || bar.final <= 0) return false;
  if (!Number.isFinite(bar.adjFinal) || bar.adjFinal <= 0) return false;
  if (!Number.isFinite(bar.close) || bar.close <= 0) return false;
  if (!Number.isFinite(bar.open) || bar.open <= 0) return false;
  if (!Number.isFinite(bar.high) || bar.high <= 0) return false;
  if (!Number.isFinite(bar.low) || bar.low <= 0) return false;
  if (bar.high < bar.low) return false;
  if (!Number.isFinite(bar.volume) || bar.volume < 0) return false;
  return true;
}

/**
 * Merges incoming symbol entries incrementally into the existing archive without losing
 * previously synced symbols or historical candles omitted from a partial batch.
 */
export function mergeMarketArchiveEntries(
  existingEntries: Record<string, RealUploadedSymbolEntry>,
  incomingEntries: Record<string, RealUploadedSymbolEntry>,
  options?: { dropThresholdPct?: number }
): {
  mergedEntries: Record<string, RealUploadedSymbolEntry>;
  summary: ArchiveMergeSummary;
} {
  const dropThreshold = options?.dropThresholdPct ?? 12;
  const mergedEntries: Record<string, RealUploadedSymbolEntry> = {};

  const canonicalExisting = new Map<string, RealUploadedSymbolEntry>();
  for (const [rawKey, entry] of Object.entries(existingEntries ?? {})) {
    const sym = normalizeArchiveSymbol(rawKey);
    if (!sym || !entry || !Array.isArray(entry.bars)) continue;
    const prev = canonicalExisting.get(sym);
    if (!prev || entry.bars.length >= prev.bars.length) {
      canonicalExisting.set(sym, entry);
    }
  }

  const canonicalIncoming = new Map<string, RealUploadedSymbolEntry>();
  for (const [rawKey, entry] of Object.entries(incomingEntries ?? {})) {
    const sym = normalizeArchiveSymbol(rawKey);
    if (!sym || !entry || !Array.isArray(entry.bars)) continue;
    canonicalIncoming.set(sym, entry);
  }

  const allSymbols = new Set<string>([
    ...canonicalExisting.keys(),
    ...canonicalIncoming.keys(),
  ]);

  const symbolsAdded: string[] = [];
  const symbolsUpdated: string[] = [];
  const symbolsPreserved: string[] = [];
  const majmaGapAlerts: MajmaGapAlert[] = [];

  let newBarsAdded = 0;
  let barsUpdated = 0;
  let rejectedAnomalies = 0;
  let totalBars = 0;
  let latestDate = '';
  let latestJDate = '';
  let earliestDate = '';
  let earliestJDate = '';

  for (const sym of Array.from(allSymbols).sort()) {
    const existing = canonicalExisting.get(sym);
    const incoming = canonicalIncoming.get(sym);

    if (!incoming && existing) {
      const validExisting = existing.bars
        .filter(isValidSanitizedBar)
        .sort((a, b) => a.date.localeCompare(b.date));
      if (validExisting.length > 0) {
        mergedEntries[sym] = { ...existing, bars: validExisting };
        symbolsPreserved.push(sym);
        totalBars += validExisting.length;
      }
    } else if (incoming && !existing) {
      const barMap = new Map<string, SanitizedBar>();
      for (const bar of incoming.bars) {
        if (!isValidSanitizedBar(bar)) {
          rejectedAnomalies += 1;
          continue;
        }
        barMap.set(bar.date, bar);
      }
      const sorted = Array.from(barMap.values()).sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      if (sorted.length > 0) {
        mergedEntries[sym] = {
          bars: sorted,
          priceFileName: incoming.priceFileName,
          ownFileName: incoming.ownFileName,
        };
        symbolsAdded.push(sym);
        newBarsAdded += sorted.length;
        totalBars += sorted.length;
      }
    } else if (incoming && existing) {
      const barMap = new Map<string, SanitizedBar>();
      for (const bar of existing.bars) {
        if (!isValidSanitizedBar(bar)) {
          rejectedAnomalies += 1;
          continue;
        }
        barMap.set(bar.date, bar);
      }

      const prevLastDate =
        barMap.size > 0
          ? Array.from(barMap.keys()).sort().slice(-1)[0]
          : '';
      const prevLastBar = prevLastDate ? barMap.get(prevLastDate) : undefined;

      let symNew = 0;
      let symUpd = 0;
      for (const bar of incoming.bars) {
        if (!isValidSanitizedBar(bar)) {
          rejectedAnomalies += 1;
          continue;
        }
        const existed = barMap.get(bar.date);
        if (!existed) {
          barMap.set(bar.date, bar);
          newBarsAdded += 1;
          symNew += 1;
        } else {
          // Newer Telegram/CSV data replaces exact same date if changed (e.g., end-of-day final revision)
          if (
            existed.final !== bar.final ||
            existed.adjFinal !== bar.adjFinal ||
            existed.close !== bar.close ||
            existed.volume !== bar.volume ||
            existed.instBuyVol !== bar.instBuyVol
          ) {
            barMap.set(bar.date, bar);
            barsUpdated += 1;
            symUpd += 1;
          }
        }
      }

      const sorted = Array.from(barMap.values()).sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      if (sorted.length > 0) {
        mergedEntries[sym] = {
          bars: sorted,
          priceFileName: incoming.priceFileName || existing.priceFileName,
          ownFileName: incoming.ownFileName || existing.ownFileName,
        };
        if (symNew > 0 || symUpd > 0) {
          symbolsUpdated.push(sym);
        } else {
          symbolsPreserved.push(sym);
        }
        totalBars += sorted.length;

        // Detect potential unadjusted Majma/capital-raise jump right across the merge boundary
        if (prevLastBar) {
          const boundaryIdx = sorted.findIndex((b) => b.date > prevLastBar.date);
          if (boundaryIdx >= 0) {
            for (let i = Math.max(1, boundaryIdx); i < sorted.length; i++) {
              const prevB = sorted[i - 1];
              const currB = sorted[i];
              if (prevB.final > 0 && currB.final > 0) {
                const rawRetPct = ((currB.final / prevB.final) - 1) * 100;
                const adjRetPct =
                  prevB.adjFinal > 0
                    ? ((currB.adjFinal / prevB.adjFinal) - 1) * 100
                    : rawRetPct;
                if (
                  rawRetPct <= -dropThreshold &&
                  Math.abs(adjRetPct - rawRetPct) < 5
                ) {
                  majmaGapAlerts.push({
                    symbol: sym,
                    date: currB.date,
                    jDate: currB.jDate,
                    prevFinal: prevB.final,
                    currFinal: currB.final,
                    rawDropPct: rawRetPct,
                    adjReturnPct: adjRetPct,
                    messageFa: `احتمال مجمع نقدی یا افزایش سرمایه تعدیل‌نشده در «${sym}» در تاریخ ${currB.jDate} (افت ${Math.abs(
                      rawRetPct
                    ).toFixed(1)}٪ قیمت خام پایانی بدون اصلاح تعدیلی).`,
                  });
                }
              }
            }
          }
        }
      }
    }

    const symBars = mergedEntries[sym]?.bars;
    if (symBars && symBars.length > 0) {
      const first = symBars[0];
      const last = symBars[symBars.length - 1];
      if (!earliestDate || first.date < earliestDate) {
        earliestDate = first.date;
        earliestJDate = first.jDate;
      }
      if (!latestDate || last.date > latestDate) {
        latestDate = last.date;
        latestJDate = last.jDate;
      }
    }
  }

  return {
    mergedEntries,
    summary: {
      totalSymbols: Object.keys(mergedEntries).length,
      totalBars,
      symbolsAdded,
      symbolsUpdated,
      symbolsPreserved,
      newBarsAdded,
      barsUpdated,
      rejectedAnomalies,
      latestDate,
      latestJDate,
      earliestDate,
      earliestJDate,
      majmaGapAlerts,
    },
  };
}

export function mergeRealMacroDatasets(
  existingMacro: RealMacroDataset | undefined,
  incomingMacro: RealMacroDataset | undefined
): RealMacroDataset | undefined {
  if (!existingMacro && !incomingMacro) return undefined;
  if (!existingMacro) return incomingMacro;
  if (!incomingMacro) return existingMacro;

  const byDate = new Map<string, MacroBar>();
  for (const b of existingMacro.bars ?? []) {
    if (b && b.date) byDate.set(b.date, b);
  }
  for (const b of incomingMacro.bars ?? []) {
    if (b && b.date) byDate.set(b.date, b);
  }

  return {
    bars: Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date)),
    fileNames: {
      ...existingMacro.fileNames,
      ...incomingMacro.fileNames,
    },
    availability: {
      cpi: existingMacro.availability.cpi || incomingMacro.availability.cpi,
      akhza: existingMacro.availability.akhza || incomingMacro.availability.akhza,
      fx: existingMacro.availability.fx || incomingMacro.availability.fx,
      gas: existingMacro.availability.gas || incomingMacro.availability.gas,
      crack: existingMacro.availability.crack || incomingMacro.availability.crack,
    },
  };
}

export function summarizeMarketArchive(
  entries: Record<string, RealUploadedSymbolEntry>
): {
  symbolCount: number;
  totalBars: number;
  earliestDate: string;
  earliestJDate: string;
  latestDate: string;
  latestJDate: string;
} {
  let symbolCount = 0;
  let totalBars = 0;
  let earliestDate = '';
  let earliestJDate = '';
  let latestDate = '';
  let latestJDate = '';

  for (const entry of Object.values(entries ?? {})) {
    if (!entry || !Array.isArray(entry.bars) || entry.bars.length === 0) continue;
    symbolCount += 1;
    totalBars += entry.bars.length;
    const first = entry.bars[0];
    const last = entry.bars[entry.bars.length - 1];
    if (!earliestDate || first.date < earliestDate) {
      earliestDate = first.date;
      earliestJDate = first.jDate;
    }
    if (!latestDate || last.date > latestDate) {
      latestDate = last.date;
      latestJDate = last.jDate;
    }
  }

  return {
    symbolCount,
    totalBars,
    earliestDate,
    earliestJDate,
    latestDate,
    latestJDate,
  };
}

export function exportMarketArchiveJson(
  payload: PersistedMarketArchivePayload
): string {
  return JSON.stringify(payload, null, 2);
}

export function importMarketArchiveJson(rawJson: string): {
  payload?: PersistedMarketArchivePayload;
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Partial<PersistedMarketArchivePayload>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.customEntries ||
      typeof parsed.customEntries !== 'object' ||
      Array.isArray(parsed.customEntries)
    ) {
      return {
        error: 'فایل بکاپ دیتای بازار معتبر نیست (ساختار customEntries یافت نشد).',
      };
    }

    const { mergedEntries, summary } = mergeMarketArchiveEntries(
      {},
      parsed.customEntries
    );
    if (summary.totalSymbols === 0) {
      return {
        error: 'هیچ نماد معتبری با کندل‌های صحیح در فایل بکاپ دیتای بازار وجود نداشت.',
      };
    }

    return {
      payload: {
        schemaVersion: 1,
        savedAtIso:
          typeof parsed.savedAtIso === 'string' && parsed.savedAtIso
            ? parsed.savedAtIso
            : new Date().toISOString(),
        customEntries: mergedEntries,
        realMacro: parsed.realMacro,
        quantMetadata: parsed.quantMetadata,
        usdMetadata: parsed.usdMetadata,
        loadedSources: Array.isArray(parsed.loadedSources)
          ? parsed.loadedSources.filter((s) => typeof s === 'string')
          : [`بازیابی فایل آرشیو (${summary.totalSymbols} نماد تا ${summary.latestJDate})`],
        goldBenchmarkMode:
          typeof parsed.goldBenchmarkMode === 'string' && parsed.goldBenchmarkMode
            ? parsed.goldBenchmarkMode
            : 'AVERAGE',
      },
    };
  } catch {
    return {
      error: 'فایل انتخاب‌شده JSON معتبر نیست.',
    };
  }
}
