import assert from 'node:assert/strict';
import test from 'node:test';
import { PrecomputedMarket } from './backtestEngine';
import {
  computePortfolioAllocationSnapshot,
  saveTargetAllocationToVault,
} from './allocationVisualizer';
import {
  computeBackoffIntervalMs,
  evaluateSyncNotification,
  formatRelativeSyncTimeFa,
  formatTehranTimeHms,
  MAX_BACKOFF_INTERVAL_MS,
  resolveBackgroundSyncState,
  sanitizeSyncPreferences,
} from './tsetmcBackgroundSync';
import { createV281InitialVault, importVaultFromJson, recordPmsTrade } from './pmsEngine';

function createMarketFixture(): PrecomputedMarket {
  return {
    datasets: {
      عیار: [
        {
          symbol: 'عیار',
          date: '2026-10-28',
          jDate: '1405-08-06',
          open: 16400,
          high: 16800,
          low: 16300,
          close: 16600,
          adjFinal: 16600,
          volume: 22_000_000,
          isLockedQueue: false,
        },
      ],
      فولاد: [
        {
          symbol: 'فولاد',
          date: '2026-10-28',
          jDate: '1405-08-06',
          open: 500,
          high: 520,
          low: 495,
          close: 500,
          adjFinal: 500,
          volume: 60_000_000,
          isLockedQueue: false,
        },
      ],
    },
    calendar: [
      { date: '2026-10-28', jDate: '1405-08-06', jYear: 1405, jMonth: 8, jDay: 6 },
    ],
    macro: [{ date: '2026-10-28', akhzaAnnualRate: 0.38, cpiIndex: 100 }],
    indicatorsBySymbol: {},
    goldBenchmarkSymbol: 'عیار',
    goldBenchmarkMethod: 'SINGLE_ETF',
    loadedGoldEtfs: ['عیار'],
    goldEtfComparisons: [],
    goldBreadthByDate: new Map(),
    leveragedBreadthByDate: new Map(),
    dataHealth: {
      totalFilesLoaded: 2,
      goldFilesLoaded: 1,
      equityFilesLoaded: 1,
      missingCriticalSymbols: [],
      hasRealData: true,
    },
  };
}

test('TSETMC background sync backoff scales exponentially and caps at 5 minutes', () => {
  assert.equal(computeBackoffIntervalMs(30_000, 0), 30_000);
  assert.equal(computeBackoffIntervalMs(30_000, 1), 60_000);
  assert.equal(computeBackoffIntervalMs(30_000, 2), 120_000);
  assert.equal(computeBackoffIntervalMs(30_000, 3), 240_000);
  assert.equal(computeBackoffIntervalMs(60_000, 5), MAX_BACKOFF_INTERVAL_MS);
});

test('TSETMC sync notification deduplicates repeated errors, re-alerts on manual retry, and fires recovery notice', () => {
  const nowIso = '2026-11-21T08:00:00.000Z';

  // 1. First failure -> triggers ERROR notification
  const n1 = evaluateSyncNotification({
    prevHadError: false,
    nextHasError: true,
    nextErrorMessageFa: 'عدم پاسخگویی سرور TSETMC',
    nextLiveCount: 0,
    wasManualRefresh: false,
    nowIso,
    nextId: 1,
  });
  assert.ok(n1 && n1.kind === 'ERROR');

  // 2. Identical background failure on next tick -> suppressed (no toast spam)
  const n2 = evaluateSyncNotification({
    prevHadError: true,
    prevErrorMessage: 'عدم پاسخگویی سرور TSETMC',
    nextHasError: true,
    nextErrorMessageFa: 'عدم پاسخگویی سرور TSETMC',
    nextLiveCount: 0,
    wasManualRefresh: false,
    nowIso,
    nextId: 2,
  });
  assert.equal(n2, null);

  // 3. Explicit manual retry still failing -> notifies user clearly
  const n3 = evaluateSyncNotification({
    prevHadError: true,
    prevErrorMessage: 'عدم پاسخگویی سرور TSETMC',
    nextHasError: true,
    nextErrorMessageFa: 'عدم پاسخگویی سرور TSETMC',
    nextLiveCount: 0,
    wasManualRefresh: true,
    nowIso,
    nextId: 3,
  });
  assert.ok(n3 && n3.kind === 'ERROR');

  // 4. Connection recovers -> emits RECOVERED notice
  const n4 = evaluateSyncNotification({
    prevHadError: true,
    prevErrorMessage: 'عدم پاسخگویی سرور TSETMC',
    nextHasError: false,
    nextLiveCount: 6,
    wasManualRefresh: false,
    nowIso,
    nextId: 4,
  });
  assert.ok(n4 && n4.kind === 'RECOVERED');
  assert.ok(n4.messageFa.includes('6'));
});

test('TSETMC sync preference sanitizer, state resolver, and time formatters handle edge cases safely', () => {
  assert.deepEqual(sanitizeSyncPreferences({ enabled: false, pollIntervalMs: 120_000 }), {
    enabled: false,
    pollIntervalMs: 120_000,
  });
  assert.deepEqual(sanitizeSyncPreferences({ pollIntervalMs: 999 }), {
    enabled: true,
    pollIntervalMs: 60_000,
  });

  assert.equal(
    resolveBackgroundSyncState({
      isPaused: true,
      isSyncing: false,
      upstreamStatus: 'LIVE',
      liveQuoteCount: 5,
      hasLocalFallback: false,
      hasError: false,
    }),
    'PAUSED'
  );
  assert.equal(
    resolveBackgroundSyncState({
      isPaused: false,
      isSyncing: false,
      upstreamStatus: 'UNREACHABLE',
      liveQuoteCount: 0,
      hasLocalFallback: false,
      hasError: true,
    }),
    'ERROR'
  );

  const baseMs = Date.parse('2026-11-21T08:00:00.000Z');
  assert.equal(formatRelativeSyncTimeFa('2026-11-21T07:59:55.000Z', baseMs), 'هم‌اکنون');
  assert.equal(formatRelativeSyncTimeFa('2026-11-21T07:59:20.000Z', baseMs), '40 ثانیه پیش');
  assert.equal(formatRelativeSyncTimeFa('2026-11-21T07:55:00.000Z', baseMs), '5 دقیقه پیش');
  assert.match(formatTehranTimeHms('2026-11-21T08:00:00.000Z'), /^\d{2}:\d{2}:\d{2}$/);
});

test('60/40 Portfolio Allocation Visualizer computes live weights, exact drift, and slider rebalance deltas cleanly', () => {
  const ctx = createMarketFixture();
  const baseVault = createV281InitialVault(66_000_000, '2026-10-28', 16600, true);

  // Buy 24,000 shares of فولاد @ 500 Toman = 12M equity out of ~20M active pool (~60% equity / 40% fixed)
  const bought = recordPmsTrade(baseVault, {
    symbol: 'فولاد',
    side: 'BUY',
    shares: 24_000,
    price: 500,
    date: '2026-10-28',
    jDate: '1405/08/06',
    safeSkimEnabled: true,
    currentBarIdx: 0,
    allowGoldParkDraw: false,
    goldRefPrice: 16600,
  });
  assert.equal(bought.error, undefined);

  // At 60/40 target, vault should be nearly balanced (~60.1% equity / 39.9% fixed)
  const snap60 = computePortfolioAllocationSnapshot({
    vault: bought.vault,
    ctx,
    targetEquityPct: 60,
    scopeMode: 'ACTIVE_60_40',
  });
  assert.equal(snap60.targetEquityPct, 60);
  assert.equal(snap60.targetFixedPct, 40);
  assert.ok(
    Math.abs(snap60.actualEquityInPoolPct + snap60.actualFixedInPoolPct - 100) < 0.01,
    'Active pool percentages must sum to 100%'
  );
  assert.equal(snap60.isBalanced, true);

  // Drag slider to 80% Equity / 20% Fixed -> positive transfer into equities
  const snap80 = computePortfolioAllocationSnapshot({
    vault: bought.vault,
    ctx,
    targetEquityPct: 80,
    scopeMode: 'ACTIVE_60_40',
  });
  assert.equal(snap80.isBalanced, false);
  assert.ok(snap80.equityTransferToman > 3_500_000, 'Should recommend transferring ~4M from Fixed to Equity');
  assert.ok(
    snap80.estimatedAnnualVolPct > snap60.estimatedAnnualVolPct,
    'Higher equity weight must increase estimated volatility'
  );

  // Drag slider to 30% Equity / 70% Fixed -> negative transfer (reduce equities, add fixed income)
  const snap30 = computePortfolioAllocationSnapshot({
    vault: bought.vault,
    ctx,
    targetEquityPct: 30,
    scopeMode: 'ACTIVE_60_40',
  });
  assert.ok(snap30.equityTransferToman < -5_000_000, 'Should recommend reducing Equity by ~6M');

  // Full portfolio mode slices sum to 100%
  const snapFull = computePortfolioAllocationSnapshot({
    vault: bought.vault,
    ctx,
    targetEquityPct: 60,
    scopeMode: 'FULL_PORTFOLIO',
  });
  const totalSlicePct = snapFull.slices.reduce((sum, s) => sum + s.actualPct, 0);
  assert.ok(Math.abs(totalSlicePct - 100) < 0.05, `Full portfolio slices must sum to 100%, got ${totalSlicePct}`);
});

test('saveTargetAllocationToVault persists targetAllocation and optionally rebalances Gold Park vs Fixed Income without losing a single Toman', () => {
  const ctx = createMarketFixture();
  const baseVault = createV281InitialVault(66_000_000, '2026-10-28', 16600, true);
  const liquidBefore = baseVault.freeCash + (baseVault.goldParkValue ?? 0);

  const saved = saveTargetAllocationToVault(baseVault, ctx, {
    targetEquityPct: 70,
    alsoRebalanceGoldParkVsFixed: true,
    nowIso: '2026-11-21T08:00:00.000Z',
  });

  assert.equal(saved.targetAllocation?.equityPct, 70);
  assert.equal(saved.targetAllocation?.fixedIncomePct, 30);
  const liquidAfter = saved.freeCash + (saved.goldParkValue ?? 0);
  assert.ok(Math.abs(liquidAfter - liquidBefore) < 1, 'Total liquid capital must remain invariant');
  assert.ok(Math.abs(saved.freeCash / liquidAfter - 0.3) < 0.001);

  // Round-trip through JSON import/export
  const roundTrip = importVaultFromJson(JSON.stringify(saved));
  assert.ok(roundTrip.vault);
  assert.equal(roundTrip.vault?.targetAllocation?.equityPct, 70);
  assert.equal(roundTrip.vault?.targetAllocation?.fixedIncomePct, 30);
});
