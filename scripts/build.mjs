import { access, cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { icon } from './icon.mjs';

const packages = [
  ['ocr', 'tesseract.js/-/tesseract.js-7.0.0.tgz', 'exPBkd+z+wM1BuMkx/Bjv43OeLBxhL5kKWsz/9JY+DXcXdiBjiAch0V49QR3oAJqCaL5qURE0vx9Eo+G5YE7mA=='],
  ['core', 'tesseract.js-core/-/tesseract.js-core-7.0.0.tgz', 'WnNH518NzmbSq9zgTPeoF8c+xmilS8rFIl1YKbk/ptuuc7p6cLNELNuPAzcmsYw450ca6bLa8j3t0VAtq435Vw=='],
  ['pdf', 'pdfjs-dist/-/pdfjs-dist-5.7.284.tgz', 'h4EdYQczmGhbOlqc3PPZwxevn7ApdWPbovAuWXOB/DjIyigSnwfy2oze7c6mRcSr9XgLp3eN3EeL4DyySTPMFw=='],
  ['eng', '@tesseract.js-data/eng/-/eng-1.0.0.tgz', 'mbTumm6KQPUHyzTPQaF3ObXYnx0SqqfV2nabqFVQBwD6Kl7PhGSLSzOlfFTWy0P3BjghaSKA2W9GB19Jk+ZcTg=='],
  ['tha', '@tesseract.js-data/tha/-/tha-1.0.0.tgz', '0OzEL5P9b0PLukjrUbQUJFWC41V6Ti/Cxgm7pFJ6btk3IPS3EZc2PPjji7eFzbc/Zf7LDKxkzvlW1nd0NmrEug=='],
];
const cache = resolve('vendor-cache');
const output = resolve('dist');
const staging = resolve('dist.new');
const exists = (path) => access(path).then(() => true, () => false);
await mkdir(cache, { recursive: true });

await Promise.all(packages.map(async ([name, url, hash]) => {
  const archive = resolve(cache, url.split('/').at(-1));
  if (!await exists(archive)) {
    const response = await fetch(`https://registry.npmjs.org/${url}`, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error(`Download failed: ${name} (HTTP ${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha512').update(bytes).digest('base64') !== hash) throw Error(`Integrity check failed: ${name}`);
    await writeFile(archive, bytes);
  }
  if (createHash('sha512').update(await readFile(archive)).digest('base64') !== hash) throw Error(`Invalid dependency cache: ${archive}`);
  const folder = resolve(cache, name);
  await mkdir(folder, { recursive: true });
  execFileSync('tar', ['-xf', archive, '-C', folder, '--strip-components', '1']);
}));

await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });
await cp(resolve('src'), staging, { recursive: true });
for (const path of ['vendor/licenses', 'vendor/ocr/lang', 'vendor/pdf']) {
  await mkdir(resolve(staging, path), { recursive: true });
}
const copy = (from, to) => cp(resolve(cache, from), resolve(staging, 'vendor', to), { recursive: true });
await Promise.all([
  copy('ocr/dist/tesseract.min.js', 'ocr/tesseract.min.js'),
  copy('ocr/dist/worker.min.js', 'ocr/worker.min.js'),
  copy('ocr/LICENSE.md', 'licenses/tesseract.md'),
  copy('core/LICENSE', 'licenses/tesseract-core.txt'),
  copy('pdf/LICENSE', 'licenses/pdfjs.txt'),
  copy('pdf/legacy/build/pdf.mjs', 'pdf/pdf.mjs'),
  copy('pdf/legacy/build/pdf.worker.mjs', 'pdf/pdf.worker.mjs'),
  copy('pdf/cmaps', 'pdf/cmaps'),
  copy('pdf/standard_fonts', 'pdf/standard_fonts'),
  copy('pdf/wasm', 'pdf/wasm'),
  copy('pdf/iccs', 'pdf/iccs'),
  copy('eng/4.0.0_best_int/eng.traineddata.gz', 'ocr/lang/eng.traineddata.gz'),
  copy('tha/4.0.0_best_int/tha.traineddata.gz', 'ocr/lang/tha.traineddata.gz'),
  ...[192, 512, 180].map((size) => writeFile(resolve(staging, `icon-${size}.png`), icon(size))),
]);
for (const name of await readdir(resolve(cache, 'core'))) {
  if (/^tesseract-core-(?:(?:relaxedsimd|simd)-)?lstm\.wasm(?:\.js)?$/.test(name) ||
      /^tesseract-core\.lstm\.wasm(?:\.js)?$/.test(name)) await copy(`core/${name}`, `ocr/core/${name}`);
}
await cp(resolve('LICENSE'), resolve(staging, 'LICENSE'));
const files = (await readdir(staging, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
  .map((entry) => resolve(entry.parentPath, entry.name).slice(staging.length + 1).replaceAll('\\', '/')).sort();
const hash = createHash('sha256');
for (const file of files) hash.update(file).update(await readFile(resolve(staging, file)));
const swPath = resolve(staging, 'sw.js');
const sw = await readFile(swPath, 'utf8');
hash.update(sw);
await writeFile(swPath, sw.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('/*__FILES__*/ []', JSON.stringify(files)));
await rm(output, { recursive: true, force: true });
await rename(staging, output);
console.log(`ShiftScan built in dist/ (${files.length} offline assets).`);
