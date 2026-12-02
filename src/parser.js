import { dayCount, findCode, gregorianYear, MONTHS, monthKey, normalizeDigits, asDay, uncertainDay, validMonth } from './model.js';

const ABBREVIATIONS = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const normalize = (text) => normalizeDigits(text).normalize('NFKC').toLowerCase();
const compact = (text) => normalize(text).replace(/[.\s]/g, '');
const token = (text) => normalize(text).trim();
const center = (word) => word.x + word.w / 2;
const yCenter = (word) => word.y + word.h / 2;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
export function rowsFromWords(words) {
  const rows = [];
  for (const word of words.filter((item) => item.text.trim()).sort((a, b) => yCenter(a) - yCenter(b))) {
    const previous = rows.at(-1);
    if (previous && Math.abs(yCenter(word) - previous.y) <= Math.max(2, Math.min(word.h, previous.h) * 0.62)) {
      previous.words.push(word);
      previous.y = median(previous.words.map(yCenter));
      previous.h = median(previous.words.map(({ h }) => h));
    } else rows.push({ y: yCenter(word), h: word.h, words: [word] });
  }
  for (const row of rows) row.words.sort((a, b) => a.x - b.x);
  return rows;
}
export function detectMonth(text) {
  const original = normalize(text);
  const lines = original.split('\n').map(compact);
  for (let i = 0; i < 12; i++) {
    const english = MONTHS.en[i].toLowerCase();
    const pattern = new RegExp(`\\b(?:${english}|${english.slice(0, 3)})[.,]?\\s+(\\d{4})(?!\\d)`, 'i');
    let year = original.match(pattern)?.[1];
    for (const thai of [MONTHS.th[i], compact(ABBREVIATIONS[i])]) for (const line of lines) {
      const position = line.indexOf(thai);
      if (position >= 0) year ||= line.slice(position + thai.length).match(/^(?:(?:พศ|คศ))?(\d{4})(?!\d)/)?.[1];
    }
    if (year) {
      const key = monthKey(gregorianYear(year), i + 1);
      if (validMonth(key)) return key;
    }
  }
  const numeric = original.match(/(?:^|\s)(\d{4})[-/](0?[1-9]|1[0-2])(?=\s|$)/);
  if (!numeric) return '';
  const key = monthKey(gregorianYear(numeric[1]), Number(numeric[2]));
  return validMonth(key) ? key : '';
}

function dayHeader(rows, size) {
  let best;
  for (const row of rows) {
    const candidates = row.words.flatMap((word) => {
      const value = token(word.text);
      const day = Number(value);
      return /^\d{1,2}$/.test(value) && day >= 1 && day <= size ? [{ day, x: center(word) }] : [];
    });
    const steps = candidates.slice(1).flatMap((point, index) => {
      const previous = candidates[index];
      return point.day > previous.day && point.day - previous.day <= 4 ? [(point.x - previous.x) / (point.day - previous.day)] : [];
    });
    if (steps.length < 5) continue;
    const step = median(steps);
    for (const anchor of candidates) {
      const base = anchor.x - (anchor.day - 1) * step;
      const matches = new Map(candidates.filter(({ day, x }) => Math.abs(x - (base + (day - 1) * step)) < step * .48).map(({ day, x }) => [day, x]));
      if (step < 6 || matches.size < Math.ceil(size * .58) || !matches.has(1) && !matches.has(2) || !matches.has(size) && !matches.has(size - 1)) continue;
      if (!best || matches.size > best.matches.size) best = { row, step, base, matches };
    }
  }
  if (!best) return null;
  const { row, step, base, matches } = best;
  const centers = Array.from({ length: size }, (_, i) => matches.get(i + 1) ?? base + i * step);
  return { y: row.y, centers, step };
}
const employeeToken = (word, employee) => token(word.text) === token(employee);
const personnelId = (word) => /^\d{5,9}$/.test(token(word.text));
const overtimeMarker = (word) => /^(?:o[. ]?t\.?|ล่วงเวลา)$/i.test(word.text.trim());
const MARKERS = new Set(['-', '–', '—', '.', '']);
function cellValues(row, header) {
  const edges = header.centers.slice(1).map((value, i) => (value + header.centers[i]) / 2);
  return header.centers.map((x, i) => {
    const left = edges[i - 1] ?? x - header.step / 2;
    const right = edges[i] ?? x + header.step / 2;
    const words = row?.words.filter((word) => center(word) >= left && center(word) < right) ?? [];
    return {
      text: words.map((word) => word.text).join(' ').trim().slice(0, 40),
      confidence: words.length && words.every((word) => Number.isFinite(word.confidence)) ? Math.round(Math.min(...words.map((word) => word.confidence))) : null,
    };
  });
}
export function mapCells(main, overtime, codes, numericOvertime = false) {
  const days = {};
  for (let i = 0; i < main.length; i++) {
    const { text, confidence, suggested } = main[i];
    const ot = overtime?.[i];
    const otRaw = ot?.text ?? '';
    const mapped = findCode(codes, text);
    if (!mapped && MARKERS.has(text) && MARKERS.has(otRaw)) continue;
    const day = mapped ? asDay(mapped, !suggested && (confidence === null || confidence >= 75) ? 'review' : 'uncertain', confidence) : uncertainDay(text, confidence);
    if (!MARKERS.has(otRaw)) {
      day.otRaw = otRaw;
      const amount = token(otRaw).replace(',', '.');
      if (numericOvertime && (ot.confidence === null || ot.confidence >= 75) &&
          /^\d{1,2}(?:\.\d{1,2})?$/.test(amount) && Number(amount) <= 24) day.overtime = Math.round(Number(amount) * 60);
      else day.state = 'uncertain';
    }
    days[i + 1] = day;
  }
  return days;
}
export function parseRoster(words, { employee, codes, month, numericOvertime = false, pickedY = null }) {
  const rows = rowsFromWords(words);
  const detected = detectMonth(rows.map((row) => row.words.map((word) => word.text).join(' ')).join('\n'));
  const selectedMonth = detected || month;
  if (!validMonth(selectedMonth)) return { month: '', days: {}, reason: 'noMonth' };
  const header = dayHeader(rows, dayCount(selectedMonth));
  if (!header) return { month: selectedMonth, days: {}, reason: 'noHeader' };
  const margin = header.centers[0] - header.step / 2;
  const body = rows.filter((row) => row.y > header.y);
  const matches = body.filter((row) => row.words.some((word) => center(word) < margin && employeeToken(word, employee)));
  const row = pickedY === null ? (matches.length === 1 ? matches[0] : null)
    : body.reduce((best, item) => Math.abs(item.y - pickedY) < Math.abs((best?.y ?? Infinity) - pickedY) ? item : best, null);
  if (!row || (pickedY !== null && Math.abs(row.y - pickedY) > row.h * 1.7)) {
    return { month: selectedMonth, days: {}, reason: matches.length > 1 ? 'ambiguousEmployee' : 'noEmployee' };
  }
  const following = body[body.indexOf(row) + 1];
  const beforeDays = following?.words.filter((word) => center(word) < margin) ?? [];
  const overtime = following && following.y - row.y < 3.2 * row.h && !beforeDays.some(personnelId) && beforeDays.some(overtimeMarker) ? following : null;
  const days = mapCells(cellValues(row, header), overtime ? cellValues(overtime, header) : null, codes, numericOvertime);
  return { month: selectedMonth, days, reason: Object.keys(days).length ? null : 'noCodes', overtimeFound: Boolean(overtime) };
}
