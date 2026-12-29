// Schedule model and statistics.
//
// A schedule is one month for one person:
// { id: 'YYYY-MM', year, month, validated, source, createdAt, updatedAt,
//   days: { 'YYYY-MM-DD': DayEntry } }
// DayEntry: { kind: 'shift' | 'rest' | 'empty' | 'unknown' | 'custom',
//             code, start, end, breakMin,        // start/end/breakMin only for 'custom'
//             ot: { code, start?, end?, breakMin? } | null,
//             uncertain, score, raw }
// 'empty'   = not filled in (never treated as rest automatically)
// 'unknown' = something was there but could not be read
import { daysInMonth, isoDate, monthKey, spanMinutes, parseTime } from './dates.js';
import { findCode, codeSpan, codeWorked } from './codes.js';

export function emptySchedule(year, month, source = 'manual') {
  const days = {};
  for (let d = 1; d <= daysInMonth(year, month); d++) days[isoDate(year, month, d)] = { kind: 'empty', code: null, ot: null };
  const now = new Date().toISOString();
  return { id: monthKey(year, month), year, month, validated: false, source, createdAt: now, updatedAt: now, days };
}

/** Overtime hours written as a remark ("ot3.5"): part of that day's shift, not an extra one. */
export function parseOtHours(note) {
  const m = /(?:^|\s)ot\s*(\d+(?:[.,]\d+)?)/i.exec(String(note || ''));
  return m ? Number(m[1].replace(',', '.')) : 0;
}

/** Resolve the effective times for a day entry (or an OT sub-entry). */
export function resolveTimes(entry, codes) {
  if (!entry) return null;
  if (entry.kind === 'custom' || (entry.start && entry.end && !entry.code)) {
    if (parseTime(entry.start) === null || parseTime(entry.end) === null) return null;
    return { start: entry.start, end: entry.end, breakMin: Number(entry.breakMin) || 0, label: entry.label || '' };
  }
  const def = findCode(codes, entry.code);
  if (!def || def.type === 'rest') return null;
  return { start: def.start, end: def.end, breakMin: Number(def.breakMin) || 0, label: def.code, type: def.type, color: def.color };
}

/** Classify a day for display: work | long | other | rest | empty | error */
export function dayStatus(entry, codes) {
  if (!entry || entry.kind === 'empty') return 'empty';
  if (entry.kind === 'unknown' || (entry.uncertain && !entry.confirmed)) return 'error';
  if (entry.kind === 'rest') return 'rest';
  if (entry.kind === 'custom') return 'other';
  const def = findCode(codes, entry.code);
  if (!def) return 'error';
  if (def.type === 'rest') return 'rest';
  if (def.type === 'long') return 'long';
  if (def.type === 'other') return 'other';
  return 'work';
}

function entryMinutes(entry, codes) {
  const t = resolveTimes(entry, codes);
  if (!t) return { span: 0, worked: 0 };
  const span = spanMinutes(t.start, t.end);
  return { span, worked: Math.max(0, span - t.breakMin) };
}

/**
 * Monthly statistics. Presence span and worked time (span minus configured break)
 * are kept separate; overtime is only counted from explicit OT entries.
 */
export function computeStats(schedule, codes) {
  const s = { worked: 0, rest: 0, long: 0, empty: 0, uncertain: 0, spanMin: 0, workedMin: 0, otDays: 0, otSpanMin: 0, otWorkedMin: 0 };
  if (!schedule) return s;
  for (const entry of Object.values(schedule.days)) {
    const st = dayStatus(entry, codes);
    const hasOT = !!(entry.ot && (entry.ot.code || entry.ot.start));
    // A day worked as overtime is neither a day off nor a day left to fill in.
    if (hasOT && (st === 'empty' || st === 'rest')) { /* counted below */ }
    else if (st === 'empty') s.empty++;
    else if (st === 'rest') s.rest++;
    else if (st === 'error') s.uncertain++;
    if (['work', 'long', 'other'].includes(st)) {
      s.worked++;
      if (st === 'long') s.long++;
      const m = entryMinutes(entry, codes);
      const extra = Math.min(m.worked, Math.round(parseOtHours(entry.note) * 60));
      s.spanMin += m.span; s.workedMin += m.worked - extra;
      s.otSpanMin += extra; s.otWorkedMin += extra;
    }
    if (hasOT) {
      const m = entryMinutes({ kind: entry.ot.code ? 'shift' : 'custom', ...entry.ot }, codes);
      if (m.span) { s.otDays++; s.otSpanMin += m.span; s.otWorkedMin += m.worked; }
    }
  }
  return s;
}

/** Next shift starting at or after "now" (Bangkok time). */
export function nextShift(schedules, codes, now) {
  const items = [];
  for (const sch of schedules) {
    for (const [iso, entry] of Object.entries(sch.days)) {
      if (iso < now.iso) continue;
      for (const e of [entry, entry.ot ? { kind: entry.ot.code ? 'shift' : 'custom', ...entry.ot, isOT: true } : null]) {
        if (!e || dayStatus(e, codes) === 'rest') continue;
        const t = resolveTimes(e, codes);
        if (!t) continue;
        const startMin = parseTime(t.start);
        if (iso === now.iso && spanEnd(t) <= now.minutes) continue;
        items.push({ iso, startMin, times: t, entry: e });
      }
    }
  }
  items.sort((a, b) => (a.iso === b.iso ? a.startMin - b.startMin : a.iso < b.iso ? -1 : 1));
  return items[0] || null;
}

function spanEnd(t) {
  return parseTime(t.start) + spanMinutes(t.start, t.end);
}

export function formatHours(min, lang = 'en') {
  const h = Math.floor(min / 60), m = min % 60;
  if (lang === 'th') return m ? `${h} ชม. ${m} น.` : `${h} ชม.`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

export { codeSpan, codeWorked };
