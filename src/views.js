import { dayCount, pad, monthLabel, statistics, formatMinutes, bangkokNow, nextShift, MONTHS, isWork } from './model.js';
import { escape as e, icon, option } from './ui.js';

export function button(text, action, glyph, style = '', value = '', disabled = false) {
  return `<button type="button" class="button ${style}" data-action="${action}" data-value="${e(value)}"${disabled ? ' disabled' : ''}>${glyph ? icon(glyph, 18) : ''}<span>${e(text)}</span></button>`;
}
const field = (label, input) => `<label class="field"><span>${e(label)}</span>${input}</label>`;
const input = (name, value, attrs = '') => `<input name="${name}" value="${e(value)}" ${attrs}>`;
const select = (name, items, selected) => `<select name="${name}">${items.map(([value, label]) => option(value, label, value === selected)).join('')}</select>`;
const typeOptions = (t) => ['work', 'long', 'other', 'rest'].map((value) => [value, t[value]]);
export const heading = (title, intro = '', actions = '') => `<div class="page-heading"><div><h1>${e(title)}</h1>${intro ? `<p>${e(intro)}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
const tag = (text, type = '') => `<span class="tag ${type}">${e(text)}</span>`;
const time = (day) => day?.start ? `${day.start}–${day.end}` : '';
const state = (day) => day?.state === 'uncertain' ? 'uncertain' : day?.type ?? 'unknown';
const dateLabel = (month, day, lang) => lang === 'th' ? `${day} ${monthLabel(month, lang)}` : `${monthLabel(month, lang).replace(/ (\d{4})$/, ` ${day}, $1`)}`;
const dot = (day) => day?.color ? `<span class="code-dot" style="--code-color:${e(day.color)}"></span>` : '';
function statsCards(stats, t) {
  const cards = [
    ['calendar', 'work', stats.work, t.worked], ['moon', 'rest', stats.rest, t.rests],
    ['dots', 'unknown', stats.unknown, t.unknownDays], ['clock', 'other', formatMinutes(stats.presence), t.presence],
  ];
  return `<div class="stats">${cards.map(([glyph, type, value, label]) => `<article class="card stat"><span class="stat-icon ${type}">${icon(glyph, 18)}</span><div><strong>${value}</strong><span>${e(label)}</span></div></article>`).join('')}</div>`;
}
function details(stats, t) {
  return `<dl class="details"><div><dt>${t.longDays}</dt><dd>${stats.long}</dd></div><div><dt>${t.net}</dt><dd>${formatMinutes(stats.net)}</dd></div><div><dt>${t.overtime}</dt><dd>${stats.overtimeKnown ? formatMinutes(stats.overtime) : t.noOvertime}</dd></div></dl>`;
}
export function calendarView(data, month, day, t) {
  const { lang } = data.profile;
  const dayMap = data.schedules[month]?.days ?? {};
  const now = bangkokNow();
  const total = dayCount(month);
  const [year, index] = month.split('-').map(Number);
  const inset = (new Date(Date.UTC(year, index - 1, 1)).getUTCDay() + 6) % 7;
  const stats = statistics(data.schedules[month], month);
  const cells = Array.from({ length: Math.ceil((total + inset) / 7) * 7 }, (_, i) => {
    const n = i - inset + 1;
    if (n < 1 || n > total) return '<div class="outside" aria-hidden="true"></div>';
    const shift = dayMap[n], kind = state(shift);
    const currentDay = month === now.month && n === now.day;
    const label = `${dateLabel(month, n, lang)}, ${shift?.code ? shift.code + ' ' : ''}${t[kind]}${time(shift) ? ', ' + time(shift) : ''}`;
    return `<button type="button" class="cell ${day === n ? 'chosen' : ''} ${i % 7 > 4 ? 'weekend' : ''}" data-action="pickDay" data-value="${n}" aria-pressed="${day === n}"${currentDay ? ' aria-current="date"' : ''} aria-label="${e(label)}">
      <span class="day-number ${currentDay ? 'now' : ''}">${n}</span>
      ${shift ? `<span class="cell-code ${kind}">${dot(shift)}${e(shift.code || (kind === 'uncertain' ? '?' : kind === 'rest' ? '✓' : t.custom))}</span>${time(shift) ? `<small>${e(time(shift))}</small>` : ''}` : '<span class="blank">–</span>'}
    </button>`;
  }).join('');
  const selected = dayMap[day];
  const next = nextShift(data.schedules, now);
  return heading(t.schedule, '', button(t.export, 'export', 'share', 'secondary', month) + button(t.scan, 'tab', 'scanner', 'primary', 'scanner')) +
    statsCards(stats, t) + `<div class="dashboard">
    <section class="card month-card" aria-label="${t.calendar}">
      <div class="month-top"><h2>${e(monthLabel(month, lang))}</h2><div class="month-controls">
        ${button(t.today, 'today', '', 'subtle')}${button(t.previous, 'month', 'left', 'icon-button', -1)}${button(t.next, 'month', 'right', 'icon-button', 1)}
      </div></div>
      <div class="weekdays">${t.weekdays.map((label) => `<span>${label}</span>`).join('')}</div><div class="month-grid">${cells}</div>
      <div class="legend">${['work','long','other','rest','uncertain','unknown'].map((kind) => `<span class="${kind}"><i></i>${t[kind]}</span>`).join('')}</div>
    </section>
    <aside class="side">
      <section class="card next-card"><div class="eyebrow">${icon('clock', 17)} ${t.nextShift}</div>
        <h2>${next ? e(dateLabel(next.date.slice(0, 7), Number(next.date.slice(-2)), lang)) : t.emptyNext}</h2>
        <p>${next ? `${e(next.day.code)} · ${e(time(next.day))}` : t.emptyNextText}</p>
        <span class="zone">${t.timezone} · UTC+7</span>
      </section>
      <section class="card selection-card"><div class="eyebrow">${icon('calendar', 17)} ${t.selected}</div><h2>${e(dateLabel(month, day, lang))}</h2>
        <p>${tag(selected?.code || t[state(selected)], state(selected))} ${e(time(selected))}</p>
        <div class="actions">${button(selected ? t.edit : t.addShift, 'editDay', selected ? 'edit' : 'plus', 'secondary', day)}
        ${isWork(selected) ? button(t.oneExport, 'exportDay', 'share', 'subtle', day) : ''}</div>
      </section>
      <section class="card detail-card">${details(stats, t)}</section>
    </aside></div>`;
}
export function scannerView(state, data, t) {
  const { doc, canvas, month, busy, progress, pick, points, row, otRow, error, numericOvertime } = state;
  const [year, index] = (month || '-').split('-').map(Number);
  const lang = data.profile.lang;
  const setup = `<div class="fields">
      ${field(t.month, select('scanMonth', [['', t.autoMonth], ...MONTHS[lang].map((label, i) => [String(i + 1), label])], String(index || '')))}
      ${field(lang === 'th' ? 'ปี พ.ศ. / ค.ศ.' : 'Year (AD or BE)', input('scanYear', year ? year + (lang === 'th' ? 543 : 0) : '', 'type="number" min="1900" max="2742" inputmode="numeric"'))}
    </div><p class="hint">${t.monthOptional}</p>`;
  return heading(t.startScan, t.scanIntro, button(t.manual, 'manual', 'edit', 'secondary', '', busy)) +
    `<div class="dashboard scanner-layout"><section class="card panel">
      <div class="panel-heading"><h2>${t.preview}</h2>${doc ? tag(`${t.page} ${state.pageIndex} / ${doc.numPages}`, 'unknown') : ''}</div>
      <div class="actions import-actions">
        ${button(t.camera, 'file', 'camera', 'primary', 'cameraFile', busy)}
        ${button(t.image, 'file', 'image', 'secondary', 'imageFile', busy)}
        ${button(t.pdf, 'file', 'file', 'secondary', 'pdfFile', busy)}
        <input hidden id="cameraFile" type="file" accept="image/*" capture="environment">
        <input hidden id="imageFile" type="file" accept="image/*">
        <input hidden id="pdfFile" type="file" accept="application/pdf,.pdf">
      </div>
      ${canvas ? `<div class="actions preview-controls">
        ${button(t.zoomOut, 'zoom', 'minus', 'icon-button', -50, busy || state.zoom <= 100)}
        <small aria-live="polite">${state.zoom}%</small>
        ${button(t.zoomIn, 'zoom', 'plus', 'icon-button', 50, busy || state.zoom >= 400)}
      </div>
      <div id="previewViewport" class="preview-viewport"><div id="preview" class="preview ${pick ? 'picking' : ''}" style="width:${state.zoom}%"><div id="imageMount"></div>
        <div class="overlay">${points.map(([x, y]) => `<i style="left:${x * 100}%;top:${y * 100}%"></i>`).join('')}
        ${[[row, 'main'], [otRow, 'overtime']].filter(([area]) => area).map(([area, style]) => {
          const vertices = area.map(([x, y]) => `${x * 100},${y * 100}`).join(' ');
          return `<svg class="row-outline ${style}" width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="${vertices}" vector-effect="non-scaling-stroke"/></svg>`;
        }).join('')}</div></div></div>
        ${pick ? `<p class="hint" role="status">${pick === 'staff' ? t.staffHelp
          : pick === 'ends' ? (points.length ? t.lastDayHelp : t.firstDayHelp)
            : `${pick === 'crop' ? t.cropHelp : t.rowHelp} (${points.length}/4)`}</p>` : ''}
        <div class="actions import-actions">
        ${pick ? button(t.pickCancel, 'cancelPick', '', 'secondary') :
          button(t.rotate, 'rotate', '', 'secondary', '', busy) + button(t.crop, 'pickRegion', '', 'secondary', 'crop', busy) +
          button(t.row, 'pickRegion', '', 'secondary', 'row', busy) + button(t.otRow, 'pickRegion', '', 'secondary', 'otRow', busy) +
          button(t.reset, 'resetDoc', '', 'subtle', '', busy)}
        </div>` : `<div class="empty preview-empty"><span class="empty-icon">${icon('scanner', 30)}</span><p>${t.noDocument}</p></div>`}
      ${canvas && doc && doc.numPages > 1 ? `<div class="actions pages">${button(t.previous, 'page', 'left', 'icon-button', -1, busy || state.pageIndex === 1)}${button(t.next, 'page', 'right', 'icon-button', 1, busy || state.pageIndex === doc.numPages)}</div>` : ''}
    </section><aside class="card panel scan-settings">
      <h2>${t.employee}</h2><p>${data.profile.employee ? e(data.profile.employee) : '—'}</p>
      ${button(t.editProfile, 'tab', 'settings', 'subtle', 'settings', busy)}
      <fieldset${busy ? ' disabled' : ''}>${setup}
      <label class="check"><input name="numericOvertime" type="checkbox"${numericOvertime ? ' checked' : ''}><span>${t.otPolicy}</span></label>
      <p class="hint">${t.otHelp}</p></fieldset>
      ${error ? `<p class="error" role="alert">${t[error] || t.ocrUnavailable}</p>
        ${canvas && !pick && ['noHeader','noEmployee','ambiguousEmployee','noCodes'].includes(error) ? button(t.guidedRow, 'recoverRow', '', 'secondary wide') : ''}` : ''}
      ${busy ? `<div class="progress" role="status"><progress max="1"${progress > 0 ? ` value="${progress}"` : ''}></progress><p>${busy === 'loading' ? t.loading : t.progress}</p></div>` : button(t.analyze, 'analyze', 'scanner', 'primary wide', '', !canvas || Boolean(pick))}
    </aside></div>`;
}
export function reviewView(draft, data, t) {
  const ordered = Array.from({ length: dayCount(draft.month) }, (_, i) => i + 1)
    .sort((a, b) => Number(draft.days[b]?.state === 'uncertain') - Number(draft.days[a]?.state === 'uncertain'));
  const blocked = Object.values(draft.days).some((day) => day.state === 'uncertain');
  return heading(t.reviewTitle, t.reviewIntro, button(t.back, 'backScan', 'left', 'secondary')) +
    `<section class="card panel"><div class="panel-heading"><h2>${e(monthLabel(draft.month, data.profile.lang))}</h2>${tag(t.draft, 'other')}</div>
    <p class="hint">${t.blankHint}</p>
    ${data.schedules[draft.month] ? `<p class="hint">${t.duplicateDraft}</p>` : ''}
    <div class="table-wrap"><table class="review-table"><thead><tr>${[t.date, t.code, t.from, t.to, t.overtime, t.status, t.confidence, t.edit].map((v) => `<th scope="col">${v}</th>`).join('')}</tr></thead><tbody>
      ${ordered.map((n) => {
        const day = draft.days[n];
        const status = day?.state ?? 'unknown';
        return `<tr class="${status}"><th scope="row">${n}</th><td>${e(day?.code || '—')}</td><td>${e(day?.start || '—')}</td><td>${e(day?.end || '—')}</td>
          <td>${day?.overtime != null ? formatMinutes(day.overtime) : e(day?.otRaw || '—')}</td><td>${tag(t[status], state(day))}</td>
          <td>${day?.confidence != null ? `${day.confidence}%` : '—'}</td>
          <td>${button(t.edit, 'editDraft', 'edit', 'icon-button', n)}</td></tr>`;
      }).join('')}</tbody></table></div>
    <div class="review-actions"><label class="check"><input name="reviewed" type="checkbox"${draft.checked ? ' checked' : ''}${blocked ? ' disabled' : ''}><span>${draft.manual ? t.confirmManual : t.confirmReview}</span></label>
      ${blocked ? `<p class="error">${t.finishReview}</p>` : ''}
      ${button(t.saveRoster, 'commitDraft', 'check', 'primary', '', !draft.checked || blocked)}</div></section>`;
}
export function historyView(data, t) {
  const months = Object.keys(data.schedules).sort().reverse();
  return heading(t.historyTitle, t.historyIntro) + (!months.length ? `<section class="card empty"><span class="empty-icon">${icon('history', 30)}</span>
    <h2>${t.noHistory}</h2><p>${t.noHistoryText}</p>${button(t.scan, 'tab', 'scanner', 'primary', 'scanner')}</section>` :
    `<div class="history-list">${months.map((month) => {
      const stats = statistics(data.schedules[month], month);
      return `<article class="card panel"><div class="panel-heading"><h2>${e(monthLabel(month, data.profile.lang))}</h2></div>
        ${statsCards(stats, t)}${details(stats, t)}
        <div class="actions">${button(t.open, 'openMonth', 'calendar', 'primary', month)}
        ${button(t.export, 'export', 'share', 'secondary', month)}${button(t.remove, 'deleteMonth', 'trash', 'danger', month)}</div></article>`;
    }).join('')}</div>`);
}
export function settingsView(profile, t) {
  return heading(t.settingsTitle) + `<div class="settings-grid">
    <form class="card panel" data-form="profile"><h2>${t.profile}</h2>
      ${field(t.name, input('name', profile.name, 'maxlength="120" autocomplete="off"'))}
      ${field(t.employee, input('employee', profile.employee, 'maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false"'))}
      ${field(t.service, input('service', profile.service, 'maxlength="120"'))}
      ${field(t.title, input('title', profile.title, 'maxlength="120"'))}<p class="hint">${t.titleHint}</p>
      <button class="button primary">${icon('check', 18)} ${t.save}</button>
    </form>
    <section class="card panel"><h2>${t.preferences}</h2>
      ${field(t.language, select('lang', [['th','ภาษาไทย'],['en','English']], profile.lang))}
      ${field(t.theme, select('theme', ['auto','light','dark'].map((kind) => [kind,t[kind]]), profile.theme))}
      <h3>${t.install}</h3><p class="hint">${t.installHelp}</p>
    </section>
    <section class="card panel"><div class="panel-heading"><h2>${t.codes}</h2>${button(t.addCode, 'code', 'plus', 'secondary', -1)}</div>
      <ul class="code-list">${profile.codes.map((code, index) => `<li><div>${dot(code)} <strong>${e(code.code)}</strong><small>${e(t[code.type])}${code.start ? ' · ' + e(time(code)) : ''}${code.pause ? ` · ${code.pause} ${t.minutes}` : ''}</small></div>
        ${button(t.edit, 'code', 'edit', 'icon-button', index)}</li>`).join('')}</ul></section>
    <section class="card panel"><h2>${t.storage}</h2><p>${t.dataIntro}</p>
      <div class="actions">${button(t.backup, 'backup', 'download', 'secondary')}${button(t.restore, 'file', 'file', 'secondary', 'restoreFile')}${button(t.erase, 'erase', 'trash', 'danger')}</div>
      <input hidden id="restoreFile" type="file" accept="application/json,.json">
    </section></div>`;
}
export function shiftFields(day, t, codeOptions) {
  return `${codeOptions ? field(t.code, select('preset', [['', t.chooseCode], ['*', t.custom], ...codeOptions.map(({ code }) => [code, code])], codeOptions.some(({ code }) => code === day?.code) ? day.code : day?.code ? '*' : '')) : ''}
    <div class="fields">${field(codeOptions ? t.manualCode : t.code, input('code', day?.code, 'maxlength="40"'))}
    ${field(t.type, select('type', typeOptions(t), day?.type ?? 'work'))}</div>
    <fieldset id="workFields" ${day?.type === 'rest' ? 'hidden disabled' : ''}><div class="fields">
      ${field(t.from, input('start', day?.start, 'type="time" required'))}${field(t.to, input('end', day?.end, 'type="time" required'))}
      ${field(t.pause, input('pause', day?.pause ?? 0, 'type="number" min="0" max="1440" step="1" required'))}
    </div></fieldset>
    ${codeOptions ? field(t.otMinutes, input('overtime', day?.overtime, 'type="number" min="0" max="1440" step="1"')) : ''}
    ${day?.otRaw ? `<p class="hint">${t.rawOT} · ${e(day.otRaw)}</p>` : ''}
    ${field(t.color, input('color', day?.color ?? '#2455c3', 'type="color"'))}`;
}
export function monthFields(t, month, lang) {
  const [year, index] = month.split('-').map(Number);
  return `<div class="fields">${field(t.month, select('month', MONTHS[lang].map((label, i) => [String(i + 1), label]), String(index)))}
    ${field(lang === 'th' ? 'ปี พ.ศ. / ค.ศ.' : 'Year (AD or BE)', input('year', year + (lang === 'th' ? 543 : 0), 'type="number" min="1900" max="2742" required'))}</div>`;
}
export { dateLabel };
