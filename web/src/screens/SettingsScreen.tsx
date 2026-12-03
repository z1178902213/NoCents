import { useId } from 'react';
import type { ReactNode } from 'react';
import { BookOpen, ChevronRight, Cloud, ScanLine } from 'lucide-react';
import { useApp } from '../AppContext';
import { BottomNav } from '../components/BottomNav';
import { displaySizes } from '../theme/displaySize';
import { themes } from '../theme/themes';
import { formatMoney, isPositiveAmount } from '../utils/money';

function SettingsRow({ title, value, onClick, disabled, icon }: {
  title: string;
  value?: string;
  onClick: () => void;
  disabled?: boolean;
  icon?: ReactNode;
}) {
  const id = useId();
  return (
    <button type="button" className="ro-settings-row" aria-label={title} aria-describedby={value ? id : undefined} onClick={onClick} disabled={disabled}>
      {icon && <span className="ro-service-icon" aria-hidden="true">{icon}</span>}
      <span className="ro-settings-copy"><strong>{title}</strong></span>
      {value && <span className="ro-settings-value" id={id}>{value}</span>}
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

export function SettingsScreen() {
  const { book, connection, preferences, updatePreferences, notify, exitDemo, navigate } = useApp();
  const budget = book && isPositiveAmount(book.budget) ? formatMoney(book.budget, book.currency) : '未设置';
  const connectionLabel = { online: '已连接', offline: '未连接', checking: '检查中', demo: '示例模式' }[connection];
  const theme = themes.find(item => item.id === preferences.theme) || themes[0];

  return (
    <main className="page settings-page ro-settings-page with-bottom-nav">
      <h1 className="visually-hidden">我的与配置</h1>

      {preferences.demoMode && <div className="ro-demo-notice"><span>正在查看示例账本</span><button type="button" className="ro-row-action" onClick={exitDemo}><span className="ro-pill">退出示例</span></button></div>}

      <section className="ro-card ro-settings-group ro-book-settings" aria-label="账本管理">
        <button type="button" className="ro-current-book" aria-label="账本管理" aria-describedby="settings-book-identity" onClick={() => navigate(connection === 'offline' ? 'server' : 'books')}>
          <span className="ro-book-emblem" aria-hidden="true"><BookOpen size={23} strokeWidth={1.7} /></span>
          <span className="ro-book-identity" id="settings-book-identity"><small>当前账本{book && ` · ${book.currency}`}</small><strong>{book?.name || (connection === 'offline' ? '尚未连接服务器' : connection === 'checking' ? '正在读取账本' : '还没有账本')}</strong></span>
          <span className="ro-book-action">{connection === 'offline' ? '去连接' : book ? '切换 / 新建' : '新建账本'}</span>
        </button>
        <SettingsRow title="月度预算" value={book ? budget : '需先选择账本'} disabled={!book} onClick={() => navigate('budget')} />
        <SettingsRow title="分类与标签" value={book ? `${book.categories.length} 个分类 · ${book.tags.length} 个标签` : undefined} disabled={!book} onClick={() => navigate('taxonomy')} />
      </section>

      <section className="ro-settings-section" aria-labelledby="settings-services">
        <h2 id="settings-services">服务连接</h2>
        <div className="ro-card ro-settings-group">
          <SettingsRow title="账本同步服务器" value={connectionLabel} icon={<Cloud size={20} />} onClick={() => navigate('server')} />
          <SettingsRow title="AI 图像识别服务" icon={<ScanLine size={20} />} onClick={() => navigate('ai')} />
        </div>
      </section>

      <section className="ro-settings-section" aria-labelledby="settings-data">
        <h2 id="settings-data">数据管理</h2>
        <div className="ro-card ro-settings-group">
          <SettingsRow title="导入历史账单" value="Excel" disabled={!book} onClick={() => navigate('import')} />
          <SettingsRow title="导出账本明细" value="Excel / CSV" disabled={!book} onClick={() => navigate('export')} />
          <SettingsRow title="完整备份与恢复" value="所有账本" onClick={() => navigate('backup')} />
        </div>
      </section>

      <section className="ro-settings-section" aria-labelledby="settings-preferences">
        <h2 id="settings-preferences">应用偏好</h2>
        <div className="ro-card ro-settings-group">
          <SettingsRow title="每日记账提醒" onClick={() => navigate('reminder')} />
          <label className="ro-settings-row ro-display-size">
            <span className="ro-settings-copy"><strong>显示大小</strong></span>
            <select className="ro-settings-select" value={preferences.displaySize} onChange={event => {
              const option = displaySizes[event.currentTarget.selectedIndex];
              updatePreferences({ displaySize: option.size });
              notify(`显示大小已设为${option.label}`, 'success');
            }}>
              {displaySizes.map(option => <option key={option.size} value={option.size}>{option.label}</option>)}
            </select>
          </label>
          <SettingsRow title="主题与外观" value={theme.name} onClick={() => navigate('theme')} />
          <SettingsRow title="关于简账" onClick={() => navigate('about')} />
        </div>
      </section>
      <BottomNav current="settings" />
    </main>
  );
}
