// Last known folder listings, kept in IndexedDB so that the drive can be browsed offline.
let dbPromise;

function db() {
  dbPromise ||= new Promise((resolve, reject) => {
    const open = indexedDB.open('fable-drive', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('listings');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

async function tx(mode, fn) {
  try {
    const store = (await db()).transaction('listings', mode).objectStore('listings');
    return await new Promise((resolve, reject) => {
      const request = fn(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return undefined;   // storage unavailable: offline browsing just will not work
  }
}

export const saveListing = (key, entries) => tx('readwrite', (s) => s.put({ entries, time: Date.now() }, key));
export const readListing = (key) => tx('readonly', (s) => s.get(key));

export async function forgetProxy(proxyId) {
  const range = IDBKeyRange.bound(proxyId + ':', proxyId + ':￿');
  await tx('readwrite', (s) => s.delete(range));
}
