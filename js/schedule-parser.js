// Turns a photographed/scanned roster (canvas) or a digital PDF's text items into
// the selected employee's cells. Only that employee's row is ever read in detail;
// nothing about other employees is kept.
import * as IP from './image-processing.js';
import { recognize } from './ocr.js';
import { matchCode, normalizeCode } from './codes.js';
import { daysInMonth, findThaiMonth, findYear } from './dates.js';
import { grayCell, cellInk, readCells, readNote } from './gray-matcher.js';
import { vectorFromCanvas, renderTemplates, classify } from './glyph-classifier.js';

export const UNCERTAIN_SCORE = 70;

const digitsOnly = (s) => String(s || '').replace(/\D/g, '');

/** Levenshtein distance (small strings). */
export function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}

/**
 * Find the employee ID among OCR words. Returns { word, distance } or null.
 * distance 0 = exact (also when extra digits from neighbouring Thai letters
 * surround it). distance 1 = one digit differs: only reported as a fallback,
 * and only when no *other* plausible ID could explain the token, because
 * IDs of colleagues often differ by a single digit (e.g. 123402 / 123404).
 */
export function findMatricule(words, matricule) {
  const target = digitsOnly(matricule);
  if (!target) return null;
  let fuzzy = null;
  for (const w of words) {
    const d = digitsOnly(w.text);
    if (d.length < target.length - 1 || d.length > target.length + 2) continue;
    if (d.includes(target)) return { word: w, distance: 0 };
    const dist = Math.min(editDistance(d, target), editDistance(d.slice(0, target.length), target));
    if (dist === 1 && !fuzzy) fuzzy = { word: w, distance: 1, read: d.slice(0, target.length) };
  }
  return fuzzy;
}

/** Thai label of the actual-schedule row: "จริง" (OCR may drop a mark). */
export function isActualLabel(text) {
  return /จร|ริง|จริ/.test(String(text || '').replace(/\s+/g, ''));
}

export function looksLikeOT(text) {
  return /(^|[^a-z])(o|0|q|d)\s?(t|7|1|i)($|[^a-z])/i.test(String(text || '').trim());
}

/** Chars allowed when reading a cell: those used by configured codes. */
export function cellWhitelist(codes) {
  const set = new Set();
  for (const c of codes) for (const ch of normalizeCode(c.code) + String(c.code || '')) set.add(ch);
  return [...set].join('');
}

/** Build a cell result from a code match. */
export function cellFromMatch(day, slot, match, extra = {}) {
  const uncertain = !match.code || match.ambiguous || match.score < UNCERTAIN_SCORE;
  return { day, slot, blank: false, code: match.code, raw: match.raw, score: match.score, uncertain, ...extra };
}

/** Remarks printed in the OT row that are not shift codes: "supply", "ot3.5"... */
export function parseNote(text) {
  const s = String(text || '').trim().toLowerCase().replace(/\s+/g, '');
  const ot = /^[o0]t?[t17l]?(\d)[.,:]?(\d)?$/.exec(s);
  if (/^[o0]t/.test(s) && ot) return `ot${ot[1]}${ot[2] ? '.' + ot[2] : ''}`;
  if (s.length >= 5 && s.length <= 8 && editDistance(s, 'supply') <= 2) return 'supply';
  return null;
}

/**
 * Which cells of a row are framed (= overtime shift)? Compares each cell's ruling
 * with the plain cells of the same row. Returns [{ boxed, sure }].
 */
export function classifyFrames(frames) {
  const base = (key) => {
    const s = frames.map((f) => f[key]).sort((a, b) => a - b);
    return s[Math.floor(s.length * 0.35)] || 1;
  };
  const bh = base('h'), bv = base('v');
  return frames.map((f) => {
    const rh = f.h / bh, rv = f.v / bv;
    const score = (rh + rv) / 2;
    const boxed = rh > 1.25 && score > 1.3;
    return { boxed, sure: boxed ? rh > 1.4 && rv > 1.2 : !(rh > 1.25 && rv > 1.15), rh, rv };
  });
}

/**
 * 0..100 confidence for a grayscale match. A runner-up code that wins no cell at all
 * in these rows is weak evidence against the reading, so its margin counts double.
 */
export function grayScore(ranked, winners) {
  const [top, second] = ranked;
  if (!top) return 0;
  const gap = top.score - (second?.score ?? 0);
  const margin = second && !winners.has(second.code) ? gap * 2 : gap;
  const base = Math.max(0, Math.min(1, (top.score - 0.6) / 0.25));
  return Math.round(100 * base * (0.5 + 0.5 * Math.max(0, Math.min(1, margin / 0.06))));
}

/** Map a template similarity (-1..1) and its margin over the runner-up to 0..100. */
export function shapeScore(sim, margin) {
  const base = Math.max(0, Math.min(1, (sim - 0.5) / 0.4));
  const marginFactor = Math.max(0, Math.min(1, margin / 0.12));
  return Math.round(100 * base * (0.5 + 0.5 * marginFactor));
}

/** Try to read month/year from the title above the table. */
async function detectMonthYear(src, quad, progress) {
  const top = Math.min(quad[0].y, quad[1].y);
  const sz = IP.quadSize(quad);
  // Some layouts print the title well above the table (summary strip in between).
  const h = Math.min(top, sz.h * 0.9);
  if (h < 10) return {};
  const x0 = Math.max(0, Math.min(quad[0].x, quad[3].x));
  const w = Math.min(src.width - x0, sz.w);
  const region = IP.crop(src, x0, top - h, w, h, Math.min(3, 1600 / w));
  progress?.('month');
  try {
    const r = await recognize(region, { lang: 'tha', psm: 6 });
    return { month: findThaiMonth(r.text), year: findYear(r.text) };
  } catch {
    return {};
  }
}

/**
 * Locate the grid of a (perspective-corrected) table.
 * Returns geometry used both for reading and for the debug overlay.
 */
export function detectGrid(warped, days, forcedStart = null, uneven = false) {
  const { gray, w, h } = IP.toGray(warped);
  const bin = IP.adaptiveThreshold(gray, w, h, 31, 12);
  const xs = IP.findVerticalLines(bin, w, h);
  if (xs.length < days + 2) return { ok: false, reason: 'columns', xs };
  const pick = uneven ? IP.columnsFrom(xs, forcedStart, days) : IP.pickDayColumns(xs, days, forcedStart);
  if (!pick || pick.score > (forcedStart === null ? 0.3 : 0.5)) return { ok: false, reason: 'columns', xs };

  const dayStripsRaw = pick.columns.map(([a, b]) => IP.findHorizontalLinesInStrip(bin, w, h, Math.round(a + 2), Math.round(b - 2)));
  const rowH = IP.estimateRowHeight(dayStripsRaw, h);
  const clean = (lines) => IP.resolveConflicts(lines, rowH * 0.6).map((l) => l.pos);
  const dayStrips = dayStripsRaw.map(clean);

  // Reference strip: the one (among the first columns) with the most lines, but not an outlier.
  const counts = dayStrips.map((s) => s.length);
  const sorted = [...counts].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  let ref = -1;
  for (let i = 0; i < Math.min(days, 8); i++) {
    if (counts[i] <= median + 1 && (ref < 0 || counts[i] > counts[ref])) ref = i;
  }
  if (ref < 0) ref = 0;
  const reference = dayStrips[ref];
  const right = IP.trackRows(reference, dayStrips.slice(ref), rowH);
  const left = IP.trackRows(reference, dayStrips.slice(0, ref).reverse(), rowH).reverse();
  const dayRows = [...left, ...right];

  let labelCol = null, labelRows = null;
  if (pick.before.length) {
    labelCol = pick.before[pick.before.length - 1];
    const lines = clean(IP.findHorizontalLinesInStrip(bin, w, h, Math.round(labelCol[0] + 2), Math.round(labelCol[1] - 2)));
    labelRows = IP.trackRows(dayRows[0], [lines], rowH)[0];
  }
  // The employee-ID column sits at the far left; spurious lines may split it,
  // so read the left ~40% of the area before the label column.
  let idCol = null;
  if (pick.before.length >= 2 && labelCol) {
    const left = pick.before[0][0];
    idCol = [left, left + (labelCol[0] - left) * 0.4];
  }
  let idLines = null;
  if (idCol) idLines = clean(IP.findHorizontalLinesInStrip(bin, w, h, Math.round(idCol[0] + 2), Math.round(idCol[1] - 2)));

  return { ok: true, w, h, xs, days: pick.columns, dayRows, rowH, labelCol, labelRows, idCol, idLines, before: pick.before, start: pick.start, gapCount: pick.gapCount, score: pick.score };
}

/**
 * Layouts whose day columns have different widths: read the number printed at the
 * top of every column and deduce which column is day 1. Returns null when the
 * numbers do not agree (e.g. a missed line), rather than risk shifted dates.
 */
export async function findUnevenStart(warped, xs, days) {
  const { gray, w, h } = IP.toGray(warped);
  const bin = IP.adaptiveThreshold(gray, w, h, 31, 12);
  const gapCount = xs.length - 1;
  if (gapCount < days + 1) return null;
  const strips = [];
  for (let i = 0; i < gapCount; i++) strips.push(IP.findHorizontalLinesInStrip(bin, w, h, Math.round(xs[i] + 2), Math.round(xs[i + 1] - 2)));
  const rowH = IP.estimateRowHeight(strips, h);
  const votes = new Map();
  let read = 0;
  for (let i = 0; i < gapCount; i++) {
    if (xs[i + 1] - xs[i] > rowH * 2.6) continue; // name / phone columns
    const lines = IP.resolveConflicts(strips[i], rowH * 0.6).map((l) => l.pos);
    for (let k = 0; k < Math.min(3, lines.length - 1); k++) {
      const y0 = lines[k], y1 = lines[k + 1];
      if (y1 - y0 < rowH * 0.6 || y1 - y0 > rowH * 2.5) continue;
      const cell = IP.crop(warped, xs[i] + 3, y0 + 3, xs[i + 1] - xs[i] - 6, y1 - y0 - 6);
      const prep = IP.prepareCell(cell);
      if (prep.blank) continue;
      const r = await recognize(prep.canvas, { psm: 7, whitelist: '0123456789' });
      const num = /^\d{1,2}$/.test(r.text) ? Number(r.text) : 0;
      if (!num || num > days || r.confidence < 50) continue;
      read++;
      const s = i - (num - 1);
      votes.set(s, (votes.get(s) || 0) + 1);
    }
  }
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return null;
  const [start, n] = ranked[0];
  const second = ranked[1]?.[1] || 0;
  if (n < days * 0.4 || second > n * 0.25 || start < 1 || start + days > gapCount) return null;
  return start;
}

/**
 * Read the printed day numbers in the header of a few columns and return how many
 * columns the day grid must shift (0 when it already starts on day 1).
 */
export async function headerShift(warped, grid) {
  const votes = new Map();
  const n = grid.days.length;
  const sample = [0, 1, 2, 3, n - 3, n - 2, n - 1];
  for (const i of sample) {
    const lines = grid.dayRows[i];
    // Header = from the top border to the first line at least 1.6 rows lower.
    let k = 1;
    while (k < lines.length - 1 && lines[k] - lines[0] < grid.rowH * 1.6) k++;
    const top = lines[0], bottom = lines[k];
    const bandTop = top + (bottom - top) * 0.45;
    const [x0, x1] = grid.days[i];
    const cell = IP.crop(warped, x0 + 2, bandTop, x1 - x0 - 4, bottom - bandTop - 2, Math.min(4, 70 / (bottom - bandTop)));
    const prep = IP.prepareCell(cell, 72);
    if (prep.blank) continue;
    const r = await recognize(prep.canvas, { psm: 7, whitelist: '0123456789' });
    const num = parseInt(r.text, 10);
    if (!num || num > 31 || r.confidence < 40) continue;
    const shift = i - (num - 1);
    votes.set(shift, (votes.get(shift) || 0) + 1);
  }
  let best = 0, bestVotes = 0;
  for (const [s, v] of votes) if (v > bestVotes) { best = s; bestVotes = v; }
  return bestVotes >= 2 ? best : 0;
}

/** Rows (indexes into the tracked line list) of the employee whose ID centre is at y. */
export function rowsForEmployee(grid, yCenter) {
  const lines = grid.labelRows || grid.dayRows[0];
  const n = lines.length - 1;
  // Employee block boundaries from the ID column (merged cell over both rows).
  let yA = null, yB = null;
  if (grid.idLines?.length) {
    for (const l of grid.idLines) {
      if (l <= yCenter + grid.rowH * 0.15) yA = l;
      if (l > yCenter + grid.rowH * 0.15 && yB === null) yB = l;
    }
  }
  const rows = [];
  if (yA !== null && yB !== null && yB - yA < grid.rowH * 3.5) {
    for (let r = 0; r < n; r++) {
      const c = (lines[r] + lines[r + 1]) / 2;
      if (c > yA && c < yB) rows.push(r);
    }
  }
  if (rows.length < 2) {
    // The ID is printed on the first row of the employee's pair of rows.
    let r = 0;
    while (r < n - 1 && lines[r + 1] < yCenter - grid.rowH * 0.2) r++;
    rows.length = 0;
    rows.push(r);
    if (r + 1 < n) rows.push(r + 1);
  }
  return rows.slice(0, 2);
}

/** Row index that contains y (for a manual tap). */
export function rowAt(grid, y) {
  const lines = grid.labelRows || grid.dayRows[0];
  for (let r = 0; r < lines.length - 1; r++) if (y >= lines[r] && y < lines[r + 1]) return r;
  return null;
}

function cellRect(grid, dayIndex, row) {
  const [x0, x1] = grid.days[dayIndex];
  const ys = grid.dayRows[dayIndex];
  const y0 = ys[row], y1 = ys[row + 1];
  return { x0, x1, y0, y1 };
}

/**
 * Full analysis of an image.
 * opts: { quad, year, month, autoMonth, matricule, codes, rowHint: {y}|null, onProgress }
 */
export async function analyzeImage(src, opts) {
  const progress = (step, value) => opts.onProgress?.(step, value);
  const result = { kind: 'image', warnings: [] };

  let { year, month } = opts;
  if (opts.autoMonth !== false) {
    const det = await detectMonthYear(src, opts.quad, progress);
    result.detected = det;
    if (det.month && det.year) { year = det.year; month = det.month; }
  }
  result.year = year; result.month = month;
  const days = daysInMonth(year, month);

  progress('warp');
  const sz = IP.quadSize(opts.quad);
  const outW = Math.round(Math.max(1800, Math.min(2600, sz.w * 1.6)));
  const outH = Math.round((outW * sz.h) / sz.w);
  const warped = IP.warpQuad(src, opts.quad, outW, outH);
  result.warped = warped;

  progress('grid');
  let grid = detectGrid(warped, days);
  let uneven = false;
  if (grid.xs && (!grid.ok || grid.score > 0.12)) {
    progress('header');
    const start = await findUnevenStart(warped, grid.xs, days);
    if (start !== null) {
      const g2 = detectGrid(warped, days, start, true);
      if (g2.ok) { grid = g2; uneven = true; }
    }
  }
  if (grid.ok && !uneven) {
    progress('header');
    const shift = await headerShift(warped, grid);
    if (shift !== 0) {
      const g2 = detectGrid(warped, days, grid.start + shift);
      if (g2.ok) grid = g2;
      else result.warnings.push('header');
    }
  }
  result.grid = grid;
  if (!grid.ok) { result.error = 'grid'; return result; }

  // Find the employee's rows.
  let rows = null;
  if (opts.rowHint) {
    const r = rowAt(grid, opts.rowHint.y);
    if (r !== null) rows = [r, r + 1].filter((x) => x < (grid.labelRows || grid.dayRows[0]).length - 1);
    result.rowSource = 'manual';
  } else if (grid.idCol) {
    progress('id');
    const [a, b] = grid.idCol;
    // Several passes; stop at the first exact match. A one-digit-off match is kept
    // only as a fallback that the user must confirm on the image.
    let found = null, scale = 1;
    for (const [sc, psm] of [[Math.min(3, Math.max(1, 46 / grid.rowH)), 6], [2, 11], [3, 6], [2.5, 4]]) {
      const strip = IP.crop(warped, a + 2, 0, b - a - 4, grid.h, sc);
      const ocr = await recognize(strip, { psm, whitelist: '0123456789' });
      const f = findMatricule(ocr.words, opts.matricule);
      if (f && (!found || f.distance < found.distance)) { found = f; scale = sc; }
      if (found?.distance === 0) break;
    }
    // Last resort: read the ID cell of each row on its own, larger.
    const lines = grid.labelRows || grid.dayRows[0];
    if (found?.distance !== 0) {
      for (let r = 0; r < lines.length - 1; r++) {
        const y0 = lines[r] - grid.rowH * 0.5, y1 = lines[r + 1] + grid.rowH * 0.5;
        const sc = Math.min(4, 80 / (y1 - y0));
        const cell = IP.crop(warped, a + 2, y0, b - a - 4, y1 - y0, sc);
        const ocr = await recognize(cell, { psm: 6, whitelist: '0123456789' });
        const f = findMatricule(ocr.words, opts.matricule);
        if (f && f.distance === 0) {
          found = { ...f, word: { ...f.word, bbox: { y0: (f.word.bbox.y0 / sc + y0) * scale, y1: (f.word.bbox.y1 / sc + y0) * scale } } };
          break;
        }
      }
    }
    if (found) {
      const yc = (found.word.bbox.y0 + found.word.bbox.y1) / 2 / scale;
      rows = rowsForEmployee(grid, yc);
      result.rowSource = found.distance === 0 ? 'id' : 'id-fuzzy';
      if (found.distance) { result.fuzzyRead = found.read; result.needsRowConfirm = true; }
      result.idY = yc;
    }
  }
  if (!rows || !rows.length) { result.error = 'employee'; return result; }

  // Which row is the actual schedule ("จริง") and which is overtime ("OT")?
  progress('labels');
  const slots = [];
  for (const r of rows) {
    let label = null;
    if (grid.labelCol && grid.labelRows) {
      const [a, b] = grid.labelCol;
      const y0 = grid.labelRows[r], y1 = grid.labelRows[r + 1];
      const cell = IP.crop(warped, a + 2, y0 + 2, b - a - 4, y1 - y0 - 4, Math.min(4, 60 / (y1 - y0)));
      const prep = IP.prepareCell(cell, 72);
      if (!prep.blank) {
        const th = await recognize(prep.canvas, { lang: 'tha', psm: 7 });
        if (isActualLabel(th.text)) label = 'main';
        else {
          const en = await recognize(cell, { psm: 7 });
          if (looksLikeOT(en.text) || /^[\[(|]?\s*[o0q][rt7]/i.test(en.text)) label = 'ot';
        }
      }
    }
    slots.push({ row: r, slot: label });
  }
  if (slots.length === 2) {
    const [s0, s1] = slots;
    if (s0.slot === 'main' && s1.slot !== 'main') s1.slot = 'ot';
    else if (s1.slot === 'main' && s0.slot !== 'main') s0.slot = 'ot';
    else if (s0.slot === 'ot' && s1.slot !== 'ot') s1.slot = 'main';
    else if (s1.slot === 'ot' && s0.slot !== 'ot') s0.slot = 'main';
    else { s0.slot = 'main'; s1.slot = 'ot'; result.warnings.push('labels'); }
  } else if (slots.length === 1) slots[0].slot ||= 'main';
  result.rows = slots;

  // Read every cell of those rows: shape templates first, Tesseract as a second opinion.
  const whitelist = cellWhitelist(opts.codes);
  const fontTemplates = renderTemplates(opts.codes);
  const page = IP.toGray(warped);
  const learned = (opts.learnedTemplates || []).filter((t) => opts.codes.some((c) => normalizeCode(c.code) === normalizeCode(t.code)));
  const pending = [];
  for (const { row, slot } of slots) {
    const frames = slot === 'main'
      ? classifyFrames(grid.days.map((_, d) => IP.frameDarkness(page.gray, page.w, page.h, cellRect(grid, d, row), grid.rowH)))
      : null;
    for (let d = 0; d < days; d++) {
      const { x0, x1, y0, y1 } = cellRect(grid, d, row);
      const ix = (x1 - x0) * 0.1, iy = (y1 - y0) * 0.12;
      const cellCanvas = IP.crop(warped, x0 + ix, y0 + iy, x1 - x0 - 2 * ix, y1 - y0 - 2 * iy);
      const frame = frames?.[d];
      const prep = IP.prepareCell(frame?.boxed ? IP.eraseFrame(cellCanvas) : cellCanvas);
      const thumb = IP.crop(warped, x0 - 2, y0 - 2, x1 - x0 + 4, y1 - y0 + 4, 64 / (y1 - y0)).toDataURL('image/jpeg', 0.8);
      const vec = prep.blank ? null : vectorFromCanvas(prep.canvas);
      const g = grayCell(warped, { x0, x1, y0, y1 });
      const ink = cellInk(g);
      pending.push({ day: d + 1, slot, gray: g, inked: ink.ink > 0.25, clear: ink.line && ink.ink < 0.12, prep, thumb, vec, cellCanvas, boxed: !!frame?.boxed, frameSure: frame ? frame.sure : true });
    }
  }
  // Pass 1: classify with font + learned templates.
  let templates = [...fontTemplates, ...learned];
  for (const p of pending) if (p.vec) p.cls = classify(p.vec, templates);
  // Pass 2: confident cells of this very document become extra templates (adapts to its font).
  const docTemplates = pending
    .filter((p) => p.cls && p.cls[0].score >= 0.8 && p.cls[0].score - (p.cls[1]?.score ?? 0) >= 0.1)
    .map((p) => ({ code: p.cls[0].code, vec: p.vec, source: 'doc' }));
  if (docTemplates.length) {
    templates = [...templates, ...docTemplates];
    for (const p of pending) if (p.vec) p.cls = classify(p.vec, templates.filter((t) => t.vec !== p.vec));
  }

  // Grayscale reading of everything that holds print.
  const printed = pending.filter((p) => !p.clear && (p.inked || !p.prep.blank));
  const readings = readCells(printed.map((p) => p.gray), opts.codes);
  readings.forEach((ranked, i) => { printed[i].ranked = ranked; });
  const winners = new Set(printed.filter((p) => p.ranked[0]?.score > 0.8).map((p) => p.ranked[0].code));

  const cells = [];
  let done = 0;
  for (const p of pending) {
    done++;
    progress('cells', done / pending.length);
    if (p.clear || (!p.inked && (p.prep.blank || !p.vec))) {
      cells.push({ day: p.day, slot: p.slot, blank: true, code: null, raw: '', score: 100, uncertain: false, thumb: p.thumb });
      continue;
    }
    if (p.slot === 'ot') {
      // The OT row may hold a remark instead of a code.
      const t = await recognize(IP.crop(p.cellCanvas, 0, 0, p.cellCanvas.width, p.cellCanvas.height, 3), { psm: 7 });
      const notes = readNote(p.gray, readings.size);
      let n1 = notes[0];
      // "ot3" is the beginning of "ot3.5": when both fit, the longer one is printed.
      const longer = n1 && notes.find((n) => n.code.startsWith(`${n1.code}.`) && n1.score - n.score < 0.05);
      if (longer) n1 = longer;
      const n2 = notes.find((n) => n !== n1 && !n1.code.startsWith(`${n.code}.`));
      const byShape = n1 && n1.score > 0.75 && n1.score > (p.ranked[0]?.score ?? 0) + 0.05 ? n1.code : null;
      const byText = parseNote(t.text);
      if (byShape && byShape !== byText) {
        const margin = n1.score - (n2?.score ?? 0);
        // Both readers see the same hours, even if OCR garbled the letters ("063.5").
        const hours = /(\d)[.,](\d)$/.exec(t.text.trim());
        const agree = !!hours && byShape === `ot${hours[1]}.${hours[2]}`;
        cells.push({ day: p.day, slot: p.slot, blank: false, code: null, note: byShape, raw: t.text, score: Math.round(n1.score * 100), margin, uncertain: !agree && (!!byText || !!longer || margin < 0.03), thumb: p.thumb });
        continue;
      }
      const note = byText;
      if (note) {
        cells.push({ day: p.day, slot: p.slot, blank: false, code: null, note, raw: t.text, score: Math.round(t.confidence), uncertain: false, thumb: p.thumb });
        continue;
      }
    }
    const gScore = grayScore(p.ranked, winners);
    const gCode = p.ranked[0]?.code ?? null;
    if (!p.cls) {
      // Print that the shape reader could not isolate: never report it as empty.
      const code = gScore >= 25 ? gCode : null;
      cells.push({ day: p.day, slot: p.slot, blank: false, code, raw: '', score: gScore, uncertain: !code || gScore < UNCERTAIN_SCORE || !p.frameSure, boxed: p.boxed, thumb: p.thumb });
      continue;
    }
    const [top, second] = p.cls;
    const margin = top.score - (second?.score ?? 0);
    let score = shapeScore(top.score, margin);
    let code = top.code;
    let raw = '';
    let conflict = false;
    if (gScore >= UNCERTAIN_SCORE || (gCode === code && gScore > score)) {
      // Two confident readers that disagree: keep one, but ask the user.
      conflict = gCode !== code && score >= UNCERTAIN_SCORE;
      code = gCode;
      score = conflict ? 60 : Math.max(gScore, gCode === top.code ? score : 0);
    }
    if (score < UNCERTAIN_SCORE && !conflict) {
      const t = await recognize(p.prep.canvas, { psm: 8, whitelist });
      const m = matchCode(opts.codes, t.text, t.confidence);
      raw = t.text;
      if (m.code && normalizeCode(m.code) === normalizeCode(code)) score = Math.max(score, Math.min(90, 55 + m.score / 3));
      else if (m.code && m.score >= 85 && !m.ambiguous && score < 40) { code = m.code; score = Math.min(m.score, 65); }
    }
    if (score < 25) code = null;
    const uncertain = !code || score < UNCERTAIN_SCORE || !p.frameSure;
    cells.push({ day: p.day, slot: p.slot, blank: false, code, raw, score, uncertain, boxed: p.boxed, thumb: p.thumb, vec: p.vec });
  }
  result.cells = cells;
  return result;
}

/**
 * Digital PDF path: items are text runs with page coordinates (y grows downward).
 * items: [{ str, x, y, w, h }]
 */
export function analyzeTextItems(items, opts) {
  const result = { kind: 'text', warnings: [] };
  const all = items.map((it) => ({ ...it, str: String(it.str).trim(), cx: it.x + it.w / 2, cy: it.y + it.h / 2 })).filter((it) => it.str);
  const fullText = all.map((i) => i.str).join(' ');
  let { year, month } = opts;
  const dm = findThaiMonth(fullText), dy = findYear(fullText);
  result.detected = { month: dm, year: dy };
  if (opts.autoMonth !== false && dm && dy) { year = dy; month = dm; }
  result.year = year; result.month = month;
  const days = daysInMonth(year, month);

  // Day header: the line containing the most distinct numbers 1..days.
  const numbers = all.filter((i) => /^\d{1,2}$/.test(i.str) && +i.str >= 1 && +i.str <= days);
  const lines = clusterBy(numbers, (i) => i.cy, (i) => i.h * 0.6);
  let header = null;
  for (const l of lines) {
    const distinct = new Set(l.map((i) => +i.str));
    if (!header || distinct.size > header.distinct) header = { items: l, distinct: distinct.size };
  }
  if (!header || header.distinct < days * 0.8) { result.error = 'columns'; return result; }
  const colX = new Array(days + 1).fill(null);
  for (const i of header.items) if (colX[+i.str] === null) colX[+i.str] = i.cx;
  // Interpolate any missing day columns.
  for (let d = 1; d <= days; d++) {
    if (colX[d] !== null) continue;
    let a = d - 1; while (a >= 1 && colX[a] === null) a--;
    let b = d + 1; while (b <= days && colX[b] === null) b++;
    if (a >= 1 && b <= days) colX[d] = colX[a] + ((colX[b] - colX[a]) * (d - a)) / (b - a);
  }
  const colW = (colX[days] - colX[1]) / (days - 1);

  const id = all.find((i) => digitsOnly(i.str) === digitsOnly(opts.matricule));
  if (!id) { result.error = 'employee'; return result; }

  const body = all.filter((i) => i.cy > header.items[0].cy + 1);
  const rowsAll = clusterBy(body, (i) => i.cy, (i) => i.h * 0.6).map((r) => ({ items: r, y: avg(r.map((i) => i.cy)) }));
  const rowH = median(diffs(rowsAll.map((r) => r.y))) || id.h * 1.5;
  // Rows belonging to the employee: the row holding the ID and the one right below
  // it (unless that one starts another employee).
  let idx = -1, bestD = Infinity;
  rowsAll.forEach((r, i) => { const d = Math.abs(r.y - id.cy); if (d < bestD) { bestD = d; idx = i; } });
  if (idx < 0 || bestD > rowH) { result.error = 'employee'; return result; }
  const mine = [rowsAll[idx]];
  const next = rowsAll[idx + 1];
  if (next && next.y - rowsAll[idx].y < rowH * 1.6 && !next.items.some((i) => /^\d{5,}$/.test(digitsOnly(i.str)) && i.cx < colX[1] - colW)) mine.push(next);
  const slots = mine.map((r) => ({ r, slot: r.items.some((i) => /^OT$/i.test(i.str)) ? 'ot' : 'main' }));
  if (slots.length === 2 && slots[0].slot === slots[1].slot) { slots[0].slot = 'main'; slots[1].slot = 'ot'; }

  const cells = [];
  for (const { r, slot } of slots) {
    const byDay = new Map();
    for (const it of r.items) {
      if (it.cx < colX[1] - colW * 0.6 || it.cx > colX[days] + colW * 0.6) continue;
      const d = Math.round((it.cx - colX[1]) / colW) + 1;
      if (d < 1 || d > days) continue;
      byDay.set(d, ((byDay.get(d) || '') + ' ' + it.str).trim());
    }
    for (let d = 1; d <= days; d++) {
      const txt = byDay.get(d);
      if (!txt) { cells.push({ day: d, slot, blank: true, code: null, raw: '', score: 100, uncertain: false }); continue; }
      const note = slot === 'ot' ? parseNote(txt) : null;
      if (note) { cells.push({ day: d, slot, blank: false, code: null, note, raw: txt, score: 100, uncertain: false }); continue; }
      const m = matchCode(opts.codes, txt, 100);
      // Text from a PDF is exact: only an exact code match counts as certain.
      const exact = normalizeCode(m.code) === normalizeCode(txt);
      cells.push(cellFromMatch(d, slot, { ...m, score: exact ? 100 : Math.min(m.score, 60) }));
    }
  }
  result.rows = slots.map((s) => ({ slot: s.slot }));
  result.cells = cells;
  return result;
}

function clusterBy(items, key, tolFn) {
  const sorted = [...items].sort((a, b) => key(a) - key(b));
  const out = [];
  for (const it of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(key(it) - avg(last.map(key))) <= tolFn(it)) last.push(it);
    else out.push([it]);
  }
  return out;
}
const avg = (a) => a.reduce((p, c) => p + c, 0) / a.length;
const diffs = (a) => a.slice(1).map((v, i) => v - a[i]);
function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

/**
 * Convert reading results into schedule day entries (not yet validated).
 * Blank cells stay "empty" (not filled in): the user confirms rest days explicitly.
 */
export function cellsToDays(cells, codes, year, month) {
  const out = {};
  const pad = (n) => String(n).padStart(2, '0');
  for (const c of cells) {
    const iso = `${year}-${pad(month)}-${pad(c.day)}`;
    out[iso] ||= { kind: 'empty', code: null, ot: null };
    const e = out[iso];
    if (c.slot === 'main') {
      const rest = c.code && codes.some((x) => x.type === 'rest' && normalizeCode(x.code) === normalizeCode(c.code));
      if (c.blank) { e.kind = 'empty'; e.blankCell = true; }
      else if (c.boxed && c.code && !rest) {
        // Framed code = overtime shift on a day without a normal shift.
        e.kind = 'rest';
        e.ot = { code: c.code, raw: c.raw, score: c.score, uncertain: c.uncertain, thumb: c.thumb };
      }
      else { e.kind = c.code ? 'shift' : 'unknown'; e.code = c.code; e.raw = c.raw; e.score = c.score; e.uncertain = c.uncertain; }
      e.thumb = c.thumb;
    } else if (c.note) {
      e.note = c.note;
      if (c.uncertain) e.uncertain = true;
    } else if (!c.blank) {
      e.ot = { code: c.code, raw: c.raw, score: c.score, uncertain: c.uncertain, thumb: c.thumb };
    }
  }
  return out;
}
