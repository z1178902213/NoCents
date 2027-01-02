import { AchievementCard } from '../components/AchievementCard';
import { BellDot, FileStack, ListChecks, ScanText } from 'lucide-react';
import { supportsPayments } from '../api/payments';
import { useUpdates, updateLabel } from '../api/updates';
import { ChoiceSheet } from '../components/ChoiceField';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { clearVisionTest, lastVisionTest, subscribeVisionTest } from '../utils/serviceChecks';
import { ChevronRight, Images, BookOpen, Wallet, Tags, Cloud, ScanLine, FileInput, FileOutput, ArchiveRestore, Bell, Type, Palette, Info, type LucideIcon } from 'lucide-react';
import { useApp } from '../AppContext';
import { clearImageCache, getImageCacheSize, onImageCacheSizeChange } from '../api/imageCache';
import { Button, Sheet } from '../components/ui';
import { displaySizes } from '../theme/displaySize';
import { appearances } from '../theme/appearance';
import { formatMoney, isPositiveAmount } from '../utils/money';

function SettingsRow({ title, value, onClick, disabled, icon: Icon }: {
  icon: LucideIcon;
  title: string;
  value?: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <button type="button" className="ro-settings-row" aria-label={title} aria-describedby={value ? id : undefined} onClick={onClick} disabled={disabled}>
      <Icon className="settings-symbol" size={18} strokeWidth={1.8} aria-hidden />
      <span className="ro-settings-copy">{title}</span>
      {value && <span className="ro-settings-value" id={id}>{value}</span>}
      <ChevronRight size={14} aria-hidden="true" />
    </button>
  );
}

function formatCacheSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function ImageCacheRow({ active }: { active: boolean }) {
  const { notify } = useApp();
  const [bytes, setBytes] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (!active) return;
    let current = true;
    const unsubscribe = onImageCacheSizeChange(size => { current = false; setBytes(size); });
    getImageCacheSize().then(
      value => { if (current) setBytes(value); },
      () => { if (current) setBytes(null); },
    );
    return () => { current = false; unsubscribe(); };
  }, [active]);

  const clear = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await clearImageCache();
      setBytes(0);
      setOpen(false);
      notify('缓存已清除', 'success');
    } catch {
      notify('图片缓存清除失败，请重试', 'error');
    } finally {
      setClearing(false);
    }
  };

  return <>
    <SettingsRow icon={Images} title="图片缓存" value={bytes === null ? '—' : bytes ? formatCacheSize(bytes) : '无缓存'}
      disabled={bytes === 0} onClick={() => setOpen(true)} />
    <Sheet open={open} className="cache-sheet" title={bytes ? `清除 ${formatCacheSize(bytes)} 缓存？` : '清除图片缓存？'} dismissDisabled={clearing} onClose={() => setOpen(false)}
      footer={<div className="form-actions">
        <Button variant="secondary" disabled={clearing} onClick={() => setOpen(false)}>取消</Button>
        <Button loading={clearing} onClick={clear}>{clearing ? '清除中' : '清除'}</Button>
      </div>} children={null} />
  </>;
}

export function SettingsScreen({ active = true }: { active?: boolean }) {
  const [sizeOpen, setSizeOpen] = useState(false);
  const update = useUpdates();
  const { book, connection, preferences, updatePreferences, exitDemo, navigate, statements } = useApp();
  const vision = useSyncExternalStore(subscribeVisionTest, lastVisionTest);
  const budget = book && isPositiveAmount(book.budget) ? formatMoney(book.budget, book.currency) : '未设置';
  const connectionLabel = { online: '已连接', offline: '未连接', checking: '检查中', demo: '示例模式' }[connection];
  const bookName = book?.name || (connection === 'offline' ? '尚未连接服务器' : connection === 'checking' ? '正在读取账本' : '还没有账本');
  const bookAction = connection === 'offline' ? '去连接' : book ? '管理账本' : '新建账本';

  return (
    <main className="page settings-page ro-settings-page with-bottom-nav">
      <h1 className="ro-settings-heading">我的</h1>

      {preferences.demoMode && <div className="ro-demo-notice"><span>正在查看示例账本</span><button type="button" className="ro-row-action" onClick={() => { clearVisionTest(); exitDemo(); }}><span className="ro-pill">退出示例</span></button></div>}

      <AchievementCard active={active} />
      <section className="ro-card ro-settings-group" aria-label="账本管理">
        <SettingsRow icon={BookOpen} title={bookName} value={bookAction} onClick={() => navigate(connection === 'offline' ? 'server' : 'books')} />
        <SettingsRow icon={Wallet} title="月度预算" value={book ? budget : undefined} disabled={!book} onClick={() => navigate('budget')} />
        <SettingsRow icon={Tags} title="分类与标签" disabled={!book} onClick={() => navigate('taxonomy')} />
      </section>

      <section className="ro-card ro-settings-group" aria-label="账单核对">
        <SettingsRow icon={ScanText} title="批量补账" disabled={!statements.api} onClick={() => navigate('statement')} />
        <SettingsRow icon={ListChecks} title="智能对账" disabled={!statements.api} onClick={() => navigate('reconcile')} />
        <SettingsRow icon={FileStack} title="记账批次" disabled={!statements.api}
          value={statements.pending.length ? statements.pending.length + ' 个待处理' : undefined} onClick={() => navigate('batches')} />
      </section>

      <section className="ro-card ro-settings-group" aria-label="服务与数据">
        <SettingsRow icon={Cloud} title="同步服务器" value={connectionLabel} onClick={() => navigate('server')} />
        <SettingsRow icon={ScanLine} title="AI 图片识别" value={!vision ? '供应商与模型' : vision.ok ? '模型测试通过' : '模型测试失败'} onClick={() => navigate('ai')} />
        <SettingsRow icon={FileInput} title="导入账单" disabled={!book} onClick={() => navigate('import')} />
        <SettingsRow icon={FileOutput} title="导出明细" disabled={!book} onClick={() => navigate('export')} />
        <SettingsRow icon={ArchiveRestore} title="备份与恢复" onClick={() => navigate('backup')} />
      </section>

      <section className="ro-card ro-settings-group" aria-label="应用偏好">
        <ImageCacheRow active={active} />
        {supportsPayments() && <SettingsRow icon={BellDot} title="通知记账" onClick={() => navigate('payments')} />}
        <SettingsRow icon={Bell} title="每日记账提醒" onClick={() => navigate('reminder')} />
        <SettingsRow icon={Type} title="显示大小" value={displaySizes.find(item => item.size === preferences.displaySize)?.label}
          onClick={() => setSizeOpen(true)} />
        {sizeOpen && <ChoiceSheet label="显示大小" value={String(preferences.displaySize)}
          onClose={() => setSizeOpen(false)}
          options={displaySizes.map(item => ({ value: String(item.size), label: item.label }))}
          onChange={value => {
            const option = displaySizes.find(item => String(item.size) === value);
            if (option) updatePreferences({ displaySize: option.size });
          }} />}
        <SettingsRow icon={Palette} title="主题与外观" value={appearances.find(item => item.id === preferences.appearance)?.name} onClick={() => navigate('theme')} />
        <SettingsRow icon={Info} title="关于智账" value={updateLabel(update)} onClick={() => navigate('about')} />
      </section>
    </main>
  );
}
