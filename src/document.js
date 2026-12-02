import { canvasOf, enhance } from './image.js';

const vendor = (path) => new URL('./vendor/' + path, import.meta.url).href;
let pdfLibrary;
export async function openPDF(file) {
  if (!pdfLibrary) {
    pdfLibrary = await import('./vendor/pdf/pdf.mjs');
    pdfLibrary.GlobalWorkerOptions.workerSrc = vendor('pdf/pdf.worker.mjs');
  }
  const task = pdfLibrary.getDocument({
    data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, enableXfa: false,
    cMapUrl: vendor('pdf/cmaps/'), cMapPacked: true, standardFontDataUrl: vendor('pdf/standard_fonts/'),
    wasmUrl: vendor('pdf/wasm/'), iccUrl: vendor('pdf/iccs/'),
  });
  try { return await task.promise; } catch (error) { await task.destroy(); throw error; }
}
export async function pdfPage(doc, index) {
  const page = await doc.getPage(index);
  try {
    const original = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 2400 / Math.max(original.width, original.height)) });
    const canvas = canvasOf(viewport.width, viewport.height);
    const { items } = await page.getTextContent();
    const words = [];
    for (const item of items) {
      if (!item.str?.trim()) continue;
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
      const h = Math.max(1, item.height * viewport.scale);
      const unit = item.width * viewport.scale / item.str.length;
      const angle = Math.atan2(item.transform[1], item.transform[0]) - viewport.rotation * Math.PI / 180;
      if (Math.abs(Math.sin(angle)) > .10 || Math.cos(angle) < 0) continue;
      for (const match of item.str.matchAll(/\S+/g)) words.push({ text: match[0], x: x + match.index * unit, y: y - h * .82, w: match[0].length * unit, h, confidence: null });
    }
    await page.render({ canvasContext: canvas.getContext('2d'), canvas, viewport }).promise;
    return { canvas, words };
  } finally { page.cleanup(); }
}
let tesseractScript;
function getTesseract() {
  if (globalThis.Tesseract) return Promise.resolve(globalThis.Tesseract);
  if (!tesseractScript) tesseractScript = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = vendor('ocr/tesseract.min.js');
    script.onload = () => resolve(globalThis.Tesseract);
    script.onerror = () => { script.remove(); tesseractScript = null; reject(Error('ocrUnavailable')); };
    document.head.append(script);
  });
  return tesseractScript;
}
export async function withOCR(logger, run, lang = 'tha+eng') {
  const { createWorker } = await getTesseract();
  let startupTimer;
  let failStartup;
  const unavailable = new Promise((_, reject) => {
    failStartup = () => reject(Error('ocrUnavailable'));
    startupTimer = setTimeout(failStartup, 30000);
  });
  const ready = createWorker(lang, 1, {
    workerPath: vendor('ocr/worker.min.js'), corePath: vendor('ocr/core/'),
    langPath: vendor('ocr/lang/'), workerBlobURL: false, cacheMethod: 'none', logger,
    errorHandler: () => failStartup(),
  });
  let worker;
  try { worker = await Promise.race([ready, unavailable]); }
  catch (error) { void ready.then((lateWorker) => lateWorker.terminate(), () => {}); throw error; }
  finally { clearTimeout(startupTimer); }
  try { return await run(worker); } finally { await worker.terminate(); }
}
export async function readWords(worker, source, { mode = '11', prepared = false, whitelist = '' } = {}) {
  const canvas = prepared ? source : enhance(source);
  try {
    await worker.setParameters({ tessedit_pageseg_mode: mode, preserve_interword_spaces: '1', tessedit_char_whitelist: whitelist });
    const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
    const sx = source.width / canvas.width, sy = source.height / canvas.height;
    return (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words)
      .map(({ text, bbox, confidence }) => ({
        text, x: bbox.x0 * sx, y: bbox.y0 * sy, w: (bbox.x1 - bbox.x0) * sx, h: (bbox.y1 - bbox.y0) * sy,
        confidence: Number.isFinite(confidence) ? Math.min(100, Math.max(0, confidence)) : null,
      }));
  } finally { if (!prepared) canvas.width = canvas.height = 1; }
}
