import { AssetSpec } from './types';

export const ENGINE_CONFIG = {
  VERSION: 'V28.1',
  BASE_CAPITAL_TOMAN: 66_000_000_000, // 66B Tomans
  ARMY_CAPITAL_TOMAN: 50_000_000_000, // 50B Equity & Fixed Income Army
  PENSION_VAULT_TOMAN: 6_000_000_000, // 6B Safe Skim Pension Piggy Bank
  GOLD_SHIELD_TOMAN: 10_000_000_000, // 10B Gold Shield
  SAFE_SKIM_PCT: 0.055,
  PENSION_MONTHLY_BASE_TOMAN: 180_000_000, // Base monthly pension adjusted by CPI every 21 trading days
  PENSION_CYCLE_DAYS: 21,
  MAX_SLOTS: 6,
  MAX_SYMBOL_WEIGHT: 0.25,
  MAX_PER_INDUSTRY: 2,
  MAX_SAFFRON_SLOTS: 1,
  TRANCHE_WEIGHTS: [0.33, 0.33, 0.34] as const,
  MAX_DAILY_ADV_PARTICIPATION: 0.15,
  PRICE_RUNAWAY_ABORT_PCT: 0.05,
  GOLD_ENTRY_MAX_PCT_STOCK: 0.28,
  GOLD_ENTRY_MAX_PCT_SAFFRON: 0.36,
  LEVERAGED_BREADTH_MAX_PCT: 0.25,
  LEVERAGED_MIN_DRAWDOWN_FROM_PEAK: 0.3,
  LEVERAGED_GROUP_TARGET_WEIGHT: 0.2, // 20% target, 25% hard cap of Hunting Army
  LEVERAGED_GROUP_MAX_WEIGHT: 0.25,
  LEVERAGED_MAX_PER_SYMBOL_WEIGHT: 0.125,
  LEVERAGED_TAKE_PROFIT_1_PCT: 0.7,
  LEVERAGED_TAKE_PROFIT_2_PCT: 0.8,
  LEVERAGED_TRAILING_STOP_PCT: 0.1,
  IOFI_FLOOR_SWEEP: 0.16,
  IOFI_CEILING_TRAP: -0.18,
  APATHY_MIN_RATIO: 1.4,
  MAJMA_LOCK_DAYS_BEFORE: 35,
  PRE_MAJMA_EXIT_DAYS: 10,
  DPS_LOCK_TRADING_DAYS: 120,
  REENTRY_COOLDOWN_DAYS: 15,
  HUMAN_SLIPPAGE_BPS: 0.0025, // 25 bps
  KILLSWITCH_DD_THRESHOLD: 0.18,
  STOCK_COMMISSION_BUY: 0.00371,
  STOCK_COMMISSION_SELL: 0.0088,
  ETF_COMMISSION_BUY: 0.00116, // Historical backtest baseline
  ETF_COMMISSION_SELL: 0.00118, // Historical backtest baseline
  LIVE_EQUITY_ETF_COMMISSION_BUY: 0.00232, // SEO 1404/1405 Equity & Leveraged ETF Buy
  LIVE_EQUITY_ETF_COMMISSION_SELL: 0.002375, // SEO 1404/1405 Equity & Leveraged ETF Sell
  FIXED_INCOME_ETF_COMMISSION_BUY: 0.000375, // SEO 1404/1405 Fixed-Income ETF (~0.075% RT)
  FIXED_INCOME_ETF_COMMISSION_SELL: 0.000375,
  GOLD_ETF_COMMISSION_BUY: 0.00125, // IME/SEO 1404/1405 Gold ETF (~0.25% RT)
  GOLD_ETF_COMMISSION_SELL: 0.00125,
  SILVER_ETF_COMMISSION_BUY: 0.0012, // Verified IME/SEO 1404/1405 Silver ETF (~0.24% RT, tax-exempt)
  SILVER_ETF_COMMISSION_SELL: 0.0012,
} as const;

export function getCommissionRateForCategory(
  category: AssetSpec['category'] | undefined,
  side: 'BUY' | 'SELL'
): number {
  if (category === 'STOCK') {
    return side === 'BUY'
      ? ENGINE_CONFIG.STOCK_COMMISSION_BUY
      : ENGINE_CONFIG.STOCK_COMMISSION_SELL;
  }
  if (category === 'FIXED_INCOME_ETF') {
    return side === 'BUY'
      ? ENGINE_CONFIG.FIXED_INCOME_ETF_COMMISSION_BUY
      : ENGINE_CONFIG.FIXED_INCOME_ETF_COMMISSION_SELL;
  }
  if (category === 'GOLD_BENCHMARK' || category === 'COMMODITY_ETF') {
    return side === 'BUY'
      ? ENGINE_CONFIG.GOLD_ETF_COMMISSION_BUY
      : ENGINE_CONFIG.GOLD_ETF_COMMISSION_SELL;
  }
  return side === 'BUY'
    ? ENGINE_CONFIG.LIVE_EQUITY_ETF_COMMISSION_BUY
    : ENGINE_CONFIG.LIVE_EQUITY_ETF_COMMISSION_SELL;
}

/**
 * Splits an Iran TSE/IME order fee into broker/exchange commission vs 0.5% flat stock sell tax,
 * applying the user's broker commission rebate (0..30%) ONLY to the ~65% broker portion of
 * non-tax commission. Iran's 0.5% statutory stock sell tax is NEVER discounted.
 */
export function splitOrderFeeComponents(
  grossToman: number,
  category: AssetSpec['category'] | undefined,
  side: 'BUY' | 'SELL',
  brokerDiscountPct = 0
): {
  baseRate: number;
  effectiveRate: number;
  taxRate: number;
  commissionRate: number;
  totalFeeToman: number;
  commissionToman: number;
  taxToman: number;
  rebateSavedToman: number;
  brokerDiscountPct: number;
} {
  const safeGross = Number.isFinite(grossToman) && grossToman > 0 ? grossToman : 0;
  const clampedDisc =
    Number.isFinite(brokerDiscountPct) && brokerDiscountPct > 0
      ? Math.min(30, brokerDiscountPct)
      : 0;
  const baseRate = getCommissionRateForCategory(category, side);
  const taxRate = side === 'SELL' && category === 'STOCK' ? 0.005 : 0;
  const nonTaxBaseRate = Math.max(0, baseRate - taxRate);
  const rebateRate = nonTaxBaseRate * 0.65 * (clampedDisc / 100);
  const commissionRate = Math.max(0, nonTaxBaseRate - rebateRate);
  const effectiveRate = taxRate + commissionRate;

  const taxToman = safeGross * taxRate;
  const commissionToman = safeGross * commissionRate;
  const rebateSavedToman = safeGross * rebateRate;
  const totalFeeToman = taxToman + commissionToman;

  return {
    baseRate,
    effectiveRate,
    taxRate,
    commissionRate,
    totalFeeToman,
    commissionToman,
    taxToman,
    rebateSavedToman,
    brokerDiscountPct: clampedDisc,
  };
}

export function getEffectiveCommissionRateForCategory(
  category: AssetSpec['category'] | undefined,
  side: 'BUY' | 'SELL',
  brokerDiscountPct = 0
): number {
  return splitOrderFeeComponents(1, category, side, brokerDiscountPct).effectiveRate;
}

export const REGISTRY_V11: AssetSpec[] = [
  // GROUP 1: GOLD_ETF (4 symbols — GOLD_BENCHMARK)
  {
    symbol: 'عیار',
    nameFa: 'صندوق طلای عیار مفید',
    category: 'GOLD_BENCHMARK',
    industry: 'GOLD',
    birthDate: '2018-06-10',
    birthJDate: '1397-03-20',
    baseVolume: 25_000_000,
  },
  {
    symbol: 'لوتوس',
    nameFa: 'صندوق طلای لوتوس پارسیان',
    category: 'GOLD_BENCHMARK',
    industry: 'GOLD',
    birthDate: '2017-07-02',
    birthJDate: '1396-04-11',
    baseVolume: 22_000_000,
  },
  {
    symbol: 'طلا',
    nameFa: 'صندوق طلای کیان (طلا)',
    category: 'GOLD_BENCHMARK',
    industry: 'GOLD',
    birthDate: '2020-07-20',
    birthJDate: '1399-04-30',
    baseVolume: 18_000_000,
  },
  {
    symbol: 'کهربا',
    nameFa: 'صندوق طلای کهربا کاریزما',
    category: 'GOLD_BENCHMARK',
    industry: 'GOLD',
    birthDate: '2021-10-25',
    birthJDate: '1400-08-03',
    baseVolume: 20_000_000,
  },

  // GROUP 2: FIXED_INCOME_ETF (4 symbols)
  {
    symbol: 'یاقوت',
    nameFa: 'صندوق درآمد ثابت یاقوت آگاه',
    category: 'FIXED_INCOME_ETF',
    industry: 'FIXED_INCOME',
    birthDate: '2019-06-01',
    birthJDate: '1398-03-11',
    baseVolume: 35_000_000,
  },
  {
    symbol: 'کارا',
    nameFa: 'صندوق درآمد ثابت کارا کاریزما',
    category: 'FIXED_INCOME_ETF',
    industry: 'FIXED_INCOME',
    birthDate: '2020-11-15',
    birthJDate: '1399-08-25',
    baseVolume: 30_000_000,
  },
  {
    symbol: 'افران',
    nameFa: 'صندوق درآمد ثابت افران',
    category: 'FIXED_INCOME_ETF',
    industry: 'FIXED_INCOME',
    birthDate: '2021-05-01',
    birthJDate: '1400-02-11',
    baseVolume: 28_000_000,
  },
  {
    symbol: 'کمند',
    nameFa: 'صندوق درآمد ثابت کمند کاردان',
    category: 'FIXED_INCOME_ETF',
    industry: 'FIXED_INCOME',
    birthDate: '2018-09-01',
    birthJDate: '1397-06-10',
    baseVolume: 40_000_000,
  },

  // GROUP 3: LEVERAGED_ETF (6 symbols)
  {
    symbol: 'اهرم',
    nameFa: 'صندوق اهرمی کاریزما (اهرم)',
    category: 'LEVERAGED_ETF',
    industry: 'LEVERAGED',
    birthDate: '2021-12-22',
    birthJDate: '1400-10-01',
    baseVolume: 45_000_000,
  },
  {
    symbol: 'شتاب',
    nameFa: 'صندوق اهرمی شتاب آگاه',
    category: 'LEVERAGED_ETF',
    industry: 'LEVERAGED',
    birthDate: '2023-04-15',
    birthJDate: '1402-01-26',
    baseVolume: 28_000_000,
  },
  {
    symbol: 'موج',
    nameFa: 'صندوق اهرمی موج مفید',
    category: 'LEVERAGED_ETF',
    industry: 'LEVERAGED',
    birthDate: '2023-08-20',
    birthJDate: '1402-05-29',
    baseVolume: 24_000_000,
  },
  {
    symbol: 'توان',
    nameFa: 'صندوق اهرمی توان ویستا',
    category: 'LEVERAGED_ETF',
    industry: 'LEVERAGED',
    birthDate: '2023-02-12',
    birthJDate: '1401-11-23',
    baseVolume: 22_000_000,
  },
  {
    symbol: 'جهش',
    nameFa: 'صندوق اهرمی جهش فارابی',
    category: 'LEVERAGED_ETF',
    industry: 'LEVERAGED',
    birthDate: '2023-10-10',
    birthJDate: '1402-07-18',
    baseVolume: 20_000_000,
  },
  {
    symbol: 'بیدار',
    nameFa: 'صندوق اهرمی بیدار سهم آشنا',
    category: 'LEVERAGED_ETF',
    industry: 'LEVERAGED',
    birthDate: '2024-02-10',
    birthJDate: '1402-11-21',
    baseVolume: 18_000_000,
  },

  // GROUP 4: SECTOR_ETF (7 symbols)
  {
    symbol: 'پالایش',
    nameFa: 'صندوق پالایشی یکم',
    category: 'SECTOR_ETF',
    industry: 'REFINING',
    birthDate: '2020-09-05',
    birthJDate: '1399-06-15',
    baseVolume: 18_000_000,
    twinStock: 'شپنا',
  },
  {
    symbol: 'پتروآگاه',
    nameFa: 'صندوق بخشی پتروشیمی آگاه',
    category: 'SECTOR_ETF',
    industry: 'PETROCHEM',
    birthDate: '2022-05-28',
    birthJDate: '1401-03-07',
    baseVolume: 7_200_000,
    twinStock: 'نوری',
  },
  {
    symbol: 'پتروداریوش',
    nameFa: 'صندوق بخشی پتروشیمی داریوش',
    category: 'SECTOR_ETF',
    industry: 'PETROCHEM',
    birthDate: '2024-01-21',
    birthJDate: '1402-11-01',
    baseVolume: 4_800_000,
    twinStock: 'زاگرس',
  },
  {
    symbol: 'فلزفارابی',
    nameFa: 'صندوق فلزات فارابی',
    category: 'SECTOR_ETF',
    industry: 'METALS',
    birthDate: '2023-05-06',
    birthJDate: '1402-02-16',
    baseVolume: 6_500_000,
    twinStock: 'فملی',
  },
  {
    symbol: 'متال',
    nameFa: 'صندوق بخشی فلزات اساسی کاریزما',
    category: 'SECTOR_ETF',
    industry: 'METALS',
    birthDate: '2023-07-08',
    birthJDate: '1402-04-17',
    baseVolume: 8_000_000,
    twinStock: 'فولاد',
  },
  {
    symbol: 'آذرین',
    nameFa: 'صندوق بخشی فلزات آذرین',
    category: 'SECTOR_ETF',
    industry: 'METALS',
    birthDate: '2023-11-18',
    birthJDate: '1402-08-27',
    baseVolume: 5_000_000,
    twinStock: 'فخوز',
  },
  {
    symbol: 'استیل',
    nameFa: 'صندوق بخشی فولاد و فلزات استیل',
    category: 'SECTOR_ETF',
    industry: 'METALS',
    birthDate: '2023-07-08',
    birthJDate: '1402-04-17',
    baseVolume: 5_500_000,
    twinStock: 'کگل',
  },

  // GROUP 5: STOCK — Export Leaders (12 symbols: Metals, Petrochem, Refining)
  {
    symbol: 'فملی',
    nameFa: 'ملی صنایع مس ایران',
    category: 'STOCK',
    industry: 'METALS',
    birthDate: '2007-02-04',
    birthJDate: '1385-11-15',
    baseVolume: 45_000_000,
    majmaMonth: 4,
  },
  {
    symbol: 'فولاد',
    nameFa: 'فولاد مبارکه اصفهان',
    category: 'STOCK',
    industry: 'METALS',
    birthDate: '2007-03-11',
    birthJDate: '1385-12-20',
    baseVolume: 65_000_000,
    majmaMonth: 4,
  },
  {
    symbol: 'فخوز',
    nameFa: 'فولاد خوزستان',
    category: 'STOCK',
    industry: 'METALS',
    birthDate: '2007-11-18',
    birthJDate: '1386-08-27',
    baseVolume: 22_000_000,
    majmaMonth: 4,
  },
  {
    symbol: 'کگل',
    nameFa: 'صنعتی و معدنی گل‌گهر',
    category: 'STOCK',
    industry: 'METALS',
    birthDate: '2004-08-28',
    birthJDate: '1383-06-07',
    baseVolume: 28_000_000,
    majmaMonth: 4,
  },
  {
    symbol: 'کچاد',
    nameFa: 'معدنی و صنعتی چادرملو',
    category: 'STOCK',
    industry: 'METALS',
    birthDate: '2004-08-28',
    birthJDate: '1383-06-07',
    baseVolume: 26_000_000,
    majmaMonth: 4,
  },
  {
    symbol: 'نوری',
    nameFa: 'پتروشیمی نوری',
    category: 'STOCK',
    industry: 'PETROCHEM',
    birthDate: '2019-07-07',
    birthJDate: '1398-04-16',
    baseVolume: 8_500_000,
    majmaMonth: 4,
  },
  {
    symbol: 'شپدیس',
    nameFa: 'پتروشیمی پردیس',
    category: 'STOCK',
    industry: 'PETROCHEM',
    birthDate: '2011-01-22',
    birthJDate: '1389-11-02',
    baseVolume: 4_200_000,
    majmaMonth: 9,
  },
  {
    symbol: 'زاگرس',
    nameFa: 'پتروشیمی زاگرس',
    category: 'STOCK',
    industry: 'PETROCHEM',
    birthDate: '2011-10-15',
    birthJDate: '1390-07-23',
    baseVolume: 5_800_000,
    majmaMonth: 4,
  },
  {
    symbol: 'شاراک',
    nameFa: 'پتروشیمی شازند',
    category: 'STOCK',
    industry: 'PETROCHEM',
    birthDate: '2004-05-12',
    birthJDate: '1383-02-23',
    baseVolume: 9_500_000,
    majmaMonth: 4,
  },
  {
    symbol: 'مارون',
    nameFa: 'پتروشیمی مارون',
    category: 'STOCK',
    industry: 'PETROCHEM',
    birthDate: '2013-07-20',
    birthJDate: '1392-04-29',
    baseVolume: 4_800_000,
    majmaMonth: 4,
  },
  {
    symbol: 'شپنا',
    nameFa: 'پالایش نفت اصفهان',
    category: 'STOCK',
    industry: 'REFINING',
    birthDate: '2008-06-28',
    birthJDate: '1387-04-08',
    baseVolume: 38_000_000,
    majmaMonth: 4,
  },
  {
    symbol: 'شبندر',
    nameFa: 'پالایش نفت بندرعباس',
    category: 'STOCK',
    industry: 'REFINING',
    birthDate: '2012-06-19',
    birthJDate: '1391-03-30',
    baseVolume: 32_000_000,
    majmaMonth: 4,
  },

  // GROUP 6: COMMODITY_ETF (2 Saffron symbols)
  {
    symbol: 'سافرون',
    nameFa: 'صندوق کالایی زعفران سحرخیز',
    category: 'COMMODITY_ETF',
    industry: 'SAFFRON',
    birthDate: '2022-09-10',
    birthJDate: '1401-06-19',
    baseVolume: 3_200_000,
  },
  {
    symbol: 'نهال',
    nameFa: 'صندوق کالایی زعفران نهال',
    category: 'COMMODITY_ETF',
    industry: 'SAFFRON',
    birthDate: '2021-10-16',
    birthJDate: '1400-07-24',
    baseVolume: 3_500_000,
  },

  // GROUP 7: COMMODITY_ETF — Verified Iranian Silver ETFs & IME Silver Bullion Certificate (±10% band, ~0.24% RT)
  {
    symbol: 'نقران',
    nameFa: 'صندوق کالایی نقره کاریزما (نقران)',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2024-11-01',
    birthJDate: '1403-08-11',
    baseVolume: 12_000_000,
  },
  {
    symbol: 'سیلور',
    nameFa: 'صندوق کالایی نقره سیلور',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2024-11-01',
    birthJDate: '1403-08-11',
    baseVolume: 10_000_000,
  },
  {
    symbol: 'نقرآبی',
    nameFa: 'صندوق کالایی نقره کهکشان فیروزه (نقرآبی)',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 8_000_000,
  },
  {
    symbol: 'نقرما',
    nameFa: 'صندوق کالایی نقره دماوند (نقرما)',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 7_000_000,
  },
  {
    symbol: 'نقراتی',
    nameFa: 'صندوق کالایی نقره آرمان آتی (نقراتی)',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 7_000_000,
  },
  {
    symbol: 'سیمین',
    nameFa: 'صندوق کالایی نقره سیمین',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 7_500_000,
  },
  {
    symbol: 'نقره',
    nameFa: 'صندوق کالایی نقره',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2024-11-01',
    birthJDate: '1403-08-11',
    baseVolume: 8_000_000,
  },
  {
    symbol: 'ماه',
    nameFa: 'صندوق کالایی نقره زمرد بیدار (ماه)',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 6_500_000,
  },
  {
    symbol: 'آرژان',
    nameFa: 'صندوق کالایی نقره آرژان',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 6_000_000,
  },
  {
    symbol: 'سیوان',
    nameFa: 'صندوق کالایی نقره سیوان',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 6_000_000,
  },
  {
    symbol: 'سپید',
    nameFa: 'صندوق کالایی نقره سپید',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 6_000_000,
  },
  {
    symbol: 'ناب',
    nameFa: 'صندوق کالایی نقره ناب',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 6_000_000,
  },
  {
    symbol: 'شمس',
    nameFa: 'صندوق کالایی نقره شمس',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2025-01-01',
    birthJDate: '1403-10-12',
    baseVolume: 6_000_000,
  },
  {
    symbol: 'SilverBar',
    nameFa: 'گواهی سپرده شمش نقره بورس کالا (۱ گرم ۹۹۹.۹)',
    category: 'COMMODITY_ETF',
    industry: 'SILVER',
    birthDate: '2024-10-01',
    birthJDate: '1403-07-10',
    baseVolume: 9_000_000,
  },
];

// Backward-compatible alias
export const REGISTRY_V10 = REGISTRY_V11;

export const REGISTRY_MAP: Record<string, AssetSpec> = Object.fromEntries(
  REGISTRY_V11.map((a) => [a.symbol, a])
);

export const GOLD_ETF_SYMBOLS = ['عیار', 'لوتوس', 'طلا', 'کهربا'] as const;
export const SILVER_ETF_SYMBOLS = [
  'نقران',
  'سیلور',
  'نقرآبی',
  'نقرما',
  'نقراتی',
  'سیمین',
  'نقره',
  'ماه',
  'آرژان',
  'سیوان',
  'سپید',
  'ناب',
  'شمس',
  'SilverBar',
] as const;
export const FIXED_INCOME_ETF_SYMBOLS = ['یاقوت', 'کارا', 'افران', 'کمند'] as const;
export const LEVERAGED_ETF_SYMBOLS = ['اهرم', 'شتاب', 'موج', 'توان', 'جهش', 'بیدار'] as const;

export function resolveAssetSpec(symbol: string): AssetSpec | undefined {
  if (REGISTRY_MAP[symbol]) return REGISTRY_MAP[symbol];
  const s = symbol.trim().replace(/\u064a/g, '\u06cc').replace(/\u0643/g, '\u06a9');
  if (REGISTRY_MAP[s]) return REGISTRY_MAP[s];
  const sLower = s.toLowerCase();
  if (
    sLower.includes('silver') ||
    sLower.includes('cd1sib') ||
    s.includes('نقره') ||
    s.includes('نقران') ||
    s.includes('نقرآبی') ||
    s.includes('نقرما') ||
    s.includes('نقراتی') ||
    s.includes('سیمین') ||
    s.includes('سیلور') ||
    s.includes('آرژان') ||
    s.includes('شمش نقره')
  ) {
    return {
      symbol: s,
      nameFa: `صندوق / گواهی نقره (${s})`,
      category: 'COMMODITY_ETF',
      industry: 'SILVER',
      birthDate: '2024-01-01',
      birthJDate: '1402-10-11',
      baseVolume: 8_000_000,
    };
  }
  if (
    s.includes('سافرون') ||
    s.includes('سافران') ||
    s.includes('سحرخیز') ||
    s.includes('نهال') ||
    s.includes('زعفران')
  ) {
    return s.includes('نهال') ? REGISTRY_MAP['نهال'] : REGISTRY_MAP['سافرون'];
  }
  if (s.includes('شپدیس') || s.includes('شپردیس') || s.includes('پردیس')) {
    return REGISTRY_MAP['شپدیس'];
  }
  return undefined;
}


