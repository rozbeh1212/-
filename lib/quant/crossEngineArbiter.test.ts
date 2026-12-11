import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arbitrateCrossEngineSignals,
  ArbitrableSignalRow,
} from './crossEngineArbiter';

function makeRow(
  overrides: Partial<ArbitrableSignalRow> & Pick<ArbitrableSignalRow, 'rowKey' | 'layer' | 'moduleId' | 'moduleNameFa' | 'symbol'>
): ArbitrableSignalRow {
  return {
    isOn: true,
    actionable: true,
    action: 'BUY',
    heldShares: 0,
    score: 75,
    recommendedToman: 2_000_000_000,
    recommendedShares: 2_000_000,
    portfolioPct: 3.0,
    priorityRank: null,
    ...overrides,
  };
}

test('Cross-Engine Arbiter #1: Different symbols across Core V32.0, Arbitrage, and 4 Pillars all stay intact and rank strictly by signal strength', () => {
  const rows = [
    makeRow({
      rowKey: 'core-عیار',
      layer: 'CORE_V32',
      moduleId: 'عیار',
      moduleNameFa: 'صندوق طلای شمش',
      symbol: 'عیار',
      score: 86,
      recommendedToman: 4_000_000_000,
    }),
    makeRow({
      rowKey: 'NAV_BUBBLE_ARB',
      layer: 'ACADEMIC_70B',
      moduleId: 'NAV_BUBBLE_ARB',
      moduleNameFa: 'آربیتراژ حباب NAV',
      symbol: 'نقران',
      score: 79,
      recommendedToman: 1_500_000_000,
    }),
    makeRow({
      rowKey: 'PILLAR3_CODAL_NLP',
      layer: 'FOUR_PILLAR',
      moduleId: 'PILLAR3_CODAL_NLP',
      moduleNameFa: 'رکن ۳: بنیادی کدال',
      symbol: 'فملی',
      score: 91,
      recommendedToman: 2_600_000_000,
    }),
  ];

  const result = arbitrateCrossEngineSignals(rows);
  assert.equal(result.length, 3, 'Zero rows deleted');
  assert.equal(result[0].symbol, 'فملی');
  assert.equal(result[0].priorityRank, 1);
  assert.equal(result[0].resolutionStatus, 'WINNER');
  assert.equal(result[1].symbol, 'عیار');
  assert.equal(result[1].priorityRank, 2);
  assert.equal(result[1].resolutionStatus, 'WINNER');
  assert.equal(result[2].symbol, 'نقران');
  assert.equal(result[2].priorityRank, 3);
  assert.equal(result[2].resolutionStatus, 'WINNER');
});

test('Cross-Engine Arbiter #2: Same symbol & same direction -> stronger signal wins, weaker stays visible as CONFLUENCE with 0 duplicate Toman', () => {
  const rows = [
    makeRow({
      rowKey: 'core-فملی',
      layer: 'CORE_V32',
      moduleId: 'فملی',
      moduleNameFa: 'سهام پیشرو بورس',
      symbol: 'فملی',
      score: 82,
      recommendedToman: 3_000_000_000,
    }),
    makeRow({
      rowKey: 'PILLAR3_CODAL_NLP',
      layer: 'FOUR_PILLAR',
      moduleId: 'PILLAR3_CODAL_NLP',
      moduleNameFa: 'رکن ۳: بنیادی کدال',
      symbol: 'فملی',
      score: 91,
      recommendedToman: 2_640_000_000,
    }),
  ];

  const result = arbitrateCrossEngineSignals(rows);
  assert.equal(result.length, 2, 'Core V32.0 row is preserved, never deleted');

  const winner = result.find((r) => r.moduleId === 'PILLAR3_CODAL_NLP')!;
  const confluent = result.find((r) => r.moduleId === 'فملی')!;

  assert.equal(winner.resolutionStatus, 'WINNER');
  assert.equal(winner.priorityRank, 1);
  assert.equal(winner.actionable, true);
  assert.deepEqual(winner.confirmedByModulesFa, ['سهام پیشرو بورس']);

  assert.equal(confluent.resolutionStatus, 'CONFLUENCE');
  assert.equal(confluent.actionable, false);
  assert.equal(confluent.priorityRank, null);
  assert.equal(confluent.recommendedToman, 0, 'Zero duplicate capital counted');
  assert.equal(confluent.supersededByModuleFa, 'رکن ۳: بنیادی کدال');
});

test('Cross-Engine Arbiter #3: Core V32.0 wins exact score ties and beats opposite-direction conflict on same symbol', () => {
  const rows = [
    makeRow({
      rowKey: 'core-فولاد',
      layer: 'CORE_V32',
      moduleId: 'فولاد',
      moduleNameFa: 'سهام پیشرو بورس',
      symbol: 'فولاد',
      action: 'BUY',
      score: 85,
      recommendedToman: 3_500_000_000,
    }),
    makeRow({
      rowKey: 'PILLAR2_HMM_KALMAN',
      layer: 'FOUR_PILLAR',
      moduleId: 'PILLAR2_HMM_KALMAN',
      moduleNameFa: 'رکن ۲: کالمِن و HMM',
      symbol: 'فولاد',
      action: 'SELL',
      heldShares: 500_000,
      score: 85,
      recommendedToman: 1_200_000_000,
    }),
  ];

  const result = arbitrateCrossEngineSignals(rows);
  const core = result.find((r) => r.layer === 'CORE_V32')!;
  const pillar = result.find((r) => r.layer === 'FOUR_PILLAR')!;

  assert.equal(core.resolutionStatus, 'WINNER');
  assert.equal(core.priorityRank, 1);
  assert.equal(core.actionable, true);

  assert.equal(pillar.resolutionStatus, 'OUTRANKED');
  assert.equal(pillar.actionable, false);
  assert.equal(pillar.recommendedToman, 0);
  assert.ok(pillar.supersededNoteFa?.includes('بدون تداخل'));
});

test('Cross-Engine Arbiter #4: Unowned SELL can never win execution priority even with high score', () => {
  const rows = [
    makeRow({
      rowKey: 'NAV_BUBBLE_ARB',
      layer: 'ACADEMIC_70B',
      moduleId: 'NAV_BUBBLE_ARB',
      moduleNameFa: 'آربیتراژ حباب NAV',
      symbol: 'عیار',
      action: 'SELL',
      heldShares: 0,
      score: 98,
      recommendedToman: 5_000_000_000,
    }),
    makeRow({
      rowKey: 'core-عیار',
      layer: 'CORE_V32',
      moduleId: 'عیار',
      moduleNameFa: 'صندوق طلای شمش',
      symbol: 'عیار',
      action: 'BUY',
      heldShares: 0,
      score: 76,
      recommendedToman: 3_000_000_000,
    }),
  ];

  const result = arbitrateCrossEngineSignals(rows);
  const core = result.find((r) => r.layer === 'CORE_V32')!;
  const unownedSell = result.find((r) => r.layer === 'ACADEMIC_70B')!;

  assert.equal(core.resolutionStatus, 'WINNER');
  assert.equal(core.priorityRank, 1);
  assert.equal(unownedSell.resolutionStatus, 'PASSIVE');
  assert.equal(unownedSell.priorityRank, null);
});
