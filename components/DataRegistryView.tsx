'use client';

import React, { useMemo, useRef, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  classifyCsvText,
  inferSymbolFromCsvContent,
  normalizePersianText,
  parseMacroCsv,
  parseOwnCsv,
  parsePriceCsv,
  parseZipArchive,
  sanitizeSplitAndDps,
} from '@/lib/quant/csvParser';
import { tomanToRial } from '@/lib/quant/persianFormat';
import { GOLD_ETF_SYMBOLS, REGISTRY_V11 } from '@/lib/quant/registry';
import {
  AssetCategory,
  QuantPackageMetadata,
  RealMacroDataset,
  RealUploadedSymbolEntry,
  SanityCheckResult,
  UsdMetadata,
} from '@/lib/quant/types';
import type { ArchiveMergeSummary } from '@/lib/quant/marketArchiveMerge';
import type { MarketArchiveMetaSnapshot } from '@/lib/quant/indexedDbArchive';
import {
  CloudDownload,
  Database,
  Download,
  FileArchive,
  FileSpreadsheet,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import LeveragedWavePanel from '@/components/LeveragedWavePanel';
import {
  BankerGlossaryWidget,
  GlossaryTerm,
} from '@/components/BankerGlossaryProvider';

interface DataRegistryViewProps {
  ctx: PrecomputedMarket;
  sanity: SanityCheckResult;
  loadedSources: string[];
  goldBenchmarkMode?: string;
  onChangeGoldBenchmarkMode?: (mode: string) => void;
  navInputsBySymbol?: Record<string, string>;
  onChangeNavInput?: (symbol: string, value: string) => void;
  archiveMeta?: MarketArchiveMetaSnapshot | null;
  lastMergeSummary?: ArchiveMergeSummary | null;
  onExportMarketArchive?: () => void;
  onImportMarketArchive?: (rawJson: string) => { ok: boolean; msg: string };
  onClearMarketArchive?: () => void;
  onApplyCustomData: (
    entries: Record<string, RealUploadedSymbolEntry>,
    sourceDescriptions: string[],
    macro?: RealMacroDataset,
    metadata?: {
      quantMetadata?: QuantPackageMetadata;
      usdMetadata?: UsdMetadata;
    }
  ) => void;
}

const CATEGORY_COUNTS = REGISTRY_V11.reduce<Record<AssetCategory, number>>(
  (acc, asset) => {
    acc[asset.category] = (acc[asset.category] ?? 0) + 1;
    return acc;
  },
  {
    GOLD_BENCHMARK: 0,
    FIXED_INCOME_ETF: 0,
    LEVERAGED_ETF: 0,
    SECTOR_ETF: 0,
    STOCK: 0,
    COMMODITY_ETF: 0,
  }
);

const toPersianCount = (n: number): string =>
  n.toLocaleString('fa-IR');

const CATEGORY_TABS: Array<{ id: 'ALL' | AssetCategory; label: string }> = [
  { id: 'ALL', label: `همه (${toPersianCount(REGISTRY_V11.length)} نماد)` },
  { id: 'GOLD_BENCHMARK', label: `طلا (${toPersianCount(CATEGORY_COUNTS.GOLD_BENCHMARK)})` },
  { id: 'FIXED_INCOME_ETF', label: `درآمد ثابت (${toPersianCount(CATEGORY_COUNTS.FIXED_INCOME_ETF)})` },
  { id: 'LEVERAGED_ETF', label: `اهرمی (${toPersianCount(CATEGORY_COUNTS.LEVERAGED_ETF)})` },
  { id: 'SECTOR_ETF', label: `بخشی (${toPersianCount(CATEGORY_COUNTS.SECTOR_ETF)})` },
  { id: 'STOCK', label: `لیدر صادراتی (${toPersianCount(CATEGORY_COUNTS.STOCK)})` },
  { id: 'COMMODITY_ETF', label: `نقره و زعفران (${toPersianCount(CATEGORY_COUNTS.COMMODITY_ETF)})` },
];

export default function DataRegistryView({
  ctx,
  sanity,
  loadedSources,
  goldBenchmarkMode = 'AVERAGE',
  onChangeGoldBenchmarkMode,
  navInputsBySymbol,
  onChangeNavInput,
  archiveMeta,
  lastMergeSummary,
  onExportMarketArchive,
  onImportMarketArchive,
  onClearMarketArchive,
  onApplyCustomData,
}: DataRegistryViewProps) {
  const [localNavInputs, setLocalNavInputs] = useState<Record<string, string>>({});
  const effectiveNavInputs = navInputsBySymbol ?? localNavInputs;
  const handleNavChange = (symbol: string, value: string) => {
    if (onChangeNavInput) {
      onChangeNavInput(symbol, value);
    } else {
      setLocalNavInputs((prev) => ({ ...prev, [symbol]: value }));
    }
  };
  const zipInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const archiveJsonInputRef = useRef<HTMLInputElement>(null);

  const [targetSymbol, setTargetSymbol] = useState<string>('AUTO');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | AssetCategory>('ALL');
  const [uploadStatus, setUploadStatus] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const [isParsing, setIsParsing] = useState(false);

  // Telegram Settings
  const [tgSettingsOpen, setTgSettingsOpen] = useState(false);
  const [tgChatId, setTgChatId] = useState('1833916418');
  const [tgToken, setTgToken] = useState('');
  const [tgFileId, setTgFileId] = useState('');
  const [tgZipUrl, setTgZipUrl] = useState('');

  const auditMap = useMemo(() => {
    const map = new Map<string, (typeof ctx.auditRows)[number]>();
    for (const row of ctx.auditRows) {
      map.set(row.symbolOrSeries, row);
    }
    return map;
  }, [ctx]);

  const handleTelegramSync = async (useCustomOverrides: boolean) => {
    setIsParsing(true);
    setUploadStatus(null);
    try {
      const payload = useCustomOverrides
        ? {
            chatId: tgChatId.trim() || undefined,
            botToken: tgToken.trim() || undefined,
            fileId: tgFileId.trim() || undefined,
            zipUrl: tgZipUrl.trim() || undefined,
          }
        : {
            chatId: tgChatId.trim() || undefined,
            botToken: tgToken.trim() || undefined,
          };

      const res = await fetch('/api/telegram-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        fileName?: string;
        sourceMethod?: string;
        parsedSymbols?: Record<string, RealUploadedSymbolEntry>;
        macroDataset?: RealMacroDataset;
        matchedFiles?: string[];
        quantMetadata?: QuantPackageMetadata;
        usdMetadata?: UsdMetadata;
      };

      if (!res.ok || !json.ok || !json.parsedSymbols) {
        setUploadStatus({
          type: 'err',
          msg: json.error ?? 'همگام‌سازی ابری تلگرام ناموفق بود.',
        });
        return;
      }

      const symCount = Object.keys(json.parsedSymbols).length;
      if (symCount === 0 && !json.macroDataset) {
        setUploadStatus({
          type: 'err',
          msg: 'فایل ZIP دریافتی از تلگرام فاقد فایل‌های PRICE یا ماکرو معتبر بود.',
        });
        return;
      }

      onApplyCustomData(
        json.parsedSymbols,
        [
          `همگام‌سازی تلگرام (${json.fileName ?? 'Banker_Quant_DB.zip'} · ${
            json.sourceMethod ?? 'TELEGRAM'
          } · ${symCount} نماد واقعی)`,
          ...(json.matchedFiles ?? []),
        ],
        json.macroDataset,
        {
          quantMetadata: json.quantMetadata,
          usdMetadata: json.usdMetadata,
        }
      );
      setTgSettingsOpen(false);
      const fxNote = json.usdMetadata?.freeMarketUsdToman
        ? ` · دلار آزاد: ${Math.round(json.usdMetadata.freeMarketUsdToman).toLocaleString('en-US')} تومان`
        : '';
      setUploadStatus({
        type: 'ok',
        msg: `دیتابیس تلگرام (${json.fileName ?? 'ZIP'} · روش ${
          json.sourceMethod ?? 'Telegram'
        }) با ${symCount} نماد واقعی دریافت و بارگذاری شد${fxNote}.`,
      });
    } catch (err) {
      setUploadStatus({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در همگام‌سازی ابری تلگرام',
      });
    } finally {
      setIsParsing(false);
    }
  };

  const handleZipChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsParsing(true);
    setUploadStatus(null);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseZipArchive(buf);
      const symCount = Object.keys(parsed.parsedSymbols).length;
      if (symCount === 0 && !parsed.macroDataset) {
        setUploadStatus({
          type: 'err',
          msg: 'در فایل ZIP انتخاب‌شده هیچ فایل PRICE/OWN یا ماکرو معتبری یافت نشد.',
        });
      } else {
        const descriptions = [
          `آرشیو ZIP: ${file.name} (${symCount} نماد واقعی)`,
          ...parsed.matchedFiles,
        ];
        if (parsed.unmatchedFiles.length > 0) {
          descriptions.push(`فایل‌های بدون تطابق: ${parsed.unmatchedFiles.join('، ')}`);
        }
        onApplyCustomData(parsed.parsedSymbols, descriptions, parsed.macroDataset, {
          quantMetadata: parsed.quantMetadata,
          usdMetadata: parsed.usdMetadata,
        });
        const fxNote = parsed.usdMetadata?.freeMarketUsdToman
          ? ` + دلار آزاد ${Math.round(parsed.usdMetadata.freeMarketUsdToman).toLocaleString('en-US')} T`
          : '';
        setUploadStatus({
          type: 'ok',
          msg: `فایل ${file.name} با موفقیت باز شد (${symCount} نماد واقعی ضدعفونی و هم‌تراز شد${
            parsed.macroDataset ? ' + دیتای ماکرو خوانده شد' : ''
          }${fxNote}).`,
        });
      }
    } catch (err) {
      setUploadStatus({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در باز کردن فایل ZIP',
      });
    } finally {
      setIsParsing(false);
      e.target.value = '';
    }
  };

  const handleCsvBatch = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setIsParsing(true);
    setUploadStatus(null);
    try {
      const priceMap = new Map<string, { text: string; fileName: string }>();
      const ownMap = new Map<string, { text: string; fileName: string }>();
      let macroDataset: RealMacroDataset | undefined;
      const descriptions: string[] = [];

      for (const f of files) {
        const txt = await f.text();
        const kind = classifyCsvText(txt);

        if (kind === 'PRICE') {
          const sym =
            targetSymbol === 'AUTO'
              ? inferSymbolFromCsvContent(txt, f.name)
              : normalizePersianText(targetSymbol);
          priceMap.set(sym, { text: txt, fileName: f.name });
        } else if (kind === 'OWN') {
          const sym =
            targetSymbol === 'AUTO'
              ? inferSymbolFromCsvContent(txt, f.name)
              : normalizePersianText(targetSymbol);
          ownMap.set(sym, { text: txt, fileName: f.name });
        } else {
          const macro = parseMacroCsv(txt, f.name);
          if (macro && macro.bars.length > 0) {
            macroDataset = macro;
            descriptions.push(`ماکرو: ${f.name} (${macro.bars.length} ردیف)`);
          }
        }
      }

      const entries: Record<string, RealUploadedSymbolEntry> = {};
      for (const [sym, priceEntry] of priceMap.entries()) {
        const pRows = parsePriceCsv(priceEntry.text);
        if (pRows.length === 0) continue;
        const ownEntry = ownMap.get(sym);
        const oRows = ownEntry ? parseOwnCsv(ownEntry.text) : [];
        const sanitized = sanitizeSplitAndDps(pRows, oRows);
        entries[sym] = {
          bars: sanitized,
          priceFileName: priceEntry.fileName,
          ownFileName: ownEntry?.fileName,
        };
        descriptions.push(
          `${priceEntry.fileName} -> نماد ${sym} (${sanitized.length} روز${
            ownEntry ? ` + ${ownEntry.fileName}` : ''
          })`
        );
      }

      const entryCount = Object.keys(entries).length;
      if (entryCount === 0 && !macroDataset) {
        setUploadStatus({
          type: 'err',
          msg: 'لطفاً حداقل یک فایل PRICE (با ستون‌های J-Date / Adj Final / Close) یا فایل ماکرو معتبر انتخاب کنید.',
        });
        return;
      }

      onApplyCustomData(entries, descriptions, macroDataset);
      setUploadStatus({
        type: 'ok',
        msg:
          entryCount > 0
            ? `داده واقعی ${entryCount} نماد (${Object.keys(entries).join('، ')}) با موفقیت خوانده و به مجموعه داده‌های واقعی اضافه شد.`
            : 'فایل ماکرو واقعی با موفقیت بارگذاری و هم‌تراز شد.',
      });
    } catch (err) {
      setUploadStatus({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در خواندن فایل CSV',
      });
    } finally {
      setIsParsing(false);
      e.target.value = '';
    }
  };

  const filteredSymbols = useMemo(() => {
    if (categoryFilter === 'ALL') return REGISTRY_V11;
    return REGISTRY_V11.filter((a) => a.category === categoryFilter);
  }, [categoryFilter]);

  const realCountTotal = useMemo(
    () => REGISTRY_V11.filter((a) => (ctx.datasets[a.symbol]?.length ?? 0) > 0).length,
    [ctx.datasets]
  );

  return (
    <div className="space-y-6">
      {/* Telegram Cloud Sync + ZIP / CSV Upload + Sanity Guard Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                همگام‌سازی ابری تلگرام و بارگذاری ZIP/CSV واقعی TSETMC
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                پشتیبانی کامل از {toPersianCount(REGISTRY_V11.length)} نماد نسخه V32.0 در ۶ گروه به‌همراه <span className="ltr-isolate font-mono" dir="ltr">QUANT_METADATA.json</span> و <span className="ltr-isolate font-mono" dir="ltr">USD_METADATA.txt</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTgSettingsOpen((v) => !v)}
              aria-expanded={tgSettingsOpen}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" />
              تنظیمات تلگرام
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <button
              type="button"
              disabled={isParsing}
              onClick={() => handleTelegramSync(false)}
              className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-lg transition-colors max-w-full text-right sm:whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <CloudDownload className="w-4 h-4 shrink-0" />
              <span>
                {isParsing
                  ? 'در حال همگام‌سازی...'
                  : 'دریافت خودکار آخرین دیتابیس از تلگرام (Sync from Telegram)'}
              </span>
            </button>

            <input
              ref={zipInputRef}
              type="file"
              accept=".zip"
              onChange={handleZipChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isParsing}
              onClick={() => zipInputRef.current?.click()}
              className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <FileArchive className="w-4 h-4" />
              آپلود فایل ZIP دستی
            </button>

            <input
              ref={csvInputRef}
              type="file"
              accept=".csv"
              multiple
              onChange={handleCsvBatch}
              className="hidden"
            />
            <button
              type="button"
              disabled={isParsing}
              onClick={() => csvInputRef.current?.click()}
              className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-4 h-4" />
              آپلود CSV
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-[240px]">
              <label
                htmlFor="csv-target-symbol"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                نماد مقصد (فقط برای آپلود تکی CSV)
              </label>
              <select
                id="csv-target-symbol"
                value={targetSymbol}
                onChange={(e) => setTargetSymbol(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
              >
                <option value="AUTO">تشخیص خودکار از نام فایل (AUTO — توصیه‌شده)</option>
                {REGISTRY_V11.map((a) => (
                  <option key={a.symbol} value={a.symbol}>
                    {a.symbol} ({a.category}) — {a.nameFa}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {tgSettingsOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleTelegramSync(true);
              }}
              className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
            >
              <div>
                <label htmlFor="dr-tg-chat" className="block font-medium text-slate-700 mb-1">
                  Chat ID
                </label>
                <input
                  id="dr-tg-chat"
                  type="text"
                  dir="ltr"
                  value={tgChatId}
                  onChange={(e) => setTgChatId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono"
                />
              </div>
              <div>
                <label htmlFor="dr-tg-token" className="block font-medium text-slate-700 mb-1">
                  Bot Token (اختیاری — جایگزین پیش‌فرض سرور)
                </label>
                <input
                  id="dr-tg-token"
                  type="password"
                  dir="ltr"
                  placeholder="توکن پیش‌فرض سرور فعال است"
                  value={tgToken}
                  onChange={(e) => setTgToken(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono"
                />
              </div>
              <div>
                <label htmlFor="dr-tg-file" className="block font-medium text-slate-700 mb-1">
                  File ID صریح (اختیاری)
                </label>
                <input
                  id="dr-tg-file"
                  type="text"
                  dir="ltr"
                  placeholder="BQACAgQ..."
                  value={tgFileId}
                  onChange={(e) => setTgFileId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono"
                />
              </div>
              <div>
                <label htmlFor="dr-tg-url" className="block font-medium text-slate-700 mb-1">
                  لینک HTTPS مستقیم (اختیاری)
                </label>
                <input
                  id="dr-tg-url"
                  type="url"
                  dir="ltr"
                  placeholder="https://..."
                  value={tgZipUrl}
                  onChange={(e) => setTgZipUrl(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono"
                />
              </div>
              <div className="sm:col-span-2 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isParsing}
                  className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md"
                >
                  دریافت با تنظیمات سفارشی
                </button>
                <button
                  type="button"
                  onClick={() => setTgSettingsOpen(false)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md"
                >
                  انصراف
                </button>
              </div>
            </form>
          )}

          {uploadStatus && (
            <div
              className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                uploadStatus.type === 'ok'
                  ? 'bg-teal-50 border-teal-200 text-teal-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {uploadStatus.msg}
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Database className="w-3.5 h-3.5 text-teal-700" />
                <span>
                  آرشیو دائمی تلگرام و CSV (IndexedDB):{' '}
                  {archiveMeta && archiveMeta.symbolCount > 0 ? (
                    <span className="font-mono tabular-nums text-teal-800" dir="ltr">
                      {archiveMeta.symbolCount} symbols · {archiveMeta.totalBars.toLocaleString('en-US')} bars · {archiveMeta.latestJDate}
                    </span>
                  ) : (
                    <span className="text-slate-500 font-normal">در انتظار ذخیره داده</span>
                  )}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {onExportMarketArchive && (
                  <button
                    type="button"
                    onClick={onExportMarketArchive}
                    className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>بکاپ آرشیو</span>
                  </button>
                )}
                {onImportMarketArchive && (
                  <>
                    <input
                      ref={archiveJsonInputRef}
                      type="file"
                      accept=".json"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const txt = await f.text();
                        const res = onImportMarketArchive(txt);
                        setUploadStatus({ type: res.ok ? 'ok' : 'err', msg: res.msg });
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => archiveJsonInputRef.current?.click()}
                      className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1"
                    >
                      <Upload className="w-3 h-3" />
                      <span>بازیابی آرشیو</span>
                    </button>
                  </>
                )}
                {onClearMarketArchive && (
                  <button
                    type="button"
                    onClick={onClearMarketArchive}
                    className="px-2.5 py-1 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-medium flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>پاک‌کردن آرشیو</span>
                  </button>
                )}
              </div>
            </div>

            {lastMergeSummary && lastMergeSummary.newBarsAdded > 0 && (
              <div className="text-[11px] text-teal-900 bg-teal-50/70 border border-teal-200 rounded px-2.5 py-1.5">
                ادغام افزایشی انجام شد: +{lastMergeSummary.newBarsAdded} کندل جدید،{' '}
                {lastMergeSummary.symbolsPreserved.length} نماد قبلی بدون حذف حفظ شد
                {lastMergeSummary.rejectedAnomalies > 0
                  ? ` · ${lastMergeSummary.rejectedAnomalies} ردیف معیوب فیلتر شد`
                  : ''}
                .
              </div>
            )}

            <div>
              <div className="text-xs font-medium text-slate-700 mb-1.5">
                منابع واقعی بارگذاری‌شده در نشست فعلی:
              </div>
              <ul className="space-y-1 text-xs text-slate-600 max-h-28 overflow-y-auto">
                {loadedSources.map((src, i) => (
                  <li key={i} className="truncate">
                    {src}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {/* Sanity Guard Card */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-900">
              نگهبان سلامت دیتا (Sanity Guard)
            </h3>
            {sanity.passed ? (
              <ShieldCheck className="w-5 h-5 text-teal-700" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-rose-600" />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs pt-1">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-slate-500">آخرین تاریخ داده</div>
              <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900" dir="ltr">
                {sanity.latestJDate || '-'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-slate-500">کل ردیف‌های واقعی ممیزی‌شده</div>
              <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900" dir="ltr">
                {sanity.totalRowsChecked.toLocaleString('en-US')}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-slate-500">مقادیر NaN / نامعتبر</div>
              <div className="mt-1 font-mono tabular-nums font-semibold text-teal-700" dir="ltr">
                {sanity.nanCount}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-slate-500">جهش تعدیل‌نشده مجمع</div>
              <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900" dir="ltr">
                {sanity.unadjustedJumpCount}
              </div>
            </div>
          </div>

          {sanity.errors.length > 0 && (
            <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
              {sanity.errors[0]}
            </div>
          )}

          {sanity.warnings.length > 0 && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              {sanity.warnings[0]}
            </div>
          )}
        </div>
      </div>

      {/* Gold Benchmark Comparison + Fixed-Income Real Yield + Macro Metadata */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                مقایسه حباب و روند صندوق‌های طلا (عیار / لوتوس / طلا / کهربا)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                انتخاب شاخص مرکب هم‌وزن (<span className="ltr-isolate font-mono" dir="ltr">AVERAGE</span>) یا تک‌صندوق مرجع و شناسایی کم‌حباب‌ترین گزینه خرید
              </p>
            </div>
            <select
              aria-label="انتخاب بنچمارک طلا"
              value={goldBenchmarkMode}
              onChange={(e) => onChangeGoldBenchmarkMode?.(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 font-medium text-slate-900"
            >
              <option value="AVERAGE">شاخص مرکب هم‌وزن (AVERAGE)</option>
              {GOLD_ETF_SYMBOLS.map((g) => (
                <option key={g} value={g}>
                  فقط صندوق {g}
                </option>
              ))}
            </select>
          </div>

          {ctx.goldEtfComparisons.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
              هنوز هیچ فایل <span className="ltr-isolate font-mono" dir="ltr">PRICE</span> از صندوق‌های طلا بارگذاری نشده است.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 font-medium">صندوق طلا</th>
                    <th className="py-2 px-3 font-medium text-left">قیمت (تومان)</th>
                    <th className="py-2 px-3 font-medium text-left">بازده روز</th>
                    <th className="py-2 px-3 font-medium text-left">روند ۲۰روزه</th>
                    <th className="py-2 px-3 font-medium text-left">پریمیوم/حباب نسبی</th>
                    <th className="py-2 px-3 font-medium">وضعیت خرید</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ctx.goldEtfComparisons.map((g) => (
                    <tr
                      key={g.symbol}
                      className={g.isBestBuyCandidate ? 'bg-teal-50/40' : 'hover:bg-slate-50'}
                    >
                      <td className="py-2 px-3 font-semibold text-slate-900">
                        {g.symbol}
                        {g.isBestBuyCandidate && (
                          <span className="mr-1.5 text-[10px] text-teal-800 font-bold">
                            (گزینه برتر)
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-left font-mono tabular-nums" dir="ltr">
                        {Math.round(g.latestPriceToman).toLocaleString('en-US')}
                      </td>
                      <td
                        className={`py-2 px-3 text-left font-mono tabular-nums ${
                          g.dailyReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                        }`}
                        dir="ltr"
                      >
                        {g.dailyReturnPct >= 0 ? '+' : ''}
                        {g.dailyReturnPct.toFixed(2)}%
                      </td>
                      <td className="py-2 px-3 text-left font-mono tabular-nums" dir="ltr">
                        {g.trendVsVwma20Pct >= 0 ? '+' : ''}
                        {g.trendVsVwma20Pct.toFixed(2)}%
                      </td>
                      <td
                        className={`py-2 px-3 text-left font-mono tabular-nums font-semibold ${
                          g.relativePremiumPct > 1.5
                            ? 'text-rose-700'
                            : g.relativePremiumPct < 0
                            ? 'text-teal-700'
                            : 'text-slate-700'
                        }`}
                        dir="ltr"
                      >
                        {g.relativePremiumPct >= 0 ? '+' : ''}
                        {g.relativePremiumPct.toFixed(2)}%
                      </td>
                      <td className="py-2 px-3 text-slate-700">{g.statusLabelFa}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            نرخ واقعی صندوق‌های درآمد ثابت و متادیتای بسته
          </h3>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-slate-500">نرخ سالانه محاسبه‌شده درآمد ثابت</div>
              <div className="mt-1 font-mono tabular-nums font-bold text-slate-900" dir="ltr">
                {ctx.fixedIncomeYieldSummary.effectiveAnnualRatePct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                منبع: {ctx.fixedIncomeYieldSummary.source === 'REAL_ETF_CSV' ? 'CSV واقعی یاقوت/کارا/افران/کمند' : 'جدول ماکرو اخزا'}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-slate-500">نرخ روز دلار آزاد (USD_METADATA)</div>
              <div className="mt-1 font-mono tabular-nums font-bold text-teal-800" dir="ltr">
                {ctx.usdMetadata?.freeMarketUsdToman
                  ? `${Math.round(ctx.usdMetadata.freeMarketUsdToman).toLocaleString('en-US')} T`
                  : 'بارگذاری نشده'}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                {ctx.quantMetadata?.generatedAt
                  ? `آپدیت بسته: ${ctx.quantMetadata.generatedAt}`
                  : 'بدون فایل QUANT_METADATA.json'}
              </div>
            </div>
          </div>

          {ctx.fixedIncomeYieldSummary.items.length > 0 ? (
            <div className="space-y-1.5 text-xs">
              {ctx.fixedIncomeYieldSummary.items.map((fi) => (
                <div
                  key={fi.symbol}
                  className="flex items-center justify-between px-3 py-1.5 rounded bg-slate-50 border border-slate-100"
                >
                  <span className="font-semibold text-slate-800">
                    {fi.symbol} <span className="text-slate-500 font-normal">({fi.rowsCount} روز)</span>
                  </span>
                  <span className="ltr-isolate font-mono font-bold text-teal-800" dir="ltr">
                    {fi.annualizedYieldPct.toFixed(2)}% / سال
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg p-2.5">
              پس از دریافت فایل ZIP حاوی یاقوت، کارا، افران یا کمند، نرخ روزشمار دقیق هر صندوق به‌صورت واقعی محاسبه و جایگزین نرخ پیش‌فرض می‌شود.
            </div>
          )}
        </div>
      </div>

      {/* Leveraged ETFs + RegistryV11 Tables alongside Companion Banker Glossary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 min-w-0 space-y-6">
      <LeveragedWavePanel
        ctx={ctx}
        navInputsBySymbol={effectiveNavInputs}
        onChangeNavInput={handleNavChange}
      />

      {/* RegistryV11 Symbol Universe Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              جهان نمادهای RegistryV11 — نسخه V32.0 ({toPersianCount(REGISTRY_V11.length)} نماد در ۶ گروه)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              فقط نمادهای دارای فایل واقعی با برچسب REAL وارد محاسبات می‌شوند و نمادهای MISSING - EXCLUDED بدون شبیه‌سازی حذف می‌گردند.
            </p>
          </div>
          <span className="text-xs text-slate-600 tabular-nums">
            <strong className="font-mono text-teal-800">{realCountTotal}</strong> نماد{' '}
            <span className="ltr-isolate font-mono" dir="ltr">
              REAL
            </span>{' '}
            از <strong className="font-mono text-slate-900">{REGISTRY_V11.length}</strong> نماد
          </span>
        </div>

        <div className="px-5 py-2.5 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center gap-1.5">
          {CATEGORY_TABS.map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-medium">نماد</th>
                <th className="py-2.5 px-4 font-medium">وضعیت</th>
                <th className="py-2.5 px-4 font-medium">دسته / صنعت</th>
                <th className="py-2.5 px-4 font-medium">فایل خوانده‌شده</th>
                <th className="py-2.5 px-4 font-medium text-left">تعداد روز واقعی</th>
                <th className="py-2.5 px-4 font-medium text-left">آخرین Adj Final (تومان / ریال)</th>
                <th className="py-2.5 px-4 font-medium text-left">
                  <GlossaryTerm termId="gold_percentile">صدک طلا</GlossaryTerm>
                </th>
                <th className="py-2.5 px-4 font-medium text-left">
                  <GlossaryTerm termId="drawdown">افت از سقف</GlossaryTerm>
                </th>
                <th className="py-2.5 px-4 font-medium text-left">
                  <GlossaryTerm termId="iofi">IOFI</GlossaryTerm>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredSymbols.map((asset) => {
                const bars = ctx.datasets[asset.symbol] ?? [];
                const lastBar = bars[bars.length - 1];
                const snap = lastBar
                  ? ctx.indicatorsBySymbol[asset.symbol]?.get(lastBar.date)
                  : undefined;
                const auditRow =
                  auditMap.get(asset.symbol) ??
                  auditMap.get(`${asset.symbol} (شاخص مرجع طلا)`);
                const isReal = bars.length > 0;

                return (
                  <tr
                    key={asset.symbol}
                    className={isReal ? 'hover:bg-slate-50/70' : 'bg-slate-50/40 text-slate-400'}
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900">{asset.symbol}</div>
                      <div className="text-[11px] text-slate-500">{asset.nameFa}</div>
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        dir="ltr"
                        className={`inline-block font-mono text-[11px] px-2 py-0.5 rounded border whitespace-nowrap ${
                          isReal
                            ? 'bg-teal-50 text-teal-800 border-teal-200 font-semibold'
                            : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}
                      >
                        {isReal ? 'REAL' : 'MISSING - EXCLUDED'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      <span className="font-mono">{asset.category}</span>
                      <span className="mx-1 text-slate-300">·</span>
                      <span>{asset.industry}</span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600" dir="ltr">
                      {auditRow?.exactFileName ?? '—'}
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700"
                      dir="ltr"
                    >
                      {bars.length > 0 ? bars.length.toLocaleString('en-US') : '0'}
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono tabular-nums font-semibold text-slate-900"
                      dir="ltr"
                    >
                      {lastBar ? (
                        <div>
                          <div>{Math.round(lastBar.adjFinal).toLocaleString('en-US')} T</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {tomanToRial(lastBar.adjFinal).toLocaleString('en-US')} R
                          </div>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700"
                      dir="ltr"
                    >
                      {snap ? `${(snap.goldCompositePct * 100).toFixed(1)}%` : '—'}
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600"
                      dir="ltr"
                    >
                      {snap ? `${(snap.drawdownFromPeak * 100).toFixed(1)}%` : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-left font-mono tabular-nums font-medium ${
                        snap && snap.iofi >= 0.16
                          ? 'text-teal-700'
                          : snap && snap.iofi <= -0.18
                          ? 'text-rose-700'
                          : 'text-slate-600'
                      }`}
                      dir="ltr"
                    >
                      {snap ? snap.iofi.toFixed(2) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
        </div>

        <div className="xl:col-span-4 xl:sticky xl:top-4 min-w-0">
          <BankerGlossaryWidget
            highlightedTerms={[
              'nav',
              'bubble',
              'sparkline',
              'drawdown',
              'gold_percentile',
              'iofi',
            ]}
          />
        </div>
      </div>
    </div>
  );
}
