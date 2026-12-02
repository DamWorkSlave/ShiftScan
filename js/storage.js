// Local-only persistence in IndexedDB. Nothing leaves the device.
import { DEFAULT_CODES } from './codes.js';

const DB_NAME = 'shiftscan';
const DB_VERSION = 1;
const STORES = ['kv', 'schedules'];
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('schedules')) db.createObjectStore('schedules', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const reqP = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

export async function kvGet(key, fallback = null) {
  const db = await openDb();
  const v = await reqP(db.transaction('kv').objectStore('kv').get(key));
  return v === undefined ? fallback : v;
}
export function kvSet(key, value) {
  return tx('kv', 'readwrite', (s) => { s.put(value, key); });
}

export const DEFAULT_SETTINGS = {
  lang: 'th',
  theme: 'auto',
  eventTitle: 'OPD',
  weekStart: 0,
};

export const DEFAULT_PROFILE = { name: '', matricule: '', department: 'OPD' };

export async function loadState() {
  const [profile, settings, codes, learned] = await Promise.all([
    kvGet('profile', null), kvGet('settings', null), kvGet('codes', null), kvGet('learned', []),
  ]);
  return {
    profile: { ...DEFAULT_PROFILE, ...(profile || {}) },
    settings: { ...DEFAULT_SETTINGS, ...(settings || {}) },
    codes: codes || DEFAULT_CODES.map((c) => ({ ...c })),
    learned: learned || [],
    hasProfile: !!profile,
  };
}

export async function getSchedule(id) {
  const db = await openDb();
  return (await reqP(db.transaction('schedules').objectStore('schedules').get(id))) || null;
}
export async function listSchedules() {
  const db = await openDb();
  const all = await reqP(db.transaction('schedules').objectStore('schedules').getAll());
  return all.sort((a, b) => (a.id < b.id ? 1 : -1));
}
export function putSchedule(schedule) {
  const clean = stripTransient(schedule);
  return tx('schedules', 'readwrite', (s) => { s.put(clean); });
}
export function deleteSchedule(id) {
  return tx('schedules', 'readwrite', (s) => { s.delete(id); });
}

/** Remove cell thumbnails and other in-memory scan data before saving. */
export function stripTransient(schedule) {
  const copy = JSON.parse(JSON.stringify(schedule, (k, v) => (k === 'thumb' || k === 'vec' ? undefined : v)));
  return copy;
}

export async function exportBackup() {
  const [state, schedules] = await Promise.all([loadState(), listSchedules()]);
  return {
    app: 'ShiftScan',
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: state.profile,
    settings: state.settings,
    codes: state.codes,
    learned: state.learned,
    schedules,
  };
}

export function validateBackup(data) {
  if (!data || data.app !== 'ShiftScan' || typeof data.version !== 'number') return false;
  if (!Array.isArray(data.codes) || !Array.isArray(data.schedules)) return false;
  return data.schedules.every((s) => s && typeof s.id === 'string' && /^\d{4}-\d{2}$/.test(s.id) && s.days && typeof s.days === 'object');
}

export async function importBackup(data) {
  if (!validateBackup(data)) throw new Error('invalid-backup');
  await clearAll();
  await kvSet('profile', data.profile || DEFAULT_PROFILE);
  await kvSet('settings', { ...DEFAULT_SETTINGS, ...(data.settings || {}) });
  await kvSet('codes', data.codes);
  await kvSet('learned', data.learned || []);
  for (const s of data.schedules) await putSchedule(s);
}

export async function clearAll() {
  await Promise.all(STORES.map((name) => tx(name, 'readwrite', (s) => { s.clear(); })));
}
