import { useLauncherIcon } from './api/launcherIcon';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { realApi } from './api/client';
import { useStatements } from './api/useStatements';
import { preferStatement } from './utils/statementImages';
import { readBookData, readMainData, type SummaryQuery } from './api/mainRefresh';
import { deletePendingRecognition, listPendingRecognitions, pendingFiles, savePendingRecognition } from './api/offline';
import type { BusinessApi } from './api/client';
import { demoApi } from './demo/demoApi';
import { accentTheme } from './theme/themes';
import { useColorMode } from './theme/useColorMode';
import { loadAppearance, loadColorMode } from './theme/appearance';
import { loadDisplaySize, standardDisplaySize } from './theme/displaySize';
import { newId } from './utils/money';
import { historyAfterNavigation, isMainPage, pageMotion } from './utils/mainNavigation';
import { receiptDateContext } from './utils/receiptDates';
import { reviewKey } from './utils/recognitionStatus';
import type { Account, GoldAccount, AccountRecord, AppPreferences, Book, MainPage, PageName, RecognitionTask, RecordQuery, Route } from './types';

const PREFS_KEY = 'jianzhang:preferences:v1';

const defaultPreferences: AppPreferences = {
  serverUrl: import.meta.env.VITE_DEFAULT_SERVER_URL || '',
  accessKey: '',
  theme: 'ro',
  appearance: loadAppearance(null), colorMode: 'light', reduceTransparency: false,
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
  launcher: ReturnType<typeof useLauncherIcon>;
  api: BusinessApi;
  preferences: AppPreferences;
  updatePreferences: (input: Partial<AppPreferences>) => void;
  books: Book[];
  book: Book | null;
  accounts: Account[];
  rememberAccount: (account: Account) => void;
  receivables: Account[];
  gold: GoldAccount[];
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
  refreshMain: (page: MainPage, signal: AbortSignal) => Promise<void>;
  summaryQueries: Map<PageName, SummaryQuery>;
  enterDemo: () => void;
  exitDemo: () => void;
  statements: ReturnType<typeof useStatements>;
  startStatement: (files: File[], task?: RecognitionTask, note?: string) => void;
  recognizeImages: (files: File[]) => Promise<void>;
  startRecognition: (files: File[], note?: string, existingImages?: string[], previousTaskId?: string) => Promise<void>;
  updateRecognitionTask: (task: RecognitionTask) => void;
  finishRecognitionTasks: (tasks: RecognitionTask[]) => void;
  drafts: Record<string, DraftRecognition>;
  dismissedSources: string[];
  dismissSources: (ids: string[]) => void;
  toast: ToastMessage | null;
  dismissToast: () => void;
  notify: (text: string, tone?: ToastMessage['tone']) => void;
}

const AppContext = createContext<AppContextValue | null>(null);
const SharedContext = createContext<Omit<AppContextValue, 'route'> | null>(null);

function loadPreferences(): AppPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { ...defaultPreferences, ...saved, theme: accentTheme(saved?.theme).id, displaySize: loadDisplaySize(saved?.displaySize), appearance: loadAppearance(saved?.appearance),
      colorMode: loadColorMode(saved?.colorMode), reduceTransparency: saved?.reduceTransparency === true };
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
  const [gold, setGold] = useState<GoldAccount[]>([]);
  const [allAccounts, setAccounts] = useState<Account[]>([]);
  const accounts = useMemo(() => allAccounts.filter(a => a.type !== 'receivable' && a.type !== 'payable'), [allAccounts]);
  const receivables = useMemo(() => allAccounts.filter(a => a.type === 'receivable' || a.type === 'payable'), [allAccounts]);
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
  const motion = useRef<ReturnType<typeof pageMotion>>(null);
  const requestGeneration = useRef(0);
  const booksRequestGeneration = useRef(0);
  const [summaryQueries] = useState(() => new Map<PageName, SummaryQuery>());
  const hydratedBook = useRef<Book | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const api: BusinessApi = preferences.demoMode ? demoApi : realApi;
  const book = books.find((item) => item.id === preferences.selectedBookId) || null;
  const bookRef = useRef(book?.id || '');
  bookRef.current = book?.id || '';
  const rememberAccount = useCallback((account: Account) => {
    if (bookRef.current !== account.book_id) return;
    setAccounts(previous => previous.some(item => item.id === account.id)
      ? previous.map(item => item.id === account.id ? account : item)
      : [...previous, account]);
  }, []);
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

  useColorMode(preferences);

  useLayoutEffect(() => {
    realApi.configure(preferences.serverUrl, preferences.accessKey);
  }, [preferences.serverUrl, preferences.accessKey]);

  useEffect(() => {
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

  const launcher = useLauncherIcon(notify);

  const updatePreferences = useCallback((input: Partial<AppPreferences>) => {
    setPreferences((previous) => ({ ...previous, ...input }));
  }, []);

  const navigate = useCallback((name: PageName, id?: string, recordPreset?: Partial<RecordQuery>) => {
    motion.current = pageMotion(routeRef.current.name, name);
    restoreScroll.current = name === 'record' ? null : 0;
    const next = { name, id, recordPreset };
    history.current = historyAfterNavigation(history.current, routeRef.current, next, window.scrollY);
    routeRef.current = next;
    setRoute(next);
  }, []);

  const goBack = useCallback(() => {
    const closingDetail = routeRef.current.name === 'record';
    const entry = history.current.pop();
    const previous = entry?.route || { name: 'home' as const };
    motion.current = pageMotion(routeRef.current.name, previous.name, true);
    restoreScroll.current = closingDetail ? null : entry?.scrollY || 0;
    routeRef.current = previous;
    setRoute(previous);
  }, []);

  useLayoutEffect(() => {
    if (restoreScroll.current !== null) window.scrollTo({ top: restoreScroll.current, behavior: 'instant' });
    restoreScroll.current = null;
    const direction = motion.current;
    motion.current = null;
    if (!direction || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // WebView can keep reporting the starting transform to accessibility services
    // after a page slide. Keep the controls at their final coordinates throughout.
    const page = document.querySelector<HTMLElement>(isMainPage(route.name) ? '.main-page-viewport' : '.route-background > .page');
    if (!page?.animate) return;
    const animation = page.animate([{ opacity: .5 }, { opacity: 1 }], {
      duration: direction === 'enter' ? 200 : 160, easing: 'cubic-bezier(.2,.78,.22,1)',
    });
    return () => animation.cancel();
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
    setGold([]);
    setAccounts([]);
    setRecords([]);
    setServerTasks([]);
    void refreshBooks();
    return () => {
      booksRequestGeneration.current++;
      requestGeneration.current++;
    };
  }, [refreshBooks]);

  const applyBookData = useCallback((id: string, data: Awaited<ReturnType<typeof readBookData>>) => {
    setGold(data.gold);
    setAccounts(data.accounts);
    setRecords(data.records);
    setServerTasks(previous => [
      ...previous.filter(item => item.book_id === id && !data.tasks.some(next => next.id === item.id)),
      ...data.tasks,
    ]);
  }, []);

  useEffect(() => {
    const generation = ++requestGeneration.current;
    const hydrated = book && book === hydratedBook.current;
    hydratedBook.current = null;
    if (!hydrated) {
      setGold([]);
      setAccounts([]);
      setRecords([]);
      setServerTasks(previous => previous.filter(item => item.book_id === book?.id));
    }
    setDismissedSources([]);
    if (!book) {
      setLoading(false);
      return;
    }
    if (!hydrated) setLoading(true);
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
        restored.push({ id: item.id, book_id: item.bookId, status: 'failed', images: item.existingImages, date_context: item.dateContext,
          note: item.note, result: [], error: '图片已保存在本机，可联网后重试。', created_at: item.createdAt });
      }
      if (restored.length) setDeviceTasks(previous => [...previous, ...restored]);
    }).catch(() => undefined);
    if (hydrated) return;
    readBookData(api, book.id)
      .then(data => {
        if (generation !== requestGeneration.current) return;
        applyBookData(book.id, data);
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
  }, [api, book, preferences.demoMode, reloadToken, replaceDraft, applyBookData]);

  const refreshBook = useCallback(async () => {
    setReloadToken((value) => value + 1);
  }, []);

  // Only fetch valuations while a gold account is visible to this book.
  const waitingForPrice = gold.some(item => !item.price && Number(item.grams) > 0);
  useEffect(() => {
    if (!book || !gold.length || !api.listGold) return;
    const controller = new AbortController();
    let pending = false;
    const poll = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const updated = await api.listGold!(book.id, controller.signal);
        if (!controller.signal.aborted) setGold(updated.filter(item => item.book_id === book.id));
      } catch {
        if (!controller.signal.aborted) {
          const cutoff = Date.now() - 20 * 60_000;
          setGold(previous => previous.some(item => !item.stale && item.fetched_at && Date.parse(item.fetched_at) < cutoff)
            ? previous.map(item => item.fetched_at && Date.parse(item.fetched_at) < cutoff ? { ...item, stale: true } : item)
            : previous);
        }
      }
      finally { pending = false; }
    };
    const timer = window.setInterval(poll, waitingForPrice ? 10000 : 60000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [api, book, gold.length, waitingForPrice, reloadToken]);

  const refreshMain = useCallback(async (page: MainPage, signal: AbortSignal) => {
    const generation = ++booksRequestGeneration.current;
    const source = requestGeneration.current;
    const current = () => !signal.aborted && generation === booksRequestGeneration.current && source === requestGeneration.current;
    const query = summaryQueries.get(page);
    const next = await readMainData(api, preferences.selectedBookId, query, signal, current);
    if (!next || !current()) return;
    if (next.book) {
      hydratedBook.current = next.book;
      if (next.summary) {
        for (const target of summaryQueries.values()) {
          if (target === query || (target.start === next.summary.start && target.end === next.summary.end)) target.snapshot = next.summary;
        }
      }
      applyBookData(next.book.id, next.data);
    }
    setBooks(next.books);
    const selectedBookId = next.book?.id || '';
    if (selectedBookId !== preferences.selectedBookId) updatePreferences({ selectedBookId });
    setConnection(preferences.demoMode ? 'demo' : 'online');
    setConnectionMessage('');
    setLoading(false);
  }, [api, applyBookData, preferences.demoMode, preferences.selectedBookId, summaryQueries, updatePreferences]);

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
    setGold([]);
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
  const finishRecognitionTasks = useCallback((finished: RecognitionTask[]) => {
    const bookId = bookRef.current;
    const ids = new Set<string>();
    for (const task of finished) {
      if (task.book_id !== bookId) continue;
      ids.add(task.id);
      const predecessor = draftStore.current[task.id]?.replacesTaskId;
      if (predecessor) ids.add(predecessor);
    }
    if (!ids.size) return;
    dismissBookSources(bookId, Array.from(ids, id => `task:${id}`));
    for (const id of ids) {
      try { sessionStorage.removeItem(reviewKey(preferences.serverUrl, bookId, id)); }
      catch { /* The task still stays dismissed without session storage. */ }
      if (draftStore.current[id]) replaceDraft(id);
      if (id.startsWith('local-')) {
        completedUploads.current.add(id);
        void deletePendingRecognition(id).catch(() => undefined);
      }
    }
    setDeviceTasks(previous => previous.filter(item => item.book_id !== bookId || !ids.has(item.id)));
  }, [dismissBookSources, preferences.serverUrl, replaceDraft]);

  const startRecognition = useCallback(
    async (files: File[], note = '', existingImages: string[] = [], previousTaskId?: string) => {
      if (book && bookRef.current !== book.id) return;
      if (previousTaskId && (routeRef.current.name !== 'recognition' || routeRef.current.id !== previousTaskId)) return;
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
      const prior = previousTaskId ? tasks.find(task => task.id === previousTaskId) : undefined;
      const dateContext = receiptDateContext(files, existingImages, prior);
      const pending: RecognitionTask = {
        id: localId, book_id: sourceBookId, status: 'queued', images: existingImages, date_context: dateContext,
        note, result: [], error: null, created_at: new Date().toISOString(),
      };
      replaceDraft(localId, files, replacesTaskId);
      setDeviceTasks(previous => [pending, ...previous.filter(item => item.id !== localId)]);
      navigate('recognition', localId);

      try {
        const task = await api.recognize(sourceBookId, files, note, existingImages, dateContext);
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
            id: localId, bookId: sourceBookId, note, existingImages, replacesTaskId, dateContext,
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
    [api, book, dismissBookSources, navigate, notify, preferences.demoMode, replaceDraft, tasks, updateRecognitionTask],
  );

  const statements = useStatements(book?.id || '', preferences, route, finishRecognitionTasks);
  const startStatement = useCallback((files: File[], task?: RecognitionTask, note?: string) => {
    if (!book || book.id !== bookRef.current || (task && task.book_id !== book.id)) return;
    const id = newId();
    if (statements.begin({ id, files, task, note })) navigate('statement', id);
  }, [book, navigate, statements.begin]);
  const recognizeImages = useCallback(async (files: File[]) => {
    const origin = routeRef.current;
    const useBatch = !!statements.api && await preferStatement(files);
    if (origin !== routeRef.current || bookRef.current !== book?.id) return;
    if (useBatch) startStatement(files);
    else await startRecognition(files);
  }, [book?.id, statements.api, startStatement, startRecognition]);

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

  // Opening a detail changes the foreground route only. Keep the book data
  // stable for the pager and any lists behind that sheet.
  const shared = useMemo(() => ({
    launcher,
    api,
    preferences,
    updatePreferences,
    books,
    book,
    accounts,
    rememberAccount,
    receivables,
    gold,
    records,
    tasks,
    pendingCount,
    loading,
    connection,
    connectionMessage,
    navigate,
    goBack,
    switchBook,
    refreshBooks,
    refreshBook,
    refreshMain,
    summaryQueries,
    enterDemo,
    exitDemo,
    statements,
    startStatement,
    recognizeImages,
    startRecognition,
    updateRecognitionTask,
    finishRecognitionTasks,
    drafts,
    dismissedSources,
    dismissSources,
    toast,
    dismissToast,
    notify,
  }), [launcher, api, preferences, updatePreferences, books, book, accounts, rememberAccount, receivables, gold, records, tasks, pendingCount,
    loading, connection, connectionMessage, navigate, goBack, switchBook, refreshBooks, refreshBook, refreshMain, summaryQueries,
    enterDemo, exitDemo, statements, startStatement, recognizeImages, startRecognition, updateRecognitionTask, finishRecognitionTasks, drafts,
    dismissedSources, dismissSources, toast, dismissToast, notify]);

  return <SharedContext.Provider value={shared}><RouteView route={route}>{children}</RouteView></SharedContext.Provider>;
}

export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used within AppProvider');
  return value;
}

export function RouteView({ route, children }: { route: Route; children: ReactNode }) {
  const shared = useContext(SharedContext);
  const value = useMemo(() => shared && { ...shared, route }, [shared, route]);
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
