import { icons, type IconId } from '../api/launcherIcon';
import { Check, Palette } from 'lucide-react';
import { useApp } from '../AppContext';
import { themes } from '../theme/themes';
import { appearances } from '../theme/appearance';
import { Segmented, TopBar } from '../components/ui';

export function ThemeScreen() {
  const { launcher, preferences, updatePreferences } = useApp();
  return (
    <main className="page appearance-page">
      <TopBar title="主题与外观" back />
      <h2 className="appearance-title">界面风格</h2>
      <div className="surface-options" role="group" aria-label="界面风格">
        {appearances.map(({ id, name }) => (
          <button type="button" key={id} aria-pressed={preferences.appearance === id}
            onClick={() => updatePreferences({ appearance: id })}>
            <span className="surface-sample" data-appearance={id} aria-hidden="true">
              <span>¥1,280.00</span><i /><i />
            </span>
            <span>{name}{preferences.appearance === id && <Check size={16} aria-hidden />}</span>
          </button>
        ))}
      </div>
      <section className="scheme-controls" aria-label="显示效果">
        <Segmented label="明暗模式" value={preferences.colorMode}
          options={[{ value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }, { value: 'system', label: '跟随系统' }]}
          onChange={colorMode => updatePreferences({ colorMode })} />
        <button type="button" role="switch" aria-checked={preferences.reduceTransparency} className="transparency-option"
          onClick={() => updatePreferences({ reduceTransparency: !preferences.reduceTransparency })}>
          降低透明度<i aria-hidden />
        </button>
      </section>
      <h2 className="appearance-title">应用图标</h2>
      <div className="launcher-options" role="group" aria-label="应用图标">
        {(Object.keys(icons) as IconId[]).map(id => (
          <button key={id} type="button" aria-pressed={launcher.icon === id} disabled={launcher.busy}
            onClick={() => void launcher.select(id)}>
            <span>
              <img src={icons[id].src} width="62" height="62" alt="" />
              {launcher.icon === id && <Check size={18} strokeWidth={3} aria-hidden />}
            </span>
            {icons[id].title}
          </button>
        ))}
      </div>
      <h2 className="appearance-title">主题色</h2>
      <section className="appearance-preview" aria-label="主题效果预览">
        <span><Palette size={17} />效果预览</span>
        <div><strong>¥128.00</strong><span className="appearance-sample"><Check size={15} />已选中</span></div>
      </section>
      <div className="theme-grid">
        {themes.map((theme) => {
          const selected = preferences.theme === theme.id;
          return <button type="button" key={theme.id} className={`theme-option ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => updatePreferences({ theme: theme.id })}><span className="theme-sample" style={{ backgroundColor: theme.primary, color: theme.primaryText, borderColor: theme.border }}><span style={{ backgroundColor: theme.accent }} />{selected && <Check size={21} />}</span><strong>{theme.name}</strong></button>;
        })}
      </div>
    </main>
  );
}
