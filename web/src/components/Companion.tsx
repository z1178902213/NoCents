import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, PanelRightClose, Settings2, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { companionNudge, companionReply, type CompanionInput } from '../utils/companionAdvice';
import { canNudge, chatStyle, companionPose, loadCompanion, loadPosition, saveCompanion, type CompanionPrefs, type Position } from '../utils/companionPrefs';
import { partnerStatus } from '../utils/partner';
import { todayISO } from '../utils/date';
import { partnerLine } from '../utils/partnerLine';
import { FloatingPartner } from './FloatingPartner';
import { CompanionOptions } from './CompanionOptions';
import { RecordFormSheet } from './RecordForm';
import { IconButton, Sheet } from './ui';
import '../styles/companion.css';

type Turn = { role: 'user' | 'assistant'; content: string; opening?: boolean };
const shortcuts = ['今天花了多少', '月预算', '餐饮', '本月收支', '最近一笔', '多久没记账', '想省钱', '夸夸我', '聊聊天'];

export function Companion() {
  const { preferences, book } = useApp();
  return <Session key={JSON.stringify([preferences.demoMode, preferences.serverUrl, book?.id])} />;
}

function Session() {
  const { book, records, loading, connection, preferences, launcher, notify, route } = useApp();
  const [prefs, setPrefs] = useState(loadCompanion);
  const [position, setPosition] = useState(() => loadPosition(preferences.appearance !== 'classic'));
  // A tap reveals the partner without replacing the saved edge position.
  const [temporary, setTemporary] = useState(false);
  const [chat, setChat] = useState(false);
  const [options, setOptions] = useState(false);
  const [entry, setEntry] = useState(false);
  const [bubble, setBubble] = useState('');
  const [savingPrefs, setSavingPrefs] = useState(false);
  const greeted = useRef(false);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [greeting, setGreeting] = useState('');
  const request = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const role = prefs.role === 'auto' ? launcher.icon === 'male' ? 'male' : 'female' : prefs.role;
  const online = !loading && (connection === 'online' || connection === 'demo');
  const visible = prefs.enabled && !options && !chat && !entry &&
    !['record', 'books', 'recognition', 'taxonomy', 'ai', 'magpie', 'server', 'theme'].includes(route.name);
  // Keep settings rows tappable while still allowing a deliberate chat or preview.
  const promptAllowed = visible && route.name !== 'settings';
  useEffect(() => { setBubble(''); }, [route.name]);
  const input = (): CompanionInput => ({ book, records, online, today: todayISO(), tone: prefs.tone, nickname: prefs.nickname, role });
  const latest = useRef(input);
  latest.current = input;
  const cancel = useCallback(() => { request.current?.abort(); request.current = null; setBusy(false); }, []);
  useEffect(() => {
    const open = () => { setOptions(true); setBubble(''); };
    window.addEventListener('zz:partner-options', open);
    return () => {
      request.current?.abort();
      window.removeEventListener('zz:partner-options', open);
    };
  }, []);
  useEffect(() => {
    if (chat) end.current?.scrollIntoView({ block: 'end' });
  }, [chat, turns, busy]);
  useEffect(() => {
    if (!prefs.enabled || !prefs.speech || position.folded) return;
    const recorded = () => {
      greeted.current = true;
      setBubble(partnerLine('saved', latest.current().tone));
    };
    const hide = () => { if (document.hidden) setBubble(''); };
    window.addEventListener('zz:recorded', recorded);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('zz:recorded', recorded);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [prefs.speech, prefs.enabled, position.folded]);
  useEffect(() => {
    if (!book || !promptAllowed || position.folded || !prefs.speech || greeted.current) return;
    const id = window.setTimeout(() => {
      if (greeted.current || document.hidden || document.querySelector('[role=dialog], input:focus, textarea:focus')) return;
      greeted.current = true;
      setBubble(partnerLine('hello', latest.current().tone));
    }, 1050);
    return () => clearTimeout(id);
  }, [book?.id, promptAllowed, position.folded, prefs.speech]);
  useEffect(() => {
    if (!bubble) return;
    const timer = window.setTimeout(() => setBubble(''), preferences.appearance === 'classic' ? 10000 : 5000);
    return () => clearTimeout(timer);
  }, [bubble, preferences.appearance]);
  useEffect(() => {
    if (!promptAllowed || position.folded || !prefs.interval || !book || !online) return;
    const key = 'zz:companion:last:' + (preferences.demoMode ? 'demo:' : '') + book.id;
    function check() {
      if (document.hidden || document.querySelector('[role="dialog"], input:focus, textarea:focus, [contenteditable=true]:focus')) return;
      const now = new Date();
      if (!canNudge(now, prefs.interval, Number(localStorage.getItem(key)))) return;
      const data = latest.current();
      const hint = companionNudge(data, now.getHours() + now.getDate());
      if (!hint) return;
      const once = key + ':' + hint.kind;
      if (localStorage.getItem(once) === data.today) return;
      const activity = data.book ? partnerStatus(data.records, data.book.id, data.today) : '';
      const extra = hint.kind === 'daily' && activity.startsWith('最近一笔') ? activity + '。' : '';
      setBubble(extra + hint.text);
      localStorage.setItem(once, data.today);
      localStorage.setItem(key, String(now.getTime()));
    }
    const first = window.setTimeout(check, 15000);
    const timer = window.setInterval(check, 60000);
    const visibility = () => { if (document.hidden) setBubble(''); else check(); };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.clearTimeout(first); window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [promptAllowed, position.folded, prefs.interval, book?.id, online, preferences.demoMode]);

  function move(next: Position, preview = false) {
    setTemporary(preview);
    if (next.folded) setBubble('');
    if (position.folded && !next.folded && prefs.speech) {
      greeted.current = true;
      setBubble(partnerLine('unfold', prefs.tone));
    }
    setPosition(next);
    if (!preview) localStorage.setItem('zz:companion:position', JSON.stringify(next));
  }
  function clear() {
    cancel();
    remoteTurns.current = [];
    setTurns([]);
    setDraft('');
  }
  async function save(next: CompanionPrefs) {
    if (savingPrefs || launcher.busy) return;
    setSavingPrefs(true);
    try {
      if (next.enabled && next.role !== 'auto' && !(await launcher.select(next.role))) return;
      saveCompanion(next);
    } catch {
      notify('搭档设置保存失败，请重试', 'error');
      return;
    } finally { setSavingPrefs(false); }
    setBubble('');
    if (next.enabled && next.speech && !chat && (!position.folded || !prefs.enabled)) {
      greeted.current = true;
      setBubble(partnerLine('unfold', next.tone));
    }
    const reset = next.role !== prefs.role || next.ai !== prefs.ai || next.shareSummary !== prefs.shareSummary || !next.enabled;
    if (reset) clear();
    if (next.enabled && !prefs.enabled) move({ ...position, folded: false });
    setPrefs(next);
    if (chat && next.enabled && (reset || !turns.length || next.tone !== prefs.tone)) {
      setGreeting(companionReply({ ...input(), nickname: next.nickname, tone: next.tone }, '聊聊天'));
    }
    setOptions(false);
    if (!next.enabled) setChat(false);
  }
  function openChat() {
    greeted.current = true;
    // A tap is local. Carry a visible bubble into chat, or draw a fresh line.
    if (!busy) {
      const opening = bubble || companionReply(input(), '聊聊天');
      if (!turns.length) setGreeting(opening);
      else setTurns(old => [
        ...old.slice(-39, old.at(-1)?.opening ? -1 : undefined),
        { role: 'assistant', content: opening, opening: true },
      ]);
    }
    setBubble('');
    setChat(true);
  }

  async function send(text: string, local = false) {
    const message = text.trim().slice(0, 1000);
    if (!message || request.current) return;
    const data = input();
    const fallback = () => companionReply(data, message, Math.floor(turns.length / 2));
    setDraft('');
    setTurns(old => [...old.slice(-38), { role: 'user', content: message }]);
    const append = (content: string) => setTurns(old => [...old, { role: 'assistant', content }]);
    if (local || !prefs.ai || preferences.demoMode) { append(fallback()); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    const timeout = setTimeout(() => controller.abort(), 24000);
    try {
      // Keep local bill lookups and reminder text out of model history.
      const history = remoteTurns.current.slice(-8);
      const context = prefs.shareSummary && online && book
        ? ['今天花了多少', '本月收支', '月预算'].map(q => companionReply({ ...data, nickname: '' }, q)).join('\n')
        : '';
      const result = await realApi.companion({
        message, history, context, ...chatStyle(prefs), nickname: prefs.nickname, role,
      }, controller.signal);
      if (request.current !== controller) return;
      const answer = result.reply?.trim();
      if (!answer) throw new Error('empty');
      remoteTurns.current = [...history, { role: 'user', content: message }, { role: 'assistant', content: answer }];
      append(answer);
    } catch {
      if (request.current === controller) {
        append(fallback());
        notify('AI 暂时不可用，已用本机回复');
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }
  const remoteTurns = useRef<Turn[]>([]);

  return <>
    {visible && <FloatingPartner role={role} tone={prefs.tone} height={prefs.size} position={position} temporary={temporary} onMove={move}
      onOpen={openChat} onDismiss={() => setBubble('')} bubble={bubble} />}
    {chat && <Sheet open title="记账搭档" className="partner-chat" onClose={() => setChat(false)}
      headingAction={<div className="partner-tools">
        {turns.length > 0 && <IconButton label="清空对话" onClick={() => { clear(); setGreeting(companionReply(input(), '聊聊天')); }}><Trash2 size={18} /></IconButton>}
        <IconButton label="收起到屏幕边缘" onClick={() => {
          move({ ...position, x: position.x < .5 ? 0 : 1, folded: true }); setChat(false);
        }}><PanelRightClose size={20} /></IconButton>
        <IconButton label="搭档设置" onClick={() => setOptions(true)}><Settings2 size={20} /></IconButton>
      </div>}
      footer={<>
        <div className="partner-quick">
          {book && <button type="button" onClick={() => { setChat(false); setEntry(true); }}>记一笔</button>}
          {shortcuts.map(q => <button key={q} type="button" disabled={busy} onClick={() => void send(q, true)}>{q}</button>)}
        </div>
        <form className="partner-compose" onSubmit={e => { e.preventDefault(); void send(draft); }}>
          <input aria-label="对话内容" placeholder={prefs.ai && !preferences.demoMode ? '和 AI 搭档聊聊' : '问问本月开销'} value={draft}
            onChange={e => setDraft(e.target.value)} maxLength={1000} autoComplete="off" enterKeyHint="send" />
          <button type="submit" aria-label="发送" disabled={!draft.trim() || busy}><ArrowUp size={21} /></button>
        </form>
      </>}>
      <div className="partner-greeting">
        <img src={companionPose(role, prefs.tone, 'talk')} alt="" width="68" height="136" />
        <p>{greeting}</p>
      </div>
      <div role="log" className="partner-messages">
        {turns.map((turn, index) => <p key={index} className={turn.role}>{turn.content}</p>)}
        {busy && <p>想一想…</p>}
        <div ref={end} />
      </div>
    </Sheet>}
    {options && <CompanionOptions launcherRole={launcher.icon} busy={savingPrefs || launcher.busy} value={prefs} onClose={() => setOptions(false)} onSave={save} />}
    {entry && <RecordFormSheet open onClose={() => setEntry(false)} allowCameraRecognition />}
  </>;
}
