export const ZONE = 'Asia/Bangkok';
export const MONTHS = {
  en: ['January','February','March','April','May','June','July','August','September','October','November','December'],
  th: ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'],
};
export const DEFAULT_CODES = [
  { code: '7t', start: '07:30', end: '20:00', type: 'long', color: '#b45309', pause: 0 },
  { code: '7s', start: '07:30', end: '16:00', type: 'work', color: '#2455c3', pause: 0 },
  { code: '8a', start: '08:00', end: '16:30', type: 'work', color: '#2455c3', pause: 0 },
  { code: '8b', start: '08:00', end: '20:30', type: 'long', color: '#b45309', pause: 0 },
  { code: '8e', start: '08:00', end: '18:30', type: 'other', color: '#7541b6', pause: 0 },
];
export const defaultData = (id = globalThis.crypto.randomUUID()) => ({
  version: 1, id, profile: { name: '', employee: '', service: '', title: '{service} - {code}', lang: 'th', theme: 'auto', codes: structuredClone(DEFAULT_CODES) }, schedules: {},
});
export const normalizeDigits = (value) => String(value).replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 3664));
export const normalizeCode = (value) => normalizeDigits(value).trim().toLowerCase();
export const gregorianYear = (value) => {
  const year = Number(normalizeDigits(value));
  return year >= 2400 ? year - 543 : year;
};
export const pad = (value) => String(value).padStart(2, '0');
export const monthKey = (year, month) => `${year}-${pad(month)}`;
export const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
export const validMonth = (value) => /^(19\d{2}|20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(value);
export const dayCount = (month) => daysInMonth(...month.split('-').map(Number));
export const monthLabel = (month, lang) => {
  const [year, index] = month.split('-').map(Number);
  return `${MONTHS[lang][index - 1]} ${year + (lang === 'th' ? 543 : 0)}`;
};
export function bangkokNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const { year, month, day, hour, minute } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { date: `${year}-${month}-${day}`, month: `${year}-${month}`, day: Number(day), time: `${hour}:${minute}` };
}
export const findCode = (codes, value) => codes.find(({ code }) => normalizeCode(code) === normalizeCode(value));
export const validTime = (value) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
export const clockMinutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
export function duration(start, end) {
  if (!validTime(start) || !validTime(end)) return 0;
  return (clockMinutes(end) - clockMinutes(start) + 1440) % 1440;
}
export function asDay(code, state = 'review', confidence = null) {
  return { code: code.code, start: code.start, end: code.end, pause: code.pause, type: code.type,
    color: code.color, state, confidence, overtime: null, otRaw: '' };
}
export const uncertainDay = (code = '', confidence = null) => ({
  code, start: '', end: '', pause: 0, type: 'work', color: '#2455c3',
  state: 'uncertain', confidence, overtime: null, otRaw: '',
});
export const isWork = (day) => day?.state === 'valid' && day.type !== 'rest' && duration(day.start, day.end) > 0;
export function statistics(schedule, month) {
  const stats = { work: 0, rest: 0, long: 0, unknown: dayCount(month), presence: 0, net: 0, overtime: 0, overtimeKnown: 0 };
  for (const day of Object.values(schedule?.days ?? {})) {
    if (day.state === 'valid' && day.type === 'rest') {
      stats.rest++;
      stats.unknown--;
    }
    if (isWork(day)) {
      const minutes = duration(day.start, day.end);
      stats.work++;
      stats.unknown--;
      stats.long += Number(day.type === 'long');
      stats.presence += minutes;
      stats.net += minutes - day.pause;
    }
    if (day.state === 'valid' && day.overtime !== null && day.overtime !== undefined) {
      stats.overtime += day.overtime;
      stats.overtimeKnown++;
    }
  }
  return stats;
}
export function nextShift(schedules, now = bangkokNow()) {
  for (const month of Object.keys(schedules).sort()) {
    for (const key of Object.keys(schedules[month].days).sort((a, b) => Number(a) - Number(b))) {
      const day = schedules[month].days[key];
      const date = `${month}-${pad(key)}`;
      if (isWork(day) && (date > now.date || (date === now.date && day.start >= now.time))) return { day, date };
    }
  }
  return null;
}
export const formatMinutes = (minutes) => `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;

const types = ['work', 'long', 'other', 'rest'];
const color = (value) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
const string = (value, limit) => typeof value === 'string' && value.length <= limit;
const minutes = (value) => Number.isInteger(value) && value >= 0 && value <= 1440;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function validShift(item, allowUncertain = false) {
  return record(item) && string(item.code, 40) && types.includes(item.type) && color(item.color)
    && minutes(item.pause) && (item.type === 'rest' ? item.pause === 0 && item.start === '' && item.end === ''
      : (allowUncertain && item.start === '' && item.end === '') || duration(item.start, item.end) > 0 && item.pause <= duration(item.start, item.end));
}
export function validateBackup(input) {
  const profile = input?.profile;
  if (!record(input) || input.version !== 1 || typeof input.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(input.id) ||
      !record(profile) || !record(input.schedules) ||
      !['th', 'en'].includes(profile.lang) || !['auto', 'light', 'dark'].includes(profile.theme) ||
      !['name', 'employee', 'service', 'title'].every((key) => string(profile[key], 120)) ||
      !Array.isArray(profile.codes) || profile.codes.length > 100 ||
      !profile.codes.every((item) => validShift(item) && item.code.trim()) ||
      new Set(profile.codes.map(({ code }) => normalizeCode(code))).size !== profile.codes.length) throw Error('backup');
  for (const [month, schedule] of Object.entries(input.schedules)) {
    if (!validMonth(month) || !record(schedule?.days) || typeof schedule.updated !== 'string' || !Number.isFinite(Date.parse(schedule.updated))) throw Error('backup');
    for (const [key, item] of Object.entries(schedule.days)) {
      if (!/^[1-9]\d?$/.test(key) || Number(key) > dayCount(month) || !['valid', 'uncertain'].includes(item?.state) ||
          !validShift(item, item.state === 'uncertain') ||
          !(item.overtime === null || minutes(item.overtime)) ||
          !(item.confidence === null || Number.isFinite(item.confidence) && item.confidence >= 0 && item.confidence <= 100) ||
          !string(item.otRaw, 40)) throw Error('backup');
    }
  }
  const safeShift = ({ code, start, end, type, color, pause }) => ({ code, start, end, type, color, pause });
  return {
    version: 1, id: input.id,
    profile: { name: profile.name, employee: profile.employee, service: profile.service, title: profile.title,
      lang: profile.lang, theme: profile.theme, codes: profile.codes.map(safeShift) },
    schedules: Object.fromEntries(Object.entries(input.schedules).map(([month, schedule]) => [month, {
      updated: schedule.updated, days: Object.fromEntries(Object.entries(schedule.days).map(([key, day]) => [key, {
        ...safeShift(day), state: day.state, confidence: day.confidence, overtime: day.overtime, otRaw: day.otRaw,
      }])),
    }])),
  };
}
