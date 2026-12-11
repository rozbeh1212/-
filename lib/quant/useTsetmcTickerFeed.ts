'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrecomputedMarket } from './backtestEngine';
import {
  BackgroundSyncState,
  computeBackoffIntervalMs,
  DEFAULT_TSETMC_BG_SYNC_PREFS,
  evaluateSyncNotification,
  resolveBackgroundSyncState,
  sanitizeSyncPreferences,
  TSETMC_BG_SYNC_STORAGE_KEY,
  TsetmcSyncNotification,
} from './tsetmcBackgroundSync';
import {
  buildLocalFallbackTickerQuotes,
  DEFAULT_TSETMC_WATCHLIST,
  isLiveOrFreshQuote,
  TsetmcFeedStatus,
  TsetmcGroundingSource,
  TsetmcTickerFeedResponse,
  TsetmcTickerQuote,
} from './tsetmcService';

const LAST_LIVE_QUOTES_STORAGE_KEY = 'banker_tsetmc_last_live_quotes_v2';

export interface UseTsetmcTickerFeedOptions {
  marketCtx?: PrecomputedMarket;
  watchlist?: readonly string[];
  pollIntervalMs?: number;
  enabled?: boolean;
}

export interface UseTsetmcTickerFeedResult {
  quotes: TsetmcTickerQuote[];
  upstreamStatus: TsetmcFeedStatus;
  sourceLabelFa: string;
  errorMessageFa?: string;
  isLoading: boolean;
  isRefreshing: boolean;
  lastUpdatedIso: string | null;
  lastSuccessfulSyncIso: string | null;
  lastAttemptIso: string | null;
  nextSyncAtMs: number | null;
  usingLocalFallback: boolean;
  liveQuoteCount: number;
  syncState: BackgroundSyncState;
  pollIntervalMs: number;
  isPaused: boolean;
  consecutiveFailures: number;
  notification: TsetmcSyncNotification | null;
  groundingSources?: TsetmcGroundingSource[];
  fallbackTier?: TsetmcTickerFeedResponse['fallbackTier'];
  refreshNow: () => void;
  setPollIntervalMs: (nextMs: number) => void;
  togglePause: () => void;
  dismissNotification: () => void;
}

export function useTsetmcTickerFeed({
  marketCtx,
  watchlist = DEFAULT_TSETMC_WATCHLIST,
  pollIntervalMs: initialPollMs = DEFAULT_TSETMC_BG_SYNC_PREFS.pollIntervalMs,
  enabled = true,
}: UseTsetmcTickerFeedOptions): UseTsetmcTickerFeedResult {
  const watchlistKey = watchlist.join(',');
  const [pollIntervalMs, setPollIntervalState] = useState<number>(initialPollMs);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [feed, setFeed] = useState<TsetmcTickerFeedResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [clientFetchError, setClientFetchError] = useState<string | undefined>(undefined);
  const [lastSuccessfulSyncIso, setLastSuccessfulSyncIso] = useState<string | null>(null);
  const [lastAttemptIso, setLastAttemptIso] = useState<string | null>(null);
  const [nextSyncAtMs, setNextSyncAtMs] = useState<number | null>(null);
  const [consecutiveFailures, setConsecutiveFailures] = useState<number>(0);
  const [notification, setNotification] = useState<TsetmcSyncNotification | null>(null);

  const activeControllerRef = useRef<AbortController | null>(null);
  const prevErrorStateRef = useRef<{ hadError: boolean; message?: string }>({
    hadError: false,
    message: undefined,
  });
  const notifCounterRef = useRef<number>(1);
  const consecutiveFailuresRef = useRef<number>(0);

  const [cachedLiveQuotes, setCachedLiveQuotes] = useState<TsetmcTickerQuote[]>([]);
  const [cachedLiveFetchedAt, setCachedLiveFetchedAt] = useState<string | null>(null);

  // Hydrate persisted background sync preferences + last verified live board snapshot from localStorage
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const raw = window.localStorage.getItem(TSETMC_BG_SYNC_STORAGE_KEY);
        if (raw) {
          const parsed = sanitizeSyncPreferences(JSON.parse(raw));
          setPollIntervalState(parsed.pollIntervalMs);
          setIsPaused(!parsed.enabled);
        }
      } catch {
        // Ignore storage read errors
      }
      try {
        const rawSnap = window.localStorage.getItem(LAST_LIVE_QUOTES_STORAGE_KEY);
        if (rawSnap) {
          const parsedSnap = JSON.parse(rawSnap) as {
            fetchedAt?: string;
            quotes?: TsetmcTickerQuote[];
          };
          if (Array.isArray(parsedSnap?.quotes) && parsedSnap.quotes.length > 0) {
            const safeCached = parsedSnap.quotes
              .filter((q) => q && q.symbol && q.lastPriceToman > 0)
              .map((q) => ({ ...q, source: 'CACHED_LIVE_SNAPSHOT' as const }));
            if (safeCached.length > 0) {
              setCachedLiveQuotes(safeCached);
              if (parsedSnap.fetchedAt) {
                setCachedLiveFetchedAt(parsedSnap.fetchedAt);
              }
            }
          }
        }
      } catch {
        // Ignore cached live quote read errors
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const persistPrefs = useCallback((nextEnabled: boolean, nextMs: number) => {
    try {
      window.localStorage.setItem(
        TSETMC_BG_SYNC_STORAGE_KEY,
        JSON.stringify({ enabled: nextEnabled, pollIntervalMs: nextMs })
      );
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const setPollIntervalMs = useCallback(
    (nextMs: number) => {
      const sanitized = sanitizeSyncPreferences({ enabled: !isPaused, pollIntervalMs: nextMs });
      setPollIntervalState(sanitized.pollIntervalMs);
      persistPrefs(!isPaused, sanitized.pollIntervalMs);
    },
    [isPaused, persistPrefs]
  );

  const togglePause = useCallback(() => {
    setIsPaused((prev) => {
      const nextPaused = !prev;
      persistPrefs(!nextPaused, pollIntervalMs);
      if (nextPaused) {
        activeControllerRef.current?.abort();
        setNextSyncAtMs(null);
      }
      return nextPaused;
    });
  }, [pollIntervalMs, persistPrefs]);

  const dismissNotification = useCallback(() => {
    setNotification(null);
  }, []);

  const fetchFeed = useCallback(
    async (forceRefresh: boolean) => {
      if (!enabled) return;
      activeControllerRef.current?.abort();
      const controller = new AbortController();
      activeControllerRef.current = controller;

      setIsRefreshing(true);

      const attemptIso = new Date().toISOString();
      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new Error('اتصال اینترنت مرورگر قطع است؛ لطفاً شبکه خود را بررسی کنید.');
        }

        const params = new URLSearchParams();
        if (watchlistKey) params.set('symbols', watchlistKey);
        if (forceRefresh) params.set('refresh', '1');

        const res = await fetch(`/api/tsetmc/ticker?${params.toString()}`, {
          method: 'GET',
          signal: controller.signal,
          cache: 'no-store',
        });

        if (!res.ok) {
          throw new Error(`خطای سرور سرویس TSETMC (کد ${res.status})`);
        }
        const data = (await res.json()) as TsetmcTickerFeedResponse;
        if (controller.signal.aborted) return;

        const nowIso = data.fetchedAt || new Date().toISOString();
        setFeed(data);
        setLastAttemptIso(nowIso);

        const liveCount = (data.quotes ?? []).filter((q) => isLiveOrFreshQuote(q)).length;
        const hasUpstreamError = data.status === 'UNREACHABLE' || liveCount === 0;

        if (!hasUpstreamError) {
          setClientFetchError(undefined);
          setLastSuccessfulSyncIso(nowIso);
          consecutiveFailuresRef.current = 0;
          setConsecutiveFailures(0);

          const freshQuotes = (data.quotes ?? []).filter((q) => isLiveOrFreshQuote(q));
          if (freshQuotes.length > 0) {
            setCachedLiveQuotes(freshQuotes);
            setCachedLiveFetchedAt(nowIso);
            try {
              window.localStorage.setItem(
                LAST_LIVE_QUOTES_STORAGE_KEY,
                JSON.stringify({ fetchedAt: nowIso, quotes: freshQuotes })
              );
            } catch {
              // Ignore quota errors
            }
          }

          const nextNotif = evaluateSyncNotification({
            prevHadError: prevErrorStateRef.current.hadError,
            prevErrorMessage: prevErrorStateRef.current.message,
            nextHasError: false,
            nextLiveCount: liveCount,
            wasManualRefresh: forceRefresh,
            nowIso,
            nextId: notifCounterRef.current++,
          });
          prevErrorStateRef.current = { hadError: false, message: undefined };
          if (nextNotif) setNotification(nextNotif);
        } else {
          const errFa =
            data.errorMessageFa ||
            'دسترسی مستقیم به سرور TSETMC برقرار نشد؛ بروزرسانی مجدد در پس‌زمینه برنامه‌ریزی شد.';
          setClientFetchError(errFa);
          consecutiveFailuresRef.current += 1;
          setConsecutiveFailures(consecutiveFailuresRef.current);

          const nextNotif = evaluateSyncNotification({
            prevHadError: prevErrorStateRef.current.hadError,
            prevErrorMessage: prevErrorStateRef.current.message,
            nextHasError: true,
            nextErrorMessageFa: errFa,
            nextLiveCount: 0,
            wasManualRefresh: forceRefresh,
            nowIso,
            nextId: notifCounterRef.current++,
          });
          prevErrorStateRef.current = { hadError: true, message: errFa };
          if (nextNotif) setNotification(nextNotif);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (controller.signal.aborted) return;

        const errFa =
          err instanceof Error && err.message
            ? err.message
            : 'خطا در برقراری ارتباط با سرویس پس‌زمینه TSETMC';
        setLastAttemptIso(attemptIso);
        setClientFetchError(errFa);
        consecutiveFailuresRef.current += 1;
        setConsecutiveFailures(consecutiveFailuresRef.current);

        const nextNotif = evaluateSyncNotification({
          prevHadError: prevErrorStateRef.current.hadError,
          prevErrorMessage: prevErrorStateRef.current.message,
          nextHasError: true,
          nextErrorMessageFa: errFa,
          nextLiveCount: 0,
          wasManualRefresh: forceRefresh,
          nowIso: attemptIso,
          nextId: notifCounterRef.current++,
        });
        prevErrorStateRef.current = { hadError: true, message: errFa };
        if (nextNotif) setNotification(nextNotif);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [enabled, watchlistKey]
  );

  // Resilient background scheduler with exponential backoff, tab-visibility catch-up & online listener
  useEffect(() => {
    if (!enabled || isPaused) {
      return;
    }

    let cancelled = false;
    let timeoutId: number | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const delayMs = computeBackoffIntervalMs(
        pollIntervalMs,
        consecutiveFailuresRef.current
      );
      setNextSyncAtMs(Date.now() + delayMs);
      timeoutId = window.setTimeout(async () => {
        if (cancelled) return;
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          await fetchFeed(false);
        }
        scheduleNext();
      }, delayMs);
    };

    const runInitialAndSchedule = async () => {
      await fetchFeed(false);
      scheduleNext();
    };

    void runInitialAndSchedule();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        void fetchFeed(false);
      }
    };
    const onOnline = () => {
      if (!cancelled) {
        consecutiveFailuresRef.current = 0;
        setConsecutiveFailures(0);
        void fetchFeed(true);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('online', onOnline);

    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('online', onOnline);
      activeControllerRef.current?.abort();
    };
  }, [enabled, isPaused, pollIntervalMs, fetchFeed]);

  const localFallbackQuotes = useMemo(() => {
    const requested = watchlistKey ? watchlistKey.split(',').filter(Boolean) : [];
    return buildLocalFallbackTickerQuotes(marketCtx, requested);
  }, [marketCtx, watchlistKey]);

  const mergedResult = useMemo(() => {
    const liveQuotes = feed?.quotes ?? [];
    const liveCount = liveQuotes.filter((q) => isLiveOrFreshQuote(q)).length;
    if (liveQuotes.length > 0) {
      const liveSet = new Set(liveQuotes.map((q) => q.symbol));
      const cachedSupplement = cachedLiveQuotes.filter((q) => !liveSet.has(q.symbol));
      const combinedSet = new Set([
        ...liveQuotes.map((q) => q.symbol),
        ...cachedSupplement.map((q) => q.symbol),
      ]);
      const supplemental = localFallbackQuotes.filter((q) => !combinedSet.has(q.symbol));
      const quotes = [...liveQuotes, ...cachedSupplement, ...supplemental];
      return {
        quotes,
        liveQuoteCount: liveCount + cachedSupplement.length,
        usingLocalFallback: false,
        upstreamStatus: feed?.status ?? ('LIVE' as TsetmcFeedStatus),
        sourceLabelFa: feed?.sourceLabelFa ?? 'تابلوی زنده TSETMC',
        errorMessageFa: feed?.errorMessageFa ?? clientFetchError,
      };
    }

    if (cachedLiveQuotes.length > 0) {
      const cachedSet = new Set(cachedLiveQuotes.map((q) => q.symbol));
      const supplemental = localFallbackQuotes.filter((q) => !cachedSet.has(q.symbol));
      return {
        quotes: [...cachedLiveQuotes, ...supplemental],
        liveQuoteCount: cachedLiveQuotes.length,
        usingLocalFallback: false,
        upstreamStatus: 'PARTIAL' as TsetmcFeedStatus,
        sourceLabelFa: `آخرین تابلوی زنده کش‌شده (${cachedLiveQuotes.length} نماد)`,
        errorMessageFa: undefined,
      };
    }

    if (localFallbackQuotes.length > 0) {
      return {
        quotes: localFallbackQuotes,
        liveQuoteCount: 0,
        usingLocalFallback: true,
        upstreamStatus: feed?.status ?? ('UNREACHABLE' as TsetmcFeedStatus),
        sourceLabelFa: 'نمایش از فایل واقعی (بدون اتصال زنده TSETMC)',
        errorMessageFa: feed?.errorMessageFa ?? clientFetchError,
      };
    }

    return {
      quotes: [] as TsetmcTickerQuote[],
      liveQuoteCount: 0,
      usingLocalFallback: false,
      upstreamStatus:
        isLoading && !feed
          ? ('LOADING' as TsetmcFeedStatus)
          : feed?.status ?? ('UNREACHABLE' as TsetmcFeedStatus),
      sourceLabelFa:
        isLoading && !feed
          ? 'در حال دریافت مظنه تابلوی زنده...'
          : feed?.sourceLabelFa ?? 'عدم دسترسی مستقیم به TSETMC',
      errorMessageFa: feed?.errorMessageFa ?? clientFetchError,
    };
  }, [feed, cachedLiveQuotes, localFallbackQuotes, clientFetchError, isLoading]);

  const syncState = useMemo(
    () =>
      resolveBackgroundSyncState({
        isPaused,
        isSyncing: isRefreshing || (isLoading && !feed),
        upstreamStatus: mergedResult.upstreamStatus,
        liveQuoteCount: mergedResult.liveQuoteCount,
        hasLocalFallback: mergedResult.usingLocalFallback,
        hasError: Boolean(mergedResult.errorMessageFa) || mergedResult.upstreamStatus === 'UNREACHABLE',
      }),
    [
      isPaused,
      isRefreshing,
      isLoading,
      feed,
      mergedResult.upstreamStatus,
      mergedResult.liveQuoteCount,
      mergedResult.usingLocalFallback,
      mergedResult.errorMessageFa,
    ]
  );

  const refreshNow = useCallback(() => {
    consecutiveFailuresRef.current = 0;
    setConsecutiveFailures(0);
    void fetchFeed(true);
  }, [fetchFeed]);

  return {
    quotes: mergedResult.quotes,
    upstreamStatus: mergedResult.upstreamStatus,
    sourceLabelFa: mergedResult.sourceLabelFa,
    errorMessageFa: mergedResult.errorMessageFa,
    isLoading,
    isRefreshing,
    lastUpdatedIso: feed?.fetchedAt ?? cachedLiveFetchedAt ?? lastAttemptIso,
    lastSuccessfulSyncIso: lastSuccessfulSyncIso ?? cachedLiveFetchedAt,
    lastAttemptIso,
    nextSyncAtMs: enabled && !isPaused ? nextSyncAtMs : null,
    usingLocalFallback: mergedResult.usingLocalFallback,
    liveQuoteCount: mergedResult.liveQuoteCount,
    syncState,
    pollIntervalMs,
    isPaused,
    consecutiveFailures,
    notification,
    groundingSources: feed?.groundingSources,
    fallbackTier: feed?.fallbackTier,
    refreshNow,
    setPollIntervalMs,
    togglePause,
    dismissNotification,
  };
}
