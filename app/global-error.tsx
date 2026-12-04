'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

const GLOBAL_CHUNK_RELOAD_KEY = 'banker_global_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15_000;

function isChunkError(error: Error & { digest?: string }): boolean {
  const msg = `${error?.name ?? ''} ${error?.message ?? ''}`.toLowerCase();
  return (
    msg.includes('chunkloaderror') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk') ||
    msg.includes('failed to fetch dynamically imported module')
  );
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const chunkError = isChunkError(error);

  useEffect(() => {
    if (!chunkError || typeof window === 'undefined') return;
    try {
      const last = Number(window.sessionStorage.getItem(GLOBAL_CHUNK_RELOAD_KEY) ?? 0);
      const now = Date.now();
      if (!Number.isFinite(last) || now - last > RELOAD_COOLDOWN_MS) {
        window.sessionStorage.setItem(GLOBAL_CHUNK_RELOAD_KEY, String(now));
        window.location.reload();
      }
    } catch {
      // Fall back to manual button below
    }
  }, [chunkError]);

  return (
    <html lang="fa" dir="rtl">
      <body className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-base font-bold text-slate-900">
                {chunkError
                  ? 'بروزرسانی فایل‌های برنامه لازم است'
                  : 'خطای غیرمنتظره در بارگذاری برنامه'}
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                {chunkError
                  ? 'کش موقت مرورگر با نسخه جدید سرور همگام نبود. با بارگذاری مجدد، آخرین نسخه بدون خطا اجرا می‌شود.'
                  : 'در اجرای برنامه خطایی رخ داد. می‌توانید دوباره تلاش کنید یا صفحه را تازه‌سازی کنید.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              بارگذاری مجدد صفحه
            </button>
            {!chunkError && (
              <button
                type="button"
                onClick={() => reset()}
                className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer"
              >
                تلاش مجدد
              </button>
            )}
          </div>
        </div>
      </body>
    </html>
  );
}
