import { icons, type IconId } from '../api/launcherIcon';
import { ChartNoAxesColumn, Check, House, Plus, UserRound, Wallet } from 'lucide-react';
import { useApp } from '../AppContext';
import { HelpBubble } from '../components/HelpBubble';
import { themes, accentTheme } from '../theme/themes';
import { appearances } from '../theme/appearance';
import { Segmented, TopBar } from '../components/ui';

function StylePreview({ glass }: { glass: boolean }) {
  return (
    <span className={`style-preview${glass ? ' has-glass' : ''}`} aria-hidden>
      <span className="sample-amount">¥1,280.00</span>
      <span className="sample-bars"><i /><i /></span>
      <span className="sample-dock">
        <House /><ChartNoAxesColumn /><Plus /><Wallet /><UserRound />
      </span>
    </span>
  );
}

export function ThemeScreen() {
  const { launcher, preferences, updatePreferences } = useApp();
  const current = accentTheme(preferences.theme);
  return (
    <main className="page appearance-page">
      <TopBar title="主题与外观" back />
      <h2 className="appearance-title">界面风格</h2>
      <div className="surface-options" role="group" aria-label="界面风格">
        {appearances.map(({ id, name }) => (
          <button type="button" key={id} aria-pressed={preferences.appearance === id}
            onClick={() => updatePreferences({ appearance: id })}>
            <StylePreview glass={id === 'aurora'} />
            <span>{name}{preferences.appearance === id && <Check size={16} aria-hidden />}</span>
          </button>
        ))}
      </div>
      <section className="scheme-controls" aria-label="显示效果">
        <Segmented label="明暗模式" value={preferences.colorMode}
          options={[{ value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }, { value: 'system', label: '跟随系统' }]}
          onChange={colorMode => updatePreferences({ colorMode })} />
        <div className="transparency-row">
          <button type="button" role="switch" aria-checked={preferences.reduceTransparency} className="transparency-option"
            onClick={() => updatePreferences({ reduceTransparency: !preferences.reduceTransparency })}>
            降低透明度<i aria-hidden />
          </button>
          <HelpBubble label="降低透明度有什么用">开启后，导航栏和悬浮按钮改用实色背景，图片和文字不会透出来。关闭可恢复玻璃效果。</HelpBubble>
        </div>
      </section>
      <h2 className="appearance-title accent-heading">强调色<span aria-live="polite">{current.name}</span></h2>
      <div className="accent-options" role="group" aria-label="强调色">
        {themes.map(theme => (
          <button type="button" key={theme.id} aria-label={theme.name} aria-pressed={current.id === theme.id}
            onClick={() => updatePreferences({ theme: theme.id })}>
            <span style={{ background: theme.accent }}>
              {current.id === theme.id && <Check size={17} strokeWidth={3} aria-hidden />}
            </span>
          </button>
        ))}
      </div>
      <h2 className="appearance-title">应用图标</h2>
      <div className="launcher-options" role="group" aria-label="应用图标">
        {(Object.keys(icons) as IconId[]).map(id => (
          <button key={id} type="button" aria-pressed={launcher.icon === id} disabled={launcher.busy}
            onClick={() => void launcher.select(id)}>
            <span>
              <img src={icons[id].src} width="54" height="54" alt="" />
              {launcher.icon === id && <Check size={15} strokeWidth={3} aria-hidden />}
            </span>
            {icons[id].title}
          </button>
        ))}
      </div>
    </main>
  );
}
