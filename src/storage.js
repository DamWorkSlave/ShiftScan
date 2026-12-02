const DB_NAME = 'shiftscan';
let connection;
function database() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('local');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}
async function transaction(mode, action) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('local', mode);
    const request = action(tx.objectStore('local'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error ?? request.error);
  });
}
export const load = () => transaction('readonly', (store) => store.get('state'));
export const save = (data) => transaction('readwrite', (store) => store.put(data, 'state'));
export const clear = () => transaction('readwrite', (store) => store.clear());
