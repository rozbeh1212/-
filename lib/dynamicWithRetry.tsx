'use client';

import React from 'react';
import dynamic from 'next/dynamic';

const CHUNK_RELOAD_GUARD_KEY = 'banker_chunk_reload_ts_v1';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export function isChunkLikeError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('chunkloaderror') ||
    lower.includes('loading chunk') ||
    lower.includes('loading css chunk') ||
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed')
  );
}

function tryOneTimeChunkReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY);
    const lastTs = raw ? Number(raw) : 0;
    const now = Date.now();
    if (Number.isFinite(lastTs) && now - lastTs < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

async function retryImport<T>(
  loader: () => Promise<T>,
  retries = 3,
  delayMs = 450
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await loader();
    } catch (err) {
      lastError = err;
      if (!isChunkLikeError(err)) {
        throw err;
      }
      if (attempt === retries) {
        if (tryOneTimeChunkReload()) {
          // Hold pending while the browser reloads fresh chunk manifests
          return await new Promise<T>(() => {});
        }
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
    }
  }
  throw lastError;
}

export function DefaultModuleLoading() {
  return (
    <div
      dir="rtl"
      className="rounded-xl border border-slate-200 bg-white/80 p-8 text-center text-xs text-slate-500 animate-pulse"
    >
      در حال بارگذاری ماژول...
    </div>
  );
}

export function dynamicWithRetry<P extends object>(
  loader: () => Promise<{ default: React.ComponentType<P> }>,
  options?: {
    ssr?: boolean;
    loading?: () => React.ReactNode;
  }
) {
  return dynamic<P>(() => retryImport(loader), {
    ssr: options?.ssr ?? false,
    loading: options?.loading ?? (() => <DefaultModuleLoading />),
  });
}
