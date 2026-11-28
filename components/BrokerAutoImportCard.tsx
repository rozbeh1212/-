'use client';

import React, { useMemo, useRef, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  analyzeBrokerImport,
  applyBrokerImportToVault,
  BrokerPriceUnitOverride,
  generateSampleBrokerTradesCsv,
  parseBrokerPastedText,
  parseBrokerWorkbookBuffer,
  RawSheetMatrix,
} from '@/lib/quant/brokerImportEngine';
import { formatScaledCapital } from '@/lib/quant/persianFormat';
import { VaultState } from '@/lib/quant/types';
import ConceptHint from '@/components/ConceptHint';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';

interface BrokerAutoImportCardProps {
  ctx: PrecomputedMarket;
  vault: VaultState;
  practiceMode?: boolean;
  safeSkimEnabled: boolean;
  todayIsoDate: string;
  todayJDate: string;
  onUpdateVault: (next: VaultState) => void;
  onNotifyAction?: (msgFa: string) => void;
}

export default function BrokerAutoImportCard({
  ctx,
  vault,
  practiceMode = false,
  safeSkimEnabled,
  todayIsoDate,
  todayJDate,
  onUpdateVault,
  onNotifyAction,
}: BrokerAutoImportCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [isDragging, setIsDragging] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [rawMatrix, setRawMatrix] = useState<RawSheetMatrix | null>(null);
  const [unitOverride, setUnitOverride] = useState<BrokerPriceUnitOverride>('AUTO');
  const [consolidateFills, setConsolidateFills] = useState<boolean>(true);
  const [applyFeedback, setApplyFeedback] = useState<{
    type: 'ok' | 'warn' | 'err';
    summaryFa: string;
    failedRows?: { rowLabelFa: string; errorFa: string }[];
  } | null>(null);

  const preview = useMemo(() => {
    if (!rawMatrix) return null;
    return analyzeBrokerImport(rawMatrix, {
      vault,
      ctx,
      priceUnitOverride: unitOverride,
      consolidateSameDayFills: consolidateFills,
    });
  }, [rawMatrix, vault, ctx, unitOverride, consolidateFills]);

  const handleReadFile = async (file: File) => {
    setApplyFeedback(null);
    try {
      const buffer = await file.arrayBuffer();
      const matrix = parseBrokerWorkbookBuffer(buffer, file.name);
      setRawMatrix(matrix);
      setUnitOverride('AUTO');
    } catch {
      setApplyFeedback({
        type: 'err',
        summaryFa: 'خواندن فایل با خطا مواجه شد. لطفاً فایل .xlsx، .xls یا .csv استاندارد کارگزاری را انتخاب کنید.',
      });
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleReadFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleReadFile(file);
    }
  };

  const handleAnalyzePaste = () => {
    setApplyFeedback(null);
    if (!pasteText.trim()) {
      setApplyFeedback({
        type: 'err',
        summaryFa: 'لطفاً ابتدا جدول معاملات یا گردش حساب را از سامانه کارگزاری کپی و در کادر بالا جای‌گذاری (Paste) کنید.',
      });
      return;
    }
    const matrix = parseBrokerPastedText(pasteText, 'کپی مستقیم از سامانه کارگزاری');
    setRawMatrix(matrix);
    setUnitOverride('AUTO');
  };

  const handleLoadSample = () => {
    setApplyFeedback(null);
    const csv = generateSampleBrokerTradesCsv(practiceMode);
    const matrix = parseBrokerPastedText(
      csv,
      practiceMode ? 'sample_mofid_practice.csv' : 'sample_mofid_trades.csv'
    );
    setRawMatrix(matrix);
    setUnitOverride('AUTO');
  };

  const handleDownloadSampleCsv = () => {
    const csv = `\ufeff${generateSampleBrokerTradesCsv(practiceMode)}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_iran_broker_trades.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyImport = () => {
    if (!preview) return;
    const res = applyBrokerImportToVault(vault, ctx, preview, {
      safeSkimEnabled,
      todayIsoDate,
      todayJDate,
      brokerTag: vault.defaultBrokerTag,
    });
    onUpdateVault(res.vault);
    onNotifyAction?.(res.summaryFa);
    setApplyFeedback({
      type:
        res.failedRows.length > 0 && res.addedCount === 0
          ? 'err'
          : res.failedRows.length > 0
          ? 'warn'
          : 'ok',
      summaryFa: res.summaryFa,
      failedRows: res.failedRows,
    });
  };

  const lastMeta = vault.lastBrokerImportMeta;

  return (
    <section
      aria-label="همگام‌سازی خودکار با فایل خروجی کارگزاری"
      data-testid="broker-auto-import-card"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                آپلود و همگام‌سازی خودکار فایل کارگزاری (ضد تکرار)
              </h3>
              <ConceptHint
                titleFa="همگام‌سازی تدریجی و ضد تکرار (مفید، آگاه، تدبیر، اکسیر)"
                plainFa="فرقی ندارد کارگزاری شما خروجی ۱ هفته، ۱ ماه یا ۳ ماه اخیر را بدهد! هر بار فایل اکسل یا CSV کارگزاری را اینجا بیندازید (یا جدول را مستقیم کپی-پیست کنید)، سیستم با اثرانگشت یکتا فقط ردیف‌های جدید را اضافه می‌کند و ردیف‌های قبلی را خودکار رد می‌کند."
                iranContextFa="از خروجی تاریخچه معاملات (خرید و فروش)، گردش حساب (واریز، برداشت و سود مجمع) و پورتفوی لحظه‌ای پشتیبانی می‌کند و ریال کارگزاری را خودکار به تومان تبدیل می‌نماید."
                connectedToFa="تمام معاملات جدید مستقیم در «پوزیشن‌های باز»، «صف تسویه T+1/T+2»، «ریسک زنده» و «دفترکل دوطرفه ایران» به‌روزرسانی می‌شوند و قابلیت بازگشت (Undo) دارند."
              />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              خروجی اکسل (<span className="font-mono">.xlsx / .xls</span>) یا{' '}
              <span className="font-mono">.csv</span> کارگزاری را بکشید و رها کنید — تشخیص خودکار نوع گزارش (معاملات، گردش حساب یا پورتفو)، تبدیل ریال به تومان و حذف تکراری‌ها بدون دخالت دستی انجام می‌شود.
            </p>
          </div>
        </div>

        {lastMeta && (
          <div
            data-testid="broker-last-sync-badge"
            className="px-3 py-2 rounded-lg bg-teal-50/70 border border-teal-200 text-xs text-teal-950 space-y-0.5"
          >
            <div className="flex items-center gap-1.5 font-semibold text-teal-900">
              <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span>آخرین همگام‌سازی: {lastMeta.importedAtJDate}</span>
            </div>
            <div className="text-[11px] text-teal-800">
              {lastMeta.coveredFromJDate && lastMeta.coveredToJDate ? (
                <>
                  بازه پوشش‌داده‌شده:{' '}
                  <span className="font-mono" dir="ltr">
                    {lastMeta.coveredFromJDate} → {lastMeta.coveredToJDate}
                  </span>
                  {' · '}
                </>
              ) : null}
              <span>
                +{lastMeta.addedCount} جدید
                {lastMeta.skippedDuplicateCount > 0
                  ? ` / ${lastMeta.skippedDuplicateCount} تکراری ردشده`
                  : ''}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Mode Switcher + Quick Sample Tools */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200">
          <button
            type="button"
            onClick={() => setInputMode('file')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              inputMode === 'file'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-teal-700" />
            آپلود فایل کارگزاری
          </button>
          <button
            type="button"
            onClick={() => setInputMode('paste')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              inputMode === 'paste'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-teal-700" />
            کپی-پیست مستقیم جدول
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="broker-import-sample-btn"
            onClick={handleLoadSample}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 rounded-lg transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-teal-700" />
            امتحان با فایل نمونه کارگزاری
          </button>
          <button
            type="button"
            onClick={handleDownloadSampleCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            دانلود الگوی CSV
          </button>
        </div>
      </div>

      {/* Input Zone: File Upload OR Direct Clipboard Paste */}
      {inputMode === 'file' ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`cursor-pointer rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
            isDragging
              ? 'border-teal-600 bg-teal-50/70'
              : 'border-slate-300 bg-slate-50/60 hover:border-teal-500 hover:bg-teal-50/30'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.tsv,.txt"
            onChange={handleFileChange}
            className="hidden"
          />
          <div className="flex flex-col items-center gap-1.5">
            <Upload className="w-6 h-6 text-teal-700" />
            <div className="text-sm font-semibold text-slate-800">
              فایل خروجی کارگزاری را اینجا رها کنید یا برای انتخاب کلیک نمایید
            </div>
            <div className="text-[11px] text-slate-500">
              پشتیبانی کامل از اکسل <span className="font-mono">.xlsx / .xls</span> (ایزی‌تریدر، آساتریدر، تدبیر، اکسیر) و فایل <span className="font-mono">.csv</span> فارسی · پردازش ۱۰۰٪ محلی داخل مرورگر شما
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={4}
            placeholder="جدول تاریخچه معاملات، گردش حساب یا پورتفوی خود را مستقیم از صفحه کارگزاری انتخاب (Select) و اینجا Paste کنید (همراه با ردیف عنوان ستون‌ها)..."
            className="w-full px-3 py-2.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50/60 focus:bg-white focus:outline-none focus:border-teal-600"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              جداکننده Tab، کاما، نقطه‌ویرگول و جدول HTML به‌صورت خودکار شناسایی می‌شود.
            </span>
            <button
              type="button"
              onClick={handleAnalyzePaste}
              className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors"
            >
              تحلیل و پیش‌نمایش
            </button>
          </div>
        </div>
      )}

      {/* Post-Apply Feedback */}
      {applyFeedback && (
        <div
          role="alert"
          data-testid="broker-import-feedback"
          className={`p-3.5 rounded-xl border text-xs space-y-2 ${
            applyFeedback.type === 'ok'
              ? 'bg-teal-50 border-teal-200 text-teal-950'
              : applyFeedback.type === 'warn'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-rose-50 border-rose-200 text-rose-950'
          }`}
        >
          <div className="font-semibold flex items-center gap-2">
            {applyFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            )}
            <span>{applyFeedback.summaryFa}</span>
          </div>
          {applyFeedback.failedRows && applyFeedback.failedRows.length > 0 && (
            <ul className="list-disc pr-5 space-y-1 text-[11px]">
              {applyFeedback.failedRows.map((fr, idx) => (
                <li key={idx}>
                  <span className="font-semibold">{fr.rowLabelFa}:</span> {fr.errorFa}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Structured Preview Panel */}
      {preview && (
        <div
          data-testid="broker-import-preview"
          className="border border-slate-200 rounded-xl bg-slate-50/70 p-4 space-y-3.5"
        >
          {/* Preview Header & Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-900">
                  پیش‌نمایش فایل: {preview.fileName}
                </span>
                <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-teal-100 text-teal-900 border border-teal-200">
                  {preview.reportTypeLabelFa}
                </span>
                {preview.coveredFromJDate && preview.coveredToJDate && (
                  <span className="text-[11px] text-slate-600 font-mono" dir="ltr">
                    ({preview.coveredFromJDate} → {preview.coveredToJDate})
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                <span>
                  جدید آماده ثبت:{' '}
                  <strong
                    data-testid="broker-preview-new-count"
                    className="font-mono text-teal-800"
                  >
                    {preview.newCount}
                  </strong>
                </span>
                <span>
                  تکراری (رد می‌شود):{' '}
                  <strong
                    data-testid="broker-preview-dup-count"
                    className="font-mono text-slate-700"
                  >
                    {preview.duplicateCount}
                  </strong>
                </span>
                {preview.ignoredCount > 0 && (
                  <span>
                    ردیف تسویه نادیده‌گرفته‌شده:{' '}
                    <strong className="font-mono text-slate-600">{preview.ignoredCount}</strong>
                  </span>
                )}
                {preview.invalidCount > 0 && (
                  <span>
                    نامعتبر:{' '}
                    <strong className="font-mono text-rose-700">{preview.invalidCount}</strong>
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setUnitOverride('RIAL')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    preview.appliedUnit === 'RIAL'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ریال ← تومان
                </button>
                <button
                  type="button"
                  onClick={() => setUnitOverride('TOMAN')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    preview.appliedUnit === 'TOMAN'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  تومان
                </button>
              </div>

              {preview.reportType === 'TRADES' && (
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={consolidateFills}
                    onChange={(e) => setConsolidateFills(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  تجمیع پله‌های هم‌روز (VWAP)
                </label>
              )}

              <button
                type="button"
                onClick={() => {
                  setRawMatrix(null);
                  setApplyFeedback(null);
                }}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
                aria-label="بستن پیش‌نمایش"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Diagnostic Notes */}
          {preview.warningsFa.length > 0 && (
            <div className="space-y-1">
              {preview.warningsFa.map((w, idx) => (
                <div
                  key={idx}
                  className="text-[11px] text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2"
                >
                  {w}
                </div>
              ))}
            </div>
          )}

          {/* Preview Table */}
          {preview.rows.length > 0 && (
            <div className="max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                  {preview.reportType === 'TRADES' ? (
                    <tr>
                      <th className="py-2 px-3 font-semibold">وضعیت</th>
                      <th className="py-2 px-3 font-semibold">تاریخ</th>
                      <th className="py-2 px-3 font-semibold">نماد</th>
                      <th className="py-2 px-3 font-semibold">جهت</th>
                      <th className="py-2 px-3 font-semibold">تعداد</th>
                      <th className="py-2 px-3 font-semibold">قیمت (تومان)</th>
                      <th className="py-2 px-3 font-semibold">ارزش (تومان)</th>
                      <th className="py-2 px-3 font-semibold">توضیح</th>
                    </tr>
                  ) : preview.reportType === 'CASH_LEDGER' ? (
                    <tr>
                      <th className="py-2 px-3 font-semibold">وضعیت</th>
                      <th className="py-2 px-3 font-semibold">تاریخ</th>
                      <th className="py-2 px-3 font-semibold">نوع گردش</th>
                      <th className="py-2 px-3 font-semibold">مبلغ (تومان)</th>
                      <th className="py-2 px-3 font-semibold">شرح کارگزاری</th>
                    </tr>
                  ) : (
                    <tr>
                      <th className="py-2 px-3 font-semibold">وضعیت</th>
                      <th className="py-2 px-3 font-semibold">نماد</th>
                      <th className="py-2 px-3 font-semibold">دفتر حساب فعلی</th>
                      <th className="py-2 px-3 font-semibold">فایل کارگزاری</th>
                      <th className="py-2 px-3 font-semibold">اختلاف</th>
                      <th className="py-2 px-3 font-semibold">توضیح</th>
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.rows.slice(0, 60).map((row, idx) => {
                    const statusBadge =
                      row.status === 'NEW' ? (
                        <span className="inline-block px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 font-semibold text-[11px]">
                          جدید
                        </span>
                      ) : row.status === 'DUPLICATE' ? (
                        <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 font-medium text-[11px]">
                          تکراری (رد)
                        </span>
                      ) : row.status === 'IGNORED' ? (
                        <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-500 font-medium text-[11px]">
                          نادیده
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-[11px]">
                          نامعتبر
                        </span>
                      );

                    if (row.kind === 'TRADE') {
                      return (
                        <tr
                          key={`${row.fingerprint}-${idx}`}
                          className={row.status === 'DUPLICATE' ? 'opacity-65 bg-slate-50/40' : ''}
                        >
                          <td className="py-2 px-3 whitespace-nowrap">{statusBadge}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600" dir="ltr">
                            {row.jDate}
                          </td>
                          <td className="py-2 px-3 font-bold text-slate-900">{row.symbol}</td>
                          <td className="py-2 px-3 font-semibold">
                            <span
                              className={row.side === 'BUY' ? 'text-teal-700' : 'text-rose-700'}
                            >
                              {row.side === 'BUY' ? 'خرید' : 'فروش'}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums" dir="ltr">
                            {row.shares.toLocaleString('en-US')}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums" dir="ltr">
                            {Math.round(row.priceToman).toLocaleString('en-US')}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-medium" dir="ltr">
                            {formatScaledCapital(row.grossToman)}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-600">
                            {row.statusReasonFa}
                          </td>
                        </tr>
                      );
                    }

                    if (row.kind === 'CASH') {
                      return (
                        <tr
                          key={`${row.fingerprint}-${idx}`}
                          className={row.status !== 'NEW' ? 'opacity-65 bg-slate-50/40' : ''}
                        >
                          <td className="py-2 px-3 whitespace-nowrap">{statusBadge}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600" dir="ltr">
                            {row.jDate}
                          </td>
                          <td className="py-2 px-3 font-semibold">
                            <span
                              className={
                                row.cashKind === 'WITHDRAWAL' ? 'text-rose-700' : 'text-teal-700'
                              }
                            >
                              {row.cashKind === 'DEPOSIT'
                                ? 'واریز وجه'
                                : row.cashKind === 'DPS_DIVIDEND'
                                ? 'سود نقدی مجمع'
                                : 'برداشت وجه'}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-medium" dir="ltr">
                            {formatScaledCapital(row.amountToman)}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-600">
                            {row.descriptionFa}
                          </td>
                        </tr>
                      );
                    }

                    return (
                      <tr
                        key={`${row.fingerprint}-${idx}`}
                        className={row.status !== 'NEW' ? 'opacity-65 bg-slate-50/40' : ''}
                      >
                        <td className="py-2 px-3 whitespace-nowrap">{statusBadge}</td>
                        <td className="py-2 px-3 font-bold text-slate-900">{row.symbol}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums" dir="ltr">
                          {row.ledgerShares.toLocaleString('en-US')}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold" dir="ltr">
                          {row.brokerShares.toLocaleString('en-US')}
                        </td>
                        <td
                          className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                            row.diffShares > 0
                              ? 'text-teal-700'
                              : row.diffShares < 0
                              ? 'text-rose-700'
                              : 'text-slate-500'
                          }`}
                          dir="ltr"
                        >
                          {row.diffShares > 0 ? `+${row.diffShares}` : row.diffShares}
                        </td>
                        <td className="py-2 px-3 text-[11px] text-slate-600">
                          {row.statusReasonFa}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Commit Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-[11px] text-slate-600">
              پس از اعمال، تمام بخش‌های برنامه (پوزیشن‌ها، تسویه T+1/T+2، شارپ زنده و دفترکل) هم‌زمان آپدیت می‌شوند و با دکمه Undo قابل بازگشت هستند.
            </span>
            <button
              type="button"
              data-testid="broker-import-apply-btn"
              disabled={preview.reportType === 'UNKNOWN' || preview.newCount === 0}
              onClick={handleApplyImport}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 disabled:text-slate-600 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {preview.newCount > 0
                ? `اعمال و آپدیت خودکار سبد (${preview.newCount} ردیف جدید)`
                : 'همه ردیف‌ها قبلاً ثبت شده‌اند (به‌روز است)'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
