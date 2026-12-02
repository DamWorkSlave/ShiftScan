// PDF input with a locally hosted PDF.js. Digital PDFs: text + coordinates are read
// directly (exact, no OCR). Scanned PDFs: the page is rendered to a canvas and goes
// through the image pipeline.

const BASE = new URL('../assets/vendor/pdfjs/', import.meta.url).href;
let lib = null;

async function pdfjs() {
  if (!lib) {
    lib = await import(BASE + 'pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.mjs';
  }
  return lib;
}

export async function openPdf(file) {
  const { getDocument } = await pdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  return getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: true }).promise;
}

/** Text items of a page in top-left based coordinates (y grows downward). */
export async function pageTextItems(page) {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = [];
  for (const it of content.items) {
    if (!it.str || !it.str.trim()) continue;
    const [, , , d, e, f] = it.transform;
    const h = Math.abs(d) || it.height || 8;
    // PDF origin is bottom-left; convert to top-left.
    const [x, yBase] = viewport.convertToViewportPoint(e, f);
    items.push({ str: it.str, x, y: yBase - h, w: it.width, h });
  }
  return { items, width: viewport.width, height: viewport.height };
}

/** Render a page to a canvas for OCR. */
export async function renderPage(page, targetWidth = 2600) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(4, targetWidth / base.width);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

/** True when the page holds enough real text to skip OCR. */
export function hasUsableText(items) {
  const numeric = items.filter((i) => /^\d{1,2}$/.test(i.str.trim())).length;
  return items.length >= 40 && numeric >= 20;
}
