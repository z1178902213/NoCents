import { ProfileEditor, avatarSrc } from './ProfileEditor';
import { HelpBubble } from './HelpBubble';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Award, ChevronRight, Clock3, Flame, Pencil } from 'lucide-react';
import { BadgeGallery } from './BadgeGallery';
import { useApp } from '../AppContext';
import { achievements, levelXP, ranks, rankTheme } from '../utils/achievements';
import { todayISO } from '../utils/date';
import { IconButton, Sheet } from './ui';
import '../styles/achievements.css';

const nameKey = 'zhizhang:profile-name';
export function AchievementCard({ active }: { active: boolean }) {
  const { book, records, loading, connection, launcher, preferences } = useApp();
  const target = useRef<HTMLDivElement>(null);
  const [today, setToday] = useState(todayISO);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [levels, setLevels] = useState(false);
  const [name, setName] = useState(() => localStorage.getItem(nameKey) || '');
  const [avatar, setAvatar] = useState(() => localStorage.getItem('zhizhang:profile-avatar') || 'auto');
  useEffect(() => {
    if (!active) return;
    const sync = () => setToday(todayISO());
    sync();
    const timer = setInterval(sync, 60000);
    document.addEventListener('visibilitychange', sync);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', sync); };
  }, [active]);
  const ready = book && !loading && (connection === 'online' || preferences.demoMode);
  const info = useMemo(() => ready && book ? achievements(records, book, today) : null,
    [ready, records, book, today]);
  if (!book || !info) return null;
  const display = name || '记账人';
  const theme = rankTheme(info.level);
  const bar = { background: info.level === 100 ? theme.backgroundColor : theme.color, width: info.progress * 100 + '%' };
  return <>
    <div className="profile-wrap">
    <button type="button" className="profile-face" aria-label="更换头像" onClick={() => setEditing(true)}>
      <img src={avatarSrc(avatar, launcher.avatar)} width="52" height="52" alt="" />
    </button>
    <button type="button" className="achievement-card" onClick={() => setOpen(true)} aria-label="查看记账成就">
      <span className="achievement-who">
        <span className="achievement-progress">
          <span><strong>{display}</strong><b style={theme}>Lv.{info.level} {info.title}</b></span>
          <span className="achievement-track"><i style={bar} /></span>
        </span>
        <ChevronRight size={16} />
      </span>
      <span className="achievement-numbers">
        <span><strong>{info.days}</strong>记账天数</span>
        <span><strong className="overview-out">{info.expenses}</strong>支出笔数</span>
        <span><strong className="overview-in">{info.incomes}</strong>收入笔数</span>
      </span>
    </button>
    </div>
    {open && <Sheet open onClose={() => setOpen(false)} title="记账成就" className="awards-sheet"
      headingAction={<IconButton label="编辑资料" onClick={() => setEditing(true)}><Pencil size={18} /></IconButton>}>
      <button type="button" className="rank-head" onClick={() => setLevels(true)}>
        <span><b className="rank-label" style={theme}><Award size={18} />Lv.{info.level} {info.title}</b><ChevronRight size={16} /></span>
        <span className="achievement-track"><i style={bar} /></span>
        <span>{info.xp} 经验<b>{info.level === 100 ? '已满级' : `升级还需 ${info.next - info.xp}`}</b></span>
      </button>
      <div className="streak-row"><span><Flame size={17} />连续 {info.streak} 天</span><span><Clock3 size={16} />最长 {info.longest} 天</span></div>
      <h3>徽章收藏 <span>{info.unlocked} / {info.total}</span></h3>
      <div ref={target} />
    </Sheet>}
    <BadgeGallery target={target} badges={info.badges} open={open} active={active} />
    {editing && <ProfileEditor name={name} avatar={avatar} onClose={() => setEditing(false)}
      onSave={(newName, newAvatar) => { setName(newName); setAvatar(newAvatar); setEditing(false); }} />}
    {levels && <Sheet open title="等级与经验" onClose={() => setLevels(false)} className="awards-sheet"
      headingAction={<HelpBubble label="经验怎么算">
        按「{book.name}」的收支日期计分，同一天只算一次。补记和删账后会重新计算。
        <dl><dt>首日</dt><dd>10 点</dd><dt>连续 2–6 天</dt><dd>每天 12 点</dd>
        <dt>连续 7–29 天</dt><dd>每天 15 点</dd><dt>连续 30 天起</dt><dd>每天 18 点</dd></dl>
      </HelpBubble>}>
      <div className="rank-rows">
        {ranks.map(([start, title], i) => {
          const end = ranks[i + 1] ? ranks[i + 1][0] - 1 : 100;
          return <div key={start} className={info.title === title ? 'current' : ''}>
            <span className="rank-label" style={rankTheme(start)}>Lv.{start}{end !== start && '–' + end}</span><strong>{title}</strong><span>{levelXP(start).toLocaleString()} 经验起</span>
          </div>;
        })}
      </div>
    </Sheet>}
  </>;
}
