import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSignalDetailPlaybook,
  decodeMetricsToPlainPersian,
  SignalPlaybookInput,
} from './signalDetailPlaybook';

function makeBaseInput(overrides: Partial<SignalPlaybookInput> = {}): SignalPlaybookInput {
  return {
    layer: 'FOUR_PILLAR',
    moduleId: 'PILLAR3_CODAL_NLP',
    moduleNameFa: 'رکن ۳: بنیادی کدال و NLP',
    layerLabelFa: 'موتور ۴ رکن',
    symbol: 'فملی',
    action: 'BUY',
    actionable: true,
    isOn: true,
    vetoActive: false,
    heldShares: 0,
    priceToman: 985,
    score: 91,
    winProbPct: 91,
    recommendedToman: 2_640_000_000,
    recommendedShares: 2_680_203,
    portfolioPct: 4.0,
    trancheSplitsPct: [40, 35, 25],
    trancheAmountsToman: [1_056_000_000, 924_000_000, 660_000_000],
    trancheScheduleFa: '۳ پله (۴۰٪ / ۳۵٪ / ۲۵٪)',
    trancheTimingFa: 'پله ۱ فردا، پله ۲ پس از تثبیت، پله ۳ تکمیلی.',
    metricValueText: 'Fwd P/E 4.4 | حاشیه امنیت +40.2%',
    commandFa: 'ارزش‌گذاری بنیادی کدال: «فملی» آماده خرید پله‌ای',
    rationaleFa: 'حاشیه امنیت بالای ۴۰٪ بدون ریسک افشا در کدال.',
    fundingRuleFa: 'تأمین از اسلیو تاکتیکی بدون شکست کف طلا و اخزا',
    citationShort: 'Codal Fundamental NLP',
    auditSubtextFa: 'مداخله علّی فعال',
    ...overrides,
  };
}

test('buildSignalDetailPlaybook builds 3 plain-Persian tranche steps, execution window & copyable text for actionable BUY', () => {
  const pb = buildSignalDetailPlaybook(makeBaseInput());

  assert.ok(pb.headlineFa.includes('خرید «فملی»'));
  assert.ok(pb.headlineFa.includes('3 پله') || pb.headlineFa.includes('۳ پله'));
  assert.ok(pb.ownershipExplanationFa.includes('۰ سهم'));
  assert.ok(pb.executionWindowFa.includes('۹:۱۵'));
  assert.equal(pb.trancheSteps.length, 3);
  assert.equal(pb.trancheSteps[0].pct, 40);
  assert.equal(pb.trancheSteps[1].pct, 35);
  assert.equal(pb.trancheSteps[2].pct, 25);
  assert.ok(pb.trancheSteps[0].shares > 0);
  assert.ok(pb.decodedIndicators.length >= 2);
  assert.ok(pb.decodedIndicators.some((d) => d.termFa.includes('Forward P/E')));
  assert.ok(pb.decodedIndicators.some((d) => d.termFa.includes('حاشیه امنیت')));
  assert.ok(pb.doNotExecuteIfFa.length >= 3);
  assert.ok(pb.copyableInstructionTextFa.includes('فملی'));
  assert.ok(pb.copyableInstructionTextFa.includes('پله 1 از 3'));
});

test('buildSignalDetailPlaybook clearly explains owned SELL holdings and cash destination', () => {
  const pb = buildSignalDetailPlaybook(
    makeBaseInput({
      layer: 'CORE_V32',
      moduleId: 'عیار',
      moduleNameFa: 'صندوق طلای شمش',
      layerLabelFa: 'هسته V32.0',
      symbol: 'عیار',
      action: 'SELL',
      actionable: true,
      heldShares: 100_000,
      priceToman: 12_000,
      recommendedToman: 600_000_000,
      recommendedShares: 50_000,
      portfolioPct: 0.9,
      trancheSplitsPct: [100],
      trancheAmountsToman: [600_000_000],
      trancheScheduleFa: '۱ پله یکجا',
      metricValueText: 'T=82 · NAV +4.2% · BPR 0.80',
    })
  );

  assert.ok(pb.headlineFa.includes('فروش / کاهش وزن'));
  assert.ok(pb.ownershipExplanationFa.includes('100,000'));
  assert.ok(pb.fundingPlanFa.includes('سپر نقد اخزا'));
  assert.equal(pb.trancheSteps.length, 1);
  assert.ok(pb.decodedIndicators.some((d) => d.termFa.includes('دماسنج')));
  assert.ok(pb.decodedIndicators.some((d) => d.termFa.includes('NAV')));
  assert.ok(pb.decodedIndicators.some((d) => d.termFa.includes('قدرت خریدار')));
});

test('buildSignalDetailPlaybook explains Veto, OFF, and Silver CSV waiting states clearly', () => {
  const vetoPb = buildSignalDetailPlaybook(
    makeBaseInput({
      action: 'HOLD',
      actionable: false,
      vetoActive: true,
      symbol: 'نقران',
      recommendedToman: 0,
      recommendedShares: 0,
      metricValueText: 'OFI +0.88 | VPIN 99% | Hawkes n=0.91',
      riskVetoNoteFa: 'سمّیت جریان سفارش بالا است',
    })
  );
  assert.ok(vetoPb.headlineFa.includes('وتوی ریسک'));
  assert.equal(vetoPb.trancheSteps.length, 0);
  assert.ok(vetoPb.decodedIndicators.some((d) => d.termFa.includes('OFI')));
  assert.ok(vetoPb.decodedIndicators.some((d) => d.termFa.includes('VPIN')));
  assert.ok(vetoPb.decodedIndicators.some((d) => d.termFa.includes('Hawkes')));

  const silverPb = buildSignalDetailPlaybook(
    makeBaseInput({
      layer: 'SILVER_PROMPT',
      action: 'HOLD',
      actionable: false,
      symbol: 'نقران / سیلور / نقرآبی',
      recommendedToman: 0,
      recommendedShares: 0,
      metricValueText: 'در انتظار CSV نقره',
    })
  );
  assert.ok(silverPb.headlineFa.includes('اسلیو نقره'));
  assert.ok(silverPb.plainSummaryFa.includes('نقران'));

  const offPb = buildSignalDetailPlaybook(
    makeBaseInput({
      isOn: false,
      action: 'HOLD',
      actionable: false,
      recommendedToman: 0,
      recommendedShares: 0,
    })
  );
  assert.ok(offPb.headlineFa.includes('خاموش'));
});

test('decodeMetricsToPlainPersian decodes HMM, Kalman, DSR, HRP, GSR and Z-Score accurately', () => {
  const hmmItems = decodeMetricsToPlainPersian(
    'P(Shock) 72% | Kalman β=1.12',
    'FOUR_PILLAR',
    'PILLAR2_HMM_KALMAN'
  );
  assert.equal(hmmItems.length, 2);
  assert.ok(hmmItems[0].plainMeaningFa.includes('۴۰٪'));

  const dsrItems = decodeMetricsToPlainPersian(
    'DSR 92% | سقف مجاز 7.5% | HRP σ=11.58%',
    'FOUR_PILLAR',
    'PILLAR4_HRP_META_DSR'
  );
  assert.equal(dsrItems.length, 2);
  assert.ok(dsrItems[0].termFa.includes('DSR'));
  assert.ok(dsrItems[1].termFa.includes('HRP'));

  const gsrItems = decodeMetricsToPlainPersian(
    'T=28 · GSR Z=+1.8 · Lag Gold',
    'CORE_V32',
    'نقران'
  );
  assert.equal(gsrItems.length, 3);
  assert.ok(gsrItems.some((i) => i.termFa.includes('GSR')));
  assert.ok(gsrItems.some((i) => i.termFa.includes('جاماندگی')));
});
