import { MAX_CACHE_ENTRIES } from '../shared/constants';
import { hashText } from '../shared/hash';
import type { CacheStats, EngineId, TargetLang } from '../shared/types';

const DB_NAME = 'mt_translation_cache';
const DB_VERSION = 1;
const STORE_NAME = 'entries';
const INDEX_LAST_ACCESS = 'by_lastAccess';
const INDEX_LANG_HASH = 'by_langHash';
const VALID_ENGINES = new Set<string>(['youdao', 'google', 'microsoft']);

export interface CacheEntry {
  key: string;
  langHash: string;
  engine: EngineId;
  targetLang: TargetLang;
  text?: string;
  compressedData?: ArrayBuffer;
  compressed?: boolean;
  detectedLang?: string;
  lastAccess: number;
  size: number;
}

export interface CacheHit {
  text: string;
  engine: EngineId;
  detectedLang?: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openCacheDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex(INDEX_LAST_ACCESS, 'lastAccess', { unique: false });
        store.createIndex(INDEX_LANG_HASH, 'langHash', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

async function encodeTextPayload(
  text: string,
  compressCache: boolean,
): Promise<{ text?: string; compressedData?: ArrayBuffer; compressed: boolean; size: number }> {
  const rawBytes = new TextEncoder().encode(text);
  if (!compressCache || rawBytes.byteLength < 96 || typeof CompressionStream === 'undefined') {
    return { text, compressed: false, size: rawBytes.byteLength + 128 };
  }

  try {
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    await writer.write(rawBytes);
    await writer.close();
    const compressedBuf = await new Response(cs.readable).arrayBuffer();
    if (compressedBuf.byteLength < rawBytes.byteLength) {
      return {
        compressedData: compressedBuf,
        compressed: true,
        size: compressedBuf.byteLength + 128,
      };
    }
  } catch {
    // fallback to uncompressed text
  }

  return { text, compressed: false, size: rawBytes.byteLength + 128 };
}

async function decodeTextPayload(entry: CacheEntry): Promise<string | null> {
  if (!entry.compressed) {
    return typeof entry.text === 'string' ? entry.text : null;
  }
  if (!entry.compressedData || typeof DecompressionStream === 'undefined') {
    return null;
  }
  try {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(entry.compressedData));
    await writer.close();
    return await new Response(ds.readable).text();
  } catch {
    return null;
  }
}

export async function getCachedTranslation(
  engine: EngineId,
  targetLang: TargetLang,
  sourceText: string,
  crossEngineCache: boolean,
): Promise<CacheHit | null> {
  try {
    const db = await openCacheDb();
    const hash = await hashText(sourceText);
    const primaryKey = `${engine}:${targetLang}:${hash}`;
    const langHash = `${targetLang}:${hash}`;

    const entry = await new Promise<CacheEntry | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(primaryKey);
      req.onsuccess = () => {
        if (req.result) {
          resolve(req.result as CacheEntry);
          return;
        }
        if (!crossEngineCache) {
          resolve(undefined);
          return;
        }
        const idx = store.index(INDEX_LANG_HASH);
        const idxReq = idx.get(langHash);
        idxReq.onsuccess = () => resolve(idxReq.result as CacheEntry | undefined);
        idxReq.onerror = () => reject(idxReq.error);
      };
      req.onerror = () => reject(req.error);
    });

    if (!entry || !VALID_ENGINES.has(entry.engine)) return null;

    const decoded = await decodeTextPayload(entry);
    if (decoded === null) return null;

    void touchEntry(db, entry);

    return {
      text: decoded,
      engine: entry.engine,
      detectedLang: entry.detectedLang,
    };
  } catch {
    return null;
  }
}

async function touchEntry(db: IDBDatabase, entry: CacheEntry): Promise<void> {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({
      ...entry,
      lastAccess: Date.now(),
    });
  } catch {
    // ignore touch errors
  }
}

export async function putCachedTranslations(
  items: Array<{
    engine: EngineId;
    targetLang: TargetLang;
    sourceText: string;
    translatedText: string;
    detectedLang?: string;
  }>,
  compressCache: boolean,
): Promise<void> {
  if (items.length === 0) return;
  try {
    const db = await openCacheDb();
    const now = Date.now();
    const entries: CacheEntry[] = await Promise.all(
      items.map(async (item) => {
        const hash = await hashText(item.sourceText);
        const payload = await encodeTextPayload(item.translatedText, compressCache);
        return {
          key: `${item.engine}:${item.targetLang}:${hash}`,
          langHash: `${item.targetLang}:${hash}`,
          engine: item.engine,
          targetLang: item.targetLang,
          text: payload.text,
          compressedData: payload.compressedData,
          compressed: payload.compressed,
          detectedLang: item.detectedLang,
          lastAccess: now,
          size: payload.size,
        };
      }),
    );

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const entry of entries) {
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    await evictIfNeeded(db);
  } catch {
    // ignore cache write failures
  }
}

async function evictIfNeeded(db: IDBDatabase): Promise<void> {
  const count = await new Promise<number>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  if (count <= MAX_CACHE_ENTRIES) return;
  const toDelete = count - MAX_CACHE_ENTRIES + 200;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const idx = store.index(INDEX_LAST_ACCESS);
    let deleted = 0;

    const cursorReq = idx.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor || deleted >= toDelete) {
        return;
      }
      cursor.delete();
      deleted++;
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getCacheStats(): Promise<CacheStats> {
  try {
    const db = await openCacheDb();
    return await new Promise<CacheStats>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      let count = 0;
      let estimatedBytes = 0;

      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve({ count, estimatedBytes });
          return;
        }
        count++;
        const val = cursor.value as CacheEntry;
        estimatedBytes += typeof val.size === 'number' ? val.size : 256;
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });
  } catch {
    return { count: 0, estimatedBytes: 0 };
  }
}

export async function clearCache(): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore clear errors
  }
}
