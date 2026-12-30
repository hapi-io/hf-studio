const DB_NAME = 'hf_studio_draft_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'drafts';

/**
 * Strictly scoped temporary IndexedDB draft recovery cache for authenticated editing sessions.
 * - Hard no-op in Demo mode (zero local persistence for Demo sandbox).
 * - Never acts as server source of truth; cleared upon successful server save.
 * - Keys are scoped by `${userScope}:${documentId}` so accounts never collide.
 * - Gracefully degrades to no-op when IndexedDB is unavailable or blocked.
 */
export function createLocalDraftCache({
  userScope = '',
  documentId = '',
  isDemo = false,
  isReadOnly = false,
  indexedDBRef = typeof globalThis !== 'undefined' ? globalThis.indexedDB : null,
} = {}) {
  const cleanUser = String(userScope || '').trim();
  const cleanDoc = String(documentId || '').trim();
  const enabled = Boolean(!isDemo && !isReadOnly && cleanUser && cleanDoc && indexedDBRef && typeof indexedDBRef.open === 'function');
  const storageKey = enabled ? `${cleanUser}:${cleanDoc}` : '';
  let dbPromise = null;

  function openDb() {
    if (!enabled) return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDBRef.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function saveDraft({ serializedSnapshot, baseRevision, hash }) {
    if (!enabled || typeof serializedSnapshot !== 'string' || !serializedSnapshot) return false;
    const db = await openDb();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          key: storageKey,
          userScope: cleanUser,
          documentId: cleanDoc,
          baseRevision: Number(baseRevision || 0),
          hash: String(hash || ''),
          serializedSnapshot,
          updatedAt: Date.now(),
        });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function readDraft() {
    if (!enabled) return null;
    const db = await openDb();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(storageKey);
        req.onsuccess = () => {
          const rec = req.result || null;
          if (!rec || rec.userScope !== cleanUser || rec.documentId !== cleanDoc) {
            resolve(null);
            return;
          }
          resolve(rec);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function clearDraft() {
    if (!enabled) return false;
    const db = await openDb();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(storageKey);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  function close() {
    if (!dbPromise) return;
    dbPromise.then((db) => {
      try {
        db?.close?.();
      } catch {
        // ignore close errors
      }
    });
    dbPromise = null;
  }

  return {
    enabled,
    saveDraft,
    readDraft,
    clearDraft,
    close,
  };
}
