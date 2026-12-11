'use client';

import React from 'react';
import dynamic from 'next/dynamic';

function isChunkLikeError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('chunkloaderror') ||
    lower.includes('loading chunk') ||
    lower.includes('loading css chunk') ||
    lower.includes('failed to fetch dynamically imported module')
  );
}

async function retryImport<T>(
  loader: () => Promise<T>,
  retries = 2,
  delayMs = 350
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await loader();
    } catch (err) {
      lastError = err;
      if (attempt === retries || !isChunkLikeError(err)) {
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
