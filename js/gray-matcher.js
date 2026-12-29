// Second reader for tiny print: instead of cutting letters out (which breaks when they
// are only a few pixels tall or touch a line), slide blurred renderings of each code
// over the grayscale cell and keep the best normalised correlation.
import { crop, toGray } from './image-processing.js';

export const CELL_H = 40; // every cell is resampled to this height

const FONTS = ['Arial', 'Tahoma'];
const MARGIN = 2;

/** Grayscale cell as darkness, resampled so that its height is CELL_H. */
export function grayCell(warped, rect) {
  const { x0, x1, y0, y1 } = rect;
  const { gray, w, h } = toGray(crop(warped, x0, y0, x1 - x0, y1 - y0, CELL_H / (y1 - y0)));
  return { data: Float32Array.from(gray, (v) => 255 - v), w, h };
}

/**
 * Contrast of whatever is printed in the cell (0..1). On curled paper a table line can
 * run through the cell: strokes covering the full height are ignored and reported.
 */
export function cellInk(cell) {
  const { data, w, h } = cell;
  const all = [...data].sort((a, b) => a - b);
  const bg = all[Math.floor(all.length * 0.4)];
  const span = Math.max(60, 255 - bg);
  const y0 = Math.round(h * 0.15), y1 = Math.round(h * 0.85);
  const lineCols = new Uint8Array(w);
  for (let x = 0; x < w; x++) {
    let n = 0;
    for (let y = y0; y < y1; y++) if ((data[y * w + x] - bg) / span > 0.15) n++;
    if (n >= (y1 - y0) * 0.9) for (let k = Math.max(0, x - 2); k <= Math.min(w - 1, x + 2); k++) lineCols[k] = 1;
  }
  const vals = [];
  let line = false;
  for (let x = Math.round(w * 0.2); x < w * 0.8; x++) {
    if (lineCols[x]) { line = true; continue; }
    for (let y = Math.round(h * 0.25); y < h * 0.75; y++) vals.push(data[y * w + x]);
  }
  if (!vals.length) return { ink: 1, line }; // nothing left to judge: treat as printed
  vals.sort((p, q) => p - q);
  return { ink: (vals[Math.floor(vals.length * 0.96)] - vals[Math.floor(vals.length * 0.4)]) / span, line };
}

function boxBlur(src, w, h) {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || xx < 0 || yy >= h || xx >= w) continue;
      s += src[yy * w + xx]; n++;
    }
    out[y * w + x] = s / n;
  }
  return out;
}

function finish(code, data, w, h) {
  let mean = 0;
  for (const v of data) mean += v;
  mean /= data.length;
  let norm = 0;
  const d = Float32Array.from(data, (v) => v - mean);
  for (const v of d) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < d.length; i++) d[i] /= norm;
  return { code, d, w, h };
}

/** Templates of every code for one font size (px in the resampled cell). */
export function grayTemplates(codes, size) {
  const out = [];
  const c = document.createElement('canvas');
  c.width = 160; c.height = 80;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  for (const def of codes) for (const font of FONTS) {
    if (!def.code) continue;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#000';
    ctx.font = `${size}px "${font}", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(def.code, 20, 40);
    const { gray, w, h } = toGray(c);
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (gray[y * w + x] < 160) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    if (x1 < 0) continue;
    x0 -= MARGIN; y0 -= MARGIN; x1 += MARGIN; y1 += MARGIN;
    const tw = x1 - x0 + 1, th = y1 - y0 + 1;
    let data = new Float32Array(tw * th);
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) data[y * tw + x] = 255 - gray[(y + y0) * w + x + x0];
    data = boxBlur(boxBlur(data, tw, th), tw, th);
    out.push(finish(def.code, data, tw, th));
  }
  return out;
}

function correlateAt(cell, t, ox, oy) {
  let sum = 0, sq = 0, dot = 0;
  for (let y = 0; y < t.h; y++) {
    const row = (oy + y) * cell.w + ox;
    for (let x = 0; x < t.w; x++) {
      const v = cell.data[row + x];
      sum += v; sq += v * v; dot += v * t.d[y * t.w + x];
    }
  }
  const variance = sq - (sum * sum) / t.d.length;
  return variance > 1 ? dot / Math.sqrt(variance) : 0;
}

/** Best correlation per code: [{ code, score, ox, oy, t }], best first. */
export function matchGray(cell, templates) {
  const best = new Map();
  for (const t of templates) {
    if (t.w > cell.w || t.h > cell.h) continue;
    const yMid = (cell.h - t.h) / 2;
    const yFrom = Math.max(0, Math.round(yMid - 6)), yTo = Math.min(cell.h - t.h, Math.round(yMid + 6));
    for (let oy = yFrom; oy <= yTo; oy++) for (let ox = 0; ox <= cell.w - t.w; ox++) {
      const score = correlateAt(cell, t, ox, oy);
      const b = best.get(t.code);
      if (!b || score > b.score) best.set(t.code, { code: t.code, score, ox, oy, t });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

/**
 * Read a set of cells printed in the same size. The size is estimated once for the
 * whole set, then clear cells serve as examples of the document's own print.
 * Returns, per cell, the ranked codes.
 */
export function readCells(cells, codes) {
  let best = null;
  for (let size = 14; size <= 28; size += 1) {
    const templates = grayTemplates(codes, size);
    const ranked = cells.map((c) => matchGray(c, templates));
    const total = ranked.reduce((s, r) => s + (r[0]?.score || 0), 0);
    if (!best || total > best.total) best = { total, templates, ranked, size };
  }
  if (!best) return cells.map(() => []);
  // Average the clear examples of each code, aligned on their best position.
  const groups = new Map();
  best.ranked.forEach((r, i) => {
    if (!r[0] || r[0].score < 0.8 || r[0].score - (r[1]?.score ?? 0) < 0.06) return;
    if (!groups.has(r[0].code)) groups.set(r[0].code, []);
    groups.get(r[0].code).push({ cell: cells[i], m: r[0], i });
  });
  const learnt = (skip) => {
    const out = [];
    for (const [code, list] of groups) {
      const use = list.filter((g) => g.i !== skip);
      if (use.length < 2) continue;
      const { w, h } = use[0].m.t;
      const same = use.filter((g) => g.m.t.w === w && g.m.t.h === h);
      const sum = new Float32Array(w * h);
      for (const { cell, m } of same) {
        const patch = new Float32Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) patch[y * w + x] = cell.data[(m.oy + y) * cell.w + m.ox + x];
        finish(code, patch, w, h).d.forEach((v, k) => { sum[k] += v; });
      }
      out.push(finish(code, sum, w, h));
    }
    return out;
  };
  const out = cells.map((c, i) => matchGray(c, [...best.templates, ...learnt(i)]));
  out.size = best.size;
  return out;
}

// Remarks seen in the OT row. Hours are listed so that each value competes with the others.
const NOTES = ['supply'];
for (let n = 1; n <= 16; n++) NOTES.push(`ot${n / 2}`);

/** Rank the known remarks for one OT cell. `size` is the print size found by readCells. */
export function readNote(cell, size) {
  const defs = NOTES.map((code) => ({ code }));
  const templates = [size - 1, size, size + 1].flatMap((s) => grayTemplates(defs, s));
  return matchGray(cell, templates);
}
