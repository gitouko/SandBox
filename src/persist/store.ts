/**
 * Local persistence in IndexedDB: the autosaved project, file handles that
 * let media reconnect after a reload (where the browser supports them), and
 * preferences. Browser storage can be cleared or evicted, so autosave is a
 * recovery aid, not a backup; saving a .sbx file is the durable copy.
 */

const DB = 'sandbox';
const VERSION = 1;

export interface AutosaveRecord {
  json: string;
  savedAt: number;
  name: string;
  /** The autosaved state had not been saved to a file. Missing in 0.1.0 records, which are treated as unsaved. */
  unsaved?: boolean;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ['autosave', 'handles', 'prefs']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const store = {
  saveAutosave: (r: AutosaveRecord) => run('autosave', 'readwrite', (s) => s.put(r, 'current')),
  loadAutosave: () => run<AutosaveRecord | undefined>('autosave', 'readonly', (s) => s.get('current')),
  clearAutosave: () => run('autosave', 'readwrite', (s) => s.delete('current')),
  saveHandle: (assetId: string, h: FileSystemFileHandle) => run('handles', 'readwrite', (s) => s.put(h, assetId)),
  loadHandle: (assetId: string) => run<FileSystemFileHandle | undefined>('handles', 'readonly', (s) => s.get(assetId)),
  savePref: (key: string, value: unknown) => run('prefs', 'readwrite', (s) => s.put(value, key)),
  loadPref: <T>(key: string) => run<T | undefined>('prefs', 'readonly', (s) => s.get(key)),
};

/** Asks the browser not to evict our storage under pressure; harmless if refused. */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
