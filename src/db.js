/**
 * Offline-first IndexedDB persistence layer with transparent localStorage fallback.
 * Stores clients, workItems, timeSlices, settings, and sync metadata locally on iPhone & Desktop.
 */
import { DEFAULT_SETTINGS } from './domain.js';

const DB_NAME = 'timekeeper-db';
const DB_VERSION = 1;
const STORES = ['clients', 'workItems', 'timeSlices', 'meta'];
const FALLBACK_KEY = 'timekeeper_fallback_snapshot_v1';
const TOKEN_KEY = 'timekeeper_github_pat_v1';

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        for (const name of STORES) {
          if (!db.objectStoreNames.contains(name)) {
            const keyPath = name === 'meta' ? 'key' : 'id';
            db.createObjectStore(name, { keyPath });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function txRequest(db, storeName, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function readFallback() {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeFallback(snapshot) {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors in fallback mirror
  }
}

export async function loadAllData() {
  const db = await openDb();
  if (!db) {
    const fb = readFallback();
    return fb || {
      clients: [],
      workItems: [],
      timeSlices: [],
      settings: { ...DEFAULT_SETTINGS },
      syncMeta: { lastSyncedAt: null, lastSyncError: null, dirty: false },
    };
  }

  try {
    const [clients, workItems, timeSlices, metaRows] = await Promise.all([
      txRequest(db, 'clients', 'readonly', (s) => s.getAll()),
      txRequest(db, 'workItems', 'readonly', (s) => s.getAll()),
      txRequest(db, 'timeSlices', 'readonly', (s) => s.getAll()),
      txRequest(db, 'meta', 'readonly', (s) => s.getAll()),
    ]);
    const metaMap = new Map((metaRows || []).map((r) => [r.key, r.value]));
    return {
      clients: clients || [],
      workItems: workItems || [],
      timeSlices: timeSlices || [],
      settings: { ...DEFAULT_SETTINGS, ...(metaMap.get('settings') || {}) },
      syncMeta: {
        lastSyncedAt: null,
        lastSyncError: null,
        dirty: false,
        ...(metaMap.get('syncMeta') || {}),
      },
    };
  } catch {
    const fb = readFallback();
    return fb || {
      clients: [],
      workItems: [],
      timeSlices: [],
      settings: { ...DEFAULT_SETTINGS },
      syncMeta: { lastSyncedAt: null, lastSyncError: null, dirty: false },
    };
  }
}

export async function saveAllData(snapshot) {
  // Always keep a lightweight fallback mirror for instant crash recovery
  writeFallback(snapshot);

  const db = await openDb();
  if (!db) return;

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORES, 'readwrite');
    const replaceStore = (name, items) => {
      const store = tx.objectStore(name);
      store.clear();
      for (const item of items) {
        store.put(item);
      }
    };
    replaceStore('clients', snapshot.clients || []);
    replaceStore('workItems', snapshot.workItems || []);
    replaceStore('timeSlices', snapshot.timeSlices || []);

    const meta = tx.objectStore('meta');
    meta.put({ key: 'settings', value: snapshot.settings || { ...DEFAULT_SETTINGS } });
    meta.put({ key: 'syncMeta', value: snapshot.syncMeta || { lastSyncedAt: null, lastSyncError: null, dirty: false } });

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

/**
 * GitHub Personal Access Token stays strictly device-local (never included in exports or synced Gist data).
 */
export function getGitHubToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setGitHubToken(token) {
  try {
    const trimmed = String(token || '').trim();
    if (!trimmed) localStorage.removeItem(TOKEN_KEY);
    else localStorage.setItem(TOKEN_KEY, trimmed);
  } catch {
    // Ignore
  }
}
