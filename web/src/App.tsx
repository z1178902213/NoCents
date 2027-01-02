import { useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { AppProvider, RouteView, useApp } from './AppContext';
import type { Route } from './types';
import { consumeSharedImages } from './api/native';
import { observeUpdates } from './api/updates';
import {
  addDailyReminderOpenListener,
  consumeDailyReminderOpenRequest,
  supportsDailyReminder,
  syncDailyReminderSource,
} from './api/reminder';
import { AboutScreen } from './screens/AboutScreen';
import { AccountDetailScreen } from './screens/AccountDetailScreen';
import { AccountsScreen } from './screens/AccountsScreen';
import { AiScreen } from './screens/AiScreen';
import { BackupScreen } from './screens/BackupScreen';
import { BooksScreen } from './screens/BooksScreen';
import { BudgetScreen } from './screens/BudgetScreen';
import { ExportScreen } from './screens/ExportScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ImportScreen } from './screens/ImportScreen';
import { MagpieScreen } from './screens/MagpieScreen';
import { RecognitionScreen } from './screens/RecognitionScreen';
import { ReminderScreen } from './screens/ReminderScreen';
import { PaymentScreen, PaymentEntry } from './screens/PaymentScreen';
import { RecordDetailScreen } from './screens/RecordDetailScreen';
import { RecordsScreen } from './screens/RecordsScreen';
import { ReportScreen } from './screens/ReportScreen';
import { ServerScreen } from './screens/ServerScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { StatementScreen } from './screens/StatementScreen';
import { TaxonomyScreen } from './screens/TaxonomyScreen';
import { ThemeScreen } from './screens/ThemeScreen';
import { ToastViewport } from './components/ui';
import { MainPager } from './components/MainPager';
import { isMainPage } from './utils/mainNavigation';
import type { MainPage } from './types';

function RoutedApp() {
  useEffect(observeUpdates, []);
  const { route, book, preferences, recognizeImages, goBack, navigate, notify } = useApp();
  const overlayRoute = route.name === 'record' || route.name === 'books';
  const backgroundRoute = useRef<Route>(overlayRoute ? { name: 'home' } : route);
  if (!overlayRoute) backgroundRoute.current = route;
  const detailOpen = route.name === 'record';
  const lastMain = useRef<MainPage>('home');
  if (isMainPage(backgroundRoute.current.name)) lastMain.current = backgroundRoute.current.name;
  const showingMain = isMainPage(backgroundRoute.current.name);
  const [sharedFiles, setSharedFiles] = useState<File[]>([]);
  const sharing = useRef(false);
  useEffect(() => {
    const consume = async () => {
      try {
        const files = await consumeSharedImages();
        if (files.length) setSharedFiles(previous => [...previous, ...files]);
      } catch (error) {
        notify(error instanceof Error ? error.message : '读取分享图片失败，请从相册重新选择', 'error');
      }
    };
    void consume();
    const onShare = () => void consume();
    window.addEventListener('jianzhang:share-ready', onShare);
    return () => window.removeEventListener('jianzhang:share-ready', onShare);
  }, [notify]);
  useEffect(() => {
    if (!book || !sharedFiles.length || sharing.current) return;
    sharing.current = true;
    const files = sharedFiles;
    void recognizeImages(files)
      .catch(() => undefined)
      .finally(() => {
        sharing.current = false;
        setSharedFiles(previous => previous.slice(files.length));
      });
  }, [book, sharedFiles, recognizeImages]);
  useEffect(() => {
    if (!supportsDailyReminder()) return;
    const demo = preferences.demoMode;
    void syncDailyReminderSource({
      serverUrl: demo ? '' : preferences.serverUrl,
      accessKey: demo ? '' : preferences.accessKey,
      bookId: demo ? '' : book?.id || '',
      currency: demo ? '' : book?.currency || '',
    }).catch(() => undefined);
  }, [book?.currency, book?.id, preferences.accessKey, preferences.demoMode, preferences.serverUrl]);
  useEffect(() => {
    if (!supportsDailyReminder()) return;
    let active = true;
    const openHome = () => { if (active) navigate('home'); };
    const listener = addDailyReminderOpenListener(openHome);
    void consumeDailyReminderOpenRequest()
      .then((open) => { if (open) openHome(); })
      .catch(() => undefined);
    return () => {
      active = false;
      void listener.then((handle) => handle.remove());
    };
  }, [navigate]);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = CapacitorApp.addListener('backButton', () => {
      const backEvent = new CustomEvent('jianzhang:back', { cancelable: true });
      if (!window.dispatchEvent(backEvent)) return;
      if (route.name === 'home') void CapacitorApp.exitApp();
      else if (route.name === 'accounts' || route.name === 'report' || route.name === 'settings') navigate('home');
      else goBack();
    });
    return () => { void listener.then((handle) => handle.remove()); };
  }, [goBack, navigate, route.name]);

  let screen;
  switch (backgroundRoute.current.name) {
    case 'home': screen = <HomeScreen />; break;
    case 'records': screen = <RecordsScreen />; break;
    case 'record': screen = <RecordDetailScreen />; break;
    case 'report': screen = <ReportScreen />; break;
    case 'recognition': screen = <RecognitionScreen />; break;
    case 'statement':
    case 'reconcile':
    case 'batches':
    case 'batch':
      screen = <StatementScreen key={[book?.id, backgroundRoute.current.name, backgroundRoute.current.id].join('/')} />;
      break;
    case 'books': break;
    case 'accounts': screen = <AccountsScreen />; break;
    case 'account': screen = <AccountDetailScreen key={backgroundRoute.current.id} />; break;
    case 'taxonomy': screen = <TaxonomyScreen />; break;
    case 'budget': screen = <BudgetScreen />; break;
    case 'reminder': screen = <ReminderScreen />; break;
    case 'payments': screen = <PaymentScreen />; break;
    case 'settings': screen = <SettingsScreen />; break;
    case 'server': screen = <ServerScreen />; break;
    case 'ai': screen = <AiScreen />; break;
    case 'magpie': screen = <MagpieScreen />; break;
    case 'import': screen = <ImportScreen />; break;
    case 'export': screen = <ExportScreen />; break;
    case 'backup': screen = <BackupScreen />; break;
    case 'theme': screen = <ThemeScreen />; break;
    case 'about': screen = <AboutScreen />; break;
  }
  return <div className="app-shell">
    <div className="route-background" data-layer={showingMain ? 'main' : 'page'} data-page={backgroundRoute.current.name}>
      <MainPager current={lastMain.current} hidden={!showingMain} enabled={isMainPage(route.name)} />
      {!showingMain && <RouteView route={backgroundRoute.current}>{screen}</RouteView>}
    </div>
    {detailOpen && <RecordDetailScreen />}
    {route.name === 'books' && <BooksScreen key={route.id || 'list'} />}
    <PaymentEntry />
    <ToastViewport />
  </div>;
}

export default function App() {
  return <AppProvider><RoutedApp /></AppProvider>;
}
