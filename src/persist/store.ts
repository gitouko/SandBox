/**
 * Local persistence in IndexedDB: autosaved projects, file handles that let media reconnect after
 * a reload (where the browser supports them), and preferences. Browser storage can be cleared or
 * evicted, so autosave is a recovery aid, not a backup; saving a .sbx file is the durable copy.
 *
 * Autosaves (0.3.0) are kept per tab: each page writes its own record (`tab:<id>`), so two tabs never
 * replace each other's recoverable work, and a tab that opens later is offered the records of tabs
 * that are gone. Records of open tabs are recognized by the Web Lock each tab holds while it lives.
 * 0.2.8 and earlier wrote one record, `current`; it is offered like the record of a closed tab.
 */

const DB = 'sandbox';
const VERSION = 1;
/** How long the first open may take before storage is reported unavailable (a blocked or broken database). */
const OPEN_TIMEOUT_MS = 4000;

export interface AutosaveRecord {
  json: string;
  savedAt: number;
  name: string;
  /** The autosaved state had not been saved to a file. Missing in 0.1.0 records, which are treated as unsaved. */
  unsaved?: boolean;
  /** The tab that wrote it (0.3.0). */
  tab?: string;
  /** The SandBox version that wrote it (0.3.0). */
  version?: string;
}

/** A stored autosave and where it is: `key` for deleting it, `live` while the tab that wrote it is still open. */
export interface RecoveryEntry extends AutosaveRecord {
  key: string;
  live: boolean;
}

/** What the browser's storage has done so far this session, for Settings › Storage & Recovery. */
export const storageStatus = {
  /** IndexedDB could not be opened at all (private mode in some browsers, blocked by settings, broken). */
  unavailable: null as string | null,
  /** The last write that failed and why. */
  lastFailure: null as { what: string; message: string; at: number } | null,
  lastAutosave: 0,
};

/** Called once for each kind of failure, so the person is told when settings or recovery stop being kept. */
export let onStorageFailure: ((what: string, message: string) => void) | null = null;
export function setStorageFailureHandler(fn: ((what: string, message: string) => void) | null): void { onStorageFailure = fn; }

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('This browser has no IndexedDB.')); return; }
    let late = false;
    const timer = setTimeout(() => { late = true; reject(new Error('The browser did not open its storage in time.')); }, OPEN_TIMEOUT_MS);
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB, VERSION); } catch (e) { clearTimeout(timer); reject(e as Error); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ['autosave', 'handles', 'prefs']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    // An open that succeeds after the timeout is closed; the next use opens again.
    req.onsuccess = () => { clearTimeout(timer); if (late) req.result.close(); else resolve(req.result); };
    req.onerror = () => { clearTimeout(timer); reject(req.error ?? new Error('Storage could not be opened.')); };
  }).catch((e: Error) => {
    storageStatus.unavailable = e.message || String(e);
    // A slow or failed open is tried again by the next use, not remembered for the whole session.
    dbPromise = null;
    throw e;
  });
  return dbPromise;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? req.error);
    tx.onabort = () => reject(tx.error ?? new Error('The storage transaction was aborted.'));
  });
}

const reported = new Set<string>();
/** Runs a write; a failure is recorded, reported once per kind, and rethrown. */
async function write<T>(what: string, op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (e) {
    const message = (e as Error)?.name === 'QuotaExceededError' ? 'the browser\'s storage for this site is full' : (e as Error)?.message || String(e);
    storageStatus.lastFailure = { what, message, at: Date.now() };
    if (!reported.has(what)) { reported.add(what); onStorageFailure?.(what, message); }
    throw e;
  }
}

/** This page's identity for its autosave record and its lock. */
export const TAB_ID = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const LOCK_PREFIX = 'sandbox-tab:';
const OWN_KEY = `tab:${TAB_ID}`;

/** Holds this tab's lock until the page goes away, so other tabs see its autosave as in use. */
export function holdTabLock(): boolean {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks?.request) return false;
  void locks.request(LOCK_PREFIX + TAB_ID, () => new Promise<void>(() => {})).catch(() => {});
  return true;
}

/** Ids of the SandBox tabs open now (null where the browser cannot tell). */
export async function liveTabs(): Promise<Set<string> | null> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks?.query) return null;
  try {
    const q = await locks.query();
    return new Set((q.held ?? []).map((l) => l.name ?? '').filter((n) => n.startsWith(LOCK_PREFIX)).map((n) => n.slice(LOCK_PREFIX.length)));
  } catch { return null; }
}

/** Keys and values of the autosave store, read in one transaction (another tab's write cannot fall between). */
async function readAll(): Promise<[string, unknown][]> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const out: [string, unknown][] = [];
    const tx = db.transaction('autosave', 'readonly');
    const req = tx.objectStore('autosave').openCursor();
    req.onsuccess = () => { const c = req.result; if (!c) return; if (typeof c.key === 'string') out.push([c.key, c.value]); c.continue(); };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error ?? req.error);
    tx.onabort = () => reject(tx.error ?? new Error('The storage transaction was aborted.'));
  });
}

function isRecord(v: unknown): v is AutosaveRecord {
  return !!v && typeof v === 'object' && typeof (v as AutosaveRecord).json === 'string' && typeof (v as AutosaveRecord).savedAt === 'number';
}

export const store = {
  /** Writes this tab's autosave. */
  saveAutosave: (r: AutosaveRecord) => write('autosave', async () => {
    await run('autosave', 'readwrite', (s) => s.put({ ...r, tab: TAB_ID }, OWN_KEY));
    storageStatus.lastAutosave = Date.now();
  }),
  /** Removes this tab's autosave (after its project was replaced on purpose). */
  clearAutosave: () => write('autosave', () => run('autosave', 'readwrite', (s) => s.delete(OWN_KEY))),
  /** Every stored autosave except this tab's own, newest first; `live` marks those of tabs still open (where the browser can tell). */
  listRecovery: async (): Promise<RecoveryEntry[]> => {
    const pairs = await readAll();
    const live = await liveTabs();
    return pairs.filter(([k, v]) => k !== OWN_KEY && isRecord(v)).map(([k, v]) => ({ ...(v as AutosaveRecord), key: k, live: !!((v as AutosaveRecord).tab && live?.has((v as AutosaveRecord).tab!)) }))
      .sort((a, b) => b.savedAt - a.savedAt);
  },
  /**
   * Removes autosaves that hold nothing to recover: those of closed tabs whose project was saved to
   * its file when they were written. Unsaved work is never removed without the person's choice.
   */
  pruneRecovery: async (): Promise<number> => {
    const list = await store.listRecovery();
    const gone = list.filter((r) => !r.live && r.unsaved === false);
    for (const r of gone) await store.deleteRecovery(r.key).catch(() => {});
    return gone.length;
  },
  deleteRecovery: (key: string) => write('autosave', () => run('autosave', 'readwrite', (s) => s.delete(key))),
  saveHandle: (assetId: string, h: FileSystemFileHandle) => write('handles', () => run('handles', 'readwrite', (s) => s.put(h, assetId))),
  loadHandle: (assetId: string) => run<FileSystemFileHandle | undefined>('handles', 'readonly', (s) => s.get(assetId)),
  savePref: (key: string, value: unknown) => write('settings', async () => { await run('prefs', 'readwrite', (s) => s.put(value, key)); announce(key); }),
  loadPref: <T>(key: string) => run<T | undefined>('prefs', 'readonly', (s) => s.get(key)),
  deletePref: (key: string) => write('settings', async () => { await run('prefs', 'readwrite', (s) => s.delete(key)); announce(key); }),
};

/**
 * Other tabs hear which stored setting changed and read it again (layouts, presets, profiles,
 * recent projects, defaults), so a tab never writes back an old copy of a list over a newer one.
 * Preferences have their own channel (`App`), which carries the changed values themselves.
 */
const changes = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sandbox-store') : null;
// In Node (unit tests) an open channel would keep the process alive.
(changes as unknown as { unref?: () => void } | null)?.unref?.();
const watchers = new Map<string, Set<() => void>>();
function announce(key: string): void {
  try { changes?.postMessage({ key }); } catch { /* closing */ }
}
changes?.addEventListener('message', (e) => { const key = (e.data as { key?: unknown })?.key; if (typeof key === 'string') for (const fn of watchers.get(key) ?? []) fn(); });

/** Calls `fn` when another tab has stored `key`. */
export function onStoredElsewhere(key: string, fn: () => void): void {
  if (!watchers.has(key)) watchers.set(key, new Set());
  watchers.get(key)!.add(fn);
}

/** Asks the browser not to evict our storage under pressure; harmless if refused. */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** Whether storage is persistent, and how much of the quota is used (where the browser says). */
export async function storageEstimate(): Promise<{ persisted: boolean | null; usage: number | null; quota: number | null }> {
  let persisted: boolean | null = null;
  let usage: number | null = null;
  let quota: number | null = null;
  try { persisted = (await navigator.storage?.persisted?.()) ?? null; } catch { /* not offered */ }
  try { const e = await navigator.storage?.estimate?.(); usage = e?.usage ?? null; quota = e?.quota ?? null; } catch { /* not offered */ }
  return { persisted, usage, quota };
}
