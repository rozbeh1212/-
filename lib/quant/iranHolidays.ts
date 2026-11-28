/**
 * Official Tehran Stock Exchange (TSETMC / SEO) public holiday calendar (1404–1406 / 2025–2028)
 * plus OWASP CSV formula-injection sanitizer.
 *
 * Covers:
 * - Official Solar Hijri fixed holidays (Nowruz 1–4 Farvardin, 12–13 Farvardin, 14–15 Khordad, 22 Bahman, 29 Esfand)
 * - Official Lunar Hijri holidays mapped to Gregorian ISO dates (2025–2028)
 */

export interface IranHolidayInfo {
  isoDate: string;
  nameFa: string;
  kind: 'SOLAR' | 'LUNAR';
}

const SOLAR_FIXED_MMDD_FA: Record<string, string> = {
  '01-01': 'عید نوروز (۱ فروردین)',
  '01-02': 'عید نوروز (۲ فروردین)',
  '01-03': 'عید نوروز (۳ فروردین)',
  '01-04': 'عید نوروز (۴ فروردین)',
  '01-12': 'روز جمهوری اسلامی (۱۲ فروردین)',
  '01-13': 'روز طبیعت (۱۳ فروردین)',
  '03-14': 'رحلت امام خمینی (۱۴ خرداد)',
  '03-15': 'قیام ۱۵ خرداد',
  '11-22': 'پیروزی انقلاب اسلامی (۲۲ بهمن)',
  '12-29': 'ملی شدن صنعت نفت (۲۹ اسفند)',
};

/**
 * Exact Gregorian ISO dates for official Lunar Hijri Iranian public holidays (2025–2028).
 */
const LUNAR_HOLIDAYS_ISO: Record<string, string> = {
  // 2025 (late 1403 / 1404)
  '2025-01-14': 'ولادت حضرت علی (ع)',
  '2025-01-28': 'مبعث رسول اکرم (ص)',
  '2025-02-14': 'ولادت حضرت مهدی (عج)',
  '2025-03-22': 'شهادت حضرت علی (ع)',
  '2025-03-31': 'عید سعید فطر',
  '2025-04-01': 'تعطیلات عید سعید فطر',
  '2025-04-24': 'شهادت امام جعفر صادق (ع)',
  '2025-06-06': 'عید سعید قربان',
  '2025-06-14': 'عید سعید غدیر خم',
  '2025-07-05': 'تاسوعای حسینی',
  '2025-07-06': 'عاشورای حسینی',
  '2025-08-14': 'اربعین حسینی',
  '2025-08-22': 'رحلت رسول اکرم و شهادت امام حسن (ع)',
  '2025-08-24': 'شهادت امام رضا (ع)',
  '2025-09-01': 'شهادت امام حسن عسکری (ع)',
  '2025-09-10': 'میلاد رسول اکرم و امام صادق (ع)',
  '2025-11-24': 'شهادت حضرت فاطمه زهرا (س)',

  // 2026 (late 1404 / 1405)
  '2026-01-03': 'ولادت حضرت علی (ع)',
  '2026-01-17': 'مبعث رسول اکرم (ص)',
  '2026-02-04': 'ولادت حضرت مهدی (عج)',
  '2026-03-11': 'شهادت حضرت علی (ع)',
  '2026-03-20': 'عید سعید فطر',
  '2026-03-21': 'عید نوروز و تعطیلات عید فطر',
  '2026-04-13': 'شهادت امام جعفر صادق (ع)',
  '2026-05-27': 'عید سعید قربان',
  '2026-06-04': 'عید سعید غدیر خم',
  '2026-06-25': 'تاسوعای حسینی',
  '2026-06-26': 'عاشورای حسینی',
  '2026-08-04': 'اربعین حسینی',
  '2026-08-12': 'رحلت رسول اکرم و شهادت امام حسن (ع)',
  '2026-08-14': 'شهادت امام رضا (ع)',
  '2026-08-22': 'شهادت امام حسن عسکری (ع)',
  '2026-08-31': 'میلاد رسول اکرم و امام صادق (ع)',
  '2026-11-13': 'شهادت حضرت فاطمه زهرا (س)',
  '2026-12-23': 'ولادت حضرت علی (ع)',

  // 2027 (late 1405 / 1406)
  '2027-01-06': 'مبعث رسول اکرم (ص)',
  '2027-01-24': 'ولادت حضرت مهدی (عج)',
  '2027-03-01': 'شهادت حضرت علی (ع)',
  '2027-03-10': 'عید سعید فطر',
  '2027-03-11': 'تعطیلات عید سعید فطر',
  '2027-04-03': 'شهادت امام جعفر صادق (ع)',
  '2027-05-17': 'عید سعید قربان',
  '2027-05-25': 'عید سعید غدیر خم',
  '2027-06-15': 'تاسوعای حسینی',
  '2027-06-16': 'عاشورای حسینی',
  '2027-07-25': 'اربعین حسینی',
  '2027-08-02': 'رحلت رسول اکرم و شهادت امام حسن (ع)',
  '2027-08-04': 'شهادت امام رضا (ع)',
  '2027-08-12': 'شهادت امام حسن عسکری (ع)',
  '2027-08-21': 'میلاد رسول اکرم و امام صادق (ع)',
  '2027-11-03': 'شهادت حضرت فاطمه زهرا (س)',
  '2027-12-12': 'ولادت حضرت علی (ع)',
  '2027-12-26': 'مبعث رسول اکرم (ص)',

  // 2028 (late 1406 / early 1407)
  '2028-01-13': 'ولادت حضرت مهدی (عج)',
  '2028-02-18': 'شهادت حضرت علی (ع)',
  '2028-02-27': 'عید سعید فطر',
  '2028-02-28': 'تعطیلات عید سعید فطر',
  '2028-03-22': 'شهادت امام جعفر صادق (ع)',
};

function getJalaliMonthDay(isoDate: string): string | null {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const dt = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    const formatted = new Intl.DateTimeFormat('en-US-u-ca-persian', {
      timeZone: 'UTC',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
    // Format is MM/DD
    const parts = formatted.match(/(\d{1,2})\D+(\d{1,2})/);
    if (!parts) return null;
    const mm = parts[1].padStart(2, '0');
    const dd = parts[2].padStart(2, '0');
    return `${mm}-${dd}`;
  } catch {
    return null;
  }
}

export function getIranOfficialHoliday(isoDate: string): IranHolidayInfo | null {
  const clean = isoDate.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;

  const mmdd = getJalaliMonthDay(clean);
  if (mmdd && SOLAR_FIXED_MMDD_FA[mmdd]) {
    return {
      isoDate: clean,
      nameFa: SOLAR_FIXED_MMDD_FA[mmdd],
      kind: 'SOLAR',
    };
  }

  if (LUNAR_HOLIDAYS_ISO[clean]) {
    return {
      isoDate: clean,
      nameFa: LUNAR_HOLIDAYS_ISO[clean],
      kind: 'LUNAR',
    };
  }

  return null;
}

export function isIranOfficialHoliday(isoDate: string): boolean {
  return getIranOfficialHoliday(isoDate) !== null;
}

export function isTehranTradingDay(isoDate: string): boolean {
  const clean = isoDate.trim().slice(0, 10);
  const dt = new Date(`${clean}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return false;
  const utcDay = dt.getUTCDay(); // 4 = Thu, 5 = Fri
  if (utcDay === 4 || utcDay === 5) return false;
  return !isIranOfficialHoliday(clean);
}

/**
 * OWASP CSV Formula Injection guard: neutralizes cells beginning with =, +, -, @, tab, or CR.
 */
export function sanitizeCsvCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  const str = String(raw);
  const needsFormulaGuard = /^[\t\r\n]*[=+\-@]/.test(str);
  const guarded = needsFormulaGuard ? `'${str}` : str;
  if (/[",\n\r]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}
