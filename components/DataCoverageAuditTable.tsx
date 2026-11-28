'use client';

import React from 'react';
import { DataCoverageAuditRow } from '@/lib/quant/types';
import { ShieldAlert, ShieldCheck } from 'lucide-react';

interface DataCoverageAuditTableProps {
  rows: DataCoverageAuditRow[];
  goldBenchmarkSymbol?: string | null;
  overlapStartJDate?: string;
  overlapEndJDate?: string;
  blockReason?: string;
}

export default function DataCoverageAuditTable({
  rows,
  goldBenchmarkSymbol,
  overlapStartJDate,
  overlapEndJDate,
  blockReason,
}: DataCoverageAuditTableProps) {
  const realCount = rows.filter((r) => r.status === 'REAL').length;
  const missingCount = rows.length - realCount;

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          {blockReason ? (
            <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          ) : (
            <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          )}
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              جدول ممیزی ورودی‌های واقعی (Data Coverage Audit)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              حالت <span className="font-mono">ONLY_REAL_UPLOADED_DATA = True</span> · دیتای مصنوعی مسدود است ·{' '}
              <span className="font-mono tabular-nums">{realCount}</span> سری واقعی /{' '}
              <span className="font-mono tabular-nums">{missingCount}</span> سری حذفی
              {goldBenchmarkSymbol && overlapStartJDate && overlapStartJDate !== '—' ? (
                <>
                  {' '}
                  · شاخص طلا: <strong className="text-slate-800">{goldBenchmarkSymbol}</strong> (همپوشانی:{' '}
                  <span dir="ltr" className="inline-block font-mono tabular-nums">
                    {overlapStartJDate} .. {overlapEndJDate}
                  </span>
                  )
                </>
              ) : null}
            </p>
          </div>
        </div>
      </div>

      {blockReason && (
        <div
          role="alert"
          className="px-5 py-3.5 bg-rose-50 border-b border-rose-200 text-xs sm:text-sm text-rose-900 font-medium"
        >
          ⛔ {blockReason}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="py-2.5 px-4 font-medium">نام نماد / سری</th>
              <th className="py-2.5 px-4 font-medium">وضعیت داده (واقعی / مفقود)</th>
              <th className="py-2.5 px-4 font-medium">نام فایل دقیقِ خوانده‌شده</th>
              <th className="py-2.5 px-4 font-medium text-left">تعداد سطر واقعی</th>
              <th className="py-2.5 px-4 font-medium text-left">تاریخ شروع</th>
              <th className="py-2.5 px-4 font-medium text-left">تاریخ پایان</th>
              <th className="py-2.5 px-4 font-medium text-left whitespace-nowrap">پرش‌های تعدیل‌نشده</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => {
              const isReal = row.status === 'REAL';
              return (
                <tr
                  key={`${row.kind}-${row.symbolOrSeries}`}
                  className={isReal ? 'bg-teal-50/20 hover:bg-teal-50/40' : 'hover:bg-slate-50/60'}
                >
                  <td className="py-2 px-4 font-semibold text-slate-900">
                    {row.symbolOrSeries}
                  </td>
                  <td className="py-2 px-4 whitespace-nowrap">
                    <span
                      dir="ltr"
                      className={`inline-block font-mono font-semibold whitespace-nowrap ${
                        isReal ? 'text-teal-700' : 'text-slate-400'
                      }`}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="py-2 px-4 font-mono text-slate-700" dir="ltr">
                    {row.ownFileName
                      ? `${row.exactFileName} + ${row.ownFileName}`
                      : row.exactFileName}
                  </td>
                  <td
                    dir="ltr"
                    className="py-2 px-4 text-left font-mono tabular-nums font-medium text-slate-800"
                  >
                    {row.rowCount.toLocaleString('en-US')}
                  </td>
                  <td
                    dir="ltr"
                    className="py-2 px-4 text-left font-mono tabular-nums text-slate-600 whitespace-nowrap"
                  >
                    {isReal ? `${row.startJDate} (${row.startDate})` : '—'}
                  </td>
                  <td
                    dir="ltr"
                    className="py-2 px-4 text-left font-mono tabular-nums text-slate-600 whitespace-nowrap"
                  >
                    {isReal ? `${row.endJDate} (${row.endDate})` : '—'}
                  </td>
                  <td
                    dir="ltr"
                    className={`py-2 px-4 text-left font-mono tabular-nums ${
                      row.unadjustedJumps > 0 ? 'text-rose-700 font-semibold' : 'text-slate-600'
                    }`}
                  >
                    {row.unadjustedJumps}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
