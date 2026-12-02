// Minimal i18n: Thai (default) and English dictionaries loaded from /locales.
const dicts = {};
let current = 'th';

export async function loadLocale(lang) {
  if (!dicts[lang]) {
    const res = await fetch(new URL(`../locales/${lang}.json`, import.meta.url));
    dicts[lang] = await res.json();
  }
  current = lang;
  document.documentElement.lang = lang;
}

export function lang() {
  return current;
}

export function t(key, vars = {}) {
  const s = dicts[current]?.[key] ?? dicts.en?.[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
}

/** Fill every [data-i18n] element under root. */
export function applyI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
}
