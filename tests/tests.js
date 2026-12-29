// Browser test suite. Fictitious data only. Open tests/index.html via a local server.
import * as D from '../js/dates.js';
import { DEFAULT_CODES, matchCode, codeSimilarity, codeSpan, codeWorked, validateCodeDef, findCode, upgradeCodes, recolorCodes } from '../js/codes.js';
import { emptySchedule, computeStats, dayStatus, nextShift, parseOtHours } from '../js/schedule.js';
import { scheduleToIcs, buildIcs, foldLine, escapeText, eventUid } from '../js/ics-export.js';
import { findMatricule, editDistance, analyzeTextItems, cellsToDays, isActualLabel, looksLikeOT, analyzeImage, shapeScore, parseNote, classifyFrames } from '../js/schedule-parser.js';
import { pickDayColumns, trackRows, resolveConflicts, homography, detectTableQuad } from '../js/image-processing.js';
import { validateBackup, stripTransient } from '../js/storage.js';

const results = [];
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const eq = (a, b, msg = '') => {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg} expected ${jb}, got ${ja}`);
};
const ok = (v, msg = 'expected truthy') => { if (!v) throw new Error(msg); };
const codes = DEFAULT_CODES.map((c) => ({ ...c }));

/* ---------- dates ---------- */
test('Buddhist ↔ Gregorian year', () => {
  eq(D.buddhistToGregorian(2569), 2026);
  eq(D.gregorianToBuddhist(2026), 2569);
  eq(D.normalizeYear(2569), 2026);
  eq(D.normalizeYear(2026), 2026);
});
test('Days in month: 28, 29, 30, 31', () => {
  eq(D.daysInMonth(2026, 2), 28);
  eq(D.daysInMonth(2028, 2), 29);
  eq(D.daysInMonth(2100, 2), 28);
  eq(D.daysInMonth(2000, 2), 29);
  eq(D.daysInMonth(2026, 4), 30);
  eq(D.daysInMonth(2026, 12), 31);
});
test('Weekday is independent of device time zone', () => {
  eq(D.weekday(2026, 12, 1), 2); // Tuesday
  eq(D.weekday(2027, 1, 1), 5); // Friday
});
test('Bangkok "now" from a UTC instant', () => {
  const n = D.nowInBangkok(new Date(Date.UTC(2026, 11, 31, 18, 30)));
  eq(n.iso, '2027-01-01');
  eq(n.minutes, 90);
});
test('Month/year detection in Thai title text', () => {
  eq(D.findThaiMonth('ตารางเวรแผนกผู้ป่วยนอก เดือน ธันวาคม 2569'), 12);
  eq(D.findYear('เดือน ธันวาคม 2569'), 2026);
  eq(D.findThaiMonth('no month here'), null);
});
test('Time spans incl. overnight', () => {
  eq(D.spanMinutes('08:00', '16:30'), 510);
  eq(D.spanMinutes('20:00', '08:00'), 720);
  eq(D.parseTime('7:30'), 450);
  eq(D.parseTime('25:00'), null);
});

/* ---------- codes ---------- */
test('Default code table matches the legend', () => {
  const m = Object.fromEntries(codes.map((c) => [c.code, `${c.start}-${c.end}`]));
  eq(m, { '7t': '07:30-20:00', '7s': '07:30-16:00', '8a': '08:00-16:30', '8b': '08:00-20:30', '8e': '08:00-18:30', X: '-' });
  eq(findCode(codes, 'x').type, 'rest');
});
test('Saved code lists gain X once, without touching the rest', () => {
  const old = codes.filter((c) => c.code !== 'X').map((c) => ({ ...c, breakMin: 30 }));
  const up = upgradeCodes(old);
  eq(up.length, old.length + 1);
  eq(up[0].breakMin, 30);
  eq(upgradeCodes(up), up);
});
test('7t and 8b have distinct colours; a colour picked by the user is kept', () => {
  eq(new Set(['7t', '8a', '8b', '8e', 'X'].map((c) => findCode(codes, c).color)).size, 5);
  eq(recolorCodes([{ code: '8b', color: '#ff7a00' }, { code: '7t', color: '#FF9500' }]).map((c) => c.color), ['#FF2D92', '#FF9500']);
  eq(recolorCodes([{ code: '8b', color: '#123456' }])[0].color, '#123456');
});
test('OT-row remarks: recognised, never turned into a shift', () => {
  eq(parseNote('supply'), 'supply');
  eq(parseNote('OT 3.5'), 'ot3.5');
  eq(parseNote('8a'), null);
  eq(parseNote('7t'), null);
  eq(parseOtHours('ot3.5'), 3.5);
  eq(parseOtHours('supply'), 0);
  const days = cellsToDays([{ day: 1, slot: 'main', code: '7t', score: 99 }, { day: 1, slot: 'ot', note: 'ot3.5' }], codes, 2027, 1);
  eq(days['2027-01-01'].ot, null);
  const s = computeStats({ days }, codes);
  eq([s.worked, s.workedMin, s.otWorkedMin], [1, 540, 210]);
});
test('Framed code = OT shift; X = day off; blank stays empty', () => {
  const days = cellsToDays([
    { day: 1, slot: 'main', code: '8b', boxed: true, score: 99 }, { day: 2, slot: 'main', code: 'X', score: 99 },
    { day: 3, slot: 'main', blank: true }, { day: 4, slot: 'main', code: null, boxed: true, uncertain: true },
  ], codes, 2027, 1);
  const s = computeStats({ days }, codes);
  eq([s.worked, s.otDays, s.rest, s.empty, s.uncertain], [0, 1, 1, 1, 1]);
  const flags = classifyFrames([1, 1.1, 0.9, 1, 1.05, 2].map((h) => ({ h, v: h })));
  eq(flags.map((f) => f.boxed), [false, false, false, false, false, true]);
});
test('Durations and breaks', () => {
  const c = { ...findCode(codes, '8a'), breakMin: 60 };
  eq(codeSpan(c), 510);
  eq(codeWorked(c), 450);
  eq(codeWorked({ ...c, breakMin: 9999 }), 0);
});
test('OCR text → code matching with confusions', () => {
  eq(matchCode(codes, '8a').code, '8a');
  eq(matchCode(codes, 'Ba').code, '8a');
  eq(matchCode(codes, '7f').code, '7t');
  eq(matchCode(codes, '8b').ambiguous, false);
  eq(matchCode(codes, '').code, null);
  ok(codeSimilarity('7t', 'xyz') === 0);
});
test('Code validation', () => {
  eq(validateCodeDef({ code: '', start: '08:00', end: '16:00', breakMin: 0, type: 'normal' }), ['code']);
  eq(validateCodeDef({ code: 'OFF', type: 'rest', breakMin: 0 }), []);
  ok(validateCodeDef({ code: '8a', start: '08:00', end: '16:00', type: 'normal' }, [codes[2], { code: '8A' }]).includes('duplicate'));
});

/* ---------- schedule & stats ---------- */
function sample() {
  const s = emptySchedule(2026, 12);
  s.days['2026-12-01'] = { kind: 'shift', code: '7t', ot: null };
  s.days['2026-12-02'] = { kind: 'shift', code: '8a', ot: null };
  s.days['2026-12-03'] = { kind: 'rest', code: null, ot: { code: '8b' } };
  s.days['2026-12-04'] = { kind: 'unknown', code: null, ot: null };
  s.days['2026-12-05'] = { kind: 'custom', start: '22:00', end: '06:00', breakMin: 30, ot: null };
  s.validated = true;
  return s;
}
test('Empty and unreadable cells are never counted as rest', () => {
  const s = sample();
  eq(dayStatus(s.days['2026-12-04'], codes), 'error');
  eq(dayStatus(s.days['2026-12-06'], codes), 'empty');
  const st = computeStats(s, codes);
  eq(st.rest, 0, 'the rest day has an OT shift: worked, not off');
  eq(st.otDays, 1);
  eq(st.uncertain, 1);
  eq(st.empty, 31 - 5);
});
test('Stats: span vs worked, OT only from OT rows', () => {
  const s = sample();
  const c2 = codes.map((c) => (c.code === '8a' ? { ...c, breakMin: 60 } : c));
  const st = computeStats(s, c2);
  eq(st.worked, 3);
  eq(st.long, 1);
  eq(st.spanMin, 750 + 510 + 480);
  eq(st.workedMin, 750 + 450 + 450);
  eq(st.otDays, 1);
  eq(st.otSpanMin, 750);
});
test('Next shift skips finished shifts', () => {
  const s = sample();
  const n = nextShift([s], codes, { iso: '2026-12-02', minutes: 17 * 60 });
  eq(n.iso, '2026-12-03');
  ok(n.entry.isOT);
});

/* ---------- ICS ---------- */
test('ICS: timezone, times, stable UIDs, CRLF', () => {
  const s = sample();
  const { text, count } = scheduleToIcs(s, codes, { profileKey: 'k', now: new Date(Date.UTC(2026, 0, 1)) });
  eq(count, 4);
  ok(text.includes('BEGIN:VTIMEZONE\r\nTZID:Asia/Bangkok'));
  ok(text.includes('DTSTART;TZID=Asia/Bangkok:20261201T073000'));
  ok(text.includes('DTEND;TZID=Asia/Bangkok:20261201T200000'));
  ok(text.includes('SUMMARY:OPD - 8b (OT)'));
  ok(text.includes(`UID:${eventUid('k', '2026-12-02', 'main')}`));
  ok(!text.includes('20261204'), 'unknown day must not be exported');
  ok(text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
  ok(text.endsWith('\r\n'));
});
test('ICS: overnight custom shift ends next day', () => {
  const s = sample();
  const { text } = scheduleToIcs(s, codes, {});
  ok(text.includes('DTSTART;TZID=Asia/Bangkok:20261205T220000'));
  ok(text.includes('DTEND;TZID=Asia/Bangkok:20261206T060000'));
});
test('ICS: single-day export and escaping', () => {
  const { count } = buildIcs([['2026-12-02', { kind: 'shift', code: '8a' }]], codes, {});
  eq(count, 1);
  eq(escapeText('a,b;c\nd'), 'a\\,b\\;c\\nd');
  const long = 'DESCRIPTION:' + 'ก'.repeat(60);
  ok(foldLine(long).split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
});

/* ---------- parser helpers ---------- */
test('Employee ID: exact, substring, and one-digit fallback', () => {
  const w = (text) => ({ text, bbox: { y0: 0, y1: 10 } });
  eq(findMatricule([w('123450'), w('123456')], '123456').distance, 0);
  eq(findMatricule([w('1234560')], '123456').distance, 0);
  eq(findMatricule([w('123457')], '123456').distance, 1);
  eq(findMatricule([w('999999')], '123456'), null);
  eq(editDistance('kitten', 'sitting'), 3);
});
test('Actual / OT labels', () => {
  ok(isActualLabel('จริง'));
  ok(isActualLabel('จริ'));
  ok(!isActualLabel('OT'));
  ok(looksLikeOT('OT'));
  ok(looksLikeOT('0T'));
  ok(!looksLikeOT('8a'));
});
test('Day column picking and gap splitting', () => {
  const xs = [0, 80, 280, 340]; // id, name, label (60 wide), then 31 days of 40
  for (let i = 1; i <= 31; i++) xs.push(340 + i * 40);
  xs.push(xs.at(-1) + 90, xs.at(-1) + 130);
  const p = pickDayColumns(xs, 31);
  eq(Math.round(p.columns[0][0]), 340);
  eq(p.columns.length, 31);
  const missing = xs.filter((x) => x !== 340 + 5 * 40); // a missed line → split back
  eq(pickDayColumns(missing, 31).columns.length, 31);
});
test('Row tracking through a bowed page', () => {
  const ref = [10, 40, 70, 100];
  const strips = [[11, 41, 71, 101], [13, 43, 102], [15, 46, 76, 106]];
  const out = trackRows(ref, strips, 30);
  eq(out[1].map(Math.round), [13, 43, 73, 102]);
  eq(out[2].map(Math.round), [15, 46, 76, 106]);
  eq(resolveConflicts([{ pos: 10, strength: 5 }, { pos: 14, strength: 9 }, { pos: 40, strength: 9 }], 10).map((l) => l.pos), [14, 40]);
});
test('Homography maps corners', () => {
  const H = homography([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], [{ x: 10, y: 10 }, { x: 110, y: 20 }, { x: 100, y: 120 }, { x: 5, y: 100 }]);
  const map = (x, y) => { const d = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d].map((v) => Math.round(v)); };
  eq(map(1, 1), [100, 120]);
  eq(map(0, 1), [5, 100]);
});
test('Shape score mapping', () => {
  eq(shapeScore(0.95, 0.3), 100);
  ok(shapeScore(0.7, 0.02) < 70);
  eq(shapeScore(0.3, 0.3), 0);
});

/* ---------- digital PDF text path ---------- */
function fakePdfItems() {
  const items = [{ str: 'ตารางเวรแผนกผู้ป่วยนอก เดือน กุมภาพันธ์ 2570', x: 300, y: 20, w: 300, h: 14 }];
  const x0 = 300, cw = 20;
  for (let d = 1; d <= 28; d++) items.push({ str: String(d), x: x0 + (d - 1) * cw + 5, y: 80, w: 10, h: 10 });
  const rows = [
    { id: '111111', y: 100, main: { 1: '8a', 2: '7t' }, ot: { 5: '8b' } },
    { id: '222222', y: 140, main: { 1: '8b', 3: '7s', 28: '8e' }, ot: { 4: '7t' } },
  ];
  for (const r of rows) {
    items.push({ str: r.id, x: 20, y: r.y, w: 40, h: 10 });
    items.push({ str: 'จริง', x: 260, y: r.y, w: 20, h: 10 });
    items.push({ str: 'OT', x: 260, y: r.y + 20, w: 14, h: 10 });
    for (const [d, c] of Object.entries(r.main)) items.push({ str: c, x: x0 + (d - 1) * cw + 4, y: r.y, w: 12, h: 10 });
    for (const [d, c] of Object.entries(r.ot)) items.push({ str: c, x: x0 + (d - 1) * cw + 4, y: r.y + 20, w: 12, h: 10 });
  }
  return items;
}
test('Digital PDF: month, row and codes on the right dates (28-day month)', () => {
  const r = analyzeTextItems(fakePdfItems(), { year: 2026, month: 12, matricule: '222222', codes });
  eq([r.year, r.month], [2027, 2]);
  const got = r.cells.filter((c) => !c.blank).map((c) => `${c.slot}:${c.day}:${c.code}`);
  eq(got, ['main:1:8b', 'main:3:7s', 'main:28:8e', 'ot:4:7t']);
  ok(r.cells.filter((c) => c.slot === 'main').length === 28);
  const days = cellsToDays(r.cells, codes, r.year, r.month);
  eq(days['2027-02-02'].kind, 'empty');
  eq(days['2027-02-04'].ot.code, '7t');
});
test('Digital PDF: unknown employee → error, never another row', () => {
  const r = analyzeTextItems(fakePdfItems(), { year: 2027, month: 2, matricule: '333333', codes });
  eq(r.error, 'employee');
});

/* ---------- storage ---------- */
test('Backup validation and transient data stripping', () => {
  ok(validateBackup({ app: 'ShiftScan', version: 1, codes: [], schedules: [{ id: '2026-12', days: {} }] }));
  ok(!validateBackup({ app: 'Other', version: 1, codes: [], schedules: [] }));
  ok(!validateBackup({ app: 'ShiftScan', version: 1, codes: [], schedules: [{ id: '../x', days: {} }] }));
  const s = stripTransient({ id: '2026-12', days: { a: { thumb: 'data:...', code: '8a', ot: { thumb: 'x' } } } });
  eq(s.days.a, { code: '8a', ot: {} });
});

/* ---------- full image pipeline on a synthetic roster ---------- */
function drawFakeRoster() {
  const W = 1700, H = 760;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f4f4f0'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#111';
  ctx.font = '22px Tahoma, sans-serif';
  ctx.fillText('ตารางเวรแผนกผู้ป่วยนอก', 700, 40);
  ctx.fillText('เดือน มกราคม 2570', 720, 72);
  const left = 40, top = 100, idW = 90, nameW = 220, labW = 46, dayW = 38, rowH = 34, days = 31;
  const sumW = 120;
  const x0 = left + idW + nameW + labW;
  const right = x0 + days * dayW + sumW;
  const rows = 2 + 6 * 2; // header (2) + 6 employees × 2 rows
  ctx.strokeStyle = '#222'; ctx.lineWidth = 2;
  // horizontal lines
  for (let r = 0; r <= rows; r++) {
    const y = top + r * rowH;
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
  }
  // vertical lines
  const vx = [left, left + idW, left + idW + nameW, x0];
  for (let d = 0; d <= days; d++) vx.push(x0 + d * dayW);
  vx.push(right - 60, right);
  for (const x of vx) { ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + rows * rowH); ctx.stroke(); }
  ctx.font = '16px Tahoma, sans-serif';
  for (let d = 1; d <= days; d++) ctx.fillText(String(d), x0 + (d - 1) * dayW + (d < 10 ? 14 : 9), top + rowH + 23);
  const employees = [
    { id: '700101', main: { 1: '8a', 2: '8b' } },
    { id: '700102', main: { 3: '7t' } },
    { id: '700555', main: { 1: '7t', 2: '8a', 5: '8b', 6: '7s', 10: '8e', 31: '8a' }, ot: { 3: '8b', 20: '7t' } },
    { id: '700104', main: { 4: '8e' } },
    { id: '700105', main: { 7: '7s' } },
    { id: '700106', main: { 9: '8a' } },
  ];
  ctx.font = '20px Arial, sans-serif';
  employees.forEach((e, i) => {
    const y = top + (2 + i * 2) * rowH;
    ctx.font = '17px Arial, sans-serif';
    ctx.fillText(e.id, left + 12, y + 23);
    ctx.font = '15px Tahoma, sans-serif';
    ctx.fillText('จริง', left + idW + nameW + 6, y + 23);
    ctx.fillText('OT', left + idW + nameW + 10, y + rowH + 23);
    ctx.font = '20px Arial, sans-serif';
    for (const [d, code] of Object.entries(e.main)) ctx.fillText(code, x0 + (d - 1) * dayW + 8, y + 24);
    for (const [d, code] of Object.entries(e.ot || {})) ctx.fillText(code, x0 + (d - 1) * dayW + 8, y + rowH + 24);
  });
  return { canvas: c, expected: employees[2] };
}

test('Image pipeline: synthetic roster, auto corners, correct row and dates', async () => {
  const { canvas, expected } = drawFakeRoster();
  const quad = detectTableQuad(canvas);
  const r = await analyzeImage(canvas, { quad, year: 2026, month: 12, matricule: '700555', codes });
  if (r.error) throw new Error('analysis error: ' + r.error);
  eq([r.year, r.month], [2027, 1], 'month from title');
  const got = {};
  for (const c of r.cells) if (!c.blank) got[`${c.slot}:${c.day}`] = c.code;
  const want = {};
  for (const [d, code] of Object.entries(expected.main)) want[`main:${d}`] = code;
  for (const [d, code] of Object.entries(expected.ot)) want[`ot:${d}`] = code;
  eq(got, want);
}, 120000);

// Second layout: uneven day widths, title far above the table, X, framed codes, remarks.
function drawUnevenRoster() {
  const c = document.createElement('canvas');
  c.width = 2000; c.height = 800;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f4f4f0'; ctx.fillRect(0, 0, 2000, 800);
  ctx.fillStyle = '#111'; ctx.strokeStyle = '#222'; ctx.lineWidth = 2;
  ctx.font = '26px Tahoma, sans-serif';
  ctx.fillText('ตารางเวรประจำเดือน มกราคม 2570', 60, 50);
  const top = 250, rowH = 40, rows = 10;
  const xs = [40, 130, 340, 440, 480];
  for (let d = 1; d <= 31; d++) xs.push(xs[xs.length - 1] + (d % 7 === 3 ? 66 : d % 3 ? 38 : 44));
  const first = 4;
  for (const w of [60, 50, 50]) xs.push(xs[xs.length - 1] + w);
  const right = xs[xs.length - 1];
  for (let r = 0; r <= rows; r++) { ctx.beginPath(); ctx.moveTo(40, top + r * rowH); ctx.lineTo(right, top + r * rowH); ctx.stroke(); }
  for (const x of xs) { ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + rows * rowH); ctx.stroke(); }
  const put = (txt, x0, x1, r, font) => {
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(txt, (x0 + x1) / 2, top + (r + 0.5) * rowH);
  };
  const day = (d) => [xs[first + d - 1], xs[first + d]];
  for (let d = 1; d <= 31; d++) put(String(d), ...day(d), 1, '18px Arial');
  const base = ['X', '8a', '7t', '8b', '8a', 'X', '8b', '8a'];
  const ids = ['710101', '710102', '710555', '710104'];
  let expected = null;
  ids.forEach((id, i) => {
    const r = 2 + i * 2, main = {}, boxed = [];
    put(id, xs[0], xs[1], r, '18px Arial');
    put('จริง', xs[3], xs[4], r, '16px Tahoma');
    put('OT', xs[3], xs[4], r + 1, '16px Tahoma');
    for (let d = 1; d <= 31; d++) {
      main[d] = base[(d + i * 3) % base.length];
      put(main[d], ...day(d), r, '19px Arial');
      if (main[d] !== 'X' && (d + i) % 6 === 0) {
        boxed.push(d);
        const mid = (day(d)[0] + day(d)[1]) / 2;
        ctx.lineWidth = 3; ctx.strokeRect(mid - 15, top + r * rowH + 5, 30, rowH - 10); ctx.lineWidth = 2;
      }
    }
    if (id === '710555') { put('supply', ...day(10), r + 1, '17px Arial'); expected = { main, boxed, notes: { 10: 'supply' } }; }
  });
  return { canvas: c, expected };
}

test('Image pipeline: uneven columns, X, framed codes and remarks', async () => {
  const { canvas, expected } = drawUnevenRoster();
  const r = await analyzeImage(canvas, { quad: detectTableQuad(canvas), year: 2026, month: 12, matricule: '710555', codes });
  if (r.error) throw new Error('analysis error: ' + r.error);
  eq([r.year, r.month], [2027, 1], 'month from title');
  const main = r.cells.filter((c) => c.slot === 'main');
  eq(Object.fromEntries(main.map((c) => [c.day, c.code])), expected.main);
  eq(main.filter((c) => c.boxed).map((c) => c.day), expected.boxed, 'framed days');
  eq(Object.fromEntries(r.cells.filter((c) => c.slot === 'ot' && !c.blank).map((c) => [c.day, c.note || c.code])), expected.notes, 'remarks');
}, 120000);

/* ---------- runner ---------- */
export async function run(log) {
  let pass = 0, fail = 0;
  for (const tc of tests) {
    const t0 = performance.now();
    try {
      await tc.fn();
      pass++;
      results.push({ name: tc.name, ok: true, ms: Math.round(performance.now() - t0) });
    } catch (e) {
      fail++;
      results.push({ name: tc.name, ok: false, error: String(e.message || e) });
    }
    log(results[results.length - 1]);
  }
  return { pass, fail, results };
}
