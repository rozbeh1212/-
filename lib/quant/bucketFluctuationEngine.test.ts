import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyEngagementStatus,
  computeBucketFluctuationSnapshot,
  getGoldV314BubbleComparisonSummary,
  inferEffectiveBandPct,
} from './bucketFluctuationEngine';
import { TsetmcTickerQuote } from './tsetmcService';

function makeQuote(overrides: Partial<TsetmcTickerQuote>): TsetmcTickerQuote {
  return {
    symbol: 'عیار',
    nameFa: 'صندوق طلای عیار',
    lastPriceRial: 31500,
    finalPriceRial: 31200,
    yesterdayPriceRial: 30000,
    lastPriceToman: 3150,
    finalPriceToman: 3120,
    changePct: 5.0,
    volume: 1_500_000,
    valueRial: 45_000_000_000,
    hEvenStr: '12:15:00',
    dEvenStr: '20260601',
    source: 'TSETMC_LIVE',
    fetchedAt: '2026-06-01T08:45:00Z',
    ...overrides,
  };
}

test('Bucket Fluctuation #1: Exact fluctuation engagement, headroom, and status thresholds', () => {
  const safe = classifyEngagementStatus(32, 0);
  assert.equal(safe.statusLevel, 'SAFE');

  const elevated = classifyEngagementStatus(65, 0);
  assert.equal(elevated.statusLevel, 'ELEVATED');

  const criticalByPct = classifyEngagementStatus(86, 0);
  assert.equal(criticalByPct.statusLevel, 'CRITICAL');

  const criticalByQueue = classifyEngagementStatus(40, 1);
  assert.equal(criticalByQueue.statusLevel, 'CRITICAL');
  assert.ok(criticalByQueue.statusLabelFa.includes('قفل صف'));
});

test('Bucket Fluctuation #2: Dynamic daily band inference from TSETMC staticMaxRial', () => {
  const narrowBandQuote = makeQuote({
    symbol: 'فملی',
    yesterdayPriceRial: 10000,
    staticMaxRial: 10300,
    dailyBandPct: undefined,
  });
  assert.equal(inferEffectiveBandPct(narrowBandQuote, 5.0), 3.0);

  const explicitBandQuote = makeQuote({
    symbol: 'اهرم',
    dailyBandPct: 6.0,
  });
  assert.equal(inferEffectiveBandPct(explicitBandQuote, 5.0), 6.0);
});

test('Bucket Fluctuation #3: Live TSETMC aggregation across all 4 V31.4 buckets', () => {
  const quotes: TsetmcTickerQuote[] = [
    makeQuote({
      symbol: 'عیار',
      changePct: 4.5,
      dailyBandPct: 5.0,
      navBubblePct: 6.0,
      queueStatus: 'NORMAL',
    }),
    makeQuote({
      symbol: 'یاقوت',
      changePct: 0.15,
      dailyBandPct: 1.5,
      navBubblePct: -0.1,
      queueStatus: 'NORMAL',
    }),
    makeQuote({
      symbol: 'فملی',
      changePct: -2.7,
      dailyBandPct: 3.0,
      queueStatus: 'SELL_LOCKED',
    }),
    makeQuote({
      symbol: 'اهرم',
      changePct: -4.8,
      dailyBandPct: 6.0,
      navBubblePct: 3.6,
      queueStatus: 'NORMAL',
    }),
  ];

  const snap = computeBucketFluctuationSnapshot({
    liveQuotes: quotes,
    mode: 'LIVE_TSETMC',
  });

  assert.equal(snap.buckets.length, 4);
  assert.equal(snap.hasLiveQuotes, true);
  assert.equal(snap.liveQuotesMatchedCount, 4);
  assert.equal(snap.timeline.length, 8);

  const gold = snap.buckets.find((b) => b.bucketId === 'GOLD_CORE')!;
  assert.equal(gold.fluctuationEngagementPct, 90);
  assert.equal(gold.remainingHeadroomPct, 10);
  assert.equal(gold.bubbleEngagementPct, 50); // 6% / 12%
  assert.equal(gold.statusLevel, 'CRITICAL');

  const akhza = snap.buckets.find((b) => b.bucketId === 'AKHZA_BUFFER')!;
  assert.equal(akhza.fluctuationEngagementPct, 10);
  assert.equal(akhza.statusLevel, 'SAFE');

  const sector = snap.buckets.find((b) => b.bucketId === 'SECTOR_EXPORT')!;
  assert.equal(sector.fluctuationEngagementPct, 90);
  assert.equal(sector.queueLockCount, 1);
  assert.equal(sector.statusLevel, 'CRITICAL');

  const lev = snap.buckets.find((b) => b.bucketId === 'LEVERAGED_SAFFRON')!;
  assert.equal(lev.fluctuationEngagementPct, 80);
  assert.equal(lev.bubbleEngagementPct, 90); // 3.6% / 4%
  assert.equal(lev.statusLevel, 'CRITICAL');
});

test('Bucket Fluctuation #4: Stress simulation mode & V31.4 Gold daily vs monthly summary', () => {
  const stressSnap = computeBucketFluctuationSnapshot({
    liveQuotes: [],
    mode: 'STRESS_SIM',
  });

  assert.equal(stressSnap.mode, 'STRESS_SIM');
  assert.equal(stressSnap.buckets.length, 4);
  assert.ok(stressSnap.maxEngagementPct >= 85);
  assert.ok(stressSnap.totalQueueLocks >= 2);
  // Last timeline slot matches exact current engagement for each bucket
  const lastSlot = stressSnap.timeline[stressSnap.timeline.length - 1];
  for (const b of stressSnap.buckets) {
    assert.equal(lastSlot[b.bucketId], b.fluctuationEngagementPct);
  }

  const goldMeta = getGoldV314BubbleComparisonSummary();
  assert.equal(goldMeta.v314DailyEntryCapPct, 8.0);
  assert.equal(goldMeta.v314DailyReplenishCapPct, 5.0);
  assert.equal(goldMeta.v314TrimTriggerPct, 12.0);
});
