import type { PersistedMarketArchivePayload } from './marketArchiveMerge';
import type { PaperTradingWorkspaceState } from './paperTradingEngine';

const DB_NAME = 'banker_quant_archive_v1';
const DB_VERSION = 1;
const STORE_NAME = 'kv_store';

const MARKET_ARCHIVE_KEY = 'market_archive_v1';
const PAPER_WORKSPACE_KEY = 'paper_workspace_v1';

const MARKET_META_LS_KEY = 'banker_market_archive_meta_v1';
const PAPER_LS_FALLBACK_KEY = 'banker_paper_workspace_fallback_v1';
const SYNC_CHANNEL_NAME = 'banker_archive_sync_v1';

export interface MarketArchiveMetaSnapshot {
  savedAtIso: string;
  symbolCount: number;
  totalBars: number;
  latestDate: string;
  latestJDate: string;
  storageEngine: 'IndexedDB' | 'LocalStorage';
}

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openArchiveDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openArchiveDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as T | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<boolean> {
  const db = await openArchiveDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function idbDelete(key: string): Promise<boolean> {
  const db = await openArchiveDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export function broadcastArchiveSync(kind: 'MARKET_ARCHIVE' | 'PAPER_WORKSPACE'): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof window.BroadcastChannel !== 'undefined') {
      const ch = new window.BroadcastChannel(SYNC_CHANNEL_NAME);
      ch.postMessage({ kind, at: Date.now() });
      ch.close();
    }
  } catch {
    // Ignore restricted BroadcastChannel environments
  }
}

export function subscribeArchiveSync(
  onSync: (kind: 'MARKET_ARCHIVE' | 'PAPER_WORKSPACE') => void
): () => void {
  if (typeof window === 'undefined' || typeof window.BroadcastChannel === 'undefined') {
    return () => {};
  }
  try {
    const ch = new window.BroadcastChannel(SYNC_CHANNEL_NAME);
    ch.onmessage = (e) => {
      const kind = (e.data as { kind?: string } | undefined)?.kind;
      if (kind === 'MARKET_ARCHIVE' || kind === 'PAPER_WORKSPACE') {
        onSync(kind);
      }
    };
    return () => ch.close();
  } catch {
    return () => {};
  }
}

export async function savePersistedMarketArchive(
  payload: PersistedMarketArchivePayload
): Promise<{ ok: boolean; meta: MarketArchiveMetaSnapshot }> {
  let symbolCount = 0;
  let totalBars = 0;
  let latestDate = '';
  let latestJDate = '';

  for (const entry of Object.values(payload.customEntries ?? {})) {
    if (!entry || !Array.isArray(entry.bars) || entry.bars.length === 0) continue;
    symbolCount += 1;
    totalBars += entry.bars.length;
    const last = entry.bars[entry.bars.length - 1];
    if (last && (!latestDate || last.date > latestDate)) {
      latestDate = last.date;
      latestJDate = last.jDate;
    }
  }

  const ok = await idbSet(MARKET_ARCHIVE_KEY, payload);
  const meta: MarketArchiveMetaSnapshot = {
    savedAtIso: payload.savedAtIso,
    symbolCount,
    totalBars,
    latestDate,
    latestJDate,
    storageEngine: ok ? 'IndexedDB' : 'LocalStorage',
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MARKET_META_LS_KEY, JSON.stringify(meta));
    } catch {
      // Ignore quota issue for small metadata
    }
  }

  if (ok) {
    broadcastArchiveSync('MARKET_ARCHIVE');
  }
  return { ok, meta };
}

export async function loadPersistedMarketArchive(): Promise<PersistedMarketArchivePayload | null> {
  const fromIdb = await idbGet<PersistedMarketArchivePayload>(MARKET_ARCHIVE_KEY);
  if (
    fromIdb &&
    typeof fromIdb === 'object' &&
    fromIdb.customEntries &&
    typeof fromIdb.customEntries === 'object'
  ) {
    return fromIdb;
  }
  return null;
}

export function readMarketArchiveMetaSync(): MarketArchiveMetaSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MARKET_META_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MarketArchiveMetaSnapshot;
    return parsed && typeof parsed.symbolCount === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

export async function clearPersistedMarketArchive(): Promise<void> {
  await idbDelete(MARKET_ARCHIVE_KEY);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(MARKET_META_LS_KEY);
    } catch {
      // Ignore
    }
  }
  broadcastArchiveSync('MARKET_ARCHIVE');
}

export async function savePersistedPaperWorkspace(
  workspace: PaperTradingWorkspaceState
): Promise<boolean> {
  const idbOk = await idbSet(PAPER_WORKSPACE_KEY, workspace);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PAPER_LS_FALLBACK_KEY, JSON.stringify(workspace));
    } catch {
      // Ignore quota limit when history gets large; IndexedDB holds full state
    }
  }
  if (idbOk) {
    broadcastArchiveSync('PAPER_WORKSPACE');
  }
  return idbOk;
}

export async function loadPersistedPaperWorkspace(): Promise<PaperTradingWorkspaceState | null> {
  const fromIdb = await idbGet<PaperTradingWorkspaceState>(PAPER_WORKSPACE_KEY);
  if (fromIdb && typeof fromIdb === 'object' && Array.isArray(fromIdb.accounts)) {
    return fromIdb;
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(PAPER_LS_FALLBACK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PaperTradingWorkspaceState;
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.accounts)) {
          return parsed;
        }
      }
    } catch {
      // Ignore corrupt fallback
    }
  }
  return null;
}
