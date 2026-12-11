/**
 * Pure, deterministic Persian Plain-Language Execution Playbook Builder
 * Translates quantitative signals, indicators, tranches, ownership rules,
 * funding sources, and safety guardrails into effortless, crystal-clear Persian
 * for the expanded "جزئیات کامل" drawer in the Unified Live Signals Table.
 */

export type PlaybookRowLayer =
  | 'CORE_V32'
  | 'ACADEMIC_70B'
  | 'FOUR_PILLAR'
  | 'SILVER_PROMPT';

export interface SignalPlaybookInput {
  layer: PlaybookRowLayer;
  moduleId: string;
  moduleNameFa: string;
  layerLabelFa: string;
  symbol: string;
  action: 'BUY' | 'SELL' | 'HOLD';
  actionable: boolean;
  isOn: boolean;
  vetoActive: boolean;
  isSwitchAction?: boolean;
  heldShares: number;
  priceToman: number;
  score: number;
  winProbPct: number | null;
  recommendedToman: number;
  recommendedShares: number;
  portfolioPct: number;
  trancheSplitsPct: number[];
  trancheAmountsToman: number[];
  trancheScheduleFa: string;
  trancheTimingFa: string;
  metricValueText: string;
  commandFa: string;
  rationaleFa: string;
  fundingRuleFa: string;
  riskVetoNoteFa?: string;
  citationShort: string;
  auditSubtextFa: string;
  adtvParticipationPct?: number | null;
  liquiditySummaryFa?: string;
  perCapitaLabelFa?: string;
  antiTrapReasonFa?: string | null;
}

export interface TranchePlaybookStep {
  stepNumber: number;
  labelFa: string;
  pct: number;
  amountToman: number;
  shares: number;
  whenToExecuteFa: string;
  orderRuleFa: string;
}

export interface DecodedIndicatorItem {
  termFa: string;
  rawValue: string;
  plainMeaningFa: string;
}

export interface SignalDetailPlaybook {
  headlineFa: string;
  plainSummaryFa: string;
  ownershipExplanationFa: string;
  executionWindowFa: string;
  trancheSteps: TranchePlaybookStep[];
  decodedIndicators: DecodedIndicatorItem[];
  fundingPlanFa: string;
  exitAndRiskPlanFa: string;
  doNotExecuteIfFa: string[];
  copyableInstructionTextFa: string;
}

function fmtTomanFa(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) {
    return `${(val / 1_000_000_000).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} میلیارد تومان`;
  }
  if (abs >= 1_000_000) {
    return `${Math.round(val / 1_000_000).toLocaleString('en-US')} میلیون تومان`;
  }
  return `${Math.round(val).toLocaleString('en-US')} تومان`;
}

/**
 * Decodes technical quant / TSE metrics embedded in `metricValueText`
 * into plain, everyday Persian explanations so any user understands them immediately.
 */
export function decodeMetricsToPlainPersian(
  metricValueText: string,
  layer: PlaybookRowLayer,
  moduleId: string
): DecodedIndicatorItem[] {
  const text = (metricValueText || '').trim();
  const items: DecodedIndicatorItem[] = [];

  // 1. Thermometer (T=...)
  const thermMatch = text.match(/T=([0-9]+(?:\.[0-9]+)?)/i);
  if (thermMatch) {
    const tVal = Number(thermMatch[1]);
    const zoneDesc =
      tVal <= 30
        ? 'منطقه کف و ارزندگی بسیار بالا (فشار فروش تخلیه شده)'
        : tVal <= 50
          ? 'منطقه متعادل و مستعد خرید پله‌ای'
          : tVal <= 75
            ? 'منطقه رشد کرده (نیاز به احتیاط در ورود جدید)'
            : 'منطقه داغ و هیجانی سقف (آماده سودگیری روی سهام موجود)';
    items.push({
      termFa: 'دماسنج موقعیت قیمتی (T)',
      rawValue: `${tVal.toFixed(0)} از 100`,
      plainMeaningFa: `نشان می‌دهد قیمت نسبت به سقف و کف دوره‌اش کجاست (۰ یعنی کف کامل، ۱۰۰ یعنی سقف داغ). عدد فعلی یعنی: ${zoneDesc}.`,
    });
  }

  // 2. GSR Z-Score (Silver vs Gold)
  const gsrMatch = text.match(/GSR\s*Z=([+-]?[0-9]+(?:\.[0-9]+)?)/i);
  if (gsrMatch) {
    const zVal = Number(gsrMatch[1]);
    items.push({
      termFa: 'نسبت طلا به نقره (GSR Z-Score)',
      rawValue: `Z = ${gsrMatch[1]}`,
      plainMeaningFa:
        zVal >= 1.5
          ? 'نقره نسبت به طلا به‌شدت ارزان و جامانده است؛ از نظر تاریخی زمان جذابی برای ورود پله‌ای به اسلیو نقره است.'
          : zVal <= -1.2
            ? 'نقره نسبت به طلا گران شده است؛ اگر در سبد نقره دارید، زمان بررسی سودگیری یا تبدیل به طلا است.'
            : 'نسبت قیمت طلا به نقره در محدوده طبیعی خودش قرار دارد و واگرایی افراطی ندارد.',
    });
  }

  // 3. Lag Gold
  if (/Lag Gold/i.test(text)) {
    items.push({
      termFa: 'جاماندگی از میانگین ۹۰ روزه طلا',
      rawValue: 'جامانده از طلا',
      plainMeaningFa:
        'این نماد در ۹۰ روز گذشته نسبت به رشد طلا عقب مانده و ارزان‌تر شده است؛ به همین دلیل اجازه تأمین نقد از مازاد طلا (بالای کف ۴۵٪) را هم دریافت می‌کند.',
    });
  }

  // 4. NAV Discount / Bubble
  const navMatch = text.match(/NAV\s*([+-]?[0-9]+(?:\.[0-9]+)?)%/i);
  if (navMatch) {
    const navVal = Number(navMatch[1]);
    items.push({
      termFa: 'فاصله قیمت از ارزش ذاتی صندوق (NAV)',
      rawValue: `${navMatch[1]}%`,
      plainMeaningFa:
        navVal < 0
          ? `قیمت تابلو ${Math.abs(navVal).toFixed(1)}٪ ارزان‌تر از ارزش واقعی دارایی‌های داخل صندوق معامله می‌شود (تخفیف مثبت برای خریدار).`
          : `قیمت تابلو ${navVal.toFixed(1)}٪ گران‌تر از ارزش واقعی دارایی‌های صندوق است (حباب مثبت؛ مناسب احتیاط در خرید یا فروش روی موجودی).`,
    });
  }

  // 5. BPR (Buyer Power Ratio)
  const bprMatch = text.match(/BPR\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (bprMatch) {
    const bprVal = Number(bprMatch[1]);
    items.push({
      termFa: 'قدرت خریدار حقیقی به فروشنده (BPR)',
      rawValue: bprVal.toFixed(2),
      plainMeaningFa:
        bprVal >= 1.25
          ? 'سرانه خرید هر کد حقیقی به‌طور محسوسی بزرگ‌تر از سرانه فروش است؛ نشانه ورود پول درشت و باکیفیت.'
          : bprVal <= 0.85
            ? 'قدرت فروشندگان حقیقی بیشتر از خریداران است؛ ورود هیجانی می‌تواند با افت کوتاه‌مدت همراه شود.'
            : 'توازن تقریباً برابر میان قدرت خریداران و فروشندگان حقیقی برقرار است.',
    });
  }

  // 6. Z-Score (NAV Arbitrage / Stat Arb)
  const zOnlyMatch = !gsrMatch ? text.match(/\bZ\s*=\s*([+-]?[0-9]+(?:\.[0-9]+)?)/i) : null;
  if (zOnlyMatch) {
    const zVal = Number(zOnlyMatch[1]);
    items.push({
      termFa: 'انحراف معیار قیمت از میانگین (Z-Score)',
      rawValue: `Z = ${zOnlyMatch[1]}`,
      plainMeaningFa:
        zVal <= -1.25
          ? 'قیمت به شکل غیرعادی زیر میانگین ۴۰ روزه خود افت کرده و دچار تخفیف آربیتراژی شده است (فرصت خرید).'
          : zVal >= 1.55
            ? 'قیمت به شکل غیرعادی بالای میانگین خود حباب گرفته است (اگر در سبد دارید زمان فروش است؛ وگرنه فقط صبر کنید).'
            : 'قیمت در باند طبیعی نوسان خود قرار دارد و هنوز اختلاف حباب کافی برای آربیتراژ شکل نگرفته است.',
    });
  }

  // 7. OFI / VPIN / Hawkes (Pillar 1 Microstructure)
  const ofiMatch = text.match(/OFI\s*([+-]?[0-9]+(?:\.[0-9]+)?)/i);
  if (ofiMatch) {
    const ofiVal = Number(ofiMatch[1]);
    items.push({
      termFa: 'فشار جریان سفارش ۵ ردیف (OFI)',
      rawValue: ofiMatch[1],
      plainMeaningFa:
        ofiVal >= 0.8
          ? 'تقاضا در ۵ ردیف اول تابلو قوی‌تر از عرضه است و خریداران با حجم واقعی پشت مظنه ایستاده‌اند.'
          : ofiVal <= -0.8
            ? 'فشار فروش در عمق ۵ ردیف تابلو غالب است و بهتر است با عجله خرید نشود.'
            : 'جریان سفارش‌ها در ۵ ردیف اول متعادل است و برتری شدید خریدار یا فروشنده دیده نمی‌شود.',
    });
  }

  const vpinMatch = text.match(/VPIN\s*([0-9]+(?:\.[0-9]+)?)%/i);
  if (vpinMatch) {
    const vpinVal = Number(vpinMatch[1]);
    items.push({
      termFa: 'شاخص سمّیت جریان سفارش و لغزش (VPIN)',
      rawValue: `${vpinVal.toFixed(0)}%`,
      plainMeaningFa:
        vpinVal >= 70
          ? 'احتمال حضور معامله‌گران آگاه و نوسان ناگهانی بسیار بالاست؛ به همین دلیل سیستم ورود یکجا را ممنوع و پله‌بندی یا وتو را فعال می‌کند.'
          : 'جریان معاملات سالم است و ریسک لغزش قیمتی غیرعادی پایین است.',
    });
  }

  const hawkesMatch = text.match(/Hawkes\s*n=([0-9]+(?:\.[0-9]+)?)/i);
  if (hawkesMatch) {
    const nVal = Number(hawkesMatch[1]);
    items.push({
      termFa: 'ضریب آبشار صف هاوکز (Hawkes n)',
      rawValue: `n = ${hawkesMatch[1]}`,
      plainMeaningFa:
        nVal >= 0.85
          ? 'سفارش‌ها به‌صورت زنجیره‌ای همدیگر را تحریک می‌کنند (ریسک قفل شدن ناگهانی صف خرید یا فروش بسیار بالاست).'
          : 'شکل‌گیری صف آبشاری دیده نمی‌شود و اجرای آرام سفارش روی تابلو امکان‌پذیر است.',
    });
  }

  // 8. HMM P(Shock) & Kalman Beta (Pillar 2)
  const shockMatch = text.match(/P\(Shock\)\s*([0-9]+(?:\.[0-9]+)?)%/i);
  if (shockMatch) {
    const sVal = Number(shockMatch[1]);
    items.push({
      termFa: 'احتمال ورود به فاز استرس بازار (HMM)',
      rawValue: `${sVal.toFixed(0)}%`,
      plainMeaningFa:
        sVal >= 65
          ? 'مدل تغییر رژیم مارکوف احتمال بالای تلاطم یا انقباض نرخ بهره را هشدار می‌دهد؛ بودجه خرید جدید ۴۰٪ کم می‌شود.'
          : 'بازار در وضعیت آرام و عادی است و نیازی به فعال‌سازی ترمز اضطراری نیست.',
    });
  }

  const kalmanMatch = text.match(/Kalman\s*β=([+-]?[0-9]+(?:\.[0-9]+)?)/i);
  if (kalmanMatch) {
    items.push({
      termFa: 'حساسیت زنده به دلار (بتای کالمن)',
      rawValue: `β = ${kalmanMatch[1]}`,
      plainMeaningFa:
        'نشان می‌دهد با هر ۱٪ تغییر در نرخ دلار آزاد، این دارایی به‌طور میانگین چند درصد واکنش نشان می‌دهد (به‌روزرسانی روزانه بدون تأخیر).',
    });
  }

  // 9. Codal Forward P/E & Margin of Safety (Pillar 3)
  const peMatch = text.match(/Fwd\s*P\/E\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (peMatch) {
    items.push({
      termFa: 'نسبت قیمت به سود آینده (Forward P/E)',
      rawValue: peMatch[1],
      plainMeaningFa:
        'قیمت فعلی سهم تقسیم بر سود پیش‌بینی‌شده ۱۲ ماه آینده بر اساس گزارش‌های کدال؛ هرچه عدد پایین‌تر (مثلاً زیر ۵) باشد، سهم از نظر بنیادی ارزان‌تر است.',
    });
  }

  const mosMatch = text.match(/حاشیه امنیت\s*([+-]?[0-9]+(?:\.[0-9]+)?)%/);
  if (mosMatch) {
    items.push({
      termFa: 'حاشیه امنیت بنیادی (فاصله تا ارزش ذاتی)',
      rawValue: `${mosMatch[1]}%`,
      plainMeaningFa:
        'درصد تخفیف قیمت فعلی تابلو نسبت به ارزش ذاتی محاسبه‌شده شرکت؛ حاشیه امنیت بالای ۱۴٪ یعنی سهم با تخفیف معناداری معامله می‌شود.',
    });
  }

  // 10. DSR & HRP (Pillar 4)
  const dsrMatch = text.match(/DSR\s*([0-9]+(?:\.[0-9]+)?)%/i);
  if (dsrMatch) {
    items.push({
      termFa: 'آزمون اصالت آماری استراتژی (DSR)',
      rawValue: `${dsrMatch[1]}%`,
      plainMeaningFa:
        'می‌سنجد که سود تاریخی استراتژی واقعی است یا صرفاً حاصل شانس و برازش بیش‌ازحد (Overfitting)؛ عدد بالاتر یعنی اطمینان علمی بیشتر.',
    });
  }

  const hrpMatch = text.match(/HRP\s*σ=([0-9]+(?:\.[0-9]+)?)%/i);
  if (hrpMatch) {
    items.push({
      termFa: 'نوسان سالانه سبد متوازن (HRP σ)',
      rawValue: `${hrpMatch[1]}%`,
      plainMeaningFa:
        'میزان نوسان سالانه سبد پس از توزیع ریسک سلسله‌مراتبی (HRP)؛ هدف کنترل نوسان کل سرمایه بدون تمرکز خطرناک روی یک صنعت است.',
    });
  }

  // 11. VRP / IME / Rights generic fallback if none of the regexes matched
  if (items.length === 0) {
    const fallbackExplanation =
      layer === 'SILVER_PROMPT'
        ? 'برای حفظ دقت ۱۰۰٪ واقعی، هیچ عدد ساختگی برای نقره تولید نمی‌شود؛ به‌محض بارگذاری فایل CSV نقره (نقران، سیلور، نقرآبی یا سیمین)، شاخص‌های GSR و حباب NAV به‌صورت زنده محاسبه می‌شوند.'
        : moduleId === 'VRP_COVERED_CALL'
          ? 'اختلاف نوسان ضمنی اختیار معامله با نوسان واقعی ۲۰ روزه (صرف ریسک نوسان) را می‌سنجد تا فقط روی سهمی که مالک آن هستید، پرمیوم ماهانه امن استخراج کند.'
          : moduleId === 'IME_COMMODITY_LEAD_LAG'
            ? 'شکاف قیمتی بین حرکت کالا/طلا در بورس کالا و واکنش با تأخیر سهام کالایی (مثل فملی و فولاد) را رصد می‌کند.'
            : moduleId === 'RIGHTS_CAPITULATION_REVERSAL'
              ? 'فشار فروش هیجانی و تسلیم فروشندگان (حجم بالا در کف قیمتی) را در روزهای پایانی معاملات حق‌تقدم و سهام شکار می‌کند.'
              : 'شاخص لحظه‌ای این ماژول بر اساس آخرین داده‌های واقعی بارگذاری‌شده محاسبه می‌شود.';
    items.push({
      termFa: 'شاخص پایش فعلی',
      rawValue: text || 'در انتظار داده واقعی',
      plainMeaningFa: fallbackExplanation,
    });
  }

  return items;
}

/**
 * Builds a complete, easy-to-understand Persian execution playbook for any row
 * in the Master Unified Live Signals Table.
 */
export function buildSignalDetailPlaybook(input: SignalPlaybookInput): SignalDetailPlaybook {
  const {
    layer,
    moduleId,
    moduleNameFa,
    layerLabelFa,
    symbol,
    action,
    actionable,
    isOn,
    vetoActive,
    isSwitchAction,
    heldShares,
    priceToman,
    score,
    winProbPct,
    recommendedToman,
    recommendedShares,
    portfolioPct,
    trancheSplitsPct,
    trancheAmountsToman,
    trancheScheduleFa,
    trancheTimingFa,
    metricValueText,
    commandFa,
    rationaleFa,
    fundingRuleFa,
    riskVetoNoteFa,
    auditSubtextFa,
    adtvParticipationPct,
    liquiditySummaryFa,
    perCapitaLabelFa,
    antiTrapReasonFa,
  } = input;

  const heldValueToman = heldShares > 0 && priceToman > 0 ? Math.round(heldShares * priceToman) : 0;

  // 1. Plain-language Headline & Summary
  let headlineFa: string;
  let plainSummaryFa: string;

  if (layer === 'SILVER_PROMPT') {
    headlineFa = 'اسلیو نقره آماده فعال‌سازی است (نیازمند بارگذاری فایل CSV واقعی)';
    plainSummaryFa =
      'کافی است فایل CSV واقعی یکی از صندوق‌های نقره (نقران، سیلور، نقرآبی، نقرما، نقراتی یا سیمین) را از تب «سبد و فایل‌ها» بارگذاری کنید تا خرید پله‌ای، فروش روی موجودی و آربیتراژ حباب نقره همین‌جا فعال شود.';
  } else if (!isOn) {
    headlineFa = `این ماژول (${moduleNameFa}) در حال حاضر خاموش است`;
    plainSummaryFa =
      'چون کلید این استراتژی یا لایه خاموش است، هیچ پیشنهادی روی سبد شما اعمال نمی‌کند و هسته V32.0 بدون تغییر کار می‌کند. هر زمان بخواهید می‌توانید از دکمه «خاموش» در همین ردیف آن را روشن کنید.';
  } else if (vetoActive && !actionable) {
    headlineFa = `توقف احتیاطی (وتوی ریسک) روی «${symbol}» — فعلاً وارد نشوید`;
    plainSummaryFa =
      antiTrapReasonFa ||
      riskVetoNoteFa ||
      'فیلترهای محافظتی (سمّیت سفارش، خطر صف آبشاری یا ریسک کلان) هشدار داده‌اند که الان زمان مناسبی برای ورود نیست؛ صبر کردن در این شرایط از سرمایه شما محافظت می‌کند.';
  } else if (actionable && action === 'BUY') {
    headlineFa = `دستور آماده خرید «${symbol}» — مبلغ ${fmtTomanFa(recommendedToman)} (${portfolioPct.toFixed(1)}٪ از کل سبد) در ${trancheSplitsPct.length} پله`;
    plainSummaryFa = `سیستم با امتیاز ${score}/100${winProbPct !== null ? ` و احتمال برد تقریبی ${winProbPct.toFixed(0)}٪` : ''} پیشنهاد می‌کند حدود ${recommendedShares.toLocaleString('en-US')} سهم «${symbol}» با قیمت مرجع ${Math.round(priceToman).toLocaleString('en-US')} تومان خریداری شود و ورود خود را طبق برنامه پله‌ای زیر تقسیم کنید.`;
  } else if (actionable && action === 'SELL') {
    const verb = isSwitchAction ? 'تبدیل همگن' : 'فروش / کاهش وزن';
    headlineFa = `دستور آماده ${verb} روی «${symbol}» — حداکثر ${recommendedShares.toLocaleString('en-US')} سهم از موجودی شما (${fmtTomanFa(recommendedToman)})`;
    plainSummaryFa = `شما هم‌اکنون مالک ${heldShares.toLocaleString('en-US')} سهم «${symbol}» هستید. این دستور صرفاً بخشی یا تمام دارایی واقعی ثبت‌شده شما را (به ارزش تقریبی ${fmtTomanFa(recommendedToman)} معادل ${portfolioPct.toFixed(1)}٪ سبد) برای حفظ سود یا کاهش ریسک خارج می‌کند.`;
  } else if (symbol === '—') {
    headlineFa = `«${moduleNameFa}» روشن است اما منتظر فایل‌های CSV واقعی بازار است`;
    plainSummaryFa =
      'این استراتژی آماده محاسبه است اما برای تولید سیگنال زنده واقعی، نیاز به بارگذاری فایل‌های قیمت (از جمله یک صندوق طلا و نمادهای بازار) در تب «سبد و فایل‌ها» دارد.';
  } else {
    headlineFa = `وضعیت «${symbol}» در حالت پایش آرام است — امروز معامله‌ای لازم نیست`;
    plainSummaryFa =
      'بازار به‌صورت خودکار رصد می‌شود، اما هنوز قیمت یا شاخص‌ها به نقطه جذاب ورود پله‌ای (یا نقطه خروج روی سهام موجود) نرسیده‌اند. بهترین کار امروز حفظ آرامش و صبر است.';
  }

  // 2. Ownership / Portfolio Holding Status Explanation
  const ownershipExplanationFa =
    layer === 'SILVER_PROMPT'
      ? 'موجودی فعلی نقره: ۰ سهم (هنوز فایل CSV نقره بارگذاری نشده است).'
      : heldShares > 0
        ? `در سبد ثبت‌شده شما هم‌اکنون ${heldShares.toLocaleString('en-US')} سهم «${symbol}»${heldValueToman > 0 ? ` (ارزش تقریبی ${fmtTomanFa(heldValueToman)})` : ''} موجود است؛ بنابراین دستورات فروش یا تبدیل فقط تا سقف همین موجودی مجاز هستند.`
        : `در سبد ثبت‌شده شما هیچ سهمی از «${symbol}» (۰ سهم) موجود نیست؛ به همین دلیل طبق قفل ایمنی مالکیت، سیستم هرگز دستور فروش روی این نماد صادر نمی‌کند و فقط فرصت‌های خرید واقعی را بررسی می‌کند.`;

  // 3. Best Brokerage Execution Window (Tehran Stock Exchange hours)
  const executionWindowFa =
    actionable && (action === 'BUY' || action === 'SELL')
      ? action === 'BUY'
        ? 'ساعت طلایی اجرا در بورس تهران: از ۹:۰۰ تا ۹:۱۵ فقط عمق تابلو و نبود صف خرید را چک کنید؛ سفارش محدود (Limit) پله اول را بین ۹:۱۵ تا ۱۱:۳۰ روی مظنه منطقی بگذارید و در ۱۵ دقیقه پایانی (۱۲:۱۵ تا ۱۲:۳۰) به‌دلیل نوسان مصنوعی پایانی، خرید عجولانه نکنید.'
        : 'ساعت طلایی فروش در بورس تهران: از ۹:۱۰ تا ۱۱:۴۵ در زمان عمق مناسب تابلو به‌صورت سفارش محدود روی مظنه خریداران (بدون هیجان در صف فروش) اقدام کنید و پس از اجرا حتماً معامله را در دفتر حساب ثبت کنید.'
      : 'امروز نیازی به ثبت سفارش در کارگزاری نیست؛ فقط در پایان بازار یا روز کاری بعد وضعیت جدول را دوباره چک کنید.';

  // 4. Concrete Step-by-Step Tranche Plan
  const trancheSteps: TranchePlaybookStep[] = [];
  if (actionable && recommendedToman > 0 && trancheSplitsPct.length > 0) {
    const totalSteps = trancheSplitsPct.length;
    const isBuy = action === 'BUY';
    trancheSplitsPct.forEach((pct, idx) => {
      const amt = trancheAmountsToman[idx] ?? 0;
      const sh = priceToman > 0 ? Math.floor(amt / priceToman) : 0;
      const stepNum = idx + 1;

      let whenToExecuteFa: string;
      let orderRuleFa: string;

      if (totalSteps === 1) {
        whenToExecuteFa = 'روز کاری فردا (T+1) در بازه ۹:۱۵ تا ۱۱:۳۰';
        orderRuleFa = isBuy
          ? 'چون حجم سفارش نسبت به نقدشوندگی سبد متعادل است، می‌توانید کل مبلغ را در یک پله با سفارش محدود (Limit) روی بهترین مظنه بدون تعقیب صف وارد کنید.'
          : 'فروش یک‌مرحله‌ای روی مظنه خریداران با سفارش محدود؛ بلافاصله پس از اجرا در دفتر حساب ثبت شود.';
      } else if (stepNum === 1) {
        whenToExecuteFa = 'روز کاری فردا (T+1) · نیمه اول بازار (۹:۱۵ تا ۱۰:۴۵)';
        orderRuleFa = isBuy
          ? 'پله اول برای گرفتن موقعیت پایه است؛ روی مظنه منصفانه سفارش محدود بگذارید و اگر سهم با گپ مثبت سنگین (+۲.۵٪) باز شد تعقیب نکنید.'
          : 'پله اول فروش برای قفل کردن بخش اصلی سود یا کاهش فوری ریسک روی عمق خریداران اجرا شود.';
      } else if (stepNum === totalSteps) {
        whenToExecuteFa =
          totalSteps === 2
            ? 'روز کاری بعد (T+2) یا نیمه دوم بازار در صورت تثبیت قیمت'
            : `روز کاری T+${totalSteps} پس از تثبیت روند و تأیید نبود صف/وتو`;
        orderRuleFa = isBuy
          ? 'پله نهایی تکمیلی: فقط در صورتی وارد کنید که قیمت هنوز زیر محدوده هدف است و هیچ وتوی ضدتله یا صف قفل‌شده جدیدی فعال نشده است.'
          : 'پله نهایی خروج: پس از اتمام فروش، مبلغ نقدشده را به مقصد امن (تکمیل اخزا ۱۵٪ سپس طلا) منتقل کنید.';
      } else {
        whenToExecuteFa = `روز کاری T+${stepNum} در بازه ۹:۳۰ تا ۱۱:۳۰`;
        orderRuleFa = isBuy
          ? 'پله میانی برای کاهش میانگین و جلوگیری از لغزش قیمتی؛ در صورت افت جزئی قیمت روی حمایت یا آرام شدن تابلو اجرا شود.'
          : 'پله میانی فروش با هدف جلوگیری از فشار فروش روی تابلو و حفظ قیمت میانگین بهتر.';
      }

      trancheSteps.push({
        stepNumber: stepNum,
        labelFa: `پله ${stepNum} از ${totalSteps} (${pct}٪)`,
        pct,
        amountToman: amt,
        shares: sh,
        whenToExecuteFa,
        orderRuleFa,
      });
    });
  }

  // 5. Decode every technical indicator into plain Persian
  const decodedIndicators = decodeMetricsToPlainPersian(metricValueText, layer, moduleId);

  // 6. Funding Plan & Exit/Risk Plan
  const fundingPlanFa =
    action === 'SELL' && actionable
      ? `${fundingRuleFa}. نکته مهم: پول حاصل از فروش ابتدا سپر نقد اخزا را به سقف ۱۵٪ می‌رساند و مازاد آن به خانه اصلی طلای شمش برمی‌گردد.`
      : `${fundingRuleFa}. خط قرمز سیستم: کف ۴۵٪ طلای شمش و کف ۱۰٪ سپر اخزا تحت هیچ شرایطی برای خریدهای تاکتیکی شکسته نمی‌شود.`;

  const exitAndRiskPlanFa =
    layer === 'CORE_V32'
      ? `برنامه نگهداری و خروج: هسته V32.0 از حد ضرر عصبی (Stop-Loss) در ریزش‌های هیجانی استفاده نمی‌کند؛ خروج فقط زمانی صادر می‌شود که دماسنج به منطقه داغ سقف (> ۷۵) برسد، حباب NAV بالا برود یا فرصت آربیتراژ بهتر با مالکیت واقعی شما شکل بگیرد. (${auditSubtextFa})`
      : layer === 'ACADEMIC_70B'
        ? `برنامه نگهداری و خروج آربیتراژ: هدف این استراتژی کسب سود از بازگشت شکاف قیمتی به تعادل است، نه سفته‌بازی بلندمدت. به‌محض بسته شدن شکاف حباب/تخفیف یا فعال شدن کلید ایمنی نوسان، سیگنال خروج روی سهم خریداری‌شده صادر می‌شود. (${auditSubtextFa})`
        : layer === 'FOUR_PILLAR'
          ? `نقش در سبد: این رکن از موتور ۴ رکن کوانت علاوه بر شناسایی فرصت‌های بنیادی و ریزساختاری، به‌صورت خودکار ترمز ریسک (کاهش ۴۰٪ بودجه در استرس HMM و جلوگیری از ورود در صف‌های سمی VPIN/Hawkes) را روی کل جدول اعمال می‌کند. (${auditSubtextFa})`
          : 'پس از بارگذاری فایل CSV واقعی نقره، قوانین خروج روی سقف GSR و تبدیل همگن بین صندوق‌های نقره (اختلاف حباب ≥ ۲.۵٪) به‌صورت خودکار فعال می‌شوند.';

  // 7. Concrete "Do NOT execute if..." safety checklist
  const doNotExecuteIfFa: string[] = [];
  if (actionable && action === 'BUY') {
    doNotExecuteIfFa.push(
      `اگر فردا نماد «${symbol}» در صف خرید قفل شد یا بیش از ۲.۵٪ بالاتر از قیمت مرجع (${Math.round(priceToman).toLocaleString('en-US')} تومان) باز شد، دنبال قیمت ندوید و صبر کنید.`
    );
    doNotExecuteIfFa.push(
      'اگر با اجرای این خرید، سهم طلای شمش شما به زیر ۴۵٪ یا سپر اخزا به زیر ۱۰٪ کل سبد می‌آید، مبلغ خرید را کمتر کنید یا فقط از مازاد نقد وارد شوید.'
    );
    if (adtvParticipationPct && adtvParticipationPct > 12) {
      doNotExecuteIfFa.push(
        `حجم این سفارش حدود ${adtvParticipationPct.toFixed(1)}٪ میانگین معاملات روزانه است؛ حتماً آن را در چند روز کاری بشکنید تا قیمت را روی تابلو بالا نبرید.`
      );
    } else {
      doNotExecuteIfFa.push(
        'اگر در ۱۵ دقیقه پایانی بازار (۱۲:۱۵ تا ۱۲:۳۰) قیمت پایانی به‌طور غیرطبیعی جهش کرد (تله پایانی)، پله بعدی را به روز کاری بعد موکول کنید.'
      );
    }
  } else if (actionable && action === 'SELL') {
    doNotExecuteIfFa.push(
      `تعداد فروش را هرگز بیشتر از موجودی واقعی ثبت‌شده خود (${heldShares.toLocaleString('en-US')} سهم) قرار ندهید.`
    );
    doNotExecuteIfFa.push(
      'اگر سهم موقتاً در صف فروش هیجانی قفل شد، فروش را پله‌ای انجام دهید و در یک لحظه با افت شدید زیر ارزش ذاتی نفروشید.'
    );
    doNotExecuteIfFa.push(
      'بلافاصله پس از انجام فروش در کارگزاری، آن را با دکمه «ثبت فروش» یا در «دفتر حساب» ذخیره کنید تا جدول سیگنال‌ها فوراً موجودی جدید شما را لحاظ کند.'
    );
  } else {
    doNotExecuteIfFa.push(
      'در وضعیت پایش یا وتو، اقدام به خرید یا فروش دستی خلاف سیگنال نکنید؛ صبر بخش مهمی از سودآوری بدون استرس است.'
    );
    doNotExecuteIfFa.push(
      'هر زمان خرید جدیدی در کارگزاری انجام دادید، حتماً آن را در سیستم ثبت کنید تا قفل مالکیت، سیگنال‌های فروش و مدیریت سود همان سهم را فعال کند.'
    );
  }

  if (riskVetoNoteFa) {
    doNotExecuteIfFa.unshift(`هشدار فعال فعلی: ${riskVetoNoteFa}`);
  }

  // 8. Ready-to-copy full Persian brokerage / personal journal summary
  const copyLines: string[] = [
    `📌 ${headlineFa}`,
    `• نماد: ${symbol} | دسته/استراتژی: ${moduleNameFa} (${layerLabelFa}) | امتیاز: ${score}/100`,
    `• وضعیت موجودی شما: ${ownershipExplanationFa}`,
  ];
  if (actionable && recommendedToman > 0) {
    copyLines.push(
      `• مبلغ و حجم کل: ${fmtTomanFa(recommendedToman)} (${portfolioPct.toFixed(1)}٪ کل سبد) ≈ ${recommendedShares.toLocaleString('en-US')} سهم در قیمت مرجع ${Math.round(priceToman).toLocaleString('en-US')} تومان`,
      `• برنامه پله‌بندی (${trancheScheduleFa}):`,
      ...trancheSteps.map(
        (s) =>
          `  - ${s.labelFa}: ${fmtTomanFa(s.amountToman)}${s.shares > 0 ? ` (${s.shares.toLocaleString('en-US')} سهم)` : ''} | ${s.whenToExecuteFa}`
      ),
      `• منبع/مقصد پول: ${fundingPlanFa}`
    );
  }
  copyLines.push(
    `• دلیل و منطق: ${commandFa}`,
    `• شرح تکمیلی: ${rationaleFa}`
  );
  if (liquiditySummaryFa) {
    copyLines.push(`• نقدشوندگی T+1: ${liquiditySummaryFa}${perCapitaLabelFa ? ` (${perCapitaLabelFa})` : ''}`);
  }
  if (trancheTimingFa && actionable) {
    copyLines.push(`• نکته زمان‌بندی: ${trancheTimingFa}`);
  }

  return {
    headlineFa,
    plainSummaryFa,
    ownershipExplanationFa,
    executionWindowFa,
    trancheSteps,
    decodedIndicators,
    fundingPlanFa,
    exitAndRiskPlanFa,
    doNotExecuteIfFa,
    copyableInstructionTextFa: copyLines.join('\n'),
  };
}
