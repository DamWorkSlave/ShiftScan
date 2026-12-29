// Scan tab: import → corner adjustment → analysis → review/validation.
import { state, render, go, esc, toast, openDaySheet, commitDraft, monthLabel, shortDate, entryLabel, entryTimes, codeColorAttr, langSwitchHtml, bindLangSwitch } from './app.js';
import { t, lang } from './i18n.js';
import * as D from './dates.js';
import * as IP from './image-processing.js';
import { analyzeImage, analyzeTextItems, cellsToDays, UNCERTAIN_SCORE } from './schedule-parser.js';
import { openPdf, pageTextItems, renderPage, hasUsableText } from './pdf-parser.js';
import { emptySchedule, dayStatus } from './schedule.js';
import { decodeVector } from './glyph-classifier.js';
import { normalizeCode } from './codes.js';

const scan = {
  step: 'idle', // idle | adjust | running | tap | review
  src: null, quad: null, rotation: 0,
  year: null, month: null, autoMonth: true,
  progress: 0, progressText: '',
  result: null, error: null,
  vectors: new Map(), // `${iso}|${slot}` -> shape vector (in memory only)
  showGrid: false,
};

export function resetScan(step = 'idle') {
  scan.step = step;
  scan.src = null; scan.quad = null; scan.rotation = 0;
  scan.result = null; scan.error = null; scan.progress = 0;
  if (step !== 'review') scan.vectors = new Map();
  scan.showGrid = false;
  scan.rowConfirmed = false;
}

function defaultMonth() {
  const now = D.nowInBangkok();
  // Rosters usually arrive before the month starts: after the 15th, suggest next month.
  if (now.day > 15) return now.month === 12 ? { year: now.year + 1, month: 1 } : { year: now.year, month: now.month + 1 };
  return { year: now.year, month: now.month };
}

export function renderScan(v) {
  if (!scan.year) Object.assign(scan, defaultMonth());
  if (scan.step === 'review' && state.draft) return renderReview(v);
  if (scan.step === 'adjust' && scan.src) return renderAdjust(v);
  if (scan.step === 'running') return renderRunning(v);
  if (scan.step === 'tap' && scan.result?.warped) return renderTap(v);
  scan.step = 'idle';
  renderIdle(v);
}

/* ---------- idle ---------- */

function monthOptions() {
  const names = lang() === 'th' ? D.THAI_MONTHS : D.EN_MONTHS;
  return names.map((n, i) => `<option value="${i + 1}" ${scan.month === i + 1 ? 'selected' : ''}>${n}</option>`).join('');
}
function yearOptions() {
  const now = D.nowInBangkok().year;
  let o = '';
  for (let y = now - 1; y <= now + 1; y++) o += `<option value="${y}" ${scan.year === y ? 'selected' : ''}>${D.displayYear(y, lang())}</option>`;
  return o;
}

function renderIdle(v) {
  const noId = !state.profile.matricule;
  v.innerHTML = `<div class="header"><h1>${t('scan.title')}</h1></div>
    ${noId ? `<div class="banner warn"><div>${t('scan.needProfile')}<br><button class="link" id="go-set">${t('scan.goSettings')}</button></div></div>` : ''}
    ${scan.error ? `<div class="banner error">${esc(scan.error)}</div>` : ''}
    <div class="stack">
      <button class="btn" data-pick="camera"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>${t('scan.camera')}</button>
      <button class="btn secondary" data-pick="image"><svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-5 4 4 3-3 4 4"/></svg>${t('scan.image')}</button>
      <button class="btn secondary" data-pick="pdf"><svg viewBox="0 0 24 24"><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5zM14 3.5V8h4"/></svg>${t('scan.pdf')}</button>
    </div>
    <input type="file" id="f-camera" accept="image/*" capture="environment" class="hidden">
    <input type="file" id="f-image" accept="image/*" class="hidden">
    <input type="file" id="f-pdf" accept="application/pdf,.pdf" class="hidden">
    <div class="section-title">${t('scan.month')}</div>
    <div class="list">
      <div class="row"><label for="s-auto">${t('scan.autoMonth')}</label><input id="s-auto" type="checkbox" ${scan.autoMonth ? 'checked' : ''} style="width:22px;height:22px"></div>
      <div class="row"><label for="s-month">${t('scan.month')}</label><select id="s-month">${monthOptions()}</select></div>
      <div class="row"><label for="s-year">${t('scan.year')}</label><select id="s-year">${yearOptions()}</select></div>
    </div>
    <p class="hint">🔒 ${t('scan.privacy')}</p>
    <div style="margin-top:18px"><button class="btn plain" id="manual">${t('scan.manual')}</button></div>`;

  v.querySelector('#go-set')?.addEventListener('click', () => go('settings'));
  v.querySelector('#s-auto').addEventListener('change', (e) => { scan.autoMonth = e.target.checked; });
  v.querySelector('#s-month').addEventListener('change', (e) => { scan.month = Number(e.target.value); });
  v.querySelector('#s-year').addEventListener('change', (e) => { scan.year = Number(e.target.value); });
  v.querySelector('#manual').addEventListener('click', () => {
    const existing = state.schedules.get(D.monthKey(scan.year, scan.month));
    state.draft = existing ? JSON.parse(JSON.stringify(existing)) : emptySchedule(scan.year, scan.month, 'manual');
    state.draft.validated = false;
    scan.step = 'review';
    render();
  });
  for (const kind of ['camera', 'image', 'pdf']) {
    v.querySelector(`[data-pick="${kind}"]`).addEventListener('click', () => {
      if (noId) { toast(t('scan.needProfile')); return; }
      v.querySelector(`#f-${kind}`).click();
    });
    v.querySelector(`#f-${kind}`).addEventListener('change', (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) handleFile(f, kind === 'pdf' || f.type === 'application/pdf');
    });
  }
}

async function handleFile(file, isPdf) {
  scan.error = null;
  try {
    if (isPdf) {
      setRunning(t('scan.step.pdf'), 0.05);
      const pdf = await openPdf(file);
      const page = await pdf.getPage(1);
      const { items } = await pageTextItems(page);
      if (hasUsableText(items)) {
        const r = analyzeTextItems(items, baseOpts());
        return onResult(r);
      }
      scan.src = await renderPage(page);
    } else {
      scan.src = await IP.loadToCanvas(file);
    }
    scan.rotation = 0;
    scan.quad = IP.detectTableQuad(scan.src);
    scan.step = 'adjust';
    render();
  } catch (e) {
    console.error(e);
    scan.step = 'idle';
    scan.error = t('scan.err.file');
    render();
  }
}

function baseOpts() {
  return {
    year: scan.year, month: scan.month, autoMonth: scan.autoMonth,
    matricule: state.profile.matricule,
    codes: state.codes,
    learnedTemplates: state.learned.map((l) => ({ code: l.code, vec: decodeVector(l.vec), source: 'learned' })),
  };
}

/* ---------- corner adjustment ---------- */

function renderAdjust(v) {
  const src = scan.src;
  const { canvas: shown } = IP.scaledCanvas(src, 1400);
  const W = src.width, H = src.height;
  const r = Math.max(W, H) * 0.022;
  v.innerHTML = `<div class="header"><h1>${t('scan.title')}</h1></div>
    <p class="muted">${t('scan.corners')}</p>
    <div class="scan-stage" id="stage"></div>
    <div class="btn-row" style="margin:12px 0">
      <button class="btn small secondary" id="rot">↻ ${t('scan.rotate')}</button>
      <button class="btn small secondary" id="auto">${t('scan.resetCorners')}</button>
    </div>
    <div class="stack"><button class="btn" id="go">${t('scan.analyze')}</button><button class="btn plain" id="cancel">${t('scan.cancel')}</button></div>`;
  const stage = v.querySelector('#stage');
  stage.appendChild(shown);
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const poly = document.createElementNS(svgNS, 'polygon');
  poly.setAttribute('class', 'quad');
  svg.appendChild(poly);
  const handles = scan.quad.map((p, i) => {
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('r', r);
    c.setAttribute('class', 'handle');
    c.dataset.i = i;
    svg.appendChild(c);
    return c;
  });
  const draw = () => {
    poly.setAttribute('points', scan.quad.map((p) => `${p.x},${p.y}`).join(' '));
    handles.forEach((h, i) => { h.setAttribute('cx', scan.quad[i].x); h.setAttribute('cy', scan.quad[i].y); });
  };
  draw();
  stage.appendChild(svg);
  let drag = null;
  const toImg = (e) => {
    const rect = svg.getBoundingClientRect();
    return { x: Math.min(W, Math.max(0, ((e.clientX - rect.left) / rect.width) * W)), y: Math.min(H, Math.max(0, ((e.clientY - rect.top) / rect.height) * H)) };
  };
  svg.addEventListener('pointerdown', (e) => {
    const p = toImg(e);
    let best = -1, bd = Infinity;
    scan.quad.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } });
    if (bd < Math.max(W, H) * 0.12) { drag = best; svg.setPointerCapture(e.pointerId); e.preventDefault(); }
  });
  svg.addEventListener('pointermove', (e) => { if (drag === null) return; scan.quad[drag] = toImg(e); draw(); });
  svg.addEventListener('pointerup', () => { drag = null; });
  svg.addEventListener('pointercancel', () => { drag = null; });

  v.querySelector('#rot').addEventListener('click', () => {
    scan.src = IP.rotateCanvas(scan.src, 1);
    scan.quad = IP.detectTableQuad(scan.src);
    render();
  });
  v.querySelector('#auto').addEventListener('click', () => { scan.quad = IP.detectTableQuad(scan.src); draw(); });
  v.querySelector('#cancel').addEventListener('click', () => { resetScan(); render(); });
  v.querySelector('#go').addEventListener('click', () => runAnalysis());
}

/* ---------- running ---------- */

function setRunning(text, p) {
  scan.step = 'running';
  scan.progressText = text;
  scan.progress = p;
  if (state.tab !== 'scan') return;
  const bar = document.querySelector('#prog > div');
  const label = document.querySelector('#prog-text');
  if (bar && label) { bar.style.width = `${Math.round(p * 100)}%`; label.textContent = text; }
  else render();
}

function renderRunning(v) {
  v.innerHTML = `<div class="header"><h1>${t('scan.title')}</h1></div>
    <div class="card"><div id="prog-text" style="font-weight:600">${esc(scan.progressText)}</div>
    <div class="progress" id="prog"><div style="width:${Math.round(scan.progress * 100)}%"></div></div>
    <p class="hint" style="margin:6px 0 0">🔒 ${t('scan.privacy')}</p></div>`;
}

const STEP_P = { month: 0.08, warp: 0.15, grid: 0.2, header: 0.25, id: 0.32, labels: 0.4 };

async function runAnalysis(rowHint = null) {
  setRunning(t('scan.step.ocrload'), 0.03);
  try {
    const r = await analyzeImage(scan.src, {
      ...baseOpts(),
      quad: scan.quad,
      rowHint,
      autoMonth: rowHint ? false : scan.autoMonth,
      year: rowHint && scan.result ? scan.result.year : scan.year,
      month: rowHint && scan.result ? scan.result.month : scan.month,
      onProgress: (step, value) => {
        if (step === 'cells') setRunning(t('scan.step.cells'), 0.4 + 0.6 * value);
        else setRunning(t('scan.step.' + step), STEP_P[step] ?? 0.1);
      },
    });
    if (rowHint) r.rowSource = 'manual';
    onResult(r);
  } catch (e) {
    console.error(e);
    scan.step = 'adjust';
    scan.error = String(e.message || e);
    toast(scan.error);
    render();
  }
}

function onResult(r) {
  scan.result = r;
  if (r.year && r.month) { scan.year = r.year; scan.month = r.month; }
  if (r.error === 'employee' && r.warped) { scan.step = 'tap'; render(); return; }
  if (r.error) {
    scan.error = t(r.error === 'grid' ? 'scan.err.grid' : r.error === 'columns' ? 'scan.err.columns' : 'scan.err.employee');
    scan.step = scan.src ? 'adjust' : 'idle';
    toast(scan.error);
    render();
    return;
  }
  const draft = emptySchedule(r.year, r.month, r.kind === 'text' ? 'pdf' : 'scan');
  Object.assign(draft.days, cellsToDays(r.cells, state.codes, r.year, r.month));
  scan.vectors = new Map();
  for (const c of r.cells) if (c.vec) scan.vectors.set(`${D.isoDate(r.year, r.month, c.day)}|${c.boxed ? 'ot' : c.slot}`, c.vec);
  state.draft = draft;
  scan.step = 'review';
  render();
}

/* ---------- manual row selection ---------- */

function overlayCanvas(r, highlightRows = true) {
  const g = r.grid;
  const c = document.createElement('canvas');
  c.width = r.warped.width; c.height = r.warped.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(r.warped, 0, 0);
  if (!g?.ok) return c;
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(10,132,255,.55)';
  for (const [a, b] of g.days) { ctx.beginPath(); ctx.moveTo(a, 0); ctx.lineTo(a, g.h); ctx.stroke(); }
  if (highlightRows && r.rows) {
    for (const { row, slot } of r.rows) {
      ctx.fillStyle = slot === 'ot' ? 'rgba(255,149,0,.28)' : 'rgba(52,199,89,.32)';
      g.days.forEach(([a, b], i) => {
        const ys = g.dayRows[i];
        if (ys[row + 1] !== undefined) ctx.fillRect(a, ys[row], b - a, ys[row + 1] - ys[row]);
      });
      if (g.labelCol && g.labelRows) {
        const [a] = g.before[0] || g.labelCol;
        ctx.fillRect(a, g.labelRows[row], g.labelCol[1] - a, g.labelRows[row + 1] - g.labelRows[row]);
      }
    }
  }
  return c;
}

function renderTap(v) {
  const r = scan.result;
  const c = overlayCanvas(r, false);
  c.className = 'grid-preview tap-target';
  v.innerHTML = `<div class="header"><h1>${t('scan.title')}</h1></div>
    <div class="banner warn">${t('scan.err.employee')}</div>
    <p class="muted">${t('scan.tapRow')}</p>
    <div id="tapwrap"></div>
    <div class="stack" style="margin-top:14px"><button class="btn plain" id="back">${t('scan.cancel')}</button></div>`;
  v.querySelector('#tapwrap').appendChild(c);
  c.addEventListener('click', (e) => {
    const rect = c.getBoundingClientRect();
    const y = ((e.clientY - rect.top) / rect.height) * c.height;
    runAnalysis({ y });
  });
  v.querySelector('#back').addEventListener('click', () => { scan.step = 'adjust'; render(); });
}

/* ---------- review ---------- */

function entryUncertain(e) {
  return (e.kind === 'unknown' || e.uncertain || e.ot?.uncertain) && !e.confirmed;
}

function renderReview(v) {
  const d = state.draft;
  const r = scan.result;
  const days = Object.keys(d.days).sort();
  const uncertain = days.filter((iso) => entryUncertain(d.days[iso]));
  const order = [...uncertain, ...days.filter((iso) => !uncertain.includes(iso))];
  const blanks = days.filter((iso) => d.days[iso].kind === 'empty');
  const needsConfirm = r?.needsRowConfirm && !scan.rowConfirmed;
  const fromScan = d.source !== 'manual' && r && !r.error;

  const rowsHtml = order.map((iso) => {
    const e = d.days[iso];
    const unc = entryUncertain(e);
    const st = dayStatus({ ...e, confirmed: !unc }, state.codes);
    const conf = e.score !== undefined && e.kind !== 'empty' ? `${Math.round(e.score)}%` : '';
    const otOnly = !unc && ['rest', 'empty'].includes(st) && e.ot && (e.ot.code || e.ot.start);
    const times = entryTimes(otOnly ? { kind: e.ot.code ? 'shift' : 'custom', ...e.ot } : e);
    const otTxt = e.ot && (e.ot.code || e.ot.start) ? `${esc(e.ot.code || '⌚')}${e.ot.uncertain && !e.confirmed ? '?' : ''}` : '';
    const stateTxt = otOnly ? '<span class="state-icon" style="color:var(--c-long)">OT</span>' : unc ? `<span class="state-icon" style="color:var(--c-error)">? ${t('status.error')}</span>` : `<span class="state-icon" style="color:var(--c-${st})">${t('status.' + st)}</span>`;
    return `<tr class="${unc ? 'uncertain' : ''}">
      <td style="white-space:nowrap">${esc(shortDate(iso))}</td>
      <td>${e.thumb ? `<img src="${e.thumb}" alt="">` : ''}</td>
      <td><button class="cellbtn"${unc ? '' : codeColorAttr(otOnly ? { kind: 'shift', ...e.ot } : e)} data-edit="${iso}" aria-label="${esc(shortDate(iso))}">${esc(otOnly ? e.ot.code || '⌚' : entryLabel({ ...e, confirmed: !unc }))}</button></td>
      <td class="muted" style="font-size:13px">${esc(times)}</td>
      <td>${otTxt}${e.note ? `<div class="muted" style="font-size:12px">${esc(e.note)}</div>` : ''}</td>
      <td style="font-size:13px">${stateTxt}${conf ? `<div class="muted">${conf}</div>` : ''}</td>
    </tr>`;
  }).join('');

  v.innerHTML = `<div class="header"><div><h1>${t('scan.review')}</h1><div class="sub">${esc(monthLabel(d.year, d.month))}${r?.detected?.month ? ' · ' + esc(t('scan.detected', { month: monthLabel(r.detected.year || d.year, r.detected.month) })) : ''}</div></div>${langSwitchHtml()}</div>
    ${fromScan ? `<div class="banner ${needsConfirm ? 'warn' : 'ok'}"><div class="grow">${needsConfirm
      ? (lang() === 'th' ? `อ่านรหัสได้ใกล้เคียง (${esc(r.fuzzyRead)}) ไม่ตรงกับ ${esc(state.profile.matricule)} ทุกตัว กรุณาตรวจว่าแถวที่ไฮไลต์เป็นของคุณ` : `The ID read (${esc(r.fuzzyRead)}) is close to, but not exactly, ${esc(state.profile.matricule)}. Check that the highlighted row is yours.`)
      : (r.rowSource === 'manual' ? t('scan.foundManual') : t('scan.found'))}
      ${needsConfirm ? `<div class="btn-row" style="margin-top:8px"><button class="btn small" id="row-ok">${t('scan.confirm')}</button><button class="btn small secondary" id="row-tap">${t('scan.tapRow').split('(')[0]}</button></div>` : ''}</div></div>` : ''}
    ${r?.warnings?.includes('labels') ? `<div class="banner warn">${t('scan.labelsWarn')}</div>` : ''}
    ${r?.warped ? `<button class="btn small secondary" id="toggle-grid" style="margin-bottom:10px">${t('scan.showGrid')}</button><div id="gridwrap" class="${scan.showGrid || needsConfirm ? '' : 'hidden'}"></div>` : ''}
    <div class="banner ${uncertain.length ? 'error' : 'info'}">${uncertain.length ? t('scan.uncertainCount', { n: uncertain.length }) + ' — ' + t('scan.reviewHint') : (fromScan ? t('scan.allGood') : t('scan.reviewHint'))}</div>
    <div class="card flush" style="overflow-x:auto"><table class="review">
      <thead><tr><th>${t('col.date')}</th><th></th><th>${t('col.code')}</th><th>${t('col.hours')}</th><th>${t('col.ot')}</th><th>${t('col.state')}</th></tr></thead>
      <tbody>${rowsHtml}</tbody></table></div>
    <div class="stack">
      ${blanks.length ? `<button class="btn secondary" id="blank-rest">${t('scan.blankAsRest')} (${blanks.length})</button>` : ''}
      <button class="btn" id="validate">${t('scan.validate')}</button>
      <button class="btn plain" id="discard">${t('scan.cancel')}</button>
    </div>`;

  bindLangSwitch(v);
  if (r?.warped) {
    const wrap = v.querySelector('#gridwrap');
    const c = overlayCanvas(r);
    c.className = 'grid-preview';
    wrap.appendChild(c);
    v.querySelector('#toggle-grid').addEventListener('click', () => { scan.showGrid = !scan.showGrid; wrap.classList.toggle('hidden'); });
  }
  v.querySelector('#row-ok')?.addEventListener('click', () => { scan.rowConfirmed = true; render(); });
  v.querySelector('#row-tap')?.addEventListener('click', () => { scan.step = 'tap'; render(); });
  v.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    openDaySheet(state.draft, b.dataset.edit, (updated) => { state.draft = updated; render(); });
  }));
  v.querySelector('#blank-rest')?.addEventListener('click', () => {
    for (const iso of blanks) state.draft.days[iso] = { ...state.draft.days[iso], kind: 'rest', code: null, confirmed: true };
    render();
  });
  v.querySelector('#validate').addEventListener('click', async () => {
    if (needsConfirm) { toast(t('scan.validateBlocked')); return; }
    const left = Object.values(state.draft.days).filter(entryUncertain).length;
    if (left) { toast(t('scan.validateBlocked')); return; }
    const existing = state.schedules.get(state.draft.id);
    if (existing && existing.createdAt !== state.draft.createdAt && !confirm(t('scan.overwrite'))) return;
    await commitDraft(learnedVectors());
    resetScan();
  });
  v.querySelector('#discard').addEventListener('click', () => { state.draft = null; resetScan(); render(); });
}

/** Shapes of the user's own validated cells, used to read the next roster better. */
function learnedVectors() {
  const out = [];
  for (const [key, vec] of scan.vectors) {
    const [iso, slot] = key.split('|');
    const e = state.draft.days[iso];
    const code = slot === 'main' ? (e?.kind === 'shift' ? e.code : null) : e?.ot?.code;
    if (code && state.codes.some((c) => normalizeCode(c.code) === normalizeCode(code))) out.push({ code, vec });
  }
  return out;
}

export { UNCERTAIN_SCORE };
