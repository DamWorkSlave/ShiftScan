// Thin wrapper around a locally hosted Tesseract.js worker. No network calls:
// worker, wasm core and language data are all served from assets/vendor.

const BASE = new URL('../assets/vendor/tesseract/', import.meta.url).href;
let scriptPromise = null;
const workers = {};

function loadScript() {
  if (window.Tesseract) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = BASE + 'tesseract.min.js';
      s.onload = resolve;
      s.onerror = () => { scriptPromise = null; s.remove(); reject(new Error('OCR library failed to load')); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

const LOAD_TIMEOUT_MS = 45000;
const ATTEMPTS = 4;

/** One attempt: rejects on a load error or timeout instead of hanging forever. */
function startWorker(lang) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('OCR engine load timeout')), LOAD_TIMEOUT_MS);
    const fail = (e) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e?.message || e))); };
    window.Tesseract.createWorker(lang, 1, {
      workerPath: BASE + 'worker.min.js',
      corePath: BASE + 'core',
      langPath: BASE + 'lang',
      gzip: true,
      cacheMethod: 'none', // the service worker already caches the files
      errorHandler: fail,
    }).then((w) => { clearTimeout(timer); resolve(w); }, fail);
  });
}

/** Get (or create) a worker for a language: 'eng' or 'tha'. Retries failed loads. */
export async function getWorker(lang = 'eng') {
  if (!workers[lang]) {
    workers[lang] = (async () => {
      await loadScript();
      for (let i = 1; ; i++) {
        try {
          return await startWorker(lang);
        } catch (e) {
          if (i >= ATTEMPTS) throw e;
          await new Promise((r) => setTimeout(r, 400 * i));
        }
      }
    })();
    workers[lang].catch(() => { delete workers[lang]; });
  }
  return workers[lang];
}

/**
 * Recognise an image/canvas. psm: 6 block, 7 line, 8 word, 11 sparse.
 * Returns { text, confidence, words: [{text, confidence, bbox}] }.
 */
export async function recognize(image, { lang = 'eng', psm = 6, whitelist = '' } = {}) {
  const worker = await getWorker(lang);
  await worker.setParameters({
    tessedit_pageseg_mode: String(psm),
    tessedit_char_whitelist: whitelist,
    preserve_interword_spaces: '1',
  });
  const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
  const words = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) {
    words.push({ text: w.text, confidence: w.confidence, bbox: w.bbox });
  }
  return { text: (data.text || '').trim(), confidence: data.confidence, words };
}

export async function terminateAll() {
  for (const k of Object.keys(workers)) {
    try { (await workers[k]).terminate(); } catch { /* ignore */ }
    delete workers[k];
  }
}
