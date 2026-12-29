// iCalendar (RFC 5545) export. Times are written as local Bangkok time with an
// embedded VTIMEZONE (Thailand has no daylight saving: always UTC+7).
import { addDays, parseTime, spanMinutes, TIMEZONE } from './dates.js';
import { resolveTimes, dayStatus } from './schedule.js';

const CRLF = '\r\n';

export function escapeText(s) {
  return String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Fold lines longer than 75 octets (UTF-8 aware). */
export function foldLine(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts = [];
  let cur = '', curLen = 0, limit = 75;
  for (const ch of line) {
    const len = enc.encode(ch).length;
    if (curLen + len > limit) { parts.push(cur); cur = ''; curLen = 0; limit = 74; }
    cur += ch; curLen += len;
  }
  parts.push(cur);
  return parts.join(CRLF + ' ');
}

const compactDate = (iso) => iso.replace(/-/g, '');
const compactTime = (hhmm) => {
  const m = parseTime(hhmm);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}00`;
};

function utcStamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export const VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  `TZID:${TIMEZONE}`,
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0700',
  'TZOFFSETTO:+0700',
  'TZNAME:+07',
  'END:STANDARD',
  'END:VTIMEZONE',
];

/**
 * Stable UID: one per person-profile, date and slot, so re-importing an updated
 * month refers to the same events (calendar apps may still duplicate them).
 */
export function eventUid(profileKey, iso, slot) {
  return `shiftscan-${profileKey || 'me'}-${compactDate(iso)}-${slot}@shiftscan.app`;
}

/** Build VEVENT lines for a day entry; returns [] for rest/empty/unvalidated days. */
export function eventsForDay(iso, entry, codes, opts = {}) {
  const out = [];
  const slots = [['main', entry]];
  if (entry?.ot && (entry.ot.code || entry.ot.start)) slots.push(['ot', { kind: entry.ot.code ? 'shift' : 'custom', ...entry.ot }]);
  for (const [slot, e] of slots) {
    const st = dayStatus(e, codes);
    if (!['work', 'long', 'other'].includes(st)) continue;
    const t = resolveTimes(e, codes);
    if (!t) continue;
    const overnight = parseTime(t.end) <= parseTime(t.start);
    const endIso = overnight ? addDays(iso, 1) : iso;
    const code = e.code || t.label || (opts.customLabel ?? 'Custom');
    const prefix = opts.titlePrefix ?? 'OPD';
    const title = `${prefix} - ${code}${slot === 'ot' ? ' (OT)' : ''}`;
    const hours = (spanMinutes(t.start, t.end) / 60).toFixed(2).replace(/\.?0+$/, '');
    const desc = [
      `${t.start} - ${t.end}`,
      `${opts.labels?.duration ?? 'Duration'}: ${hours} h`,
      entry?.note ? `${opts.labels?.note ?? 'Note'}: ${entry.note}` : null,
      t.breakMin ? `${opts.labels?.break ?? 'Break'}: ${t.breakMin} min` : null,
      opts.department ? `${opts.labels?.department ?? 'Department'}: ${opts.department}` : null,
      'ShiftScan',
    ].filter(Boolean).join('\n');
    out.push(
      'BEGIN:VEVENT',
      `UID:${eventUid(opts.profileKey, iso, slot)}`,
      `DTSTAMP:${utcStamp(opts.now)}`,
      `SEQUENCE:${opts.sequence ?? 0}`,
      `DTSTART;TZID=${TIMEZONE}:${compactDate(iso)}T${compactTime(t.start)}`,
      `DTEND;TZID=${TIMEZONE}:${compactDate(endIso)}T${compactTime(t.end)}`,
      `SUMMARY:${escapeText(title)}`,
      `DESCRIPTION:${escapeText(desc)}`,
      'TRANSP:OPAQUE',
      'END:VEVENT',
    );
  }
  return out;
}

/** Build a full calendar for a list of [iso, entry] pairs. */
export function buildIcs(dayPairs, codes, opts = {}) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ShiftScan//ShiftScan 1.0//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-TIMEZONE:${TIMEZONE}`,
    ...VTIMEZONE,
  ];
  let count = 0;
  for (const [iso, entry] of dayPairs) {
    const ev = eventsForDay(iso, entry, codes, opts);
    if (ev.length) count += ev.filter((l) => l === 'BEGIN:VEVENT').length;
    lines.push(...ev);
  }
  lines.push('END:VCALENDAR');
  return { text: lines.map(foldLine).join(CRLF) + CRLF, count };
}

export function scheduleToIcs(schedule, codes, opts = {}) {
  const pairs = Object.entries(schedule.days).sort(([a], [b]) => (a < b ? -1 : 1));
  // SEQUENCE grows with every edit (minutes since 2024) so calendars can tell newer versions apart.
  const seq = Math.max(0, Math.floor((Date.parse(schedule.updatedAt || 0) - Date.UTC(2024, 0, 1)) / 60000)) || 0;
  return buildIcs(pairs, codes, { sequence: opts.sequence ?? seq, ...opts });
}

/** Share the file with the native share sheet when possible, else download it. */
export async function shareOrDownload(text, filename) {
  const file = new File([text], filename, { type: 'text/calendar' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}
