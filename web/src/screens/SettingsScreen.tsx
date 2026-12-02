import {
  BookOpen,
  BellRing,
  ChevronRight,
  DatabaseBackup,
  FileDown,
  FileSpreadsheet,
  Info,
  Palette,
  PiggyBank,
  Server,
  Sparkles,
  Tags,
  WalletCards,
} from 'lucide-react';
import { useApp } from '../AppContext';
import { BottomNav } from '../components/BottomNav';
import { Button, TopBar } from '../components/ui';
import type { PageName } from '../types';

type SettingsTone = 'food' | 'transport' | 'shopping' | 'home' | 'health' | 'leisure' | 'neutral';

const groups: { title: string; items: { page: PageName; label: string; icon: typeof BookOpen; tone: SettingsTone }[] }[] = [
  {
    title: '当前账本',
    items: [
      { page: 'books', label: '账本管理', icon: BookOpen, tone: 'home' },
      { page: 'accounts', label: '账户与额度', icon: WalletCards, tone: 'health' },
      { page: 'taxonomy', label: '分类与标签', icon: Tags, tone: 'shopping' },
      { page: 'budget', label: '月消费预算', icon: PiggyBank, tone: 'food' },
    ],
  },
  {
    title: '连接与智能识别',
    items: [
      { page: 'server', label: '服务器', icon: Server, tone: 'transport' },
      { page: 'ai', label: 'AI 接入', icon: Sparkles, tone: 'leisure' },
    ],
  },
  {
    title: '数据',
    items: [
      { page: 'import', label: 'Excel 导入', icon: FileSpreadsheet, tone: 'health' },
      { page: 'export', label: '导出当前账本', icon: FileDown, tone: 'food' },
      { page: 'backup', label: '备份与恢复', icon: DatabaseBackup, tone: 'transport' },
    ],
  },
  {
    title: '应用',
    items: [
      { page: 'reminder', label: '每日记账提醒', icon: BellRing, tone: 'transport' },
      { page: 'theme', label: '主题色', icon: Palette, tone: 'leisure' },
      { page: 'about', label: '关于简账', icon: Info, tone: 'neutral' },
    ],
  },
];

export function SettingsScreen() {
  const { book, preferences, exitDemo, navigate, connection } = useApp();
  return (
    <main className="page settings-page with-bottom-nav">
      <TopBar title="设置" />
      <button type="button" className="card current-book-card" onClick={() => navigate('books')}>
        <span className="book-mark tone-home"><BookOpen size={20} aria-hidden /></span>
        <span className="current-book-copy">
          <strong>{book?.name || '未选择账本'}</strong>
          <span>{preferences.demoMode ? '本地示例账本' : connection === 'online' ? '服务器已连接' : connection === 'offline' ? '服务器未连接' : '正在检查连接'}</span>
        </span>
        <ChevronRight size={19} aria-hidden />
      </button>
      {preferences.demoMode && (
        <div className="settings-demo-exit">
          <span>正在查看示例账本</span>
          <Button size="small" variant="secondary" onClick={exitDemo}>退出示例</Button>
        </div>
      )}
      {groups.map((group) => (
        <section className="settings-group" key={group.title}>
          <h2>{group.title}</h2>
          <div className="card settings-list">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <button type="button" className="settings-entry" key={item.page} onClick={() => navigate(item.page)}>
                  <span className={`settings-item-icon tone-${item.tone}`}><Icon size={18} aria-hidden /></span>
                  <span className="settings-entry-label">{item.label}</span>
                  <ChevronRight size={18} aria-hidden />
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <BottomNav current="settings" />
    </main>
  );
}
