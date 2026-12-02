import { Check, Home, Palette, Plus } from 'lucide-react';
import { useApp } from '../AppContext';
import { themes } from '../theme/themes';
import { TopBar } from '../components/ui';

export function ThemeScreen() {
  const { preferences, updatePreferences } = useApp();
  return (
    <main className="page">
      <TopBar title="主题色" back />
      <section className="theme-preview" aria-label="首页主题预览">
        <div className="theme-preview-header"><span><Home size={19} />首页预览</span><Palette size={20} /></div>
        <div className="theme-preview-card"><span>本月支出</span><strong>¥4,680.50</strong><div><span>收支结余</span><strong>¥8,119.50</strong></div></div>
        <span className="theme-preview-button"><Plus size={19} />记一笔</span>
      </section>
      <div className="section-heading theme-heading"><h2>选择强调色</h2><span>灰底白卡保持不变</span></div>
      <div className="theme-grid">
        {themes.map((theme) => {
          const selected = preferences.theme === theme.id;
          return <button type="button" key={theme.id} className={`theme-option ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => updatePreferences({ theme: theme.id })}><span className="theme-sample" style={{ backgroundColor: theme.primary, color: theme.primaryText, borderColor: theme.border }}><span style={{ backgroundColor: theme.accent }} />{selected && <Check size={21} />}</span><strong>{theme.name}</strong></button>;
        })}
      </div>
    </main>
  );
}
