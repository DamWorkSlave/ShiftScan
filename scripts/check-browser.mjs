import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { staticServer } from './serve.mjs';

const core = process.env.SHIFTSCAN_PLAYWRIGHT;
const { chromium } = core ? await import(pathToFileURL(resolve(core)).href) : await import('playwright-core');
const server = staticServer({ prefix: '/ShiftScan/' });
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const url = `http://127.0.0.1:${server.address().port}/ShiftScan/`;
let browser;
const rows = [
  [['December 2026', 445, 330, 18]],
  Array.from({ length: 31 }, (_, i) => [String(i + 1), 141 + i * 27, 278, 14]),
  [['900012', 40, 239, 15], ['8a', 168, 239, 15], ['8b', 330, 239, 15], ['8e', 951, 239, 15]],
  [['OT', 102, 211, 15], ['1.5', 168, 211, 14]],
  [['900014', 40, 182, 15], ['7s', 141, 182, 15], ['8a', 951, 182, 15]],
];
function pdfFixture() {
  const contents = rows.flat().map(([word,x,y,size]) => `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${word}) Tj ET\n`).join('');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1024 380] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${contents.length} >>\nstream\n${contents}endstream`,
  ];
  let text = '%PDF-1.4\n';
  const offsets = [0];
  for (const [i, object] of objects.entries()) {
    offsets.push(text.length);
    text += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = text.length;
  text += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => String(offset).padStart(10,'0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(text);
}
async function imageFixture(page) {
  const uri = await page.evaluate(async (rows) => {
    const font = await new FontFace('Fixture Sans', 'url(./vendor/pdf/standard_fonts/LiberationSans-Regular.ttf)').load();
    document.fonts.add(font);
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 760;
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 1024, 380);
    ctx.strokeStyle = '#c2c2c2';
    for (const y of [81,109,146,176,205,220]) { ctx.beginPath(); ctx.moveTo(20,y); ctx.lineTo(977,y); ctx.stroke(); }
    for (let x = 132; x <= 977; x += 27) { ctx.beginPath(); ctx.moveTo(x,81); ctx.lineTo(x,220); ctx.stroke(); }
    ctx.fillStyle = '#171717';
    for (const [word,x,y,size] of rows.flat()) {
      const isDay = x >= 141 && y < 300;
      ctx.font = `${isDay && y !== 278 ? Math.max(size, 17) : size}px "Fixture Sans"`;
      ctx.textAlign = isDay ? 'center' : 'left';
      ctx.fillText(word, isDay ? x + 4.5 : x, 380-y);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }, rows);
  return Buffer.from(uri, 'base64');
}
try {
  browser = await chromium.launch({ executablePath: process.env.SHIFTSCAN_BROWSER, headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/^(?:Warning: Parameter not found:|Estimating resolution as )/.test(msg.text())) errors.push(msg.text());
  });
  context.on('request', (req) => requests.push([req.method(), req.url()]));
  const action = (name, value) => page.locator(`[data-action="${name}"]${value ? `[data-value="${value}"]` : ''}`);
  const tab = (name) => page.locator(`nav [data-value="${name}"]`).click();
  await page.goto(url);
  await page.getByRole('heading', { name: 'ตารางเวรประจำเดือน' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Mobile layout should fit');
  await tab('settings');
  await page.locator('[name=lang]').selectOption('en');
  await page.getByRole('heading', { name: 'Employee profile' }).waitFor();
  await page.locator('[name=theme]').selectOption('dark');
  await page.locator('html[data-theme=dark]').waitFor({ state: 'attached' });
  await page.locator('[name=employee]').fill('900012');
  await page.locator('[name=service]').fill('Training');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved on this device', { exact: true }).waitFor();
  await tab('scanner');
  await page.getByText('Offline ready', { exact: true }).waitFor({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const raster = await imageFixture(page);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('heading', { name: 'Monthly schedule' }).waitFor();
  await tab('scanner');
  await page.locator('#pdfFile').setInputFiles({ name: 'fictional.pdf', mimeType: 'application/pdf', buffer: pdfFixture() });
  await page.locator('#preview canvas').waitFor();
  await page.locator('[name=numericOvertime]').check();
  await action('analyze').click();
  await page.getByRole('heading', { name: 'Review the roster' }).waitFor({ timeout: 30000 });
  const row = (n) => page.locator('.review-table tr').filter({ has: page.getByRole('rowheader', { name: String(n), exact: true }) });
  assert.match(await row(2).innerText(), /8a.*08:00.*16:30.*1:30/s);
  assert.match(await row(31).innerText(), /8e/);
  assert.match(await row(1).innerText(), /Unassigned/);
  assert.equal(await page.evaluate(() => Boolean(globalThis.Tesseract)), false, 'Digital PDF should use the positioned text layer');
  assert.equal(await action('commitDraft').isEnabled(), false);
  await page.locator('[name=reviewed]').check();
  await action('commitDraft').click();
  await page.getByRole('heading', { name: 'Monthly schedule' }).waitFor();
  await action('export').click();
  const calendarDownload = page.waitForEvent('download');
  await action('downloadFile').click();
  const ics = await readFile(await (await calendarDownload).path(), 'utf8');
  assert.match(ics, /DTSTART;TZID=Asia\/Bangkok:20261202T080000/);
  assert.match(ics, /SUMMARY:Training - 8a/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 3);
  await action('closeDialog').click();
  await action('pickDay', '1').click();
  await action('editDay').click();
  await page.locator('dialog [name=type]').selectOption('rest');
  await page.getByRole('button', { name: 'Confirm day' }).click();
  await page.locator('.selection-card .rest').waitFor();
  await tab('history');
  await page.getByRole('heading', { name: 'December 2026' }).waitFor();
  await tab('settings');
  const backupDownload = page.waitForEvent('download');
  await action('backup').click();
  const backup = await readFile(await (await backupDownload).path());
  assert.equal(JSON.parse(backup).schedules['2026-12'].days[1].type, 'rest');
  await action('erase').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Erase local data', exact: true }).click();
  await page.getByRole('heading', { name: 'โปรไฟล์พนักงาน' }).waitFor();
  await page.locator('#restoreFile').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: backup });
  await page.getByRole('dialog').getByRole('button', { name: 'กู้คืนข้อมูล', exact: true }).click();
  await page.getByRole('heading', { name: 'Employee profile' }).waitFor();
  await tab('scanner');
  await page.locator('#imageFile').setInputFiles({ name: 'fictional.png', mimeType: 'image/png', buffer: raster });
  await page.locator('#preview canvas').waitFor();
  await page.locator('[name=numericOvertime]').check();
  await action('analyze').click();
  await page.waitForFunction(() => document.querySelector('.review-table, .scan-settings [role=alert]'), null, { timeout: 45000 });
  assert.equal(await page.locator('.review-table').count(), 1, (await page.locator('.scan-settings [role=alert]').allTextContents()).join(' ') + '\n' + errors.join('\n'));
  assert.match(await row(2).innerText(), /8a/);
  // Sparse OCR can miss the far-right cell on some engines. Check that the
  // result stays a draft or unassigned, and verify exact placement below
  // using the manual row selection.
  const last = await row(31).innerText();
  assert.match(last, /8e|Needs review|Unassigned/);
  assert.doesNotMatch(last, /Confirmed|Rest day/);
  assert.match(await row(1).innerText(), /Unassigned/);
  await action('backScan').click();
  const guidedCorners = await page.evaluate(async () => {
    const { photoRowFromCenters } = await import('./photo-grid.js');
    const source = document.querySelector('#preview canvas');
    return photoRowFromCenters(source, [[145.5 / 1024, 128 / 380], [955.5 / 1024, 128 / 380]], 31);
  });
  assert.ok(guidedCorners?.length === 4, 'Tapping the first and last cells should find the row outline');
  assert.ok(Math.abs(guidedCorners[0][1] - 109 / 380) < .02);
  assert.ok(Math.abs(guidedCorners[2][1] - 146 / 380) < .02);
  await action('zoom', '50').click();
  await page.getByText('150%', { exact: true }).waitFor();
  await action('zoom', '-50').click();
  await action('pickRegion', 'row').click();
  const preview = page.locator('#preview');
  const bounds = await preview.boundingBox();
  for (const [x, y] of [[132, 109], [969, 109], [969, 146], [132, 146]]) {
    await preview.click({ position: { x: x / 1024 * bounds.width, y: y / 380 * bounds.height } });
  }
  await action('analyze').click();
  await page.getByRole('heading', { name: 'Review the roster' }).waitFor({ timeout: 30000 });
  assert.match(await row(2).innerText(), /8a/);
  assert.match(await row(31).innerText(), /8e/);
  assert.match(await row(1).innerText(), /Unassigned/);
  await action('editDraft', '31').click();
  await page.getByRole('img', { name: 'Cell from the photo' }).waitFor();
  await action('closeDialog').click();
  const allowedBlob = 'blob:' + new URL(url).origin + '/';
  assert.deepEqual(requests.filter(([method, address]) => method !== 'GET' || !address.startsWith(url) && !address.startsWith(allowedBlob)), [],
    'Only same-origin static requests and local Blob reads expected');
  assert.deepEqual(errors, []);
  console.log('Passed: mobile layout, offline reload, PDF text extraction, OCR, validation, ICS, IndexedDB, backup, erase, restore and request privacy.');
} finally {
  await browser?.close();
  server.close();
}
