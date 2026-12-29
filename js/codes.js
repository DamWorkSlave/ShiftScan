// Shift codes: defaults, OCR text matching and duration calculations.
import { spanMinutes } from './dates.js';

/** Type of service drives the colour family: normal (blue), long (orange), other (violet), rest (green). */
export const SHIFT_TYPES = ['normal', 'long', 'other', 'rest'];

/**
 * Initial mapping read from the legend of the reference document.
 * Break minutes start at 0 on purpose: the document does not state breaks,
 * so the user sets them in Settings instead of us inventing a value.
 */
export const DEFAULT_CODES = [
  { code: '7t', start: '07:30', end: '20:00', breakMin: 0, type: 'long', color: '#FF9500' },
  { code: '7s', start: '07:30', end: '16:00', breakMin: 0, type: 'normal', color: '#007AFF' },
  { code: '8a', start: '08:00', end: '16:30', breakMin: 0, type: 'normal', color: '#0A84FF' },
  { code: '8b', start: '08:00', end: '20:30', breakMin: 0, type: 'long', color: '#FF2D92' },
  { code: '8e', start: '08:00', end: '18:30', breakMin: 0, type: 'other', color: '#AF52DE' },
  { code: 'X', start: '', end: '', breakMin: 0, type: 'rest', color: '#34C759' },
];

export const TYPE_COLORS = { normal: '#0A84FF', long: '#FF9500', other: '#AF52DE', rest: '#34C759' };

export function normalizeCode(text) {
  return String(text || '').trim().toLowerCase().replace(/\s+/g, '');
}

export function findCode(codes, code) {
  const c = normalizeCode(code);
  return codes.find((x) => normalizeCode(x.code) === c) || null;
}

// Characters OCR commonly swaps for one another in these short codes.
const CONFUSION = {
  '8': ['b', 'B', '3', '6', '0', 'g', 's', 'S'],
  '7': ['t', 'T', '1', 'l', 'I', '/', '?', 'z', 'Z', '2'],
  t: ['f', '1', 'l', 'i', 'I', '+', '7', 'r'],
  a: ['o', 'e', 'd', 'q', 'u', 'g', '4', 'n', 'c'],
  b: ['6', 'h', 'k', '8', 'p'],
  s: ['5', 'S', '$', 'z', 'g'],
  e: ['c', 'o', 'a', 'é', '6'],
};

function charScore(expected, got) {
  if (got === undefined) return 0;
  if (expected === got) return 1;
  if (expected.toLowerCase() === got.toLowerCase()) return 0.95;
  if ((CONFUSION[expected] || []).includes(got)) return 0.6;
  return 0;
}

/** Add codes introduced by newer rosters to a list saved by an older version. */
export function upgradeCodes(codes) {
  if (findCode(codes, 'X')) return codes;
  return [...codes, { ...DEFAULT_CODES.find((c) => c.code === 'X') }];
}

/** 8b used to share the orange of 7t: recolour it unless the user picked a colour. */
export function recolorCodes(codes) {
  return codes.map((c) => (normalizeCode(c.code) === '8b' && String(c.color).toUpperCase() === '#FF7A00' ? { ...c, color: '#FF2D92' } : c));
}

/** Similarity between a known code and OCR text (0..1). */
export function codeSimilarity(code, text) {
  const a = normalizeCode(code);
  const b = String(text || '').replace(/[^0-9A-Za-z$+/?é]/g, '');
  if (!a || !b) return 0;
  let best = 0;
  // Allow one stray leading/trailing character from cell borders.
  for (let off = 0; off <= Math.max(0, b.length - a.length); off++) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += charScore(a[i], b[off + i]);
    const penalty = Math.abs(b.length - a.length) * 0.12;
    best = Math.max(best, s / a.length - penalty);
  }
  return Math.max(0, best);
}

/**
 * Pick the best matching configured code for OCR text.
 * Returns { code, score, raw, ambiguous }.
 */
export function matchCode(codes, text, ocrConfidence = 100) {
  const raw = String(text || '').trim();
  const scored = codes
    .filter((c) => c.type !== 'rest' || c.code)
    .map((c) => ({ code: c.code, sim: codeSimilarity(c.code, raw) }))
    .sort((x, y) => y.sim - x.sim);
  if (!scored.length || scored[0].sim === 0) return { code: null, score: 0, raw, ambiguous: false };
  const [first, second] = scored;
  const exact = normalizeCode(first.code) === normalizeCode(raw);
  const ambiguous = !exact && !!second && first.sim - second.sim < 0.15;
  const score = Math.round(first.sim * Math.min(100, Math.max(30, ocrConfidence)));
  return { code: first.code, score, raw, ambiguous };
}

/** Presence span in minutes for a code definition. */
export function codeSpan(def) {
  return def ? spanMinutes(def.start, def.end) : 0;
}

/** Worked minutes = span minus configured break (never negative). */
export function codeWorked(def) {
  return def ? Math.max(0, codeSpan(def) - (Number(def.breakMin) || 0)) : 0;
}

export function validateCodeDef(def, existing = []) {
  const errors = [];
  const code = normalizeCode(def.code);
  if (!code) errors.push('code');
  if (existing.some((e) => e !== def && normalizeCode(e.code) === code)) errors.push('duplicate');
  if (def.type !== 'rest') {
    if (!/^\d{1,2}:\d{2}$/.test(def.start || '')) errors.push('start');
    if (!/^\d{1,2}:\d{2}$/.test(def.end || '')) errors.push('end');
  }
  if (Number(def.breakMin) < 0) errors.push('break');
  return errors;
}
