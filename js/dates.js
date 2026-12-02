// Date helpers. All schedule dates are plain calendar dates (YYYY-MM-DD) that
// represent local time in Thailand (Asia/Bangkok, UTC+7, no daylight saving).

export const TIMEZONE = 'Asia/Bangkok';
export const BUDDHIST_OFFSET = 543;

export const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
export const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const THAI_WEEKDAYS_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
export const EN_WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function buddhistToGregorian(year) {
  return year - BUDDHIST_OFFSET;
}
export function gregorianToBuddhist(year) {
  return year + BUDDHIST_OFFSET;
}

/** Accepts a year that may be Buddhist (>= 2400) or Gregorian and returns Gregorian. */
export function normalizeYear(year) {
  const y = Number(year);
  if (!Number.isFinite(y)) return null;
  return y >= 2400 ? buddhistToGregorian(y) : y;
}

export function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** month is 1-12 */
export function daysInMonth(year, month) {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

const pad = (n) => String(n).padStart(2, '0');

export function isoDate(year, month, day) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function monthKey(year, month) {
  return `${year}-${pad(month)}`;
}

export function parseIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { year: y, month: m, day: d };
}

/** Day of week (0 = Sunday) for a calendar date, independent of the device time zone. */
export function weekday(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function addDays(iso, n) {
  const { year, month, day } = parseIso(iso);
  const d = new Date(Date.UTC(year, month - 1, day + n));
  return isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Current date and time in Bangkok, whatever the device time zone is. */
export function nowInBangkok(now = new Date()) {
  const t = new Date(now.getTime() + 7 * 3600 * 1000);
  return {
    year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(),
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
    iso: isoDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()),
  };
}

/** "HH:MM" -> minutes since midnight, or null. */
export function parseTime(s) {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

export function formatTime(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** Duration in minutes from start to end; an end before start means next day. */
export function spanMinutes(start, end) {
  const s = parseTime(start), e = parseTime(end);
  if (s === null || e === null) return 0;
  return e > s ? e - s : e + 1440 - s;
}

export function monthLabel(year, month, lang) {
  return lang === 'th'
    ? `${THAI_MONTHS[month - 1]} ${gregorianToBuddhist(year)}`
    : `${EN_MONTHS[month - 1]} ${year}`;
}

export function displayYear(year, lang) {
  return lang === 'th' ? gregorianToBuddhist(year) : year;
}

/** Try to find a Thai month name in OCR text; returns 1-12 or null. */
export function findThaiMonth(text) {
  const clean = String(text || '').replace(/\s+/g, '');
  let best = null;
  THAI_MONTHS.forEach((name, i) => {
    if (clean.includes(name)) best = i + 1;
  });
  if (best) return best;
  // Fuzzy: OCR often damages the end of the word; compare the first 4 characters.
  THAI_MONTHS.forEach((name, i) => {
    if (!best && clean.includes(name.slice(0, 4))) best = i + 1;
  });
  return best;
}

/** Find a 4-digit Buddhist year (25xx) or Gregorian year (20xx) in text. */
export function findYear(text) {
  const m = String(text || '').match(/\b(25[5-9]\d|20[2-9]\d)\b/);
  return m ? normalizeYear(Number(m[1])) : null;
}
