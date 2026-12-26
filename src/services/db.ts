/** Minimal promise-based IndexedDB + OPFS persistence layer. */

export const DB_NAME = 'mata-sound'
export const DB_VERSION = 2

export const STORES = {
  tracks: 'tracks',
  playlists: 'playlists',
  smartPlaylists: 'smartPlaylists',
  history: 'history',
  settings: 'settings',
  overrides: 'overrides',
  assets: 'assets',
  /** Captured Groove Circuit drum loops (metadata + stereo Float32 PCM). */
  grooveLoops: 'grooveLoops',
  kv: 'kv',
} as const

let dbPromise: Promise<IDBDatabase> | null = null

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'))
  })
  return dbPromise
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(store, mode)
        const request = fn(transaction.objectStore(store))
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error(`IndexedDB error in ${store}`))
        transaction.onerror = () => reject(transaction.error ?? new Error(`IndexedDB transaction error in ${store}`))
      }),
  )
}

export function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>)
}

export function idbGetAll<T>(store: string): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>)
}

export function idbPut<T>(store: string, value: T): Promise<IDBValidKey> {
  return tx<IDBValidKey>(store, 'readwrite', (s) => s.put(value))
}

export function idbDelete(store: string, key: string): Promise<undefined> {
  return tx<undefined>(store, 'readwrite', (s) => s.delete(key) as IDBRequest<undefined>)
}

export function idbClear(store: string): Promise<undefined> {
  return tx<undefined>(store, 'readwrite', (s) => s.clear() as IDBRequest<undefined>)
}

/** Save/load a singleton value in the kv store. */
export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  try {
    const rec = await idbGet<{ id: string; value: T }>(STORES.kv, key)
    return rec ? rec.value : fallback
  } catch {
    return fallback
  }
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  try {
    await idbPut(STORES.kv, { id: key, value })
  } catch (err) {
    console.warn('[db] kvSet failed', key, err)
  }
}

/* ------------------------------------------------------------------ */
/* OPFS asset store (original audio files), IndexedDB fallback         */
/* ------------------------------------------------------------------ */

export interface AssetStoreBackend {
  save(id: string, file: Blob): Promise<void>
  load(id: string): Promise<Blob | null>
  remove(id: string): Promise<void>
  backend: 'opfs' | 'indexeddb'
}

function opfsSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.storage && typeof navigator.storage.getDirectory === 'function'
}

async function opfsDir(create = true): Promise<FileSystemDirectoryHandle | null> {
  if (!opfsSupported()) return null
  try {
    const root = await navigator.storage.getDirectory()
    return await root.getDirectoryHandle('assets', { create })
  } catch {
    return null
  }
}

let cachedBackend: 'opfs' | 'indexeddb' | null = null

export const assetStore: AssetStoreBackend = {
  get backend() {
    return cachedBackend ?? (opfsSupported() ? 'opfs' : 'indexeddb')
  },
  async save(id: string, file: Blob): Promise<void> {
    const dir = await opfsDir(true)
    if (dir) {
      try {
        const handle = await dir.getFileHandle(id, { create: true })
        const writable = await handle.createWritable()
        await writable.write(file)
        await writable.close()
        cachedBackend = 'opfs'
        return
      } catch (err) {
        console.warn('[assets] OPFS write failed, falling back to IndexedDB', err)
      }
    }
    await idbPut(STORES.assets, { id, blob: file })
    cachedBackend = 'indexeddb'
  },
  async load(id: string): Promise<Blob | null> {
    const dir = await opfsDir(false)
    if (dir) {
      try {
        const handle = await dir.getFileHandle(id)
        const f = await handle.getFile()
        cachedBackend = 'opfs'
        return f
      } catch {
        // fall through to IndexedDB
      }
    }
    try {
      const rec = await idbGet<{ id: string; blob: Blob }>(STORES.assets, id)
      return rec?.blob ?? null
    } catch {
      return null
    }
  },
  async remove(id: string): Promise<void> {
    const dir = await opfsDir(false)
    if (dir) {
      try {
        await dir.removeEntry(id)
      } catch {
        // not present in OPFS
      }
    }
    try {
      await idbDelete(STORES.assets, id)
    } catch {
      // ignore
    }
  },
}
