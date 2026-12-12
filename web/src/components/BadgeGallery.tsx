import { createPortal } from 'react-dom';
import { type RefObject, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Badge } from '../utils/achievements';
import { Sheet } from './ui';
import { HelpBubble } from './HelpBubble';
import { icons as avatars } from '../api/launcherIcon';

// Columns in medal-symbols.png, with rows for locked and levels I–V.
const symbols: Record<Badge['key'], number> = {
  first: 0, week: 1, anniversary: 2, days: 3, months: 4, full: 5, both: 6, income: 7,
  money: 8, paper: 9, category: 10, tag: 11, taste: 12, mealDays: 13, settled: 14,
};
const metals = ['未解锁', '赤铜', '白银', '鎏金', '黑曜', '典藏'];
let formatter: Intl.NumberFormat | undefined;
const progressNumber = (value: number) => (formatter ??= new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })).format(value);

// The five faces share one pre-rendered texture. Only the badge glyph varies.
const Medal = memo(function Medal({ badge, level }: { badge: Badge; level: number }) {
  const x = symbols[badge.key] * 100 / 14;
  return <span className={'medal metal-' + level} aria-hidden>
    <span className="medal-symbol" style={{ backgroundPosition: `${x}% ${level * 20}%` }} />
  </span>;
});
const label = (badge: Badge, index: number) => badge.key === 'anniversary'
  ? badge.tiers[index].goal + ' 周年' : metals[index + 1];

const Gallery = memo(function Gallery({ badges, choose }: { badges: Badge[]; choose: (item: Badge) => void }) {
  return <div className="badge-gallery">
    {badges.map(item => <button type="button" key={item.key}
      aria-label={item.name + '，' + (item.level ? label(item, item.level - 1) : '未解锁')}
      onClick={() => choose(item)}>
      <Medal badge={item} level={item.level} />
      <strong>{item.name}</strong>
    </button>)}
  </div>;
});

// Prepare the grid off the document after the tab settles. Only attach it while the sheet is open.
export function BadgeGallery({ target, badges, active, open }: { target: RefObject<HTMLDivElement | null>; badges: Badge[]; active: boolean; open: boolean }) {
  const [host] = useState(() => document.createElement('div'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!active || ready || open) return;
    let idle: number | undefined;
    const prepare = () => {
      setReady(true);
      progressNumber(0);
      for (const src of ['/medal-plates.png', '/medal-symbols.png', ...Object.values(avatars).map(item => item.src)]) {
        const image = new Image();
        image.src = src;
        void image.decode().catch(() => {});
      }
    };
    const timer = window.setTimeout(() => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(prepare, { timeout: 800 });
      else prepare();
    }, 350);
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [active, ready, open]);
  const [selected, setSelected] = useState<Badge['key']>();
  const [index, setIndex] = useState(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const badge = badges.find(b => b.key === selected);
  const tier = badge?.tiers[index];
  useLayoutEffect(() => {
    if (!open) { setSelected(undefined); return; }
    target.current?.appendChild(host);
    return () => host.remove();
  }, [open, host, target]);
  const choose = useCallback((item: Badge) => {
    setSelected(item.key);
    setIndex(Math.max(0, item.level - 1));
  }, []);
  return <>
    {(ready || open) && createPortal(<Gallery badges={badges} choose={choose} />, host)}
    {open && badge && tier && <Sheet open title={badge.name} className="medal-sheet" onClose={() => setSelected(undefined)}
      headingAction={<HelpBubble label="徽章说明">
        {badge.key === 'anniversary' ? '从本账本第一笔收支的日期起计算。闰年 2 月 29 日的纪念日在平年按 2 月 28 日计算。'
          : badge.metric + '达到 ' + tier.goal.toLocaleString() + ' ' + badge.unit + ' 即可解锁。补记和删账后会重新计算。'}
      </HelpBubble>}>
      <div className="medal-view"
        onTouchStart={e => { const p = e.touches[0]; touch.current = e.touches.length === 1 ? { x:p.clientX, y:p.clientY } : null; }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={e => {
          const start = touch.current;
          touch.current = null;
          if (!start) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          if (Math.abs(dx) > Math.max(32, Math.abs(dy) * 1.4)) setIndex(Math.max(0, Math.min(badge.tiers.length - 1, index + (dx < 0 ? 1 : -1))));
        }}>
        <button type="button" aria-label="上一级徽章" disabled={!index} onClick={() => setIndex(index-1)}><ChevronLeft /></button>
        <Medal badge={badge} level={index + 1} />
        <button type="button" aria-label="下一级徽章" disabled={index === badge.tiers.length-1} onClick={() => setIndex(index+1)}><ChevronRight /></button>
      </div>
      <div className="medal-info" aria-live="polite">
        <strong>{label(badge, index)} · {tier.date ? '已解锁' : '未解锁'}</strong>
        {tier.date ? <time>{tier.date.replaceAll('-', '.')}</time> : tier.anniversary ? <time>预计 {tier.anniversary.replaceAll('-', '.')}</time> : null}
      </div>
      <div className="medal-progress">
        {tier.daysToGoal && tier.elapsedDays !== undefined ?
          <div><span>相伴 {tier.elapsedDays.toLocaleString()} 天</span>
            <strong>{tier.date ? '已达成' : '还差 ' + (tier.daysToGoal - tier.elapsedDays).toLocaleString() + ' 天'}</strong></div> :
        <div><span>{badge.metric}</span><strong>{progressNumber(badge.value)} / {tier.goal.toLocaleString()} {badge.unit}</strong></div>}
        <span className="achievement-track"><i style={{width: Math.min(100, (tier.elapsedDays ?? badge.value) * 100 / (tier.daysToGoal ?? tier.goal)) + '%'}} /></span>
      </div>
      <div className="medal-selector" role="group" aria-label="选择徽章等级">
        {badge.tiers.map((step, i) => <button type="button" key={step.goal} aria-pressed={index === i}
          aria-label={label(badge,i) + (step.date ? ' 已解锁' : ' 未解锁')} onClick={() => setIndex(i)}>
          <Medal badge={badge} level={i+1} />
        </button>)}
      </div>
    </Sheet>}
  </>;
}
