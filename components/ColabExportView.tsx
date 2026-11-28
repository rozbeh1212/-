'use client';

import React, { useMemo, useState } from 'react';
import { generateColabPythonCode } from '@/lib/quant/colabCodeGen';
import { FeatureFlags } from '@/lib/quant/types';
import { Check, Copy, Download } from 'lucide-react';

interface ColabExportViewProps {
  flags: FeatureFlags;
}

export default function ColabExportView({ flags }: ColabExportViewProps) {
  const [copied, setCopied] = useState(false);

  const code = useMemo(() => generateColabPythonCode(flags), [flags]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'banker_online_v27.py';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            خروجی کد ماژولار پایتون برای Google Colab
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            همگام با تیک‌های فعال داشبورد — شامل CONFIG، RegistryV10، Split & DPS Sanitizer و داشبورد ipywidgets
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-teal-700" />
                کپی شد
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                کپی کد پایتون
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="px-4 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            دانلود banker_online_v27.py
          </button>
        </div>
      </div>

      <pre
        dir="ltr"
        className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto max-h-[640px]"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}
