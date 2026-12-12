// Keep downloaded copies separate from the offline upload queue. The index is
// deliberately small so settings and eviction never have to read the blobs.
const STORE = 'receipts';
const INDEX = 'sizes';
const MAX_BYTES = 128 * 1024 * 1024;
const MAX_ENTRIES = 512;
type Size = { key: string; bytes: number };
type Images = { original: Blob; preview?: Blob };
type Resource = Images & { key?: string; users: number; previewUrl?: string; originalUrl?: string };
export type ImageHandle = { url: string; release: () => void; invalidate: () => void };

let database: Promise<IDBDatabase> | undefined;
let generation = 0;
const active = new Map<string, Promise<Resource>>();
const listeners = new Set<() => void>();
const sizeListeners = new Set<(bytes: number) => void>();

export function imageCacheGeneration() {
  return generation;
}

export function onImageCacheCleared(callback: () => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

export function onImageCacheSizeChange(callback: (bytes: number) => void) {
  sizeListeners.add(callback);
  return () => { sizeListeners.delete(callback); };
}

function openCache() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('jianzhang-image-cache', 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); database = undefined; };
        db.onclose = () => { database = undefined; };
        resolve(db);
      };
    });
    database.catch(() => { database = undefined; });
  }
  return database;
}

async function read<T>(key: string): Promise<T | undefined> {
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function total(sizes: Size[]) {
  return sizes.reduce((sum, entry) => sum + entry.bytes, 0);
}

async function update(key: string, version: number, images?: Images) {
  const bytes = images ? images.original.size + (images.preview?.size || 0) : 0;
  if (bytes > MAX_BYTES) return;
  const db = await openCache();
  if (version !== generation) return;
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore(STORE);
    const request = store.get(INDEX);
    request.onsuccess = () => {
      const sizes = ((request.result || []) as Size[]).filter(entry => entry.key !== key);
      if (images) {
        let used = total(sizes);
        while (sizes.length >= MAX_ENTRIES || used + bytes > MAX_BYTES) {
          const oldest = sizes.shift()!;
          store.delete(oldest.key);
          used -= oldest.bytes;
        }
        store.put(images, key);
        sizes.push({ key, bytes });
      } else store.delete(key);
      store.put(sizes, INDEX);
      tx.oncomplete = () => {
        if (version === generation) sizeListeners.forEach(listener => listener(total(sizes)));
        resolve();
      };
    };
  });
}

export async function getImageCacheSize() {
  return total(await read<Size[]>(INDEX) || []);
}

export async function clearImageCache() {
  // Existing views keep their URLs until unmount. Late downloads must not refill the store.
  generation++;
  active.clear();
  const db = await openCache();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.objectStore(STORE).clear();
  });
  listeners.forEach(callback => callback());
  sizeListeners.forEach(listener => listener(0));
}

async function storageKey(identity: string) {
  const bytes = new TextEncoder().encode(identity);
  // Chromium does not expose subtle on a LAN page served over HTTP.
  const hash = globalThis.crypto?.subtle
    ? await crypto.subtle.digest('SHA-256', bytes)
    : (await import('@noble/hashes/sha2')).sha256(bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Decode large camera photos one at a time outside the UI thread.
let previewQueue = Promise.resolve();
function makePreview(original: Blob): Promise<Blob | undefined> {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return Promise.resolve(undefined);
  const work = previewQueue.then(() => new Promise<Blob | undefined>(resolve => {
    const worker = new Worker(new URL('./imagePreview.worker.ts', import.meta.url), { type: 'module' });
    const finish = (preview?: Blob) => {
      clearTimeout(timeout);
      worker.terminate();
      resolve(preview);
    };
    const timeout = setTimeout(() => finish(), 10000);
    worker.onmessage = event => finish(event.data);
    worker.onerror = () => finish();
    worker.postMessage(original);
  })).catch(() => undefined);
  previewQueue = work.then(() => undefined);
  return work;
}

async function load(identity: string, version: number, download: () => Promise<Blob>): Promise<Resource> {
  // If hashing fails, share live requests without writing credentials to disk.
  const key = await storageKey(identity).catch(() => undefined);
  const saved = key && await read<Images>(key).catch(() => undefined);
  if (saved && saved.original?.size) return { ...saved, key, users: 0 };
  const original = await download();
  if (!original.size) throw new Error('图片为空');
  const preview = await makePreview(original);
  if (key) await update(key, version, { original, preview }).catch(() => undefined);
  return { original, preview, key, users: 0 };
}

export async function acquireImage(identity: string, fullSize: boolean, download: () => Promise<Blob>): Promise<ImageHandle> {
  const version = generation;
  const pending = active.get(identity) || load(identity, version, download);
  active.set(identity, pending);
  const forget = () => { if (active.get(identity) === pending) active.delete(identity); };
  const resource = await pending.catch(error => { forget(); throw error; });
  const preview = !fullSize && resource.preview;
  const field = preview ? 'previewUrl' : 'originalUrl';
  const url = resource[field] ||= URL.createObjectURL(preview || resource.original);
  resource.users++;
  return {
    url,
    release() {
      if (--resource.users) return;
      forget();
      if (resource.previewUrl) URL.revokeObjectURL(resource.previewUrl);
      if (resource.originalUrl) URL.revokeObjectURL(resource.originalUrl);
    },
    invalidate() {
      forget();
      if (resource.key) void update(resource.key, version).catch(() => undefined);
    },
  };
}
