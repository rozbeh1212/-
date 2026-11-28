'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

const CHUNK_RELOAD_STORAGE_KEY = 'banker_chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

function isChunkLoadError(error: Error & { digest?: string }): boolean {
  const msg = `${error?.name ?? ''} ${error?.message ?? ''}`.toLowerCase();
  return (
    msg.includes('chunkloaderror') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk') ||
    msg.includes('failed to fetch dynamically imported module')
  );
}

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const chunkError = isChunkLoadError(error);

  useEffect(() => {
    if (!chunkError || typeof window === 'undefined') return;
    try {
      const raw = window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
      const lastAt = raw ? Number(raw) : 0;
      const now = Date.now();
      if (!Number.isFinite(lastAt) || now - lastAt > CHUNK_RELOAD_COOLDOWN_MS) {
        window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
        window.location.reload();
      }
    } catch {
      // Ignore storage failures and leave manual reload button available
    }
  }, [chunkError]);

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6"
    >
      <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-bold text-slate-900">
              {chunkError
                ? 'نیاز به بارگذاری مجدد فایل‌های برنامه'
                : 'خطای غیرمنتظره در نمایش کاکپیت'}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {chunkError
                ? 'نسخه جدید یا کش موقت مرورگر با فایل فعلی هماهنگ نبود. با زدن دکمه زیر آخرین نسخه تمیز صفحه بارگذاری می‌شود و اطلاعات ذخیره‌شده سبد شما دست‌نخورده باقی می‌ماند.'
                : 'در رندر این بخش خطایی رخ داد. می‌توانید دوباره تلاش کنید یا صفحه را به‌طور کامل تازه‌سازی کنید.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            بارگذاری مجدد صفحه
          </button>
          {!chunkError && (
            <button
              type="button"
              onClick={() => reset()}
              className="px-4 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors"
            >
              تلاش مجدد بدون رفرش
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
