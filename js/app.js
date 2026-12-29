// ShiftScan application shell: state, navigation and the four tabs.
import { loadLocale, t, applyI18n, lang } from './i18n.js';
import * as store from './storage.js';
import * as D from './dates.js';
import { findCode, normalizeCode, validateCodeDef, TYPE_COLORS, SHIFT_TYPES } from './codes.js';
import { emptySchedule, computeStats, dayStatus, resolveTimes, nextShift, formatHours } from './schedule.js';
import { scheduleToIcs, buildIcs, shareOrDownload } from './ics-export.js';
import { renderScan, resetScan } from './scanner.js';
import { encodeVector } from './glyph-classifier.js';

export const VERSION = '1.3.1';

export const state = {
  profile: null,
  settings: null,
  codes: [],
  learned: [],
  schedules: new Map(),
  tab: 'calendar',
  cal: null,
  draft: null, // schedule being reviewed (scan or manual), not yet saved
};

const $view = () => document.getElementById('view');
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- boot ---------- */

async function boot() {
  const s = await store.loadState();
  Object.assign(state, s);
  for (const sch of await store.listSchedules()) state.schedules.set(sch.id, sch);
  await loadLocale(state.settings.lang);
  if (state.settings.lang !== 'en') await loadLocale('en').then(() => loadLocale(state.settings.lang));
  applyTheme();
  const now = D.nowInBangkok();
  state.cal = { year: now.year, month: now.month };
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== state.tab) go(h); });
  applyI18n();
  if (!state.hasProfile) showOnboarding();
  go(location.hash.slice(1) || 'calendar');
  registerSW();
}

function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) toast(lang() === 'th' ? 'มีเวอร์ชันใหม่ เปิดแอปใหม่เพื่ออัปเดต' : 'Update ready: reopen the app to use it');
      });
    });
  }).catch(() => {});
}

export function applyTheme() {
  const pref = state.settings?.theme || 'auto';
  const dark = pref === 'dark' || (pref === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function go(tab) {
  if (!['calendar', 'scan', 'history', 'settings'].includes(tab)) tab = 'calendar';
  state.tab = tab;
  history.replaceState(null, '', '#' + tab);
  document.querySelectorAll('.tab').forEach((b) => {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  render();
  window.scrollTo(0, 0);
}

export function render() {
  const v = $view();
  v.style.animation = 'none'; void v.offsetWidth; v.style.animation = '';
  if (state.tab === 'calendar') renderCalendar(v);
  else if (state.tab === 'scan') renderScan(v);
  else if (state.tab === 'history') renderHistory(v);
  else renderSettings(v);
}

/* ---------- helpers ---------- */

/** Thai / English switch shown next to a finished schedule. */
export function langSwitchHtml() {
  const btn = (l, label, name) => `<button data-lang="${l}" lang="${l}" aria-label="${name}" aria-pressed="${lang() === l}">${label}</button>`;
  return `<div class="seg lang-switch" role="group" aria-label="${esc(t('set.language'))}">${btn('th', 'ไทย', 'ไทย')}${btn('en', 'EN', 'English')}</div>`;
}

export function bindLangSwitch(root) {
  root.querySelectorAll('.lang-switch [data-lang]').forEach((b) => b.addEventListener('click', async () => {
    const next = b.dataset.lang;
    if (next === lang()) return;
    await loadLocale(next);
    state.settings.lang = next;
    await store.kvSet('settings', state.settings);
    applyI18n();
    render();
  }));
}

let toastTimer;
export function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

export function monthLabel(y, m) {
  return D.monthLabel(y, m, lang());
}

export function weekdayNames() {
  return lang() === 'th' ? D.THAI_WEEKDAYS_SHORT : D.EN_WEEKDAYS_SHORT;
}

export function shortDate(iso) {
  const { year, month, day } = D.parseIso(iso);
  const wd = weekdayNames()[D.weekday(year, month, day)];
  return lang() === 'th' ? `${wd} ${day} ${D.THAI_MONTHS_SHORT[month - 1]}` : `${wd} ${day} ${D.EN_MONTHS[month - 1].slice(0, 3)}`;
}

const STATUS_MARK = { work: '', long: '', other: '', rest: '✓', empty: '–', error: '?' };

/** Text shown inside a calendar/review cell, so state never relies on colour alone. */
export function entryLabel(entry) {
  const st = dayStatus(entry, state.codes);
  if (st === 'rest') return lang() === 'th' ? 'หยุด' : 'OFF';
  if (st === 'empty') return '–';
  if (entry.kind === 'custom') return entry.label || '⌚';
  if (st === 'error') return (entry.code || '') + '?';
  return entry.code || '?';
}

/** Style attribute carrying the colour chosen for this entry's code ('' if none applies). */
export function codeColorAttr(entry) {
  if (!['work', 'long', 'other'].includes(dayStatus(entry, state.codes)) || entry.kind === 'custom') return '';
  const color = findCode(state.codes, entry.code)?.color;
  return /^#[0-9a-f]{6}$/i.test(color || '') ? ` data-colored style="--code:${color}"` : '';
}

export function entryTimes(entry) {
  const tm = resolveTimes(entry, state.codes);
  return tm ? `${tm.start}–${tm.end}` : '';
}

export async function saveSchedule(sch) {
  sch.updatedAt = new Date().toISOString();
  await store.putSchedule(sch);
  state.schedules.set(sch.id, store.stripTransient(sch));
}

/* ---------- calendar tab ---------- */

function renderCalendar(v) {
  const { year, month } = state.cal;
  const sch = state.schedules.get(D.monthKey(year, month));
  const now = D.nowInBangkok();
  const wdNames = weekdayNames();
  const ws = Number(state.settings.weekStart) || 0;
  const firstDow = D.weekday(year, month, 1);
  const lead = (firstDow - ws + 7) % 7;
  const n = D.daysInMonth(year, month);

  let cells = '';
  for (let i = 0; i < 7; i++) cells += `<div class="cal-dow">${wdNames[(i + ws) % 7]}</div>`;
  for (let i = 0; i < lead; i++) cells += '<div class="cal-day blank" aria-hidden="true"></div>';
  for (let d = 1; d <= n; d++) {
    const iso = D.isoDate(year, month, d);
    const entry = sch?.days[iso] || { kind: 'empty' };
    const hasOT = entry.ot && (entry.ot.code || entry.ot.start);
    let st = dayStatus(entry, state.codes);
    let label = entryLabel(entry);
    let color = codeColorAttr(entry);
    let time = entryTimes(entry);
    let ot = hasOT ? '<span class="badge" title="OT">+OT</span>' : '';
    // A day off (or blank) with an OT shift is shown as that OT shift.
    if (hasOT && ['rest', 'empty'].includes(st)) {
      const otEntry = { kind: entry.ot.code ? 'shift' : 'custom', ...entry.ot };
      st = dayStatus(otEntry, state.codes);
      label = entryLabel(otEntry);
      color = codeColorAttr(otEntry);
      time = entryTimes(otEntry);
      ot = '<span class="badge" title="OT">OT</span>';
    }
    const note = entry.note ? `<span class="time note">${esc(entry.note)}</span>` : '';
    const aria = `${shortDate(iso)}: ${t('status.' + st)} ${label !== '–' ? label : ''} ${time} ${entry.note || ''}`;
    cells += `<button class="cal-day st-${st}${iso === now.iso ? ' today' : ''}"${color} data-day="${iso}" aria-label="${esc(aria)}">
      <span class="num">${d}</span><span class="code">${esc(label)}</span><span class="time">${esc(time)}</span>${note}${ot}</button>`;
  }

  const stats = computeStats(sch, state.codes);
  const all = [...state.schedules.values()].filter((s) => s.validated);
  const nx = nextShift(all, state.codes, now);
  let nextHtml = `<div class="muted">${t('cal.noNext')}</div>`;
  if (nx) {
    const when = nx.iso === now.iso ? t('cal.today') : nx.iso === D.addDays(now.iso, 1) ? t('cal.tomorrow') : shortDate(nx.iso);
    const st = dayStatus(nx.entry, state.codes);
    nextHtml = `<div class="next"><div class="big"${codeColorAttr(nx.entry) || ` style="color:var(--c-${st})"`}>${esc(nx.entry.code || '⌚')}${nx.entry.isOT ? ' <span class="pill" style="background:var(--tint-long)">OT</span>' : ''}</div>
      <div><div style="font-weight:600">${esc(when)}</div><div class="muted">${nx.times.start} – ${nx.times.end}</div></div></div>`;
  }

  v.innerHTML = `
    <div class="header">
      <div><h1>${esc(monthLabel(year, month))}</h1><div class="sub">${esc(state.profile.name || '')}${state.profile.department ? ' · ' + esc(state.profile.department) : ''}</div></div>
      <div class="month-nav">
        <button class="icon-btn" data-nav="-1" aria-label="previous month"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <button class="icon-btn" data-nav="1" aria-label="next month"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
      </div>
    </div>
    ${sch && !sch.validated ? `<div class="banner warn"><div class="grow">${t('cal.notValidated')}<br><button class="link" data-act="review">${t('cal.validateNow')}</button></div></div>` : ''}
    <div class="card"><div class="section-title" style="margin:0 0 8px">${t('cal.next')}</div>${nextHtml}</div>
    ${sch ? '' : `<div class="card empty-state"><svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>
      <p>${t('cal.noSchedule')}</p><div class="btn-row"><button class="btn" data-act="scan">${t('cal.scanCta')}</button><button class="btn secondary" data-act="manual">${t('cal.manualCta')}</button></div></div>`}
    <div class="card">${sch ? langSwitchHtml() : ''}<div class="cal-grid">${cells}</div>${legendHtml(sch)}</div>
    <div class="stats">
      ${statTile(stats.worked, t('stat.worked'))}
      ${statTile(stats.rest, t('stat.rest'))}
      ${statTile(stats.empty, t('stat.empty'))}
      ${statTile(formatHours(stats.spanMin, lang()), t('stat.span'))}
      ${statTile(formatHours(stats.workedMin, lang()), t('stat.workedHours'))}
      ${statTile(stats.long, t('stat.long'))}
      ${statTile(stats.uncertain, t('stat.uncertain'))}
      ${statTile(stats.otDays ? `${stats.otDays} · ${formatHours(stats.otSpanMin, lang())}` : '0', t('stat.ot'))}
    </div>
    <div style="margin-top:16px"><button class="btn" data-act="export" ${sch?.validated ? '' : 'disabled'}>
      <svg viewBox="0 0 24 24"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>${t('cal.export')}</button></div>`;

  bindLangSwitch(v);
  v.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => {
    let { year: y, month: m } = state.cal;
    m += Number(b.dataset.nav);
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    state.cal = { year: y, month: m };
    render();
  }));
  v.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => {
    const key = D.monthKey(year, month);
    let target = state.schedules.get(key);
    if (!target) {
      target = emptySchedule(year, month, 'manual');
    }
    openDaySheet(target, b.dataset.day, async (updated) => {
      await saveSchedule(updated);
      render();
    });
  }));
  v.querySelector('[data-act="export"]')?.addEventListener('click', () => exportSchedule(sch));
  v.querySelector('[data-act="scan"]')?.addEventListener('click', () => go('scan'));
  v.querySelector('[data-act="manual"]')?.addEventListener('click', () => startManual(year, month));
  v.querySelector('[data-act="review"]')?.addEventListener('click', () => editInReview(sch));
}

function statTile(value, label) {
  return `<div class="stat"><div class="v">${esc(value)}</div><div class="k">${esc(label)}</div></div>`;
}

function legendHtml(sch) {
  let items = [['work', ''], ['long', ''], ['other', ''], ['rest', '✓'], ['error', '?'], ['empty', '–']];
  let codesHtml = '';
  if (sch) {
    // With a schedule, explain the colours by the codes really used this month.
    const entries = Object.values(sch.days).flatMap((e) => [e, e.ot?.code ? { kind: 'shift', code: e.ot.code } : null]).filter(Boolean);
    const used = state.codes.filter((c) => c.type !== 'rest' && entries.some((e) => e.kind === 'shift' && e.code && normalizeCode(e.code) === normalizeCode(c.code)));
    codesHtml = used.map((c) => `<span><i${codeColorAttr({ kind: 'shift', code: c.code })}></i>${esc(c.code)} ${esc(c.start)}–${esc(c.end)}</span>`).join('');
    const custom = entries.some((e) => e.kind === 'custom');
    items = items.filter(([k]) => !['work', 'long'].includes(k) && (k !== 'other' || custom));
  }
  return `<div class="legend">${codesHtml}${items.map(([k, mark]) => `<span><i class="st-${k}" style="color:var(--c-${k})">${mark}</i>${t('status.' + k)}</span>`).join('')}</div>`;
}

/* ---------- day editor sheet ---------- */

export function openSheet(html, onMount) {
  const root = document.getElementById('sheet-root');
  root.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grabber"></div>${html}</div>`;
  const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  root.querySelector('.sheet-backdrop').addEventListener('click', close);
  const sheet = root.querySelector('.sheet');
  onMount?.(sheet, close);
  sheet.querySelector('button, input, select')?.focus({ preventScroll: true });
  return close;
}

/**
 * Edit one day of `schedule` (mutates a copy). `onSave(updatedSchedule)` is called on save.
 */
export function openDaySheet(schedule, iso, onSave) {
  const entry = { kind: 'empty', code: null, ot: null, ...(schedule.days[iso] || {}) };
  let kind = entry.kind === 'unknown' ? 'empty' : entry.kind;
  let code = entry.code;
  const workCodes = state.codes.filter((c) => c.type !== 'rest');
  const restCodes = state.codes.filter((c) => c.type === 'rest');
  const chip = (k, c, label, sub) => `<button class="chip" data-kind="${k}" data-code="${esc(c || '')}" aria-pressed="false">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
  const otOptions = `<option value="">${t('day.otNone')}</option>` + workCodes.map((c) => `<option value="${esc(c.code)}" ${entry.ot?.code && normalizeCode(entry.ot.code) === normalizeCode(c.code) ? 'selected' : ''}>${esc(c.code)} · ${c.start}–${c.end}</option>`).join('');
  const read = entry.thumb ? `<div class="row"><span class="label">${t('day.read')}</span><img src="${entry.thumb}" alt="" style="height:36px;border-radius:6px">${entry.score !== undefined ? `<span class="muted">${Math.round(entry.score)}%</span>` : ''}</div>` : '';
  const otRead = entry.ot?.thumb ? `<img src="${entry.ot.thumb}" alt="" style="height:30px;border-radius:6px">` : '';

  openSheet(`
    <h2>${esc(shortDate(iso))}</h2>
    ${read ? `<div class="list">${read}</div>` : ''}
    <div class="section-title">${t('day.shift')}</div>
    <div class="chips">
      ${workCodes.map((c) => chip('shift', c.code, c.code, `${c.start}–${c.end}`)).join('')}
      ${restCodes.map((c) => chip('shift', c.code, c.code, t('day.rest'))).join('')}
      ${chip('rest', '', t('day.rest'), '✓')}
      ${chip('empty', '', t('day.empty'), '–')}
      ${chip('custom', '', t('day.custom'), '⌚')}
    </div>
    <div class="list custom-fields" style="margin-top:12px">
      <div class="row"><label for="cs">${t('day.start')}</label><input id="cs" type="time" value="${esc(entry.start || '08:00')}"></div>
      <div class="row"><label for="ce">${t('day.end')}</label><input id="ce" type="time" value="${esc(entry.end || '16:30')}"></div>
      <div class="row"><label for="cb">${t('day.break')}</label><input id="cb" type="number" min="0" step="5" inputmode="numeric" value="${esc(entry.breakMin ?? 0)}"></div>
    </div>
    <div class="section-title">${t('day.ot')}</div>
    <div class="list"><div class="row"><label for="ot">${t('day.ot')}</label>${otRead}<select id="ot">${otOptions}</select></div>
      <div class="row"><label for="note">${t('day.note')}</label><input id="note" type="text" maxlength="60" autocapitalize="off" value="${esc(entry.note || '')}" placeholder="supply, ot3.5"></div></div>
    <div class="hint">${t('day.noteHint')}</div>
    <div class="stack" style="margin-top:16px">
      <button class="btn" data-act="save">${t('day.save')}</button>
      ${schedule.validated ? `<button class="btn secondary" data-act="exportday">${t('day.exportDay')}</button>` : ''}
      <button class="btn plain" data-act="cancel">${t('day.cancel')}</button>
    </div>`, (sheet, close) => {
    const refresh = () => {
      sheet.querySelectorAll('.chip').forEach((b) => {
        const on = b.dataset.kind === kind && (kind !== 'shift' || normalizeCode(b.dataset.code) === normalizeCode(code));
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      sheet.querySelector('.custom-fields').classList.toggle('hidden', kind !== 'custom');
    };
    refresh();
    sheet.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
      kind = b.dataset.kind; code = b.dataset.code || null; refresh();
    }));
    const build = () => {
      const otCode = sheet.querySelector('#ot').value;
      const e = { kind, code: kind === 'shift' ? code : null, ot: otCode ? { code: otCode } : null };
      if (kind === 'custom') {
        e.start = sheet.querySelector('#cs').value; e.end = sheet.querySelector('#ce').value;
        e.breakMin = Math.max(0, Number(sheet.querySelector('#cb').value) || 0);
      }
      const note = sheet.querySelector('#note').value.trim();
      if (note) e.note = note;
      if (entry.thumb) e.thumb = entry.thumb;
      e.confirmed = true;
      return e;
    };
    sheet.querySelector('[data-act="save"]').addEventListener('click', () => {
      const updated = { ...schedule, days: { ...schedule.days, [iso]: build() } };
      close();
      onSave(updated);
    });
    sheet.querySelector('[data-act="cancel"]').addEventListener('click', close);
    sheet.querySelector('[data-act="exportday"]')?.addEventListener('click', async () => {
      const ics = buildIcs([[iso, build()]], state.codes, icsOpts());
      if (!ics.count) { toast(t('export.none')); return; }
      const r = await shareOrDownload(ics.text, `shiftscan-${iso}.ics`);
      if (r !== 'cancelled') toast(t(r === 'shared' ? 'export.done' : 'export.downloaded', { n: ics.count }));
    });
  });
}

/* ---------- export ---------- */

function icsOpts() {
  return {
    titlePrefix: state.settings.eventTitle || 'OPD',
    department: state.profile.department,
    profileKey: profileKey(),
    labels: lang() === 'th' ? { duration: 'ระยะเวลา', break: 'พัก', note: 'หมายเหตุ', department: 'แผนก' } : undefined,
    customLabel: lang() === 'th' ? 'กำหนดเอง' : 'Custom',
  };
}

/** Short non-reversible key so UIDs are stable without exposing the employee ID. */
function profileKey() {
  const s = String(state.profile.matricule || 'me');
  let h = 2166136261;
  for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export async function exportSchedule(sch) {
  if (!sch || !sch.validated) { toast(t('export.none')); return; }
  const ics = scheduleToIcs(sch, state.codes, icsOpts());
  if (!ics.count) { toast(t('export.none')); return; }
  const r = await shareOrDownload(ics.text, `shiftscan-${sch.id}.ics`);
  if (r !== 'cancelled') toast(t(r === 'shared' ? 'export.done' : 'export.downloaded', { n: ics.count }));
}

/* ---------- drafts (review before saving) ---------- */

export function startManual(year, month) {
  const existing = state.schedules.get(D.monthKey(year, month));
  state.draft = existing ? JSON.parse(JSON.stringify(existing)) : emptySchedule(year, month, 'manual');
  state.draft.validated = false;
  resetScan('review');
  go('scan');
}

export function editInReview(sch) {
  if (!sch) return;
  state.draft = JSON.parse(JSON.stringify(sch));
  resetScan('review');
  go('scan');
}

/** Save the reviewed draft as validated, learning code shapes from it. */
export async function commitDraft(vectors) {
  const d = state.draft;
  d.validated = true;
  for (const e of Object.values(d.days)) { delete e.uncertain; delete e.score; delete e.raw; delete e.blankCell; if (e.ot) { delete e.ot.uncertain; delete e.ot.score; delete e.ot.raw; } }
  await saveSchedule(d);
  if (vectors?.length) {
    const learned = [...state.learned];
    for (const { code, vec } of vectors) learned.push({ code, vec: encodeVector(vec) });
    // Keep the 15 most recent shapes per code.
    const per = new Map();
    const kept = [];
    for (let i = learned.length - 1; i >= 0; i--) {
      const k = normalizeCode(learned[i].code);
      per.set(k, (per.get(k) || 0) + 1);
      if (per.get(k) <= 15) kept.unshift(learned[i]);
    }
    state.learned = kept;
    await store.kvSet('learned', kept);
  }
  state.cal = { year: d.year, month: d.month };
  state.draft = null;
  toast(t('scan.saved'));
  go('calendar');
}

/* ---------- history tab ---------- */

function renderHistory(v) {
  const list = [...state.schedules.values()].sort((a, b) => (a.id < b.id ? 1 : -1));
  v.innerHTML = `<div class="header"><h1>${t('hist.title')}</h1></div>
    ${list.length ? '' : `<div class="card empty-state"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg><p>${t('hist.empty')}</p></div>`}
    ${list.map((s) => {
      const st = computeStats(s, state.codes);
      return `<div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <div style="font-size:19px;font-weight:700">${esc(monthLabel(s.year, s.month))}</div>
          <span class="pill" style="background:${s.validated ? 'var(--tint-rest)' : 'var(--tint-long)'}">${s.validated ? '✓ ' + t('hist.validated') : t('hist.draft')}</span>
        </div>
        <div class="muted" style="margin:6px 0 12px;font-size:14px">${t('stat.worked')}: ${st.worked} · ${t('stat.rest')}: ${st.rest} · ${t('stat.empty')}: ${st.empty} · ${formatHours(st.spanMin, lang())}${st.otDays ? ` · OT ${st.otDays}` : ''}</div>
        <div class="btn-row">
          <button class="btn small secondary" data-open="${s.id}">${t('hist.open')}</button>
          <button class="btn small secondary" data-edit="${s.id}">${t('hist.edit')}</button>
          <button class="btn small secondary" data-export="${s.id}" ${s.validated ? '' : 'disabled'}>${t('hist.export')}</button>
          <button class="btn small danger" data-del="${s.id}">${t('hist.delete')}</button>
        </div></div>`;
    }).join('')}`;
  v.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => {
    const s = state.schedules.get(b.dataset.open); state.cal = { year: s.year, month: s.month }; go('calendar');
  }));
  v.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editInReview(state.schedules.get(b.dataset.edit))));
  v.querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', () => exportSchedule(state.schedules.get(b.dataset.export))));
  v.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(t('hist.confirmDelete'))) return;
    await store.deleteSchedule(b.dataset.del);
    state.schedules.delete(b.dataset.del);
    render();
  }));
}

/* ---------- settings tab ---------- */

function renderSettings(v) {
  const p = state.profile, s = state.settings;
  const seg = (name, value, options) => `<div class="seg" role="group">${options.map(([val, label]) => `<button data-seg="${name}" data-val="${val}" aria-pressed="${value === val}">${esc(label)}</button>`).join('')}</div>`;
  v.innerHTML = `<div class="header"><h1>${t('set.title')}</h1></div>
    <div class="section-title">${t('set.profile')}</div>
    <div class="list">
      <div class="row"><label for="p-name">${t('set.name')}</label><input id="p-name" type="text" autocomplete="off" value="${esc(p.name)}" placeholder="—"></div>
      <div class="row"><label for="p-mat">${t('set.matricule')}</label><input id="p-mat" type="text" inputmode="numeric" autocomplete="off" value="${esc(p.matricule)}" placeholder="000000"></div>
      <div class="row"><label for="p-dep">${t('set.department')}</label><input id="p-dep" type="text" autocomplete="off" value="${esc(p.department)}" placeholder="OPD"></div>
    </div>

    <div class="section-title">${t('set.codes')}</div>
    <div class="list" id="codes">${state.codes.map((c, i) => codeRow(c, i)).join('')}</div>
    <button class="btn secondary" id="add-code" style="margin-top:8px">+ ${t('set.addCode')}</button>

    <div class="section-title">${t('set.display')}</div>
    <div class="list">
      <div class="row"><span class="label">${t('set.language')}</span>${seg('lang', s.lang, [['th', 'ไทย'], ['en', 'English']])}</div>
      <div class="row"><span class="label">${t('set.theme')}</span>${seg('theme', s.theme, [['auto', t('set.theme.auto')], ['light', t('set.theme.light')], ['dark', t('set.theme.dark')]])}</div>
      <div class="row"><label for="s-title">${t('set.eventTitle')}</label><input id="s-title" type="text" value="${esc(s.eventTitle)}" placeholder="OPD"></div>
    </div>
    <div class="hint">${esc(t('set.eventTitleHint', { prefix: s.eventTitle || 'OPD' }))}</div>

    <div class="section-title">${t('set.install')}</div>
    <div class="card"><div>${t('set.installSteps')}</div></div>
    <div class="section-title">${t('set.importIcs')}</div>
    <div class="card"><div>${t('set.importIcsSteps')}</div></div>

    <div class="section-title">${t('set.data')}</div>
    <div class="list">
      <div class="row"><button class="link" id="backup">${t('set.backup')}</button></div>
      <div class="row"><button class="link" id="restore">${t('set.restore')}</button><input type="file" id="restore-file" accept="application/json,.json" class="hidden"></div>
      <div class="row"><span class="grow muted">${t('set.learned', { n: state.learned.length })}</span><button class="link" id="reset-learned">${t('set.resetLearned')}</button></div>
      <div class="row"><button class="link danger" id="clear">${t('set.clear')}</button></div>
    </div>
    <div class="section-title">${t('set.privacy')}</div>
    <div class="card"><div>${t('set.privacyText')}</div></div>
    <div class="hint" style="text-align:center;margin:20px 0">ShiftScan · ${t('set.version')} ${VERSION}</div>`;

  const saveProfile = async () => {
    state.profile = {
      name: v.querySelector('#p-name').value.trim(),
      matricule: v.querySelector('#p-mat').value.replace(/\s+/g, ''),
      department: v.querySelector('#p-dep').value.trim(),
    };
    state.hasProfile = true;
    await store.kvSet('profile', state.profile);
  };
  ['#p-name', '#p-mat', '#p-dep'].forEach((id) => v.querySelector(id).addEventListener('change', async () => { await saveProfile(); toast(t('set.saved')); }));
  v.querySelector('#s-title').addEventListener('change', async (e) => { state.settings.eventTitle = e.target.value.trim() || 'OPD'; await store.kvSet('settings', state.settings); toast(t('set.saved')); render(); });
  v.querySelectorAll('[data-seg]').forEach((b) => b.addEventListener('click', async () => {
    state.settings[b.dataset.seg] = b.dataset.val;
    await store.kvSet('settings', state.settings);
    if (b.dataset.seg === 'lang') { await loadLocale(b.dataset.val); applyI18n(); }
    applyTheme();
    render();
  }));

  bindCodeEditor(v);

  v.querySelector('#backup').addEventListener('click', async () => {
    const data = await store.exportBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const file = new File([blob], `shiftscan-backup-${D.nowInBangkok().iso}.json`, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  v.querySelector('#restore').addEventListener('click', () => v.querySelector('#restore-file').click());
  v.querySelector('#restore-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!store.validateBackup(data)) throw new Error('invalid');
      if (!confirm(t('set.restoreConfirm'))) return;
      await store.importBackup(data);
      await reloadAll();
      toast(t('set.restored'));
    } catch { toast(t('set.restoreError')); }
  });
  v.querySelector('#reset-learned').addEventListener('click', async () => { state.learned = []; await store.kvSet('learned', []); render(); });
  v.querySelector('#clear').addEventListener('click', async () => {
    if (!confirm(t('set.clearConfirm'))) return;
    await store.clearAll();
    await reloadAll();
    toast(t('set.cleared'));
  });
}

async function reloadAll() {
  const s = await store.loadState();
  Object.assign(state, s);
  state.schedules = new Map((await store.listSchedules()).map((x) => [x.id, x]));
  await loadLocale(state.settings.lang);
  applyI18n(); applyTheme(); render();
}

function codeRow(c, i) {
  const color = c.color || TYPE_COLORS[c.type] || '#0A84FF';
  return `<div class="code-row" data-i="${i}">
    <div class="code-swatch" style="background:${esc(color)}22;color:${esc(color)}">${esc(c.code || '?')}</div>
    <div class="fields">
      <label>${t('set.code')}<input data-f="code" type="text" value="${esc(c.code)}" maxlength="6" autocapitalize="off"></label>
      <label>${t('set.type')}<select data-f="type">${SHIFT_TYPES.map((ty) => `<option value="${ty}" ${c.type === ty ? 'selected' : ''}>${t('set.type.' + ty)}</option>`).join('')}</select></label>
      <label>${t('day.start')}<input data-f="start" type="time" value="${esc(c.start || '')}" ${c.type === 'rest' ? 'disabled' : ''}></label>
      <label>${t('day.end')}<input data-f="end" type="time" value="${esc(c.end || '')}" ${c.type === 'rest' ? 'disabled' : ''}></label>
      <label>${t('day.break')}<input data-f="breakMin" type="number" min="0" step="5" inputmode="numeric" value="${esc(c.breakMin ?? 0)}" ${c.type === 'rest' ? 'disabled' : ''}></label>
      <label>${t('set.color')}<input data-f="color" type="color" value="${esc(color)}"></label>
      <button class="link danger" data-del-code="${i}" style="align-self:end">${t('set.deleteCode')}</button>
    </div></div>`;
}

function bindCodeEditor(v) {
  const persist = async () => { await store.kvSet('codes', state.codes); };
  v.querySelectorAll('.code-row').forEach((row) => {
    const i = Number(row.dataset.i);
    row.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('change', async () => {
      const f = inp.dataset.f;
      const next = { ...state.codes[i], [f]: f === 'breakMin' ? Math.max(0, Number(inp.value) || 0) : f === 'code' ? normalizeCode(inp.value) : inp.value };
      if (f === 'type' && inp.value === 'rest') { next.start = ''; next.end = ''; }
      if (f === 'type' && inp.value !== 'rest' && !next.start) { next.start = '08:00'; next.end = '16:30'; }
      const errs = validateCodeDef(next, state.codes.map((c, j) => (j === i ? next : c)));
      if (errs.length) { toast('⚠︎ ' + errs.join(', ')); render(); return; }
      state.codes[i] = next;
      await persist();
      toast(t('set.saved'));
      render();
    }));
  });
  v.querySelectorAll('[data-del-code]').forEach((b) => b.addEventListener('click', async () => {
    const i = Number(b.dataset.delCode);
    if (!confirm(`${t('set.deleteCode')} “${state.codes[i].code}”?`)) return;
    state.codes.splice(i, 1);
    await persist();
    render();
  }));
  v.querySelector('#add-code').addEventListener('click', async () => {
    let n = 1;
    while (findCode(state.codes, `x${n}`)) n++;
    state.codes.push({ code: `x${n}`, start: '08:00', end: '16:00', breakMin: 0, type: 'normal', color: TYPE_COLORS.normal });
    await persist();
    render();
  });
}

/* ---------- onboarding ---------- */

function showOnboarding() {
  openSheet(`<div style="text-align:center;padding:8px 0 4px"><img src="assets/icons/icon.svg" alt="" width="72" height="72" style="border-radius:18px"></div>
    <h2 style="text-align:center">${t('onb.title')}</h2>
    <p class="muted" style="text-align:center">${t('onb.text')}</p>
    <div class="list">
      <div class="row"><span class="label">${t('set.language')}</span><div class="seg"><button data-l="th" aria-pressed="${lang() === 'th'}">ไทย</button><button data-l="en" aria-pressed="${lang() === 'en'}">English</button></div></div>
      <div class="row"><label for="o-mat">${t('set.matricule')}</label><input id="o-mat" type="text" inputmode="numeric" autocomplete="off" placeholder="000000"></div>
      <div class="row"><label for="o-name">${t('set.name')}</label><input id="o-name" type="text" autocomplete="off" placeholder="—"></div>
    </div>
    <p class="hint">${t('set.privacyText')}</p>
    <div class="stack" style="margin-top:14px"><button class="btn" id="o-go">${t('onb.start')}</button></div>`, (sheet, close) => {
    sheet.querySelectorAll('[data-l]').forEach((b) => b.addEventListener('click', async () => {
      state.settings.lang = b.dataset.l;
      await store.kvSet('settings', state.settings);
      await loadLocale(b.dataset.l);
      applyI18n(); close(); render(); showOnboarding();
    }));
    sheet.querySelector('#o-go').addEventListener('click', async () => {
      state.profile = { ...state.profile, matricule: sheet.querySelector('#o-mat').value.replace(/\s+/g, ''), name: sheet.querySelector('#o-name').value.trim() };
      state.hasProfile = true;
      await store.kvSet('profile', state.profile);
      await store.kvSet('settings', state.settings);
      close(); render();
    });
  });
}

boot().catch((e) => {
  console.error(e);
  $view().innerHTML = `<div class="banner error">ShiftScan: ${esc(e.message || e)}</div>`;
});
