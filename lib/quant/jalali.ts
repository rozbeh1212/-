export function gregorianToJalali(gy: number, gm: number, gd: number): string {
  const g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days =
    355666 +
    365 * gy +
    Math.floor((gy2 + 3) / 4) -
    Math.floor((gy2 + 99) / 100) +
    Math.floor((gy2 + 399) / 400) +
    gd +
    g_d_m[gm - 1];
  let jy = -1595 + 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  const jm =
    days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return `${jy}-${String(jm).padStart(2, '0')}-${String(jd).padStart(2, '0')}`;
}

export function isoDateToJalali(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return isoDate;
  }
  return gregorianToJalali(parts[0], parts[1], parts[2]);
}

export function jalaliToGregorian(jy: number, jm: number, jd: number): string {
  let gy: number;
  let jyAdj = jy;
  if (jyAdj > 979) {
    gy = 1600;
    jyAdj -= 979;
  } else {
    gy = 621;
  }
  let days =
    365 * jyAdj +
    Math.floor(jyAdj / 33) * 8 +
    Math.floor(((jyAdj % 33) + 3) / 4) +
    78 +
    jd +
    (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  gy += 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days++;
  }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  let gd = days + 1;
  const isLeap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
  const salA = [0, 31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 1;
  for (; gm <= 12 && gd > salA[gm]; gm++) {
    gd -= salA[gm];
  }
  return `${gy}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
}

function normalizeDigitsForDate(raw: string): string {
  return raw
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .trim();
}

/**
 * Parses Jalali (1404/02/15, ۱۴۰۴-۲-۵ 10:30), Gregorian (2025-05-05), or Excel serial dates
 * into canonical { isoDate: 'YYYY-MM-DD', jDate: 'YYYY/MM/DD' }.
 */
export function parseIranBrokerDate(
  raw: string | number | Date | null | undefined
): { isoDate: string; jDate: string } | null {
  if (raw === null || raw === undefined) return null;

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const isoDate = raw.toISOString().slice(0, 10);
    return { isoDate, jDate: isoDateToJalali(isoDate).replace(/-/g, '/') };
  }

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Excel serial date (days since 1899-12-30)
    if (raw >= 25000 && raw <= 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.floor(raw) * 86_400_000;
      const isoDate = new Date(utcMs).toISOString().slice(0, 10);
      return { isoDate, jDate: isoDateToJalali(isoDate).replace(/-/g, '/') };
    }
    // Compact numeric YYYYMMDD (either Jalali 14040215 or Gregorian 20250505)
    const str = String(Math.floor(raw));
    if (str.length === 8) {
      return parseIranBrokerDate(`${str.slice(0, 4)}/${str.slice(4, 6)}/${str.slice(6, 8)}`);
    }
    return null;
  }

  const cleaned = normalizeDigitsForDate(String(raw));
  if (!cleaned) return null;

  // Match YYYY/MM/DD or YYYY-MM-DD (ignoring optional time suffix)
  const ymdMatch = cleaned.match(/(\d{4})[\/\-.\s](\d{1,2})[\/\-.\s](\d{1,2})/);
  if (ymdMatch) {
    const y = Number(ymdMatch[1]);
    const m = Number(ymdMatch[2]);
    const d = Number(ymdMatch[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;

    if (y >= 1300 && y <= 1500) {
      const isoDate = jalaliToGregorian(y, m, d);
      const jDate = `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
      return { isoDate, jDate };
    }
    if (y >= 1990 && y <= 2100) {
      const isoDate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const jDate = isoDateToJalali(isoDate).replace(/-/g, '/');
      return { isoDate, jDate };
    }
  }

  // Match DD/MM/YYYY (e.g. 15/02/1404)
  const dmyMatch = cleaned.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    if (y >= 1300 && y <= 1500) {
      const isoDate = jalaliToGregorian(y, m, d);
      const jDate = `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
      return { isoDate, jDate };
    }
    if (y >= 1990 && y <= 2100) {
      const isoDate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const jDate = isoDateToJalali(isoDate).replace(/-/g, '/');
      return { isoDate, jDate };
    }
  }

  // Compact 8-digit string (e.g. 14040215)
  const compactMatch = cleaned.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compactMatch) {
    return parseIranBrokerDate(`${compactMatch[1]}/${compactMatch[2]}/${compactMatch[3]}`);
  }

  return null;
}

export interface TradingCalendarDay {
  date: string;
  jDate: string;
  jYear: number;
  jMonth: number;
  jDay: number;
}
