// Local-only persistence in IndexedDB. Nothing leaves the device.
import { DEFAULT_CODES, upgradeCodes, recolorCodes } from './codes.js';

// Own database name: an earlier app on the same site used "shiftscan" with a
// different layout, which must not be reused (or deleted) here.
const DB_NAME = 'shiftscan-app';
const STORES = ['kv', 'schedules'];
let dbPromise = null;

function createMissing(db) {
  if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
  if (!db.objectStoreNames.contains('schedules')) db.createObjectStore('schedules', { keyPath: 'id' });
}

function openAt(version) {
  return new Promise((resolve, reject) => {
    const req = version ? indexedDB.open(DB_NAME, version) : indexedDB.open(DB_NAME);
    req.onupgradeneeded = () => createMissing(req.result);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close other ShiftScan tabs and reload.'));
  });
}

/** Open the database at whatever version exists, adding any missing stores. */
async function openRobust() {
  let db = await openAt(0);
  if (STORES.every((s) => db.objectStoreNames.contains(s))) return db;
  const next = db.version + 1;
  db.close();
  db = await openAt(next);
  return db;
}

function openDb() {
  if (!dbPromise) {
    dbPromise = openRobust().then((db) => {
      db.onversionchange = () => { db.close(); dbPromise = null; };
      return db;
    });
    dbPromise.catch(() => { dbPromise = null; });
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
  let codeList = codes || DEFAULT_CODES.map((c) => ({ ...c }));
  // Once only, so that a user who deletes the new code keeps it deleted.
  if (codes && !(await kvGet('codesV2', false))) {
    codeList = upgradeCodes(codes);
    await kvSet('codes', codeList);
  }
  await kvSet('codesV2', true);
  if (codes && !(await kvGet('codesV3', false))) {
    codeList = recolorCodes(codeList);
    await kvSet('codes', codeList);
  }
  await kvSet('codesV3', true);
  return {
    profile: { ...DEFAULT_PROFILE, ...(profile || {}) },
    settings: { ...DEFAULT_SETTINGS, ...(settings || {}) },
    codes: codeList,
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
