import { dayCount, findCode, normalizeDigits, validMonth } from './model.js';
import { parseRoster, detectMonth, rowsFromWords, mapCells } from './parser.js';
import { canvasOf, enhance, imageCanvas, rectify, detectGrid, rotate } from './image.js';
import { straightenRow } from './row-image.js';
import { printedCodeMatcher } from './printed-codes.js';
import { detectPhotoLayout, photoRowCorners, photoRowFromCenters } from './photo-grid.js';
import { openPDF, pdfPage, readWords, withOCR } from './document.js';

export function scannerState() {
  return { doc: null, original: null, canvas: null, words: [], month: '', error: '', busy: '', progress: 0,
    pick: '', points: [], row: null, otRow: null, layout: null, pageIndex: 1, numericOvertime: false, zoom: 100 };
}
function clearSelection(state) {
  Object.assign(state, { pick: '', points: [], row: null, otRow: null, layout: null, error: '', zoom: 100 });
}
export async function disposeDocument(state) {
  const { doc } = state;
  for (const canvas of new Set([state.original, state.canvas])) if (canvas) canvas.width = canvas.height = 1;
  Object.assign(state, scannerState());
  if (doc) await doc.destroy();
}
export async function loadSource(state, file, isPDF) {
  if (file.size > 40 * 1024 * 1024) throw Error('largeFile');
  const { month, numericOvertime } = state;
  await disposeDocument(state);
  Object.assign(state, { month, numericOvertime, busy: 'loading' });
  if (isPDF) {
    state.doc = await openPDF(file);
    await loadPage(state, 1);
  } else state.original = state.canvas = await imageCanvas(file);
}
export async function loadPage(state, index) {
  const { canvas, words } = await pdfPage(state.doc, index);
  for (const old of new Set([state.original, state.canvas])) if (old) old.width = old.height = 1;
  Object.assign(state, { original: canvas, canvas, words, pageIndex: index });
  clearSelection(state);
}
export function rotateSource(state) {
  const before = state.canvas;
  state.canvas = rotate(before);
  if (before !== state.original) before.width = before.height = 1;
  clearSelection(state);
}
export function resetSource(state) {
  if (state.canvas !== state.original) state.canvas.width = state.canvas.height = 1;
  state.canvas = state.original;
  clearSelection(state);
}
export function pickPoint(state, point) {
  if (state.pick === 'staff') {
    const row = photoRowCorners(state.canvas, state.layout, point);
    state.error = row ? '' : 'rowNotFound';
    if (row) { state.row = row; state.pick = ''; }
    return;
  }
  state.points.push(point);
  const { pick, points, canvas } = state;
  if (pick === 'ends') {
    if (points.length !== 2) return;
    state.row = photoRowFromCenters(canvas, points, dayCount(state.month));
    state.error = state.row ? '' : 'rowNotFound';
    state.points = [];
    if (state.row) state.pick = '';
    return;
  }
  if (points.length !== 4) return;
  try {
    if (pick === 'crop') {
      state.canvas = rectify(canvas, points);
      if (canvas !== state.original) canvas.width = canvas.height = 1;
      state.row = state.otRow = null;
      state.layout = null;
      state.zoom = 100;
    } else {
      const sample = rectify(canvas, points);
      if (sample.height < 6 || sample.width < 40) throw Error('badCrop');
      sample.width = sample.height = 1;
      state[pick] = points;
    }
    state.error = '';
  } catch { state.error = 'badCrop'; }
  state.pick = '';
  state.points = [];
}
function readMonth(words) {
  const text = rowsFromWords(words).map(({ words: row }) => row.map(({ text }) => text).join(' ')).join('\n');
  return detectMonth(text);
}
async function selectedRow(worker, source, area, size, codes, layout) {
  const selected = straightenRow(source, area, size, layout);
  const cleaned = enhance(selected);
  const columns = 8, tileWidth = 110, tileHeight = 90;
  const montage = canvasOf(columns * tileWidth, Math.ceil(size / columns) * tileHeight);
  const ctx = montage.getContext('2d', { willReadFrequently: true });
  const tile = canvasOf(tileWidth, tileHeight);
  const tileContext = tile.getContext('2d');
  const filled = [];
  try {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, montage.width, montage.height);
    ctx.imageSmoothingEnabled = false;
    const cellWidth = cleaned.width / size;
    const cropWidth = cellWidth, cropHeight = cleaned.height * .90;
    const scale = Math.min(77 / cropWidth, 59 / cropHeight);
    for (let i = 0; i < size; i++) {
      const x = i % columns * tileWidth;
      const y = Math.floor(i / columns) * tileHeight;
      ctx.drawImage(cleaned, i * cellWidth, cleaned.height * .05, cropWidth, cropHeight,
        x + (tileWidth - cropWidth * scale) / 2, y + (tileHeight - cropHeight * scale) / 2, cropWidth * scale, cropHeight * scale);
      const pixels = ctx.getImageData(x, y, tileWidth, tileHeight).data;
      let black = 0;
      for (let pixel = 0; pixel < pixels.length; pixel += 4) if (pixels[pixel] < 128) black++;
      filled[i] = black >= 24;
    }
    const words = await readWords(worker, montage, { prepared: true });
    const groups = Array.from({ length: size }, () => []);
    for (const word of words) {
      const index = Math.floor((word.y + word.h / 2) / tileHeight) * columns + Math.floor((word.x + word.w / 2) / tileWidth);
      groups[index]?.push(word);
    }
    const cells = groups.map((group, i) => ({
      text: group.map(({ text }) => text).join(' ').slice(0, 40) || (filled[i] ? '?' : ''),
      confidence: group.length ? Math.round(Math.min(...group.map(({ confidence }) => confidence ?? 0))) : null,
    }));
    if (codes) for (let i = 0; i < size; i++) {
      if (!filled[i] || findCode(codes, cells[i].text) && cells[i].confidence >= 75) continue;
      tileContext.drawImage(montage, i % columns * tileWidth, Math.floor(i / columns) * tileHeight, tileWidth, tileHeight, 0, 0, tileWidth, tileHeight);
      const candidates = await readWords(worker, tile, { mode: '8', prepared: true });
      if (candidates.length === 1 && findCode(codes, candidates[0].text) &&
          (!findCode(codes, cells[i].text) || candidates[0].confidence > cells[i].confidence)) {
        cells[i] = { text: candidates[0].text, confidence: Math.round(candidates[0].confidence) };
      }
    }
    // A restricted alphabet can recover clipped printed codes. Treat these
    // readings as suggestions even when the OCR engine reports high confidence.
    const whitelist = codes?.length && codes.every(({ code }) => /^[a-z\d]+$/i.test(code))
      ? [...new Set(codes.flatMap(({ code }) => [...code.toLowerCase(), ...code.toUpperCase()]))].join('') : '';
    if (whitelist) for (let i = 0; i < size; i++) {
      if (!filled[i] || findCode(codes, cells[i].text)) continue;
      tileContext.drawImage(montage, i % columns * tileWidth, Math.floor(i / columns) * tileHeight, tileWidth, tileHeight, 0, 0, tileWidth, tileHeight);
      const candidates = await readWords(worker, tile, { mode: '8', prepared: true, whitelist });
      if (candidates.length === 1 && candidates[0].confidence >= 18 && findCode(codes, candidates[0].text)) {
        cells[i] = { text: candidates[0].text, confidence: Math.round(candidates[0].confidence), suggested: true };
      }
    }
    if (codes) {
      const match = printedCodeMatcher(codes);
      const width = selected.width / size;
      for (let i = 0; i < size; i++) {
        if (!filled[i] || findCode(codes, cells[i].text)) continue;
        const text = cells[i].text;
        // A clipped printed 8 can be read as an uppercase B or R.
        const confusedEight = /^[BR][a-z]$/.test(text) ? findCode(codes, '8' + text[1]) : null;
        const code = confusedEight?.code ?? match(selected, i * width, width);
        if (code) cells[i] = { text: code, confidence: null, suggested: true };
      }
    }
    const evidence = {};
    if (codes) {
      const width = selected.width / size;
      tile.width = Math.ceil(width);
      tile.height = selected.height;
      for (let i = 0; i < size; i++) {
        tileContext.drawImage(selected, i * width, 0, width, selected.height, 0, 0, tile.width, tile.height);
        evidence[i + 1] = tile.toDataURL('image/png');
      }
    }
    return { cells, evidence };
  } finally {
    for (const canvas of [selected, cleaned, montage, tile]) canvas.width = canvas.height = 1;
  }
}
async function findPhotoEmployee(worker, canvas, layout, words, id) {
  if (!id.trim()) return null;
  const left = layout.rails[0].x;
  const find = (input) => input.filter(({ text, x, w, y }) =>
    normalizeDigits(text).trim() === normalizeDigits(id).trim() && x + w / 2 < left && y >= layout.header - 2);
  let candidates = find(words);
  if (!candidates.length && /^\d+$/.test(normalizeDigits(id).trim())) {
    const [start, end] = layout.marginRails;
    const top = Math.max(0, Math.floor(layout.header - layout.step * .45));
    const offset = start && end && end.x - start.x >= layout.step * 1.15
      ? Math.max(0, Math.floor(start.x - Math.abs(start.slope) * canvas.height - 4)) : 0;
    const right = offset && end
      ? Math.min(left, Math.ceil(end.x + Math.abs(end.slope) * canvas.height + 4)) : left;
    const margin = canvasOf(right - offset, canvas.height - top);
    try {
      margin.getContext('2d').drawImage(canvas, -offset, -top);
      for (const mode of ['6', '11']) {
        const words = await readWords(worker, margin, { mode, whitelist: '0123456789' });
        candidates = find(words.map((word) => ({ ...word, x: word.x + offset, y: word.y + top })));
        if (candidates.length) break;
      }
    } finally { margin.width = margin.height = 1; }
  }
  if (candidates.length !== 1) return null;
  const { x, y, w, h } = candidates[0];
  return photoRowCorners(canvas, layout, [(x + w / 2) / canvas.width, (y + h / 2) / canvas.height]);
}
export async function analyzeSource(state, profile, logger) {
  const { original, canvas, words, row, otRow, month, numericOvertime } = state;
  const parse = (input, fallback) => parseRoster(input, { employee: profile.employee, codes: profile.codes, month: fallback, numericOvertime });
  const direct = canvas === original && words.length ? parse(words, month) : null;
  if (!row && !otRow && direct?.reason === null) return direct;
  let detected = readMonth(words) || month;
  return withOCR(logger, async (worker) => {
    const readSelection = async (area, layout) => {
      detected ||= readMonth(await readWords(worker, canvas));
      if (!validMonth(detected)) return { month: '', days: {}, reason: 'noMonth' };
      const count = dayCount(detected);
      if (profile.codes.every(({ code }) => /^[\x20-\x7e]+$/.test(code))) await worker.reinitialize('eng');
      const { cells: main, evidence } = await selectedRow(worker, canvas, area, count, profile.codes, layout);
      const overtime = otRow ? (await selectedRow(worker, canvas, otRow, count)).cells : null;
      const days = mapCells(main, overtime, profile.codes, numericOvertime);
      return { month: detected, days, evidence, reason: Object.keys(days).length ? null : 'noCodes', layout };
    };
    if (row) return readSelection(row, state.layout);
    const raw = await readWords(worker, canvas);
    const plain = parse(raw, detected);
    let result = direct?.reason === null ? direct : plain;
    if (result.reason && result.month && !otRow) {
      const layout = detectPhotoLayout(canvas, raw, dayCount(result.month));
      if (layout) {
        detected = result.month;
        const area = layout.acrossTable && await findPhotoEmployee(worker, canvas, layout, raw, profile.employee);
        if (area) return readSelection(area, layout);
        result = { ...result, reason: 'noEmployee', layout };
      }
    }
    if (result.reason && !otRow) {
      const grid = detectGrid(canvas);
      if (grid) {
        const corrected = rectify(canvas, grid);
        try {
          const better = parse(await readWords(worker, corrected), plain.month || detected);
          if (!better.reason || result.reason === 'noMonth' && better.month) result = better;
        } finally { corrected.width = corrected.height = 1; }
      }
    }
    if (result.reason && !otRow && canvas === original && canvas.height > canvas.width * 1.1) {
      const clockwise = rotate(canvas);
      const halfTurn = rotate(clockwise);
      const counterclockwise = rotate(halfTurn);
      halfTurn.width = halfTurn.height = 1;
      try {
        for (const candidate of [clockwise, counterclockwise]) {
          const oriented = parse(await readWords(worker, candidate), month);
          if (!oriented.reason) { result = oriented; break; }
        }
      } finally {
        for (const candidate of [clockwise, counterclockwise]) candidate.width = candidate.height = 1;
      }
    }
    if (!result.reason && otRow) {
      const { cells: amount } = await selectedRow(worker, canvas, otRow, dayCount(result.month));
      const overtime = mapCells(amount.map(() => ({ text: '', confidence: null })), amount, profile.codes, numericOvertime);
      for (const day of Object.values(result.days)) {
        day.overtime = null;
        day.otRaw = '';
        if (day.state === 'uncertain' && day.start && (day.confidence === null || day.confidence >= 75)) day.state = 'review';
      }
      for (const [key, extra] of Object.entries(overtime)) {
        const day = result.days[key];
        result.days[key] = day ? { ...day, overtime: extra.overtime, otRaw: extra.otRaw,
          state: extra.overtime === null ? 'uncertain' : day.state } : extra;
      }
    }
    return result;
  });
}
