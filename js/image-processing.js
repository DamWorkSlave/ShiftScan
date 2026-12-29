// Image processing without OpenCV: everything here is plain JS on canvas pixels.
// Pipeline: load -> grayscale -> adaptive threshold -> find table quad ->
// perspective warp -> grid line detection (local, tolerant to folded paper).

const MAX_SOURCE_SIDE = 3200;

/** Load a File/Blob/URL into a canvas, applying EXIF orientation and capping size. */
export async function loadToCanvas(source) {
  let bitmap;
  if (typeof source === 'string') {
    const res = await fetch(source);
    bitmap = await createImageBitmap(await res.blob(), { imageOrientation: 'from-image' });
  } else if (source instanceof HTMLCanvasElement) {
    return source;
  } else {
    bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
  }
  const scale = Math.min(1, MAX_SOURCE_SIDE / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bitmap.width * scale);
  c.height = Math.round(bitmap.height * scale);
  c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close?.();
  return c;
}

/** Rotate a canvas by 90° steps (manual orientation fix). */
export function rotateCanvas(src, quarterTurns) {
  const q = ((quarterTurns % 4) + 4) % 4;
  if (q === 0) return src;
  const c = document.createElement('canvas');
  c.width = q % 2 ? src.height : src.width;
  c.height = q % 2 ? src.width : src.height;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((q * Math.PI) / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

export function scaledCanvas(src, maxSide) {
  const s = Math.min(1, maxSide / Math.max(src.width, src.height));
  if (s === 1) return { canvas: src, scale: 1 };
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * s);
  c.height = Math.round(src.height * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return { canvas: c, scale: s };
}

export function toGray(canvas) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
  }
  return { gray: g, w, h };
}

/** Mean-based adaptive threshold using an integral image. Returns 1 for dark (ink). */
export function adaptiveThreshold(gray, w, h, win = 31, C = 12) {
  const W = w + 1;
  const integral = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const r = win >> 1;
  const bin = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = integral[y1 * W + x1] - integral[y0 * W + x1] - integral[y1 * W + x0] + integral[y0 * W + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      bin[y * w + x] = gray[y * w + x] < mean - C ? 1 : 0;
    }
  }
  return bin;
}

/** Otsu threshold value for a gray array. */
export function otsu(gray) {
  const hist = new Array(256).fill(0);
  for (const v of gray) hist[v]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

/**
 * Guess the table corners: the ruled grid is one big connected component of ink.
 * Corners are its extreme pixels along the diagonals.
 */
export function detectTableQuad(canvas) {
  const { canvas: small, scale } = scaledCanvas(canvas, 1200);
  const { gray, w, h } = toGray(small);
  const bin = adaptiveThreshold(gray, w, h, 25, 10);
  // Keep only pixels that belong to longish horizontal or vertical runs (lines),
  // so text blobs don't bridge the table to other objects.
  const line = new Uint8Array(w * h);
  const minRun = Math.max(12, Math.round(Math.min(w, h) / 60));
  for (let y = 0; y < h; y++) {
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const on = x < w && bin[y * w + x];
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        if (x - start >= minRun) for (let k = start; k < x; k++) line[y * w + k] = 1;
        start = -1;
      }
    }
  }
  for (let x = 0; x < w; x++) {
    let start = -1;
    for (let y = 0; y <= h; y++) {
      const on = y < h && bin[y * w + x];
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        if (y - start >= minRun) for (let k = start; k < y; k++) line[k * w + x] = 1;
        start = -1;
      }
    }
  }
  // Largest connected component (8-connectivity, dilated by 1px via neighbourhood).
  const label = new Int32Array(w * h);
  let bestLabel = 0, bestArea = 0, cur = 0;
  const stack = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!line[i] || label[i]) continue;
    cur++;
    let sp = 0, area = 0, minX = w, maxX = 0, minY = h, maxY = 0;
    stack[sp++] = i; label[i] = cur;
    while (sp) {
      const p = stack[--sp];
      const px = p % w, py = (p / w) | 0;
      area++;
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
      for (let dy = -2; dy <= 2; dy++) {
        const ny = py + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = px + dx;
          if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (line[q] && !label[q]) { label[q] = cur; stack[sp++] = q; }
        }
      }
    }
    const boxArea = (maxX - minX) * (maxY - minY);
    if (boxArea > bestArea) { bestArea = boxArea; bestLabel = cur; }
  }
  if (!bestLabel || bestArea < w * h * 0.05) {
    const m = 0.06;
    return [
      { x: canvas.width * m, y: canvas.height * m },
      { x: canvas.width * (1 - m), y: canvas.height * m },
      { x: canvas.width * (1 - m), y: canvas.height * (1 - m) },
      { x: canvas.width * m, y: canvas.height * (1 - m) },
    ];
  }
  let tl = [Infinity], tr = [-Infinity], br = [-Infinity], bl = [Infinity];
  for (let i = 0; i < w * h; i++) {
    if (label[i] !== bestLabel) continue;
    const x = i % w, y = (i / w) | 0;
    if (x + y < tl[0]) tl = [x + y, x, y];
    if (x - y > tr[0]) tr = [x - y, x, y];
    if (x + y > br[0]) br = [x + y, x, y];
    if (x - y < bl[0]) bl = [x - y, x, y];
  }
  return [tl, tr, br, bl].map(([, x, y]) => ({ x: x / scale, y: y / scale }));
}

/** Solve the 3x3 homography mapping 4 src points to 4 dst points. */
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solveLinear(A, b);
  return [...h, 1];
}

function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Perspective-warp the quad of `src` into an outW x outH canvas (bilinear). */
export function warpQuad(src, quad, outW, outH) {
  const dst = [{ x: 0, y: 0 }, { x: outW - 1, y: 0 }, { x: outW - 1, y: outH - 1 }, { x: 0, y: outH - 1 }];
  const H = homography(dst, quad); // maps output -> source
  const sw = src.width, sh = src.height;
  const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = outW; out.height = outH;
  const octx = out.getContext('2d');
  const img = octx.createImageData(outW, outH);
  const od = img.data;
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const den = H[6] * x + H[7] * y + H[8];
      const sx = (H[0] * x + H[1] * y + H[2]) / den;
      const sy = (H[3] * x + H[4] * y + H[5]) / den;
      const o = (y * outW + x) * 4;
      if (sx < 0 || sy < 0 || sx >= sw - 1 || sy >= sh - 1) {
        od[o] = od[o + 1] = od[o + 2] = 255; od[o + 3] = 255; continue;
      }
      const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      for (let k = 0; k < 3; k++) {
        od[o + k] = (sd[i00 + k] * (1 - fx) + sd[i10 + k] * fx) * (1 - fy) + (sd[i01 + k] * (1 - fx) + sd[i11 + k] * fx) * fy;
      }
      od[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

export function quadSize(q) {
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  return {
    w: Math.max(d(q[0], q[1]), d(q[3], q[2])),
    h: Math.max(d(q[0], q[3]), d(q[1], q[2])),
  };
}

/** Group indices whose profile value passes `thr` into lines {pos, strength}. */
function peaksWithStrength(profile, thr, minGap) {
  const out = [];
  let start = -1, wsum = 0, vsum = 0, vmax = 0;
  for (let i = 0; i <= profile.length; i++) {
    const v = i < profile.length ? profile[i] : 0;
    if (v >= thr) {
      if (start < 0) { start = i; wsum = 0; vsum = 0; vmax = 0; }
      wsum += v * i; vsum += v; vmax = Math.max(vmax, v);
    } else if (start >= 0) {
      out.push({ pos: wsum / vsum, strength: vmax });
      start = -1;
    }
  }
  return resolveConflicts(out, minGap);
}

/** When two lines are closer than minGap, keep the stronger one. */
export function resolveConflicts(lines, minGap) {
  const res = [];
  for (const l of lines) {
    const last = res[res.length - 1];
    if (last && l.pos - last.pos < minGap) {
      if (l.strength > last.strength) res[res.length - 1] = l;
    } else res.push(l);
  }
  return res;
}

function peaks(profile, thr, minGap) {
  return peaksWithStrength(profile, thr, minGap).map((p) => p.pos);
}

function smooth(arr, r) {
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let s = 0;
    for (let k = -r; k <= r; k++) { const j = i + k; if (j >= 0 && j < arr.length) s = Math.max(s, arr[j]); }
    out[i] = s;
  }
  return out;
}

/** Vertical ruling lines over the whole warped table. */
export function findVerticalLines(bin, w, h) {
  const minRun = Math.max(8, Math.round(h / 30));
  const prof = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    let run = 0, total = 0;
    for (let y = 0; y <= h; y++) {
      // tolerate slight slant by looking at x-1..x+1
      const on = y < h && (bin[y * w + x] || (x > 0 && bin[y * w + x - 1]) || (x < w - 1 && bin[y * w + x + 1]));
      if (on) run++;
      else { if (run >= minRun) total += run; run = 0; }
    }
    prof[x] = total;
  }
  return peaks(smooth(prof, 1), h * 0.3, Math.max(4, w / 400));
}

/** Horizontal ruling lines inside one vertical strip [x0, x1). */
export function findHorizontalLinesInStrip(bin, w, h, x0, x1) {
  const sw = x1 - x0;
  const minRun = Math.max(4, Math.round(sw * 0.45));
  const prof = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let run = 0, total = 0;
    for (let x = x0; x <= x1; x++) {
      const on = x < x1 && (bin[y * w + x] || (y > 0 && bin[(y - 1) * w + x]) || (y < h - 1 && bin[(y + 1) * w + x]));
      if (on) run++;
      else { if (run >= minRun) total += run; run = 0; }
    }
    prof[y] = total;
  }
  return peaksWithStrength(prof, sw * 0.55, Math.max(4, h / 120));
}

/** Median spacing between consecutive lines, ignoring tiny and huge gaps. */
export function estimateRowHeight(stripLines, h) {
  const diffs = [];
  for (const lines of stripLines) {
    for (let i = 1; i < lines.length; i++) {
      const d = lines[i].pos - lines[i - 1].pos;
      if (d > h / 60 && d < h / 4) diffs.push(d);
    }
  }
  if (!diffs.length) return h / 15;
  diffs.sort((a, b) => a - b);
  // Use the upper half median: spurious text lines create small gaps.
  const upper = diffs.slice(Math.floor(diffs.length * 0.3));
  return upper[Math.floor(upper.length / 2)];
}

/**
 * Pick the run of `days` consecutive columns with the most uniform width.
 * Columns that look like 2-3 merged day columns (a missed line) get split.
 */
export function pickDayColumns(xs, days, forcedStart = null) {
  let gaps = [];
  for (let i = 0; i < xs.length - 1; i++) gaps.push([xs[i], xs[i + 1]]);
  const widths = gaps.map(([a, b]) => b - a).sort((a, b) => a - b);
  const med = widths[Math.floor(widths.length / 2)] || 1;
  const fixed = [];
  for (const [a, b] of gaps) {
    const k = Math.round((b - a) / med);
    if (k >= 2 && k <= 3 && Math.abs((b - a) / med - k) < 0.25) {
      for (let j = 0; j < k; j++) fixed.push([a + ((b - a) * j) / k, a + ((b - a) * (j + 1)) / k]);
    } else fixed.push([a, b]);
  }
  gaps = fixed;
  let best = null;
  for (let s = 0; s + days <= gaps.length; s++) {
    if (forcedStart !== null && s !== forcedStart) continue;
    const win = gaps.slice(s, s + days).map(([a, b]) => b - a);
    const mean = win.reduce((p, c) => p + c, 0) / days;
    const dev = Math.sqrt(win.reduce((p, c) => p + (c - mean) ** 2, 0) / days) / mean;
    const maxRatio = Math.max(...win) / Math.min(...win);
    const score = dev + (maxRatio > 1.8 ? 1 : 0);
    if (!best || score < best.score) best = { start: s, score, mean };
  }
  if (!best) return null;
  return {
    columns: gaps.slice(best.start, best.start + days),
    before: gaps.slice(0, best.start),
    after: gaps.slice(best.start + days),
    score: best.score,
    width: best.mean,
    start: best.start,
    gapCount: gaps.length,
  };
}

/** Same result shape as pickDayColumns, for a known first column and uneven widths. */
export function columnsFrom(xs, start, days) {
  const gaps = [];
  for (let i = 0; i < xs.length - 1; i++) gaps.push([xs[i], xs[i + 1]]);
  if (start < 0 || start + days > gaps.length) return null;
  const columns = gaps.slice(start, start + days);
  return {
    columns,
    before: gaps.slice(0, start),
    after: gaps.slice(start + days),
    score: 0,
    width: (columns[days - 1][1] - columns[0][0]) / days,
    start,
    gapCount: gaps.length,
  };
}

const medianOf = (a) => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1] || 0; };

/**
 * Darkness of the ruling around a cell: { h: top + bottom, v: left + right }.
 * A code framed by its own box roughly doubles both compared with a plain cell.
 */
export function frameDarkness(gray, w, h, rect, rowH) {
  const { x0, x1, y0, y1 } = rect;
  const m = rowH * 0.11;
  const inner = [];
  for (let y = Math.round(y0 + m); y < y1 - m; y++) for (let x = Math.round(x0 + m); x < x1 - m; x++) inner.push(gray[y * w + x]);
  inner.sort((a, b) => a - b);
  const bg = inner[Math.floor(inner.length * 0.7)] || 255;
  const dark = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : Math.max(0, bg - gray[y * w + x] - 8) / bg);
  const cx = (x0 + x1) / 2, half = rowH * 0.25;
  const band = (a, b) => {
    const sums = [];
    for (let x = Math.round(cx - half); x <= cx + half; x++) {
      let s = 0;
      for (let y = Math.round(a); y <= b; y++) s += dark(x, y);
      sums.push(s);
    }
    return medianOf(sums);
  };
  // Darkness of each pixel column, taken where the code itself is printed.
  const side = (a, b) => {
    let s = 0;
    for (let x = Math.round(a); x <= b; x++) {
      const col = [];
      for (let y = Math.round(y0 + rowH * 0.2); y <= y1 - rowH * 0.2; y++) col.push(dark(x, y));
      col.sort((p, q) => p - q);
      s += col[Math.floor(col.length * 0.25)]; // a full-height line, not a letter
    }
    return s;
  };
  return {
    h: band(y0 - rowH * 0.11, y0 + rowH * 0.25) + band(y1 - rowH * 0.25, y1 + rowH * 0.11),
    v: side(x0 - rowH * 0.11, cx - rowH * 0.15) + side(cx + rowH * 0.15, x1 + rowH * 0.11),
  };
}

/** Blank out the box around a framed code so only the code remains. */
export function eraseFrame(cellCanvas) {
  const { gray, w, h } = toGray(cellCanvas);
  const bin = adaptiveThreshold(gray, w, h, Math.max(15, (h / 2) | 1), 14);
  const top = Math.round(h * 0.2), bottom = Math.round(h * 0.8);
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const ctx = out.getContext('2d');
  ctx.drawImage(cellCanvas, 0, 0);
  const sorted = [...gray].sort((a, b) => a - b);
  const bg = sorted[Math.floor(sorted.length * 0.7)];
  ctx.fillStyle = `rgb(${bg},${bg},${bg})`;
  ctx.fillRect(0, 0, w, top);
  ctx.fillRect(0, bottom, w, h - bottom);
  // Outermost full-height strokes on each side are the box.
  const full = (x) => { let n = 0; for (let y = top; y < bottom; y++) n += bin[y * w + x]; return n >= (bottom - top) * 0.85; };
  let left = 0, right = w;
  for (let x = 0; x < w * 0.45; x++) if (full(x)) left = x + 1;
  for (let x = w - 1; x > w * 0.55; x--) if (full(x)) right = x;
  const pad = Math.round(h * 0.04);
  if (left) ctx.fillRect(0, 0, left + pad, h);
  if (right < w) ctx.fillRect(right - pad, 0, w - right + pad, h);
  return out;
}

/**
 * Follow horizontal lines from one strip to the next so that row k means the same
 * row everywhere, even when the paper is folded or bowed.
 */
export function trackRows(reference, stripLines, rowHeight) {
  const tol = rowHeight * 0.45;
  const result = [];
  let prev = reference.slice();
  for (const lines of stripLines) {
    const cur = prev.map((p) => {
      let best = null;
      for (const l of lines) if (Math.abs(l - p) <= tol && (best === null || Math.abs(l - p) < Math.abs(best - p))) best = l;
      return best;
    });
    // Fill gaps by shifting by the median local displacement.
    const shifts = cur.map((c, i) => (c === null ? null : c - prev[i])).filter((v) => v !== null).sort((a, b) => a - b);
    const shift = shifts.length ? shifts[Math.floor(shifts.length / 2)] : 0;
    const filled = cur.map((c, i) => (c === null ? prev[i] + shift : c));
    result.push(filled);
    prev = filled;
  }
  return result;
}

/** Crop a region of a canvas (with optional scaling) into a new canvas. */
export function crop(src, x, y, w, h, scale = 1) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return c;
}

/**
 * Prepare a single table cell for OCR: grayscale, Otsu binarisation, remove border
 * remnants touching the edges, add white padding. Returns null when the cell is blank.
 */
export function prepareCell(cellCanvas, targetHeight = 72) {
  const scale = targetHeight / cellCanvas.height;
  const up = crop(cellCanvas, 0, 0, cellCanvas.width, cellCanvas.height, scale);
  const { gray, w, h } = toGray(up);
  const bin = adaptiveThreshold(gray, w, h, Math.max(15, (h / 2) | 1), 14);
  // Remove connected blobs that touch the border (grid line leftovers).
  const seen = new Uint8Array(w * h);
  const stack = [];
  const kill = (start) => {
    stack.length = 0; stack.push(start); seen[start] = 1;
    while (stack.length) {
      const p = stack.pop();
      bin[p] = 0;
      const px = p % w, py = (p / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = px + dx, ny = py + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (bin[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
  };
  for (let x = 0; x < w; x++) { if (bin[x]) kill(x); if (bin[(h - 1) * w + x]) kill((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { if (bin[y * w]) kill(y * w); if (bin[y * w + w - 1]) kill(y * w + w - 1); }
  let ink = 0, minX = w, maxX = -1, minY = h, maxY = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!bin[y * w + x]) continue;
    ink++;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const inkRatio = ink / (w * h);
  if (inkRatio < 0.012 || maxY - minY < h * 0.22) return { blank: true, inkRatio };
  const pad = 24;
  const out = document.createElement('canvas');
  out.width = maxX - minX + 1 + pad * 2;
  out.height = maxY - minY + 1 + pad * 2;
  const ctx = out.getContext('2d');
  const img = ctx.createImageData(out.width, out.height);
  img.data.fill(255);
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    if (!bin[y * w + x]) continue;
    const o = ((y - minY + pad) * out.width + (x - minX + pad)) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 0;
  }
  ctx.putImageData(img, 0, 0);
  return { blank: false, inkRatio, canvas: out };
}
