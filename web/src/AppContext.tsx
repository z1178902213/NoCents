import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { realApi } from './api/client';
import { deletePendingRecognition, listPendingRecognitions, pendingFiles, savePendingRecognition } from './api/offline';
import type { BusinessApi } from './api/client';
import { demoApi } from './demo/demoApi';
import { applyTheme } from './theme/themes';
import { loadDisplaySize, standardDisplaySize } from './theme/displaySize';
import { newId } from './utils/money';
import type { Account, AccountRecord, AppPreferences, Book, PageName, RecognitionTask, RecordQuery, Route } from './types';

const PREFS_KEY = 'jianzhang:preferences:v1';

const defaultPreferences: AppPreferences = {
  serverUrl: import.meta.env.VITE_DEFAULT_SERVER_URL || '',
  accessKey: '',
  theme: 'ro',
  displaySize: standardDisplaySize,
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
  replacesTaskId?: string;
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
  startRecognition: (files: File[], note?: string, existingImages?: string[], previousTaskId?: string) => Promise<void>;
  updateRecognitionTask: (task: RecognitionTask) => void;
  finishRecognitionTask: (task: RecognitionTask) => void;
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
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { ...defaultPreferences, ...saved, displaySize: loadDisplaySize(saved?.displaySize) };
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
  const [serverTasks, setServerTasks] = useState<RecognitionTask[]>([]);
  const [deviceTasks, setDeviceTasks] = useState<RecognitionTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] = useState<AppContextValue['connection']>('checking');
  const [connectionMessage, setConnectionMessage] = useState('');
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const routeRef = useRef(route);
  routeRef.current = route;
  const [reloadToken, setReloadToken] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, DraftRecognition>>({});
  const draftStore = useRef<Record<string, DraftRecognition>>({});
  const completedUploads = useRef(new Set<string>());
  const [dismissedSources, setDismissedSources] = useState<string[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const history = useRef<{ route: Route; scrollY: number }[]>([]);
  const restoreScroll = useRef<number | null>(null);
  const requestGeneration = useRef(0);
  const booksRequestGeneration = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const api = preferences.demoMode ? demoApi : realApi;
  const book = books.find((item) => item.id === preferences.selectedBookId) || null;
  const bookRef = useRef(book?.id || '');
  bookRef.current = book?.id || '';
  const tasks = useMemo(() => {
    const replaced = new Set(deviceTasks.filter(item => item.book_id === book?.id).map(item => drafts[item.id]?.replacesTaskId));
    return [...deviceTasks, ...serverTasks].filter(item =>
      item.book_id === book?.id && !replaced.has(item.id) && !dismissedSources.includes(`task:${item.id}`)
    );
  }, [book?.id, deviceTasks, dismissedSources, drafts, serverTasks]);
  const replaceDraft = useCallback((id: string, files?: File[], replacesTaskId?: string) => {
    draftStore.current[id]?.previews.forEach(url => URL.revokeObjectURL(url));
    if (files) draftStore.current[id] = { taskId: id, files, previews: files.map(file => URL.createObjectURL(file)), replacesTaskId };
    else delete draftStore.current[id];
    setDrafts({ ...draftStore.current });
  }, []);
  useEffect(() => () => {
    for (const draft of Object.values(draftStore.current)) draft.previews.forEach(url => URL.revokeObjectURL(url));
    draftStore.current = {};
  }, []);
  const updateRecognitionTask = useCallback((next: RecognitionTask) => {
    if (bookRef.current === next.book_id) {
      setServerTasks(previous => [next, ...previous.filter(item => item.id !== next.id)]);
    }
  }, []);

  useLayoutEffect(() => {
    document.documentElement.style.fontSize = `${preferences.displaySize / 16 * 100}%`;
  }, [preferences.displaySize]);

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
    const previous = routeRef.current;
    if (previous.name !== name || previous.id !== id) {
      history.current.push({ route: previous, scrollY: window.scrollY });
    }
    restoreScroll.current = name === 'record' ? null : 0;
    const next = { name, id, recordPreset };
    routeRef.current = next;
    setRoute(next);
  }, []);

  const goBack = useCallback(() => {
    const closingDetail = routeRef.current.name === 'record';
    const entry = history.current.pop();
    const previous = entry?.route || { name: 'home' as const };
    restoreScroll.current = closingDetail ? null : entry?.scrollY || 0;
    routeRef.current = previous;
    setRoute(previous);
  }, []);

  useLayoutEffect(() => {
    if (restoreScroll.current === null) return;
    window.scrollTo({ top: restoreScroll.current, behavior: 'instant' });
    restoreScroll.current = null;
  }, [route]);

  const refreshBooks = useCallback(async () => {
    const generation = ++booksRequestGeneration.current;
    if (!preferences.demoMode) setConnection('checking');
    try {
      const nextBooks = await api.listBooks();
      if (generation !== booksRequestGeneration.current) return;
      setBooks(nextBooks);
      setConnection(preferences.demoMode ? 'demo' : 'online');
      setConnectionMessage('');
      setPreferences((previous) => {
        if (nextBooks.some((item) => item.id === previous.selectedBookId)) return previous;
        return { ...previous, selectedBookId: nextBooks[0]?.id || '' };
      });
    } catch (error) {
      if (generation !== booksRequestGeneration.current) return;
      setBooks([]);
      setConnection(preferences.demoMode ? 'demo' : 'offline');
      setConnectionMessage(error instanceof Error ? error.message : '服务器连接失败');
      setPreferences((previous) => ({ ...previous, selectedBookId: '' }));
    }
  }, [api, preferences.demoMode, preferences.serverUrl, preferences.accessKey]);

  useEffect(() => {
    setBooks([]);
    setAccounts([]);
    setRecords([]);
    setServerTasks([]);
    void refreshBooks();
    return () => {
      booksRequestGeneration.current++;
      requestGeneration.current++;
    };
  }, [refreshBooks]);

  useEffect(() => {
    const generation = ++requestGeneration.current;
    setAccounts([]);
    setRecords([]);
    setServerTasks(previous => previous.filter(item => item.book_id === book?.id));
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
    void listPendingRecognitions(book.id).then(pending => {
      if (generation !== requestGeneration.current) return;
      const restored: RecognitionTask[] = [];
      for (const item of pending) {
        if (completedUploads.current.has(item.id) || draftStore.current[item.id]) continue;
        replaceDraft(item.id, pendingFiles(item), item.replacesTaskId);
        restored.push({ id: item.id, book_id: item.bookId, status: 'failed', images: item.existingImages,
          note: item.note, result: [], error: '图片已保存在本机，可联网后重试。', created_at: item.createdAt });
      }
      if (restored.length) setDeviceTasks(previous => [...previous, ...restored]);
    }).catch(() => undefined);
    Promise.all([
      api.listAccounts(book.id),
      api.listRecords(book.id),
      api.listTasks(book.id),
    ])
      .then(([nextAccounts, nextRecords, nextTasks]) => {
        if (generation !== requestGeneration.current) return;
        setAccounts(nextAccounts.filter((item) => item.book_id === book.id));
        setRecords(nextRecords.filter((item) => item.book_id === book.id));
        setServerTasks(previous => [
          ...previous.filter(item => item.book_id === book.id && !nextTasks.some(next => next.id === item.id)),
          ...nextTasks.filter(item => item.book_id === book.id),
        ]);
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
  }, [api, book, preferences.demoMode, reloadToken, replaceDraft]);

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
    setServerTasks([]);
    setRoute({ name: 'home' });
    setPreferences((previous) => ({ ...previous, demoMode: false, selectedBookId: '' }));
  }, []);

  const dismissBookSources = useCallback((bookId: string, ids: string[]) => {
    if (!ids.length) return;
    const key = dismissedKey(bookId);
    let stored: string[] = [];
    try {
      const value = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(value)) stored = value;
      localStorage.setItem(key, JSON.stringify([...new Set([...stored, ...ids])]));
    } catch {
      // The active session still remembers dismissed sources without storage.
    }
    if (bookRef.current === bookId) setDismissedSources(previous => [...new Set([...previous, ...stored, ...ids])]);
  }, []);
  const dismissSources = useCallback((ids: string[]) => {
    if (book) dismissBookSources(book.id, ids);
  }, [book, dismissBookSources]);
  const finishRecognitionTask = useCallback((task: RecognitionTask) => {
    const predecessor = draftStore.current[task.id]?.replacesTaskId;
    dismissBookSources(task.book_id, [`task:${task.id}`, ...(predecessor ? [`task:${predecessor}`] : [])]);
    replaceDraft(task.id);
    if (task.id.startsWith('local-')) {
      completedUploads.current.add(task.id);
      setDeviceTasks(previous => previous.filter(item => item.id !== task.id));
      void deletePendingRecognition(task.id).catch(() => undefined);
    }
  }, [dismissBookSources, replaceDraft]);

  const startRecognition = useCallback(
    async (files: File[], note = '', existingImages: string[] = [], previousTaskId?: string) => {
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
      const localId = previousTaskId?.startsWith('local-') ? previousTaskId : `local-${newId()}`;
      const replacesTaskId = previousTaskId === localId ? draftStore.current[localId]?.replacesTaskId : previousTaskId;
      const pending: RecognitionTask = {
        id: localId, book_id: sourceBookId, status: 'queued', images: existingImages,
        note, result: [], error: null, created_at: new Date().toISOString(),
      };
      replaceDraft(localId, files, replacesTaskId);
      setDeviceTasks(previous => [pending, ...previous.filter(item => item.id !== localId)]);
      navigate('recognition', localId);

      try {
        const task = await api.recognize(sourceBookId, files, note, existingImages);
        if (task.book_id !== sourceBookId) throw new Error('识别任务账本不匹配');
        completedUploads.current.add(localId);
        if (replacesTaskId) dismissBookSources(sourceBookId, [`task:${replacesTaskId}`]);
        if (preferences.demoMode && files.length) replaceDraft(task.id, files);
        updateRecognitionTask(task);
        setDeviceTasks(previous => previous.filter(item => item.id !== localId));
        const replaceRoute = (value: Route): Route =>
          value.name === 'recognition' && value.id === localId ? { ...value, id: task.id } : value;
        history.current = history.current.map(entry => ({ ...entry, route: replaceRoute(entry.route) }));
        if (bookRef.current === sourceBookId && routeRef.current.name === 'recognition' && routeRef.current.id === localId) {
          const next = replaceRoute(routeRef.current);
          routeRef.current = next;
          setRoute(next);
        }
        replaceDraft(localId);
        if (previousTaskId === localId) await deletePendingRecognition(localId).catch(() => undefined);
      } catch (reason) {
        let persisted = false;
        try {
          await savePendingRecognition({
            id: localId, bookId: sourceBookId, note, existingImages, replacesTaskId,
            files: files.map(file => ({ name: file.name, type: file.type, blob: file })),
            createdAt: pending.created_at,
          });
          persisted = true;
        } catch {
          // The files and their previews are still in the device task.
        }
        const detail = reason instanceof Error ? reason.message : '上传未完成';
        const failed: RecognitionTask = {
          ...pending, status: 'failed',
          error: `${detail}。${persisted ? '图片已保存在本机，可稍后重试。' : '图片保留在本次会话，请保持页面打开。'}`,
        };
        setDeviceTasks(previous => [failed, ...previous.filter(item => item.id !== localId)]);
        if (bookRef.current === sourceBookId && routeRef.current.id !== localId) notify('上传未完成，图片已保留', 'error');
      }
    },
    [api, book, dismissBookSources, navigate, notify, preferences.demoMode, replaceDraft, updateRecognitionTask],
  );

  const backgroundTaskIds = tasks.filter(item =>
    !item.id.startsWith('local-') && (item.status === 'queued' || item.status === 'processing') &&
    !(route.name === 'recognition' && item.id === route.id)
  ).map(item => item.id).sort().join(',');
  useEffect(() => {
    if (!backgroundTaskIds || !book) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await Promise.allSettled(backgroundTaskIds.split(',').map(async id => {
        const next = await api.getTask(book.id, id);
        if (active && next.book_id === book.id && (next.status === 'done' || next.status === 'failed')) {
          updateRecognitionTask(next);
        }
      }));
      if (active) timer = setTimeout(poll, 3500);
    };
    timer = setTimeout(poll, 1800);
    return () => { active = false; clearTimeout(timer); };
  }, [api, backgroundTaskIds, book, updateRecognitionTask]);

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
    updateRecognitionTask,
    finishRecognitionTask,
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

export function RouteView({ route, children }: { route: Route; children: ReactNode }) {
  const value = useApp();
  return <AppContext.Provider value={{ ...value, route }}>{children}</AppContext.Provider>;
}
