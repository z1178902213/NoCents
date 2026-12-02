import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { realApi } from './api/client';
import { deletePendingRecognition, listPendingRecognitions, pendingFiles, savePendingRecognition } from './api/offline';
import type { BusinessApi } from './api/client';
import { demoApi } from './demo/demoApi';
import { applyTheme } from './theme/themes';
import { newId } from './utils/money';
import type { Account, AccountRecord, AppPreferences, Book, PageName, RecognitionTask, RecordQuery, Route } from './types';

const PREFS_KEY = 'jianzhang:preferences:v1';

const defaultPreferences: AppPreferences = {
  serverUrl: import.meta.env.VITE_DEFAULT_SERVER_URL || '',
  accessKey: '',
  theme: 'mist-blue',
  selectedBookId: '',
  demoMode: false,
};

interface ToastMessage {
  id: number;
  text: string;
  tone: 'default' | 'success' | 'error';
}

interface DraftRecognition {
  taskId: string;
  files: File[];
  previews: string[];
}

interface AppContextValue {
  api: BusinessApi;
  preferences: AppPreferences;
  updatePreferences: (input: Partial<AppPreferences>) => void;
  books: Book[];
  book: Book | null;
  accounts: Account[];
  records: AccountRecord[];
  tasks: RecognitionTask[];
  pendingCount: number;
  loading: boolean;
  connection: 'checking' | 'online' | 'offline' | 'demo';
  connectionMessage: string;
  route: Route;
  navigate: (name: PageName, id?: string, recordPreset?: Partial<RecordQuery>) => void;
  goBack: () => void;
  switchBook: (id: string) => void;
  refreshBooks: () => Promise<void>;
  refreshBook: () => Promise<void>;
  enterDemo: () => void;
  exitDemo: () => void;
  startRecognition: (files: File[], note?: string, existingImages?: string[], localTaskId?: string) => Promise<void>;
  drafts: Record<string, DraftRecognition>;
  dismissedSources: string[];
  dismissSources: (ids: string[]) => void;
  toast: ToastMessage | null;
  dismissToast: () => void;
  notify: (text: string, tone?: ToastMessage['tone']) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function loadPreferences(): AppPreferences {
  try {
    return { ...defaultPreferences, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return defaultPreferences;
  }
}

function dismissedKey(bookId: string) {
  return `jianzhang:dismissed:${bookId}`;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<AppPreferences>(loadPreferences);
  const [books, setBooks] = useState<Book[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [records, setRecords] = useState<AccountRecord[]>([]);
  const [tasks, setTasks] = useState<RecognitionTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] = useState<AppContextValue['connection']>('checking');
  const [connectionMessage, setConnectionMessage] = useState('');
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [reloadToken, setReloadToken] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, DraftRecognition>>({});
  const [dismissedSources, setDismissedSources] = useState<string[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const history = useRef<Route[]>([]);
  const requestGeneration = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const api = preferences.demoMode ? demoApi : realApi;
  const book = books.find((item) => item.id === preferences.selectedBookId) || null;
  const bookRef = useRef(book?.id || '');
  bookRef.current = book?.id || '';

  useEffect(() => {
    realApi.configure(preferences.serverUrl, preferences.accessKey);
    applyTheme(preferences.theme);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(preferences));
    } catch {
      // Storage can be unavailable in private browsing; the app remains usable in memory.
    }
  }, [preferences]);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = null;
    setToast(null);
  }, []);
  const notify = useCallback((text: string, tone: ToastMessage['tone'] = 'default') => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text, tone });
    toastTimer.current = setTimeout(dismissToast, tone === 'error' ? 8000 : 4000);
  }, [dismissToast]);

  const updatePreferences = useCallback((input: Partial<AppPreferences>) => {
    setPreferences((previous) => ({ ...previous, ...input }));
  }, []);

  const navigate = useCallback((name: PageName, id?: string, recordPreset?: Partial<RecordQuery>) => {
    setRoute((previous) => {
      if (previous.name !== name || previous.id !== id) history.current.push(previous);
      return { name, id, recordPreset };
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const goBack = useCallback(() => {
    const previous = history.current.pop();
    setRoute(previous || { name: 'home' });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const refreshBooks = useCallback(async () => {
    if (!preferences.demoMode) setConnection('checking');
    try {
      const nextBooks = await api.listBooks();
      setBooks(nextBooks);
      setConnection(preferences.demoMode ? 'demo' : 'online');
      setConnectionMessage('');
      setPreferences((previous) => {
        if (nextBooks.some((item) => item.id === previous.selectedBookId)) return previous;
        return { ...previous, selectedBookId: nextBooks[0]?.id || '' };
      });
    } catch (error) {
      setBooks([]);
      setConnection(preferences.demoMode ? 'demo' : 'offline');
      setConnectionMessage(error instanceof Error ? error.message : '服务器连接失败');
      setPreferences((previous) => ({ ...previous, selectedBookId: '' }));
    }
  }, [api, preferences.demoMode]);

  useEffect(() => {
    void refreshBooks();
  }, [refreshBooks, preferences.serverUrl, preferences.accessKey]);

  useEffect(() => {
    const generation = ++requestGeneration.current;
    setAccounts([]);
    setRecords([]);
    setTasks([]);
    setDismissedSources([]);
    if (!book) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const stored = JSON.parse(localStorage.getItem(dismissedKey(book.id)) || '[]');
      if (Array.isArray(stored)) setDismissedSources(stored);
    } catch {
      setDismissedSources([]);
    }
    Promise.all([
      api.listAccounts(book.id),
      api.listRecords(book.id),
      api.listTasks(book.id),
      listPendingRecognitions(book.id).catch(() => []),
    ])
      .then(([nextAccounts, nextRecords, nextTasks, pending]) => {
        if (generation !== requestGeneration.current) return;
        setAccounts(nextAccounts.filter((item) => item.book_id === book.id));
        setRecords(nextRecords.filter((item) => item.book_id === book.id));
        const offlineTasks: RecognitionTask[] = pending.map((item) => ({
          id: item.id,
          book_id: item.bookId,
          status: 'failed',
          images: item.existingImages,
          note: item.note,
          result: [],
          error: '连接失败，图片已保存在本机。联网后可重试。',
          created_at: item.createdAt,
        }));
        setTasks([...nextTasks.filter((item) => item.book_id === book.id), ...offlineTasks]);
        if (pending.length) {
          setDrafts((previous) => {
            const next = { ...previous };
            for (const item of pending) {
              const files = pendingFiles(item);
              next[item.id] = { taskId: item.id, files, previews: files.map((file) => URL.createObjectURL(file)) };
            }
            return next;
          });
        }
        if (!preferences.demoMode) setConnection('online');
      })
      .catch((error) => {
        if (generation !== requestGeneration.current) return;
        setConnectionMessage(error instanceof Error ? error.message : '账本加载失败');
        if (!preferences.demoMode) setConnection('offline');
      })
      .finally(() => {
        if (generation === requestGeneration.current) setLoading(false);
      });
  }, [api, book, preferences.demoMode, reloadToken]);

  const refreshBook = useCallback(async () => {
    setReloadToken((value) => value + 1);
  }, []);

  const switchBook = useCallback(
    (id: string) => {
      if (!books.some((item) => item.id === id)) return;
      history.current = [];
      setRoute({ name: 'home' });
      updatePreferences({ selectedBookId: id });
    },
    [books, updatePreferences],
  );

  const enterDemo = useCallback(() => {
    demoApi.enable();
    history.current = [];
    setRoute({ name: 'home' });
    setPreferences((previous) => ({ ...previous, demoMode: true, selectedBookId: 'demo-book' }));
  }, []);

  const exitDemo = useCallback(() => {
    history.current = [];
    setBooks([]);
    setAccounts([]);
    setRecords([]);
    setTasks([]);
    setRoute({ name: 'home' });
    setPreferences((previous) => ({ ...previous, demoMode: false, selectedBookId: '' }));
  }, []);

  const startRecognition = useCallback(
    async (files: File[], note = '', existingImages: string[] = [], localTaskId?: string) => {
      if (!book) {
        notify('请先新建账本', 'error');
        navigate('books');
        return;
      }
      if (!files.length && !existingImages.length) {
        notify('请选择至少一张图片', 'error');
        return;
      }
      const sourceBookId = book.id;
      setLoading(true);
      try {
        const task = await api.recognize(sourceBookId, files, note, existingImages);
        if (task.book_id !== sourceBookId) throw new Error('识别任务账本不匹配');
        if (localTaskId) await deletePendingRecognition(localTaskId).catch(() => undefined);
        if (bookRef.current !== sourceBookId) {
          notify('识别任务已在原账本中创建', 'success');
          return;
        }
        setDrafts((previous) => {
          const next = { ...previous };
          // Successful uploads already have server image URLs. Only the demo
          // needs local previews; failed uploads are retained in the catch path.
          if (preferences.demoMode) {
            next[task.id] = {
              taskId: task.id,
              files,
              previews: files.map((file) => URL.createObjectURL(file)),
            };
          }
          if (localTaskId) {
            previous[localTaskId]?.previews.forEach((url) => URL.revokeObjectURL(url));
            delete next[localTaskId];
          }
          return next;
        });
        setTasks((previous) => [task, ...previous.filter((item) => item.id !== task.id && item.id !== localTaskId)]);
        navigate('recognition', task.id);
        if (preferences.demoMode) notify('示例模式不会生成模拟识别结果', 'default');
      } catch (error) {
        const localId = localTaskId || `local-${newId()}`;
        let persisted = false;
        try {
          await savePendingRecognition({
            id: localId,
            bookId: sourceBookId,
            note,
            existingImages,
            files: files.map((file) => ({ name: file.name, type: file.type, blob: file })),
            createdAt: new Date().toISOString(),
          });
          persisted = true;
        } catch {
          // Files still remain in the in-memory draft below.
        }
        if (bookRef.current !== sourceBookId) {
          notify('原账本的图片已保存，可稍后重试', 'error');
          return;
        }
        const localTask: RecognitionTask = {
          id: localId,
          book_id: sourceBookId,
          status: 'failed',
          images: existingImages,
          note,
          result: [],
          error: persisted ? '上传未完成，图片已保存在本机。联网后点重试。' : '上传未完成，图片仅保留在本次会话，请勿关闭页面后重试。',
          created_at: new Date().toISOString(),
        };
        setDrafts((previous) => ({
          ...previous,
          [localId]: { taskId: localId, files, previews: files.map((file) => URL.createObjectURL(file)) },
        }));
        setTasks((previous) => [localTask, ...previous.filter((item) => item.id !== localId)]);
        navigate('recognition', localId);
        notify(error instanceof Error ? `${error.message}；图片已保留` : '上传失败，图片已保留', 'error');
      } finally {
        setLoading(false);
      }
    },
    [api, book, navigate, notify, preferences.demoMode],
  );

  const dismissSources = useCallback(
    (ids: string[]) => {
      if (!book || !ids.length) return;
      setDismissedSources((previous) => {
        const next = [...new Set([...previous, ...ids])];
        try {
          localStorage.setItem(dismissedKey(book.id), JSON.stringify(next));
        } catch {
          // Keep dismissal in memory when storage is full.
        }
        return next;
      });
    },
    [book],
  );

  const pendingCount = useMemo(() => {
    const submitted = new Set(records.map((record) => record.source_id).filter(Boolean));
    const ignored = new Set(dismissedSources);
    return tasks.reduce(
      (count, task) => count + task.result.filter((candidate) => !submitted.has(candidate.source_id) && !ignored.has(candidate.source_id)).length,
      0,
    );
  }, [dismissedSources, records, tasks]);

  const value: AppContextValue = {
    api,
    preferences,
    updatePreferences,
    books,
    book,
    accounts,
    records,
    tasks,
    pendingCount,
    loading,
    connection,
    connectionMessage,
    route,
    navigate,
    goBack,
    switchBook,
    refreshBooks,
    refreshBook,
    enterDemo,
    exitDemo,
    startRecognition,
    drafts,
    dismissedSources,
    dismissSources,
    toast,
    dismissToast,
    notify,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used within AppProvider');
  return value;
}
