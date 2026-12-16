// Minimal promise-based IndexedDB wrapper — every store is keyPath "key"
// so callers always pass whole records. Falls back to an in-memory map
// when IndexedDB is unavailable (private mode, old browsers) so the POS
// still queues within the session.
const DB_NAME = "ma_offline";
const DB_VERSION = 1;
const STORES = ["cache", "outbox", "codes"];

const mem = Object.fromEntries(STORES.map((s) => [s, new Map()]));

let dbPromise = null;
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) {
        if (!db.objectStoreNames.contains(s)) {
          db.createObjectStore(s, { keyPath: "key" });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  // A failed open retries on the next call rather than staying rejected.
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

function run(store, mode, makeReq) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = makeReq(t.objectStore(store));
        t.oncomplete = () => resolve(req?.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

export async function idbGet(store, key) {
  try {
    return (await run(store, "readonly", (s) => s.get(key))) ?? null;
  } catch {
    return mem[store].get(key) ?? null;
  }
}

export async function idbAll(store) {
  try {
    return (await run(store, "readonly", (s) => s.getAll())) ?? [];
  } catch {
    return [...mem[store].values()];
  }
}

export async function idbPut(store, value) {
  try {
    await run(store, "readwrite", (s) => s.put(value));
  } catch {
    mem[store].set(value.key, value);
  }
}

export async function idbDel(store, key) {
  try {
    await run(store, "readwrite", (s) => s.delete(key));
  } catch {
    mem[store].delete(key);
  }
}
