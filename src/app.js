import { copy } from './i18n.js';
import { pad, monthKey, gregorianYear, validMonth, bangkokNow, dayCount, duration, defaultData, findCode, normalizeCode, validateBackup } from './model.js';
import * as storage from './storage.js';
import { calendarFile } from './ics.js';
import { escape as e, icon } from './ui.js';
import { button, calendarView, scannerView, historyView, reviewView, settingsView, shiftFields, monthFields, dateLabel } from './views.js';
import { scannerState, disposeDocument, loadSource, loadPage, rotateSource, resetSource, pickPoint, analyzeSource } from './scanner.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
let data = defaultData();
let active = 'calendar';
let { month, day } = bangkokNow();
let draft;
let scanner = scannerState();
let databaseBusy = false;
let registration;
let workerReady = false;
let toastTimer;
let dialogAction;
const t = () => copy[data.profile.lang];
const tabs = ['calendar', 'scanner', 'history', 'settings'];

function notify(key) {
  clearTimeout(toastTimer);
  toast.textContent = t()[key] ?? key;
  toast.classList.add('visible');
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 4400);
}
function badges() {
  const tx = t();
  document.querySelector('#status').innerHTML = registration?.waiting
    ? button(tx.reload, 'update', 'download', 'subtle') : !navigator.onLine || workerReady
      ? `<span class="status-badge">${icon('check', 15)} ${navigator.onLine ? tx.ready : tx.offline}</span>` : '';
}
function render(focus) {
  const tx = t();
  const previousPreview = document.querySelector('#previewViewport');
  const viewPosition = previousPreview && { left: previousPreview.scrollLeft, top: previousPreview.scrollTop };
  document.documentElement.lang = data.profile.lang;
  document.documentElement.dataset.theme = data.profile.theme;
  const views = {
    calendar: () => calendarView(data, month, day, tx),
    scanner: () => draft ? reviewView(draft, data, tx) : scannerView(scanner, data, tx),
    history: () => historyView(data, tx),
    settings: () => settingsView(data.profile, tx),
  };
  app.innerHTML = `<header class="topbar"><div class="top-content"><button class="brand" type="button" data-action="tab" data-value="calendar">
      <img src="./icon-192.png" alt="" width="42" height="42"><span><strong>ShiftScan</strong><small>${tx.personal}</small></span></button>
      <div class="top-status"><span class="local">${icon('lock', 16)} ${tx.local}</span><div id="status"></div></div></div></header>
    <main id="main">${views[active]()}</main>
    <nav class="tabs" aria-label="ShiftScan"><div class="tab-inner">${tabs.map((tab) =>
    `<button type="button" data-action="tab" data-value="${tab}"${active === tab ? ' class="active" aria-current="page"' : ''}>
      ${icon(tab, 22)}<span>${tx[tab]}</span></button>`).join('')}</div></nav>`;
  if (active === 'scanner' && !draft && scanner.canvas) {
    document.querySelector('#imageMount').append(scanner.canvas);
    if (viewPosition && scanner.zoom > 100) document.querySelector('#previewViewport').scrollTo(viewPosition);
  }
  badges();
  if (focus) app.querySelector(focus)?.focus({ preventScroll: true });
}
function jump(tab) {
  active = tab;
  render();
  window.scrollTo(0, 0);
}
function openMonth(value) {
  month = value;
  const now = bangkokNow();
  day = month === now.month ? now.day : 1;
  jump('calendar');
}
async function write(next, { erase = false, onSuccess = () => {}, message = 'saved' } = {}) {
  if (databaseBusy) return false;
  databaseBusy = true;
  try {
    if (erase) await storage.clear();
    else await storage.save(next);
    data = next;
    await onSuccess();
    render();
    if (message) notify(message);
    return true;
  } catch {
    notify('storageError');
    return false;
  } finally { databaseBusy = false; }
}
const clone = () => structuredClone(data);
function openDialog(title, body, action = null) {
  if (dialog.open) dialog.close();
  dialogAction = action;
  dialog.innerHTML = `<div class="dialog-body"><div class="panel-heading"><h2 id="modal-title">${e(title)}</h2>
    ${button(t().close, 'closeDialog', 'close', 'icon-button')}</div>${body}</div>`;
  dialog.setAttribute('aria-labelledby', 'modal-title');
  dialog.showModal();
}
function confirmation(question, label, action) {
  openDialog(question, `<form data-modal="confirm"><div class="actions dialog-actions">
    ${button(t().cancel, 'closeDialog', '', 'secondary')}<button class="button primary">${e(label)}</button></div></form>`, action);
}
function formError(message) {
  const status = dialog.querySelector('[data-error]');
  if (status) { status.textContent = t()[message]; status.hidden = false; }
}
function editShift(number, isDraft) {
  const selectedMonth = isDraft ? draft.month : month;
  const current = isDraft ? draft.days[number] : data.schedules[month]?.days[number];
  const tx = t();
  const image = isDraft ? draft.evidence?.[number] : null;
  openDialog(dateLabel(selectedMonth, number, data.profile.lang), `<form data-modal="shift">
    ${image ? `<div class="source-cell"><span>${tx.sourceCell}</span><img src="${e(image)}" alt="${tx.sourceCell}"></div>` : ''}
    ${shiftFields(current, tx, data.profile.codes)}<p data-error class="error" hidden role="alert"></p>
    <div class="actions dialog-actions">${current ? button(tx.clearDay, 'clearDay', 'trash', 'danger') : ''}
    <button class="button primary">${icon('check',18)} ${tx.saveDay}</button></div></form>`, async (form, clearDay = false) => {
    const shift = clearDay ? null : readShift(form, current);
    if (!clearDay && !shift) return formError('dayError');
    if (isDraft) {
      if (shift) draft.days[number] = shift;
      else delete draft.days[number];
      draft.checked = false;
      dialog.close();
      render(`[data-action="editDraft"][data-value="${number}"]`);
      return;
    }
    const next = clone();
    const days = next.schedules[selectedMonth]?.days ?? {};
    if (shift) days[number] = shift;
    else delete days[number];
    next.schedules[selectedMonth] = { days, updated: new Date().toISOString() };
    if (await write(next)) {
      dialog.close();
      app.querySelector('[data-action="editDay"]')?.focus({ preventScroll: true });
    }
  });
}
function readShift(form, current, editingCode = false) {
  const fields = new FormData(form);
  const type = fields.get('type');
  const rest = type === 'rest';
  const start = rest ? '' : fields.get('start');
  const end = rest ? '' : fields.get('end');
  const pause = rest ? 0 : Number(fields.get('pause'));
  const overtime = fields.get('overtime') ? Number(fields.get('overtime')) : null;
  const length = duration(start, end);
  if (!rest && (!length || !Number.isInteger(pause) || pause < 0 || pause > length) ||
      overtime !== null && (!Number.isInteger(overtime) || overtime < 0 || overtime > 1440)) return null;
  return {
    code: fields.get('code').trim() || (editingCode ? '' : rest ? t().rest : t().custom),
    type, start, end, pause, color: fields.get('color'), state: 'valid', overtime, otRaw: '', confidence: current?.confidence ?? null,
  };
}
function editCode(index) {
  const current = data.profile.codes[index];
  const tx = t();
  if (!current && data.profile.codes.length >= 100) return notify('codeLimit');
  openDialog(current ? `${tx.code} · ${current.code}` : tx.addCode, `<form data-modal="code">
      ${shiftFields(current, tx)}<p data-error class="error" hidden role="alert"></p><div class="actions dialog-actions">
      ${current ? button(tx.remove, 'clearDay', 'trash', 'danger') : ''}
      <button class="button primary">${icon('check', 18)} ${tx.save}</button></div></form>`, async (form, remove = false) => {
    const next = clone();
    if (remove) next.profile.codes.splice(index, 1);
    else {
      const shift = readShift(form, current, true);
      if (!shift?.code || shift.code === '*' || next.profile.codes.some((item, i) => i !== index && normalizeCode(item.code) === normalizeCode(shift.code))) return formError('codeError');
      const { code, type, start, end, pause, color } = shift;
      next.profile.codes.splice(current ? index : next.profile.codes.length, Number(Boolean(current)), { code, type, start, end, pause, color });
    }
    if (await write(next)) dialog.close();
  });
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function showExport(value, number) {
  const { count, text } = calendarFile(data, value, number);
  const tx = t();
  if (!count) return notify('exportEmpty');
  const file = new File([text], `ShiftScan-${value}${number ? '-' + pad(number) : ''}.ics`, { type: 'text/calendar' });
  const share = Boolean(navigator.canShare?.({ files: [file] }));
  openDialog(tx.export, `<p>${tx.exportHelp}</p><p class="hint">${tx.duplicateHelp}</p>
    <div class="actions dialog-actions">${share ? button(tx.sharing, 'shareFile', 'share', 'primary') : ''}
    ${button(tx.download, 'downloadFile', 'download', share ? 'secondary' : 'primary')}</div>`, async (_form, kind) => {
    if (kind === 'downloadFile') { download(file, file.name); notify('exportDone'); }
    else {
      try { await navigator.share({ files: [file] }); }
      catch (error) { if (error.name !== 'AbortError') download(file, file.name); }
    }
  });
}
function formMonth(year, index) {
  const value = monthKey(gregorianYear(year), Number(index));
  return validMonth(value) ? value : '';
}
function manualEntry() {
  openDialog(t().manual, `<form data-modal="month">${monthFields(t(), scanner.month || month, data.profile.lang)}
    <p data-error class="error" hidden></p><div class="actions dialog-actions"><button class="button primary">${icon('check', 18)} ${t().manual}</button></div></form>`, (form) => {
    const fields = new FormData(form);
    const value = formMonth(fields.get('year'), fields.get('month'));
    if (!value) return formError('noMonth');
    draft = { month: value, days: structuredClone(data.schedules[value]?.days ?? {}), manual: true, checked: false };
    dialog.close();
    jump('scanner');
  });
}
function commitDraft() {
  if (!draft?.checked || Object.values(draft.days).some((item) => item.state === 'uncertain')) return;
  const { month: value, days } = draft;
  const next = clone();
  next.schedules[value] = { days: Object.fromEntries(Object.entries(days).map(([key, item]) => [key, { ...item, state: 'valid', otRaw: '' }])), updated: new Date().toISOString() };
  const commit = async () => {
    if (await write(next, { onSuccess: async () => {
      draft = null;
      await disposeDocument(scanner).catch(() => {});
      openMonth(value);
    } })) dialog.close();
  };
  if (data.schedules[value]) confirmation(t().replace, t().saveRoster, commit);
  else void commit();
}
async function scannerWork(work, kind) {
  if (scanner.busy) return;
  scanner.busy = kind;
  scanner.progress = 0;
  scanner.error = '';
  render();
  try { await work(); }
  catch (error) {
    scanner.error = ['largeFile','badCrop'].includes(error.message) ? error.message : kind === 'loading' ? 'badFile' : 'ocrUnavailable';
  } finally {
    scanner.busy = '';
    render();
    if (draft && active === 'scanner') window.scrollTo(0, 0);
  }
}
function runAnalysis() {
  if (!scanner.canvas) return;
  void scannerWork(async () => {
    const result = await analyzeSource(scanner, data.profile, ({ progress, status }) => {
      if (status !== 'recognizing text' || !Number.isFinite(progress)) return;
      scanner.progress = progress;
      const meter = document.querySelector('progress');
      if (meter) meter.value = progress;
    });
    if (result.month) scanner.month = result.month;
    if (result.layout) scanner.layout = result.layout;
    if (result.reason) scanner.error = result.reason;
    else draft = { month: result.month, days: result.days, evidence: result.evidence, checked: false, manual: false };
  }, 'analyzing');
}
const actions = {
  tab: (tab) => { if (!scanner.busy && tabs.includes(tab)) jump(tab); },
  today: () => openMonth(bangkokNow().month),
  month: (step) => {
    const [year, value] = month.split('-').map(Number);
    const adjacent = new Date(Date.UTC(year, value - 1 + Number(step), 1)).toISOString().slice(0, 7);
    if (validMonth(adjacent)) {
      month = adjacent;
      day = Math.min(day, dayCount(month));
      render(`[data-action="month"][data-value="${step}"]`);
    }
  },
  pickDay: (number) => { day = Number(number); render(`[data-action="pickDay"][data-value="${number}"]`); },
  editDay: (number) => editShift(Number(number), false),
  editDraft: (number) => editShift(Number(number), true),
  closeDialog: () => dialog.close(),
  clearDay: () => dialogAction?.(null, true),
  export: (value) => showExport(value),
  exportDay: (number) => showExport(month, Number(number)),
  shareFile: () => dialogAction?.(null, 'shareFile'),
  downloadFile: () => dialogAction?.(null, 'downloadFile'),
  manual: manualEntry,
  backScan: () => { draft = null; jump('scanner'); },
  commitDraft,
  file: (id) => document.getElementById(id)?.click(),
  code: (index) => editCode(Number(index)),
  backup: () => download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'ShiftScan-backup.json'),
  erase: () => confirmation(t().eraseQuestion, t().erase, async () => {
    if (await write(defaultData(), { erase: true, onSuccess: async () => {
      draft = null;
      await disposeDocument(scanner).catch(() => {});
      ({ month, day } = bangkokNow());
    } })) dialog.close();
  }),
  openMonth,
  deleteMonth: (value) => confirmation(t().deleteMonth, t().remove, async () => {
    const next = clone();
    delete next.schedules[value];
    if (await write(next, { message: 'deleted' })) dialog.close();
  }),
  rotate: () => { rotateSource(scanner); render(); },
  zoom: (step) => { scanner.zoom = Math.max(100, Math.min(400, scanner.zoom + Number(step))); render(`[data-action="zoom"][data-value="${step}"]`); },
  resetDoc: () => { resetSource(scanner); render(); },
  page: (step) => scannerWork(() => loadPage(scanner, scanner.pageIndex + Number(step)), 'loading'),
  pickRegion: (kind) => { scanner.pick = kind; scanner.points = []; render(); },
  recoverRow: () => {
    actions.pickRegion(scanner.layout ? 'staff' : scanner.month ? 'ends' : 'row');
    app.querySelector('#previewViewport').scrollIntoView({ block: 'center' });
  },
  cancelPick: () => { scanner.pick = ''; scanner.points = []; render(); },
  analyze: runAnalysis,
  update: () => {
    if (!registration?.waiting) return;
    const reload = () => window.location.reload();
    navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true });
    registration.waiting.postMessage('ACTIVATE_UPDATE');
  },
};
document.addEventListener('click', (event) => {
  const preview = event.target.closest('#preview');
  if (preview && scanner.pick) {
    const rect = preview.getBoundingClientRect();
    pickPoint(scanner, [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]);
    render();
    return;
  }
  const target = event.target.closest('[data-action]');
  if (!target || target.disabled || databaseBusy) return;
  actions[target.dataset.action]?.(target.dataset.value);
});
document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.dataset.modal && !databaseBusy) void dialogAction?.(form);
  if (form.dataset.form === 'profile') {
    const next = clone();
    for (const [key, value] of new FormData(form)) next.profile[key] = value.trim();
    void write(next);
  }
});
dialog.addEventListener('change', (event) => {
  const { name, value, form } = event.target;
  if (name === 'preset' && value) {
    const found = findCode(data.profile.codes, value);
    const fields = found ?? { code: '', start: '', end: '', pause: 0, type: 'work', color: '#2455c3' };
    for (const [key, item] of Object.entries(fields)) form.elements.namedItem(key).value = item;
  }
  if (name === 'type' || name === 'preset') {
    const rest = form.elements.namedItem('type').value === 'rest';
    const workFields = form.querySelector('#workFields');
    workFields.hidden = workFields.disabled = rest;
  }
});
app.addEventListener('change', async (event) => {
  const { name, value, files, id, checked } = event.target;
  if (name === 'lang' || name === 'theme') {
    const next = clone();
    next.profile[name] = value;
    await write(next, { message: '' });
  }
  if (name === 'scanMonth' || name === 'scanYear') {
    scanner.month = formMonth(app.querySelector('[name="scanYear"]').value, app.querySelector('[name="scanMonth"]').value);
    scanner.layout = null;
  }
  if (name === 'numericOvertime') scanner.numericOvertime = checked;
  if (name === 'reviewed' && draft) {
    draft.checked = checked;
    app.querySelector('[data-action="commitDraft"]').disabled = !checked;
  }
  if (!files?.length) return;
  const file = files[0];
  if (id === 'restoreFile') {
    let restored;
    try {
      if (file.size > 10 * 1024 * 1024) throw Error('size');
      restored = validateBackup(JSON.parse(await file.text()));
    } catch { notify('backupError'); }
    event.target.value = '';
    if (restored) confirmation(t().restoreQuestion, t().restore, async () => {
      if (await write(restored, { message: 'restored', onSuccess: async () => {
        draft = null;
        await disposeDocument(scanner).catch(() => {});
      } })) dialog.close();
    });
  } else void scannerWork(() => loadSource(scanner, file, id === 'pdfFile'), 'loading');
});
async function start() {
  try {
    const stored = await storage.load();
    if (stored) data = validateBackup(stored);
    else await storage.save(data);
  } catch { notify('storageError'); }
  render();
  if ('serviceWorker' in navigator) {
    try {
      registration = await navigator.serviceWorker.register('./sw.js');
      registration.addEventListener('updatefound', () => {
        registration.installing?.addEventListener('statechange', badges);
      });
      void navigator.serviceWorker.ready.then(() => { workerReady = true; badges(); });
      window.addEventListener('online', badges);
      window.addEventListener('offline', badges);
      badges();
    } catch { /* The app can still run on a browser without service workers. */ }
  }
}
void start();
