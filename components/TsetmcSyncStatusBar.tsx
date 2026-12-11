'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ALLOWED_POLL_INTERVALS_MS,
  BackgroundSyncState,
  formatPollIntervalLabelFa,
  formatRelativeSyncTimeFa,
  formatTehranTimeHms,
  TsetmcSyncNotification,
} from '@/lib/quant/tsetmcBackgroundSync';
import {
  AlertTriangle,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';

import type { TsetmcGroundingSource } from '@/lib/quant/tsetmcService';

interface TsetmcSyncStatusBarProps {
  syncState: BackgroundSyncState;
  lastSuccessfulSyncIso: string | null;
  lastAttemptIso: string | null;
  liveQuoteCount: number;
  pollIntervalMs: number;
  isPaused: boolean;
  isRefreshing: boolean;
  sourceLabelFa?: string;
  groundingSources?: TsetmcGroundingSource[];
  errorMessageFa?: string;
  onRefreshNow: () => void;
  onChangePollInterval: (nextMs: number) => void;
  onTogglePause: () => void;
}

export function TsetmcSyncStatusBar({
  syncState,
  lastSuccessfulSyncIso,
  lastAttemptIso,
  liveQuoteCount,
  pollIntervalMs,
  isPaused,
  isRefreshing,
  sourceLabelFa,
  groundingSources,
  errorMessageFa,
  onRefreshNow,
  onChangePollInterval,
  onTogglePause,
}: TsetmcSyncStatusBarProps) {
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) setNowMs(Date.now());
    });
    const id = window.setInterval(() => {
      if (active) setNowMs(Date.now());
    }, 5_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const displayIso = lastSuccessfulSyncIso ?? lastAttemptIso;
  const tehranTime = formatTehranTimeHms(displayIso);
  const relativeFa =
    nowMs !== null && displayIso
      ? formatRelativeSyncTimeFa(displayIso, nowMs)
      : displayIso
      ? 'بروزرسانی ثبت شده'
      : 'در انتظار اولین بررسی';

  const statusConfig = (() => {
    switch (syncState) {
      case 'LIVE':
        return {
          dotClass: 'bg-teal-600',
          textClass: 'text-teal-800',
          labelFa:
            sourceLabelFa && sourceLabelFa.trim()
              ? sourceLabelFa
              : `تابلوی زنده متصل (${liveQuoteCount} نماد زنده)`,
        };
      case 'SYNCING':
        return {
          dotClass: 'bg-sky-600',
          textClass: 'text-sky-800',
          labelFa: 'در حال بروزرسانی خودکار از TSETMC...',
        };
      case 'PAUSED':
        return {
          dotClass: 'bg-slate-400',
          textClass: 'text-slate-600',
          labelFa: 'بروزرسانی خودکار TSETMC متوقف است',
        };
      case 'FALLBACK':
        return {
          dotClass: 'bg-amber-600',
          textClass: 'text-amber-800',
          labelFa: 'عدم دسترسی به TSETMC (نمایش از فایل واقعی)',
        };
      case 'ERROR':
      default:
        return {
          dotClass: 'bg-rose-600',
          textClass: 'text-rose-800',
          labelFa: 'خطا در اتصال پس‌زمینه به TSETMC',
        };
    }
  })();

  return (
    <section
      aria-label="وضعیت سرویس پس‌زمینه بروزرسانی خودکار TSETMC"
      data-testid="tsetmc-bg-sync-bar"
      className="bg-white border border-slate-200/90 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
    >
      {/* Left/Start: Honest Live Telemetry (unboxed metadata with typographic separators) */}
      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
        <span className="inline-flex items-center gap-2 font-semibold whitespace-nowrap">
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${statusConfig.dotClass}`}
          />
          <span data-testid="tsetmc-sync-status-label" className={statusConfig.textClass}>
            {statusConfig.labelFa}
          </span>
        </span>

        <span className="text-slate-300" aria-hidden="true">
          ·
        </span>

        <span className="text-slate-600 whitespace-nowrap">
          آخرین بروزرسانی:{' '}
          <strong
            data-testid="tsetmc-last-sync-time"
            className="font-mono tabular-nums text-slate-900"
            dir="ltr"
          >
            {tehranTime}
          </strong>{' '}
          <span className="text-slate-500">({relativeFa})</span>
        </span>

        {groundingSources && groundingSources.length > 0 && (
          <>
            <span className="text-slate-300 hidden lg:inline" aria-hidden="true">
              ·
            </span>
            <span className="hidden lg:inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <span>منبع وب:</span>
              {groundingSources.slice(0, 2).map((src) => (
                <a
                  key={src.url}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-teal-700 hover:underline truncate max-w-[140px]"
                >
                  {src.title}
                </a>
              ))}
            </span>
          </>
        )}

        {(syncState === 'ERROR' || syncState === 'FALLBACK') && errorMessageFa && (
          <>
            <span className="text-slate-300 hidden md:inline" aria-hidden="true">
              ·
            </span>
            <span
              title={errorMessageFa}
              className="hidden md:inline-flex items-center gap-1 text-rose-700 truncate max-w-[320px]"
            >
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{errorMessageFa}</span>
            </span>
          </>
        )}
      </div>

      {/* Right/End: Functional Background Service Controls */}
      <div className="flex items-center gap-2 shrink-0">
        <label htmlFor="tsetmc-poll-interval" className="sr-only">
          بازه زمانی بروزرسانی خودکار TSETMC
        </label>
        <select
          id="tsetmc-poll-interval"
          data-testid="tsetmc-interval-select"
          value={pollIntervalMs}
          disabled={isPaused}
          onChange={(e) => onChangePollInterval(Number(e.target.value))}
          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 disabled:opacity-50"
        >
          {ALLOWED_POLL_INTERVALS_MS.map((ms) => (
            <option key={ms} value={ms}>
              {formatPollIntervalLabelFa(ms)}
            </option>
          ))}
        </select>

        <button
          type="button"
          data-testid="tsetmc-pause-toggle-btn"
          onClick={onTogglePause}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {isPaused ? (
            <>
              <Play className="w-3.5 h-3.5 text-teal-700" />
              <span>فعال‌سازی</span>
            </>
          ) : (
            <>
              <Pause className="w-3.5 h-3.5 text-slate-500" />
              <span>توقف</span>
            </>
          )}
        </button>

        <button
          type="button"
          data-testid="tsetmc-refresh-now-btn"
          onClick={onRefreshNow}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>{isRefreshing ? 'در حال دریافت...' : 'بروزرسانی الان'}</span>
        </button>
      </div>
    </section>
  );
}

interface TsetmcSyncNotificationToastProps {
  notification: TsetmcSyncNotification | null;
  isRefreshing: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}

export function TsetmcSyncNotificationToast({
  notification,
  isRefreshing,
  onRetry,
  onDismiss,
}: TsetmcSyncNotificationToastProps) {
  // Auto-dismiss RECOVERED notices after 6 seconds; keep ERROR notices visible until user acts or dismisses
  useEffect(() => {
    if (!notification || notification.kind !== 'RECOVERED') return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, 6_000);
    return () => window.clearTimeout(timer);
  }, [notification, onDismiss]);

  return (
    <AnimatePresence>
      {notification && (
        <motion.div
          key={notification.id}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          role={notification.kind === 'ERROR' ? 'alert' : 'status'}
          aria-live={notification.kind === 'ERROR' ? 'assertive' : 'polite'}
          data-testid="tsetmc-sync-notification"
          className={`fixed bottom-5 right-5 z-50 w-[min(420px,calc(100vw-2.5rem))] rounded-xl border shadow-lg p-4 space-y-2.5 no-print ${
            notification.kind === 'ERROR'
              ? 'bg-white border-rose-300 text-slate-900'
              : 'bg-white border-teal-300 text-slate-900'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              {notification.kind === 'ERROR' ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-bold text-slate-900">
                  {notification.titleFa}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {notification.messageFa}
                </p>
                <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                  {formatTehranTimeHms(notification.timestampIso)}
                </div>
              </div>
            </div>

            <button
              type="button"
              data-testid="tsetmc-notification-dismiss-btn"
              aria-label="بستن اعلان"
              onClick={onDismiss}
              className="p-1 text-slate-400 hover:text-slate-800 rounded-md shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {notification.kind === 'ERROR' && (
            <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={onDismiss}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg transition-colors"
              >
                متوجه شدم
              </button>
              <button
                type="button"
                data-testid="tsetmc-notification-retry-btn"
                disabled={isRefreshing}
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-lg transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>تلاش مجدد</span>
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
