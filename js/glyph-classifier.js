// Shape classifier for the short shift codes ("7t", "8a"...).
// Tesseract is unreliable on 2-character words in small, blurry cells, so each cell
// is also compared with templates: codes rendered in common fonts, plus glyphs
// learned from the document itself and from the user's past corrections.
// Vectors contain only the shape of a code, never names or other personal data.

export const GW = 36;
export const GH = 22;

/** Build a normalised shape vector from a black-on-white canvas. Returns null if empty. */
export function vectorFromCanvas(canvas) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const ink = new Uint8Array(w * h);
  let minX = w, maxX = -1, minY = h, maxY = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11 < 128) {
      ink[y * w + x] = 1;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return vectorFromInk(ink, w, minX, minY, maxX - minX + 1, maxY - minY + 1);
}

function vectorFromInk(ink, stride, bx, by, bw, bh) {
  const v = new Float32Array(GW * GH);
  for (let gy = 0; gy < GH; gy++) {
    const y0 = by + (gy * bh) / GH, y1 = by + ((gy + 1) * bh) / GH;
    for (let gx = 0; gx < GW; gx++) {
      const x0 = bx + (gx * bw) / GW, x1 = bx + ((gx + 1) * bw) / GW;
      let s = 0, n = 0;
      for (let y = Math.floor(y0); y < Math.max(Math.floor(y0) + 1, Math.ceil(y1)); y++) {
        for (let x = Math.floor(x0); x < Math.max(Math.floor(x0) + 1, Math.ceil(x1)); x++) {
          s += ink[y * stride + x] || 0; n++;
        }
      }
      v[gy * GW + gx] = s / n;
    }
  }
  return normalize(blur(v));
}

function blur(v) {
  const o = new Float32Array(v.length);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy < 0 || xx < 0 || yy >= GH || xx >= GW) continue;
      const wgt = dx === 0 && dy === 0 ? 2 : 1;
      s += v[yy * GW + xx] * wgt; n += wgt;
    }
    o[y * GW + x] = s / n;
  }
  return o;
}

function normalize(v) {
  let mean = 0;
  for (const x of v) mean += x;
  mean /= v.length;
  let norm = 0;
  for (let i = 0; i < v.length; i++) { v[i] -= mean; norm += v[i] * v[i]; }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

export function similarity(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

const FONTS = ['Arial', 'Helvetica', 'Tahoma', 'Verdana', 'Segoe UI', 'Leelawadee UI', 'Thonburi', 'sans-serif', 'Times New Roman', 'serif'];

/** Templates obtained by rendering each code in several fonts and weights. */
export function renderTemplates(codes) {
  const out = [];
  const c = document.createElement('canvas');
  c.width = 240; c.height = 120;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  for (const def of codes) {
    const text = String(def.code);
    if (!text) continue;
    for (const font of FONTS) for (const weight of ['normal', 'bold']) {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#000';
      ctx.font = `${weight} 72px "${font}"`;
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 20, 60);
      const vec = vectorFromCanvas(c);
      if (vec) out.push({ code: def.code, vec, source: 'font' });
    }
  }
  return out;
}

/** Best score per code, sorted descending: [{code, score}] with score in -1..1. */
export function classify(vec, templates) {
  const best = new Map();
  for (const t of templates) {
    const s = similarity(vec, t.vec);
    if (!best.has(t.code) || s > best.get(t.code)) best.set(t.code, s);
  }
  return [...best.entries()].map(([code, score]) => ({ code, score })).sort((a, b) => b.score - a.score);
}

/** Serialise vectors for local storage (learned templates). */
export function encodeVector(vec) {
  return Array.from(vec, (x) => Math.round(x * 1000));
}
export function decodeVector(arr) {
  return Float32Array.from(arr, (x) => x / 1000);
}
