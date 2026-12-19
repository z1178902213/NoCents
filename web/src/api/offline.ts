import type { DateContext } from '../types';

const DB_NAME = 'jianzhang-offline';
const STORE_NAME = 'pending-recognition';

export interface PendingRecognition {
  id: string;
  bookId: string;
  note: string;
  existingImages: string[];
  dateContext?: DateContext;
  replacesTaskId?: string;
  files: { name: string; type: string; blob: Blob }[];
  createdAt: string;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error('当前环境不支持本机图片存储'));
    const request = indexedDB.open(DB_NAME, 1);
    request.onerror = () => reject(request.error || new Error('本机存储打开失败'));
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('bookId', 'bookId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
  });
}

export async function savePendingRecognition(task: PendingRecognition): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(task);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('图片保存失败'));
  });
  database.close();
}

export async function listPendingRecognitions(bookId: string): Promise<PendingRecognition[]> {
  const database = await openDatabase();
  const result = await new Promise<PendingRecognition[]>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).index('bookId').getAll(bookId);
    request.onsuccess = () => resolve(request.result as PendingRecognition[]);
    request.onerror = () => reject(request.error || new Error('待处理图片读取失败'));
  });
  database.close();
  return result;
}

export async function deletePendingRecognition(id: string): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('待处理图片清理失败'));
  });
  database.close();
}

export function pendingFiles(task: PendingRecognition): File[] {
  // Dates are carried separately. Never use the time of this reconstruction as evidence.
  return task.files.map((file) => new File([file.blob], file.name, { type: file.type, lastModified: 0 }));
}
