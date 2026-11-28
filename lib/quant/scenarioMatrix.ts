import {
  computeV314Gates,
  evaluateV314RealityCheck,
  PrecomputedMarket,
  runBacktest,
} from './backtestEngine';
import {
  BacktestResult,
  DataCoverageAuditRow,
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_V31_CHECKBOXES,
  FeatureFlags,
  V31Checkboxes,
} from './types';

export interface ScenarioSpec {
  id: string;
  nameFa: string;
  codeKey: string;
  group: 'core' | 'ablation' | 'audit';
  descriptionFa: string;
  flags: FeatureFlags;
}

export interface ScenarioRunRow {
  spec: ScenarioSpec;
  result: BacktestResult;
  deltaCagrVsBase: number;
  deltaMaxDdVsBase: number;
}

function makeV31Flags(
  overrides: Partial<FeatureFlags> = {},
  checkboxOverrides: Partial<V31Checkboxes> = {}
): FeatureFlags {
  const checkboxes: V31Checkboxes = {
    ...DEFAULT_V31_CHECKBOXES,
    ...checkboxOverrides,
  };
  return {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    USE_V30_ZONE_THERMOMETER: false,
    USE_V28_1_HYBRID_KISS: false,
    USE_RELATIVE_GOLD_ROTATION: false,
    KISS_CORE_ONLY: false,
    USE_FIXED_INCOME_ETF: true,
    STRICT_T_PLUS_1: true,
    PARAM_SENSITIVITY_10PCT: false,
    ...overrides,
    v31Checkboxes: checkboxes,
  };
}

export const ALL_BACKTEST_SCENARIOS: ScenarioSpec[] = [
  {
    id: 'v31_core',
    nameFa: 'بنکدار آنلاین V31.4 طلا-محور (خانه طلا ۶۰٪/کف ۴۵٪ + سپر اخزا ۱۵٪ + لیدرهای بورس ۲۵٪ + زعفران ۱۰٪)',
    codeKey: 'V31_4_GOLD_HOME',
    group: 'core',
    descriptionFa:
      'موتور واحد V31.4 طلا-محور (Gold-Home) با آستانه‌های رُند قفل‌شده (مضرب ۵ و ۱۰ بدون برازش تاریخی): هسته شمش طلا ۶۰٪ (شروع ۷۰٪، کف سخت ۴۵٪، اصلاح ۱۵٪ در ≥۷۵٪ یا حباب ≥۱۲٪)، سپر چابک اخزا ۱۵٪ (کف ۱۰٪، سقف نرم ۲۰٪)، تأمین مستقیم طلا→بورس (زیر SMA90 نسبی به طلا) و بازگشت مستقیم به طلا، لیدرهای منتخب بورس ۲۵٪ (۴ صندوق بخشی + ۵ لیدر صادراتی بدون تک‌سهم‌های ضعیف و با خروج نامتقارن EMA20/استاپ ۱۰٪/دماسنج ≥۹۰ بدون بستن اجباری ۱۰ روزه)، زعفران فصلی ۱۰٪ و باکت اهرمی ۵٪ خاموش پیش‌فرض.',
    flags: makeV31Flags({ PARAM_SENSITIVITY_10PCT: true }),
  },
  {
    id: 'v31_pessimistic_3pct_stress',
    nameFa: 'V31.4 استرس‌تست بدبینانه ۳٪ رفت‌وبرگشت (۱.۵٪ هر سر + ADTV 10% + قفل صف)',
    codeKey: 'V31_PESSIMISTIC_3PCT_STRESS',
    group: 'audit',
    descriptionFa:
      'ممیزی استرس‌تست بدبینانه روی موتور V31.4 طلا-محور با ۱.۵٪ اصطکاک قطعی هر سر (۳٪ رفت‌وبرگشت روی سهام، صندوق بخشی، زعفران و چرخش طلا) همراه با سقف ADTV 10% و تعویق ۵ جلسه‌ای قفل صف فروش.',
    flags: makeV31Flags({
      STRESS_PESSIMISTIC_3PCT_RT: true,
      STRESS_BRUTAL_5PCT_RT: false,
    }),
  },
  {
    id: 'v31_brutal_5pct_stress',
    nameFa: 'V31.4 استرس‌تست خشن ۵٪ رفت‌وبرگشت (۲.۵٪ هر سر + ADTV 10% + قفل صف فروش)',
    codeKey: 'V31_BRUTAL_5PCT_STRESS',
    group: 'audit',
    descriptionFa:
      'سخت‌ترین آزمون بقا روی موتور V31.4 طلا-محور با ۲.۵٪ اصطکاک قطعی هر سر (۵٪ رفت‌وبرگشت در همه سفارش‌ها و چرخش‌های طلا)، ظرفیت ADTV 10%، تعویق قفل صف و سنجش شارپ واقعی پس از کسر نرخ اخزا.',
    flags: makeV31Flags({
      STRESS_PESSIMISTIC_3PCT_RT: false,
      STRESS_BRUTAL_5PCT_RT: true,
    }),
  },
  {
    id: 'v31_no_leveraged_sniper',
    nameFa: 'V31.4 با باکت اهرمی ۵٪ (آزمون افزودن اهرمی اختیاری)',
    codeKey: 'V31_WITH_LEVERAGED_5PCT',
    group: 'ablation',
    descriptionFa:
      'روشن کردن باکت ۵ اختیاری (صندوق‌های اهرمی با سقف ۵٪، شرط ≤۳۰ + BPR≥۱.۰ + استاپ ۱۰٪ + حد زمان ۳۰ روزه) روی موتور V31.4 برای سنجش اثر خالص افزودن اهرمی به معماری طلا-محور.',
    flags: makeV31Flags({}, { enableLeveragedSniper: true }),
  },
  {
    id: 'v31_with_single_stocks',
    nameFa: 'V31.4 بدون ۵ لیدر صادراتی (فقط ۴ صندوق بخشی عمیق بدون تک‌سهم)',
    codeKey: 'V31_ETF_ONLY_NO_CURATED_LEADERS',
    group: 'ablation',
    descriptionFa:
      'خاموش کردن ۵ لیدر صادراتی منتخب (فملی، فولاد، نوری، شپدیس، شپنا) و محدود کردن باکت بورس به ۴ صندوق بخشی عمیق (پالایش، پتروآگاه، استیل، متال) برای سنجش سهم خالص لیدرهای صادراتی.',
    flags: makeV31Flags({}, { enableIndividualStocks: false }),
  },
  {
    id: 'v31_no_mechanical_alarms',
    nameFa: 'V31.4 بدون ۵ آلارم مکانیکی و تقویت‌کننده اطمینان (آزمون اثر آلارم‌ها)',
    codeKey: 'V31_NO_MECHANICAL_ALARMS',
    group: 'ablation',
    descriptionFa:
      'خاموش کردن آلارم‌های تخفیف NAV، شکاف دوگانه ارز ≥۳۵٪، پنجره تسویه اعتبار فصلی و ریزساختار OWN برای سنجش اثر تقویت‌کننده اطمینان و افزایش پله ۱ (۵۰٪→۶۰٪).',
    flags: makeV31Flags(
      {},
      {
        enableNavDiscountAlarm: false,
        enableDualFxSpreadAlarm: false,
        enableMarginSettlementAlarm: false,
        enableOwnMicrostructureAlarms: false,
      }
    ),
  },
  {
    id: 'v31_no_brake_or_guards',
    nameFa: 'V31.4 بدون ترمز افت ۲ مرحله‌ای و قفل مجمع/صف (آزمون اثر حفاظ‌ها)',
    codeKey: 'V31_NO_BRAKE_OR_GUARDS',
    group: 'ablation',
    descriptionFa:
      'خاموش کردن قفل ۵ روز پیش / ۴ روز پس از مجمع، تشخیص ۴ اثرانگشت صف/تله پایانی و ترمز افت سرمایه (-۱۲٪ / -۱۶٪) برای اندازه‌گیری نقش حفاظ‌ها در کاهش Max DD و MAE.',
    flags: makeV31Flags({}, { enableProtectionsAndBrake: false }),
  },
];

export function runAllBacktestScenarios(
  ctx: PrecomputedMarket,
  customV31Checkboxes?: V31Checkboxes
): ScenarioRunRow[] {
  const rawResults = ALL_BACKTEST_SCENARIOS.map((spec) => {
    const flags =
      spec.id === 'v31_core' && customV31Checkboxes
        ? {
            ...spec.flags,
            v31Checkboxes: { ...DEFAULT_V31_CHECKBOXES, ...customV31Checkboxes },
          }
        : spec.flags;
    return {
      spec,
      result: runBacktest(ctx, flags),
    };
  });

  const baseRow = rawResults.find((r) => r.spec.id === 'v31_core') ?? rawResults[0];
  const stress5Row = rawResults.find((r) => r.spec.id === 'v31_brutal_5pct_stress');
  if (baseRow && !baseRow.result.blocked && baseRow.result.v31Audit) {
    const ablationResults = rawResults
      .filter((r) =>
        r.spec.id === 'v31_no_leveraged_sniper' ||
        r.spec.id === 'v31_with_single_stocks' ||
        r.spec.id === 'v31_no_mechanical_alarms'
      )
      .map((r) => ({ id: r.spec.id, finalEquity: r.result.finalEquity }));
    const gateOpts = {
      stress5Result: stress5Row?.result ?? null,
      ablationResults,
      sensitivity: baseRow.result.sensitivity,
    };
    const gates = computeV314Gates(baseRow.result, gateOpts);
    baseRow.result.v31Audit.v314Gates = gates;
    baseRow.result.v31Audit.v313Gates = gates;
    baseRow.result.v31Audit.realityCheck = evaluateV314RealityCheck(baseRow.result, gateOpts);
  }

  const baseCagr = baseRow?.result.cagrPct ?? 0;
  const baseDd = baseRow?.result.maxDdPct ?? 0;

  return rawResults.map(({ spec, result }) => ({
    spec,
    result,
    deltaCagrVsBase: Number((result.cagrPct - baseCagr).toFixed(2)),
    deltaMaxDdVsBase: Number((result.maxDdPct - baseDd).toFixed(2)),
  }));
}

function fmtB(val: number): string {
  return (val / 1_000_000_000).toFixed(2);
}

export function formatDataCoverageAuditMarkdown(auditRows: DataCoverageAuditRow[]): string[] {
  const lines: string[] = [];
  lines.push('## ۱. جدول ممیزی ورودی‌های واقعی (Data Coverage Audit)');
  lines.push(
    '| نام نماد / سری | وضعیت (REAL / MISSING) | نام فایل دقیقِ خوانده‌شده | تعداد سطر واقعی | تاریخ شروع | تاریخ پایان | پرش‌های تعدیل‌نشده |'
  );
  lines.push('|---|---|---|---:|---|---|---:|');
  for (const row of auditRows) {
    const fileDesc = row.ownFileName
      ? `${row.exactFileName} + ${row.ownFileName}`
      : row.exactFileName;
    const startStr = row.status === 'REAL' ? `${row.startJDate} (${row.startDate})` : '—';
    const endStr = row.status === 'REAL' ? `${row.endJDate} (${row.endDate})` : '—';
    lines.push(
      `| ${row.symbolOrSeries} | ${row.status} | ${fileDesc} | ${row.rowCount} | ${startStr} | ${endStr} | ${row.unadjustedJumps} |`
    );
  }
  return lines;
}

export function formatAiAnalysisMarkdown(
  rows: ScenarioRunRow[],
  baselineWithSens?: BacktestResult,
  ctx?: PrecomputedMarket
): string {
  const v31Core = rows.find((r) => r.spec.id === 'v31_core');
  const v31Stress3 = rows.find((r) => r.spec.id === 'v31_pessimistic_3pct_stress');
  const v31Stress5 = rows.find((r) => r.spec.id === 'v31_brutal_5pct_stress');
  const v31LevAlt = rows.find((r) => r.spec.id === 'v31_no_leveraged_sniper');
  const primary = baselineWithSens && !baselineWithSens.blocked
    ? baselineWithSens
    : v31Core?.result ?? rows[0]?.result;
  const auditRows = ctx?.auditRows ?? primary?.auditRows ?? [];
  const lines: string[] = [];

  lines.push('# گزارش ممیزی‌محور بنکدار آنلاین V31.4 Gold-Home (Banker Online V31.4 Gold-Home — Strict Real-Data Mode)');
  lines.push('- **حالت داده**: `ONLY_REAL_UPLOADED_DATA = True` (دیتای مصنوعی کاملاً غیرفعال است)');
  lines.push('- **معماری یکپارچه V31.4 طلا-محور**: خانه طلا ۶۰٪ (شروع ۷۰٪، کف سخت ۴۵٪) + سپر چابک اخزا ۱۵٪ (سقف نرم ۲۰٪) + لیدرهای منتخب بورس ۲۵٪ (۴ صندوق بخشی + ۵ لیدر صادراتی با خروج نامتقارن EMA20/استاپ ۱۰٪/دماسنج ≥۹۰) + زعفران فصلی ۱۰٪ + باکت اهرمی اختیاری ۵٪ + تأمین مستقیم طلا→بورس و بازگشت مستقیم به طلا + اجرای قطعی T+1');
  lines.push('- **سرمایه پایه**: ۶۶ میلیارد تومان');
  if (primary && !primary.blocked) {
    lines.push(
      `- **شاخص مرجع طلا**: ${primary.goldBenchmarkSymbol ?? '—'} | **بازه همپوشانی واقعی**: ${primary.overlapStartJDate} (${primary.overlapStartDate}) تا ${primary.overlapEndJDate} (${primary.overlapEndDate})`
    );
  }
  lines.push('');

  lines.push(...formatDataCoverageAuditMarkdown(auditRows));
  lines.push('');

  if (!primary || primary.blocked) {
    lines.push('## ⛔ وضعیت اجرا: متوقف‌شده در دروازه داده واقعی');
    lines.push(
      `> **دلیل توقف**: ${
        ctx?.blockedReason ??
        primary?.blockReason ??
        'فایل واقعی شاخص مرجع طلا (عیار، کهربا یا لوتوس) بارگذاری نشده است.'
      }`
    );
    return lines.join('\n');
  }

  lines.push(`## ۲. ماتریس مقایسه سناریوهای بنکدار آنلاین V31.4 طلا-محور (${rows.length.toLocaleString('fa-IR')} سناریو)`);
  lines.push('| ردیف | سناریو | کلید تنظیمات | CAGR (%) | Real CAGR (%) | Gold CAGR (%) | Win Rate (%) | Max DD (%) | شارپ اخزا | ارزش نهایی (B) | مستمری (B) | معاملات | ΔCAGR vs V31.4 |');
  lines.push('|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');

  rows.forEach((r, idx) => {
    const res = r.result;
    const trueSharpe = res.v31Audit?.trueAkhzaSharpeRatio ?? res.sharpeRatio;
    lines.push(
      `| ${idx + 1} | ${r.spec.nameFa} | \`${r.spec.codeKey}\` | ${res.cagrPct.toFixed(1)}% | ${res.realCagrPct.toFixed(1)}% | ${res.goldCagrPct.toFixed(1)}% | ${res.winRatePct.toFixed(1)}% | -${res.maxDdPct.toFixed(1)}% | ${trueSharpe.toFixed(2)} | ${fmtB(res.finalEquity)} B | ${fmtB(res.totalPensionPaid)} B | ${res.totalTrades} | ${r.deltaCagrVsBase >= 0 ? '+' : ''}${r.deltaCagrVsBase.toFixed(1)}% |`
    );
  });

  const va = primary.v31Audit;
  const va3 = v31Stress3?.result.v31Audit;
  const va5 = v31Stress5?.result.v31Audit;
  const vaLev = v31LevAlt?.result.v31Audit;

  if (va) {
    lines.push('');
    lines.push('## ۳. ممیزی تخصصی V31.4 طلا-محور (عادی، استرس ۳٪ و ۵٪ در برابر سبد ۶۶/۳۴ و ۱۰۰٪ طلا)');
    lines.push('| شاخص ممیزی V31.4 | V31.4 اصلی | V31.4 استرس ۳٪ RT | V31.4 استرس ۵٪ RT | V31.4 با اهرمی ۵٪ | بنچمارک ۱۰۰٪ طلا | سبد غیرفعال ۶۶/۳۴ |');
    lines.push('|---|---:|---:|---:|---:|---:|---:|');
    lines.push(`| CAGR اسمی (%) | ${primary.cagrPct.toFixed(1)}% | ${v31Stress3 ? v31Stress3.result.cagrPct.toFixed(1) + '%' : '—'} | ${v31Stress5 ? v31Stress5.result.cagrPct.toFixed(1) + '%' : '—'} | ${v31LevAlt ? v31LevAlt.result.cagrPct.toFixed(1) + '%' : '—'} | ${primary.goldCagrPct.toFixed(1)}% | ${va.passive6634CagrPct.toFixed(1)}% |`);
    lines.push(`| ارزش نهایی (میلیارد تومان) | ${fmtB(primary.finalEquity)} B | ${v31Stress3 ? fmtB(v31Stress3.result.finalEquity) + ' B' : '—'} | ${v31Stress5 ? fmtB(v31Stress5.result.finalEquity) + ' B' : '—'} | ${v31LevAlt ? fmtB(v31LevAlt.result.finalEquity) + ' B' : '—'} | ${fmtB(primary.finalGoldBenchmark)} B | ${fmtB(va.passive6634FinalEquity)} B |`);
    lines.push(`| حداکثر افت سرمایه (Max DD) | -${primary.maxDdPct.toFixed(1)}% | ${v31Stress3 ? '-' + v31Stress3.result.maxDdPct.toFixed(1) + '%' : '—'} | ${v31Stress5 ? '-' + v31Stress5.result.maxDdPct.toFixed(1) + '%' : '—'} | ${v31LevAlt ? '-' + v31LevAlt.result.maxDdPct.toFixed(1) + '%' : '—'} | -${primary.goldMaxDdPct.toFixed(1)}% | — |`);
    lines.push(`| شارپ واقعی (منهای اخزا) | ${va.trueAkhzaSharpeRatio.toFixed(2)} | ${va3 ? va3.trueAkhzaSharpeRatio.toFixed(2) : '—'} | ${va5 ? va5.trueAkhzaSharpeRatio.toFixed(2) : '—'} | ${vaLev ? vaLev.trueAkhzaSharpeRatio.toFixed(2) : '—'} | — | — |`);
    lines.push(`| حداکثر افت باز واقعی (Fixed MAE) | -${va.maxOpenDrawdownMaePct.toFixed(1)}% (${va.maeWorstTicker ?? '—'}) | ${va3 ? '-' + va3.maxOpenDrawdownMaePct.toFixed(1) + '%' : '—'} | ${va5 ? '-' + va5.maxOpenDrawdownMaePct.toFixed(1) + '%' : '—'} | ${vaLev ? '-' + vaLev.maxOpenDrawdownMaePct.toFixed(1) + '%' : '—'} | — | — |`);
    lines.push(`| معاملات اهرمی ۵٪ / حد زمان ۳۰ روزه / سود مستقل اهرمی | ${va.leveragedSniperTradesCount} / ${va.leveragedTimeStopExitsCount} / ${fmtB(va.leveragedBucketStandalonePnlToman)} B | ${va3 ? `${va3.leveragedSniperTradesCount} / ${va3.leveragedTimeStopExitsCount} / ${fmtB(va3.leveragedBucketStandalonePnlToman)} B` : '—'} | ${va5 ? `${va5.leveragedSniperTradesCount} / ${va5.leveragedTimeStopExitsCount} / ${fmtB(va5.leveragedBucketStandalonePnlToman)} B` : '—'} | ${vaLev ? `${vaLev.leveragedSniperTradesCount} / ${vaLev.leveragedTimeStopExitsCount} / ${fmtB(vaLev.leveragedBucketStandalonePnlToman)} B` : '—'} | — | — |`);
    lines.push(`| میانه نگهداری کمپین / بازده سالانه کمپین / کمپین‌های بسته‌شده | ${va.medianCampaignHoldDays.toFixed(1)} روز / ${va.annualizedCampaignReturnPct.toFixed(1)}% / ${va.totalClosedCampaigns} | ${va3 ? `${va3.medianCampaignHoldDays.toFixed(1)} روز / ${va3.annualizedCampaignReturnPct.toFixed(1)}% / ${va3.totalClosedCampaigns}` : '—'} | ${va5 ? `${va5.medianCampaignHoldDays.toFixed(1)} روز / ${va5.annualizedCampaignReturnPct.toFixed(1)}% / ${va5.totalClosedCampaigns}` : '—'} | — | — | — |`);
    lines.push(`| سرریز ADTV 10% / حذف خرده‌فروش <100M / تله پایانی | ${va.adtv10SpilloverOrders} / ${va.dustOrdersEliminatedCount} / ${va.eodPumpTrapsBlocked} | ${va3 ? `${va3.adtv10SpilloverOrders} / ${va3.dustOrdersEliminatedCount} / ${va3.eodPumpTrapsBlocked}` : '—'} | ${va5 ? `${va5.adtv10SpilloverOrders} / ${va5.dustOrdersEliminatedCount} / ${va5.eodPumpTrapsBlocked}` : '—'} | — | — | — |`);
    lines.push(`| جمع تفکیک سود و زیان / پیوستگی نوروز | ${va.pnlAttributionSumPct.toFixed(1)}% / ${va.nowruzContinuityVerified ? 'تاییدشده' : 'بررسی شود'} (شکاف ${va.nowruzMaxGapPct}%) | — | — | — | — | — |`);

    if (va.oosValidation?.available) {
      const oos = va.oosValidation;
      lines.push('');
      lines.push(`## ۴. آزمون کور خارج از نمونه (${oos.windowStartJDate} تا ${oos.windowEndJDate} — ${oos.tradingDays} روز معاملاتی)`);
      lines.push('| رقیب آزمون کور | CAGR (%) | بازده کل (%) | Max DD (%) | ارزش نهایی (B) |');
      lines.push('|---|---:|---:|---:|---:|');
      lines.push(`| بنکدار آنلاین V31.4 | ${oos.v31CagrPct.toFixed(1)}% | ${oos.v31TotalReturnPct.toFixed(1)}% | -${oos.v31MaxDdPct.toFixed(1)}% | ${fmtB(oos.v31FinalEquity)} B |`);
      lines.push(`| V31.4 استرس خشن ۵٪ | ${oos.v31Stress5CagrPct.toFixed(1)}% | ${oos.v31Stress5TotalReturnPct.toFixed(1)}% | -${oos.v31Stress5MaxDdPct.toFixed(1)}% | ${fmtB(oos.v31Stress5FinalEquity)} B |`);
      lines.push(`| سبد غیرفعال ۶۶/۳۴ طلا-اخزا | ${oos.passive6634CagrPct.toFixed(1)}% | ${oos.passive6634TotalReturnPct.toFixed(1)}% | — | ${fmtB(oos.passive6634FinalEquity)} B |`);
      lines.push(`| بنچمارک ۱۰۰٪ طلا | ${oos.gold100CagrPct.toFixed(1)}% | ${oos.gold100TotalReturnPct.toFixed(1)}% | -${oos.gold100MaxDdPct.toFixed(1)}% | ${fmtB(oos.gold100FinalEquity)} B |`);
    }
  }

  lines.push('');
  lines.push('## ۵. تفکیک سود و زیان بنکدار آنلاین V31 (PnL Attribution — جمع ۱۰۰٪)');
  lines.push('| منبع درآمد | سود/زیان خالص (B تومان) | سهم از کل سود (%) | تعداد خروج | Win Rate (%) |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const p of primary.pnlAttribution) {
    lines.push(
      `| ${p.source} | ${fmtB(p.realizedAndUnrealizedPnl)} B | ${p.contributionPct.toFixed(1)}% | ${p.tradesCount} | ${p.tradesCount > 0 ? p.winRatePct.toFixed(1) + '%' : '—'} |`
    );
  }

  if (primary.yearlyPerformance.length > 0) {
    lines.push('');
    lines.push('## ۶. عملکرد سال‌به‌سال بنکدار آنلاین V31');
    lines.push('| سال شمسی | بازده اسمی V31 | بازده طلا | تورم CPI (فقط گزارش) | بازده واقعی V31 | بازده واقعی طلا | Max DD سال | معاملات |');
    lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const y of primary.yearlyPerformance) {
      lines.push(
        `| ${y.jalaliYear} | ${y.strategyReturnPct >= 0 ? '+' : ''}${y.strategyReturnPct.toFixed(1)}% | ${y.goldReturnPct >= 0 ? '+' : ''}${y.goldReturnPct.toFixed(1)}% | +${y.cpiInflationPct.toFixed(1)}% | ${y.realStrategyReturnPct >= 0 ? '+' : ''}${y.realStrategyReturnPct.toFixed(1)}% | ${y.realGoldReturnPct >= 0 ? '+' : ''}${y.realGoldReturnPct.toFixed(1)}% | -${y.maxDrawdownPct.toFixed(1)}% | ${y.tradesCount} |`
      );
    }
  }

  const sens = primary.sensitivity ?? [];
  if (sens.length > 0) {
    lines.push('');
    lines.push('## ۷. آزمون حساسیت ±۱۰٪ آستانه‌ها (sensitivity10Pct)');
    lines.push('| سناریو حساسیت | CAGR اسمی | انحراف از مبنا | Max DD | Win Rate |');
    lines.push('|---|---:|---:|---:|---:|');
    for (const s of sens) {
      lines.push(
        `| ${s.label} | ${s.cagrPct.toFixed(1)}% | ${s.deltaCagrPct >= 0 ? '+' : ''}${s.deltaCagrPct.toFixed(1)}% | -${s.maxDdPct.toFixed(1)}% | ${s.winRatePct.toFixed(1)}% |`
      );
    }
  }

  return lines.join('\n');
}
