import { TsetmcFeedStatus } from './tsetmcService';

export type BackgroundSyncState =
  | 'SYNCING'
  | 'LIVE'
  | 'FALLBACK'
  | 'ERROR'
  | 'PAUSED';

export interface TsetmcBackgroundSyncPrefs {
  enabled: boolean;
  pollIntervalMs: number;
}

export interface TsetmcSyncNotification {
  id: number;
  kind: 'ERROR' | 'RECOVERED';
  titleFa: string;
  messageFa: string;
  timestampIso: string;
}

export const TSETMC_BG_SYNC_STORAGE_KEY = 'banker_online_tsetmc_bg_sync_v1';

export const ALLOWED_POLL_INTERVALS_MS = [
  30_000,
  60_000,
  120_000,
  300_000,
] as const;

export const DEFAULT_TSETMC_BG_SYNC_PREFS: TsetmcBackgroundSyncPrefs = {
  enabled: true,
  pollIntervalMs: 60_000,
};

export const MAX_BACKOFF_INTERVAL_MS = 300_000; // 5 minutes ceiling

/**
 * Sanitize persisted user preferences for the background TSETMC sync service.
 */
export function sanitizeSyncPreferences(raw: unknown): TsetmcBackgroundSyncPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TSETMC_BG_SYNC_PREFS };
  }
  const obj = raw as Partial<TsetmcBackgroundSyncPrefs>;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;
  const rawInterval = Number(obj.pollIntervalMs);
  const pollIntervalMs = ALLOWED_POLL_INTERVALS_MS.includes(
    rawInterval as (typeof ALLOWED_POLL_INTERVALS_MS)[number]
  )
    ? rawInterval
    : DEFAULT_TSETMC_BG_SYNC_PREFS.pollIntervalMs;

  return { enabled, pollIntervalMs };
}

/**
 * Bounded exponential backoff so a temporarily unreachable TSETMC server isn't spammed.
 * Resets immediately to baseIntervalMs when consecutiveFailures === 0.
 */
export function computeBackoffIntervalMs(
  baseIntervalMs: number,
  consecutiveFailures: number
): number {
  const safeBase = Math.max(15_000, Number.isFinite(baseIntervalMs) ? baseIntervalMs : 60_000);
  const fails = Math.max(0, Math.floor(consecutiveFailures));
  if (fails === 0) return safeBase;
  const multiplier = Math.pow(2, Math.min(fails, 3));
  return Math.min(MAX_BACKOFF_INTERVAL_MS, safeBase * multiplier);
}

/**
 * Formats an ISO timestamp into Tehran HH:mm:ss (24-hour).
 */
export function formatTehranTimeHms(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '—';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Tehran',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 19);
  }
}

/**
 * Formats relative elapsed time since last sync in natural Persian.
 */
export function formatRelativeSyncTimeFa(
  isoTimestamp: string | null | undefined,
  nowMs: number = Date.now()
): string {
  if (!isoTimestamp) return 'هنوز همگام‌سازی نشده';
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) return 'نامشخص';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 10) return 'هم‌اکنون';
  if (diffSec < 60) return `${diffSec} ثانیه پیش`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} دقیقه پیش`;
  const diffHour = Math.floor(diffMin / 60);
  return `${diffHour} ساعت پیش`;
}

/**
 * Human-readable Persian label for polling interval options.
 */
export function formatPollIntervalLabelFa(ms: number): string {
  if (ms <= 30_000) return 'هر ۳۰ ثانیه';
  if (ms <= 60_000) return 'هر ۱ دقیقه';
  if (ms <= 120_000) return 'هر ۲ دقیقه';
  return 'هر ۵ دقیقه';
}

/**
 * Derives high-level background sync status from upstream status & user pause state.
 */
export function resolveBackgroundSyncState(params: {
  isPaused: boolean;
  isSyncing: boolean;
  upstreamStatus: TsetmcFeedStatus;
  liveQuoteCount: number;
  hasLocalFallback: boolean;
  hasError: boolean;
}): BackgroundSyncState {
  if (params.isPaused) return 'PAUSED';
  if (params.isSyncing) return 'SYNCING';
  if (
    !params.hasError &&
    params.liveQuoteCount > 0 &&
    (params.upstreamStatus === 'LIVE' || params.upstreamStatus === 'PARTIAL')
  ) {
    return 'LIVE';
  }
  if (params.hasError || params.upstreamStatus === 'UNREACHABLE') {
    return params.hasLocalFallback ? 'FALLBACK' : 'ERROR';
  }
  return params.hasLocalFallback ? 'FALLBACK' : 'ERROR';
}

/**
 * Pure notification transition evaluator:
 * - Emits an ERROR notification on first failure, on a new distinct error message, or on explicit manual refresh failure.
 * - Avoids spamming identical notifications every polling cycle when TSETMC stays down.
 * - Emits a calm RECOVERED notification when live TSETMC connectivity returns after a prior failure.
 */
export function evaluateSyncNotification(params: {
  prevHadError: boolean;
  prevErrorMessage?: string;
  nextHasError: boolean;
  nextErrorMessageFa?: string;
  nextLiveCount: number;
  wasManualRefresh: boolean;
  nowIso: string;
  nextId: number;
}): TsetmcSyncNotification | null {
  const {
    prevHadError,
    prevErrorMessage,
    nextHasError,
    nextErrorMessageFa,
    nextLiveCount,
    wasManualRefresh,
    nowIso,
    nextId,
  } = params;

  if (nextHasError) {
    const cleanMsg =
      nextErrorMessageFa?.trim() ||
      'ارتباط با سرور زنده TSETMC برقرار نشد؛ سیستم به‌صورت خودکار مجدداً تلاش می‌کند.';
    const shouldNotify =
      !prevHadError || wasManualRefresh || cleanMsg !== (prevErrorMessage ?? '');
    if (!shouldNotify) return null;

    return {
      id: nextId,
      kind: 'ERROR',
      titleFa: 'خطا در بروزرسانی خودکار داده‌های TSETMC',
      messageFa: cleanMsg,
      timestampIso: nowIso,
    };
  }

  if (prevHadError && nextLiveCount > 0) {
    return {
      id: nextId,
      kind: 'RECOVERED',
      titleFa: 'اتصال زنده TSETMC دوباره برقرار شد',
      messageFa: `بروزرسانی خودکار با موفقیت انجام شد (${nextLiveCount} نماد زنده دریافت شد).`,
      timestampIso: nowIso,
    };
  }

  return null;
}
