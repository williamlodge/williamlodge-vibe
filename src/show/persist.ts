/* Storage for shows and visitor preferences: IndexedDB database 'vibe' with two object
   stores, 'shows' (one show file per name) and 'prefs'. Every value is a JSON string, and
   whoever reads one back passes it through validate.ts before using it.

   Private windows, locked-down browsers and full disks all make IndexedDB fail in
   different ways. None of that is the visitor's problem: any failure quietly switches to
   a Map that lasts until the page is closed. */

export type Shelf = 'shows' | 'prefs';

export interface Vault {
  get(shelf: Shelf, key: string): Promise<string | undefined>;
  put(shelf: Shelf, key: string, value: string): Promise<void>;
  delete(shelf: Shelf, key: string): Promise<void>;
  keys(shelf: Shelf): Promise<string[]>;
  close(): void;
}

const DB_NAME = 'vibe';
const DB_VERSION = 1;
const SHELVES: Shelf[] = ['shows', 'prefs'];
/** Some browsers never answer an open request in private mode. Do not wait for them. */
const OPEN_TIMEOUT_MS = 3000;

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) { db?.close(); return; }
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), OPEN_TIMEOUT_MS);
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        for (const shelf of SHELVES) {
          if (!request.result.objectStoreNames.contains(shelf)) request.result.createObjectStore(shelf);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        // Another tab wants to upgrade the database: get out of its way.
        db.onversionchange = () => db.close();
        finish(db);
      };
      request.onerror = () => finish(null);
      request.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

/** Run one request in its own transaction. Rejects on any failure so the caller can fall back. */
function run<T>(db: IDBDatabase, shelf: Shelf, mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(shelf, mode);
    const request = make(tx.objectStore(shelf));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function openVault(): Vault {
  const memory: Record<Shelf, Map<string, string>> = { shows: new Map(), prefs: new Map() };
  let database: Promise<IDBDatabase | null> = openDatabase();

  /** Try the database; on any failure stop using it and answer from memory instead. */
  async function attempt<T>(viaDb: (db: IDBDatabase) => Promise<T>, viaMemory: () => T): Promise<T> {
    const db = await database;
    if (db) {
      try {
        return await viaDb(db);
      } catch {
        database = Promise.resolve(null);
        db.close();
      }
    }
    return viaMemory();
  }

  return {
    get: (shelf, key) => attempt(
      async (db) => {
        const value = await run<unknown>(db, shelf, 'readonly', (s) => s.get(key));
        return typeof value === 'string' ? value : undefined;
      },
      () => memory[shelf].get(key)),
    put: (shelf, key, value) => attempt(
      async (db) => { await run(db, shelf, 'readwrite', (s) => s.put(value, key)); },
      () => { memory[shelf].set(key, value); }),
    delete: (shelf, key) => attempt(
      async (db) => { await run(db, shelf, 'readwrite', (s) => s.delete(key)); },
      () => { memory[shelf].delete(key); }),
    keys: (shelf) => attempt(
      async (db) => (await run(db, shelf, 'readonly', (s) => s.getAllKeys())).filter((k): k is string => typeof k === 'string'),
      () => [...memory[shelf].keys()]),
    close: () => {
      void database.then((db) => db?.close());
      database = Promise.resolve(null);
    },
  };
}
