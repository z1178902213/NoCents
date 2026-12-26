import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { BellDot, ChevronRight, LoaderCircle, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { payments, supportsPayments, type PaymentOpen, type PaymentStatus } from '../api/payments';
import { openDailyReminderNotificationSettings, requestDailyReminderPermission } from '../api/reminder';
import { Button, IconButton, Sheet, TopBar } from '../components/ui';
import { HelpBubble } from '../components/HelpBubble';
import { RecordFormSheet } from '../components/RecordForm';
import { paymentHint, paymentPreset, type PaymentDraft } from '../utils/paymentDraft';
import '../styles/reminder.css';
import '../styles/payment.css';

const refreshEvent = 'zz:payments-changed';
const openEvent = 'zz:payment-draft';

function openDraft(id: string, ai: boolean) {
  window.dispatchEvent(new CustomEvent<PaymentOpen>(openEvent, { detail: { id, ai } }));
}

async function finish(id: string) {
  await payments.finish({ id });
  window.dispatchEvent(new Event(refreshEvent));
}

export function PaymentScreen() {
  const { notify } = useApp();
  const [status, setStatus] = useState<PaymentStatus>();
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const refresh = useCallback(async () => {
    try { setStatus(await payments.status()); }
    catch { notify('无法读取通知权限，请重新打开应用', 'error'); }
  }, [notify]);
  useEffect(() => {
    void refresh();
    const sub = CapacitorApp.addListener('appStateChange', e => { if (e.isActive) void refresh(); });
    window.addEventListener(refreshEvent, refresh);
    return () => {
      window.removeEventListener(refreshEvent, refresh);
      void sub.then(s => s.remove());
    };
  }, [refresh]);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); await refresh(); }
    catch (error) { notify(error instanceof Error ? error.message : '操作失败，请重试', 'error'); }
    finally { setBusy(false); }
  };
  const toggle = async () => {
    if (status?.enabled && status.drafts.length) { setConfirmOff(true); return; }
    await run(async () => {
      if (status?.enabled) { await payments.setEnabled({ enabled: false }); return; }
      if (!await requestDailyReminderPermission()) {
        notify('请允许智账发送通知', 'error');
        return;
      }
      const next = await payments.setEnabled({ enabled: true });
      if (!next.access) await payments.openAccess();
    });
  };
  const label = !status ? '正在检查' : !status.enabled ? '已关闭' : !status.access ? '等待授权'
    : !status.display ? '提醒已关闭' : status.connected ? '正在监听' : '等待系统连接';
  return <main className="page reminder-page payment-page">
    <TopBar title="通知记账" back />
    <section className="card reminder-switch-card">
      <span className="reminder-bell"><BellDot size={25} /></span>
      <div className="reminder-switch-copy">
        <h2>{label}</h2>
      </div>
      <button className={'reminder-switch' + (status?.enabled ? ' on' : '')} type="button" role="switch"
        aria-label="监听支付通知" aria-checked={!!status?.enabled} disabled={busy || !status}
        onClick={() => void toggle()}><span /></button>
    </section>
    <section className="card payment-options">
      <button disabled={busy} onClick={() => void run(() => payments.openAccess())}>
        通知使用权<strong>{status?.access ? '已允许' : '去授权'}</strong><ChevronRight size={17} />
      </button>
      <button disabled={busy} onClick={() => void run(async () => {
        if (!status?.display && await requestDailyReminderPermission() && (await payments.status()).display) return;
        await openDailyReminderNotificationSettings();
      })}>
        智账发送通知<strong>{status?.display ? '已允许' : '去开启'}</strong><ChevronRight size={17} />
      </button>
      <button disabled={busy} onClick={() => void run(async () => {
        if (!await requestDailyReminderPermission() || !(await payments.status()).display) {
          notify('请先允许智账发送通知', 'error'); return;
        }
        const before = new Set(status?.drafts.map(item => item.id));
        await payments.sample();
        for (let i = 0; i < 10; i++) {
          await new Promise(resolve => window.setTimeout(resolve, 250));
          if ((await payments.status()).drafts.some(item => item.sample && !before.has(item.id))) break;
          if (i === 9) throw new Error('未收到示例，请检查系统的通知使用范围和智账通知权限');
        }
        notify('已发送示例，点击通知即可预览');
      })}>发送示例通知<strong>不会入账</strong><ChevronRight size={17} /></button>
    </section>
    <div className="payment-heading">
      <h2>本机草稿{status?.drafts.length ? ' · ' + status.drafts.length : ''}</h2>
      <HelpBubble label="通知记账说明">
        仅在本机提取支持的支付、购物和银行应用的消费或退款信息，跳过验证码和普通聊天。
        点「AI 填写」才将来源、商户、交易类型和账本分类、标签发送给主模型。草稿保留 24 小时，最多 30 条。
        同一笔消费可能由不同应用分别提醒，提交前请留意重复。
      </HelpBubble>
    </div>
    {status && !status.drafts.length && <p className="payment-empty">有消费提醒后，在通知栏选择本机或 AI 填写。</p>}
    {status?.drafts.map(draft => <article className="card payment-draft" key={draft.id}>
      <header><span>{draft.sample ? '示例 · ' : ''}{draft.merchant || draft.source}</span>
        <strong>{draft.type === 'refund' ? '退款 ' : ''}¥{draft.amount}</strong></header>
      <div className="payment-meta">{draft.merchant ? draft.source + ' · ' : ''}
        {new Date(draft.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
      <footer>
        <Button size="small" onClick={() => openDraft(draft.id, false)}>本机填写</Button>
        <Button size="small" variant="secondary" onClick={() => openDraft(draft.id, true)}>AI 填写</Button>
        <IconButton label="删除通知草稿" disabled={busy} onClick={() => void run(() => finish(draft.id))}><Trash2 size={17} /></IconButton>
      </footer>
    </article>)}
    {confirmOff && <Sheet open title="关闭并清空本机通知草稿？" onClose={() => setConfirmOff(false)}
      footer={<Button variant="danger" onClick={() => void run(async () => {
        await payments.setEnabled({ enabled: false }); setConfirmOff(false);
      })}>关闭并清空</Button>}>
      <p>已入账的记录会保留。可在系统设置中收回通知使用权。</p>
    </Sheet>}
  </main>;
}

export function PaymentEntry() {
  const { book, accounts, records, connection, loading, notify, preferences } = useApp();
  const [request, setRequest] = useState<PaymentOpen>();
  const [draft, setDraft] = useState<PaymentDraft>();
  const [suggestion, setSuggestion] = useState<Awaited<ReturnType<typeof realApi.suggestPayment>>>();
  const [waiting, setWaiting] = useState(false);
  const [fallback, setFallback] = useState(false);
  const current = useRef<PaymentOpen | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);
  const activeBook = useRef('');
  const close = useCallback(() => {
    controller.current?.abort();
    activeBook.current = '';
    current.current = undefined;
    setRequest(undefined); setDraft(undefined); setSuggestion(undefined);
    setWaiting(false); setFallback(false);
  }, []);
  useEffect(() => {
    if (!supportsPayments()) return;
    const receive = (choice: PaymentOpen) => {
      if (current.current) {
        notify('先处理当前草稿，其他草稿保留在「我的 → 通知记账」');
        return;
      }
      current.current = choice;
      setRequest(choice);
    };
    const take = async () => {
      try {
        const choice = await payments.take();
        if (choice.id) receive({ id: choice.id, ai: !!choice.ai });
      } catch { notify('无法打开通知草稿', 'error'); }
    };
    const fromList = (event: Event) => receive((event as CustomEvent<PaymentOpen>).detail);
    window.addEventListener(openEvent, fromList);
    const sub = payments.addListener('open', take);
    void take();
    return () => {
      window.removeEventListener(openEvent, fromList);
      void sub.then(s => s.remove());
    };
  }, [notify]);

  const bookId = book?.id;
  const ready = !loading && connection !== 'checking';
  useEffect(() => {
    if (activeBook.current && activeBook.current !== bookId) close();
  }, [bookId, close]);
  useEffect(() => {
    if (!ready || !request || activeBook.current) return;
    if (connection !== 'online' || !bookId || preferences.demoMode) {
      notify('请先连接真实账本，草稿保留在「我的 → 通知记账」');
      close(); return;
    }
    const action = new AbortController();
    controller.current = action;
    const load = async () => {
      const state = await payments.status();
      if (action.signal.aborted) return;
      const item = state.drafts.find(d => d.id === request.id);
      if (!item) { notify('这条通知已处理或已过期'); close(); return; }
      activeBook.current = bookId;
      setDraft(item);
      if (!request.ai) return;
      setWaiting(true);
      const timer = window.setTimeout(() => { action.abort(); setFallback(true); setWaiting(false); }, 30000);
      action.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
      try {
        const result = await realApi.suggestPayment(bookId, paymentHint(item), action.signal);
        if (!action.signal.aborted) setSuggestion(result);
      } catch {
        if (!action.signal.aborted) setFallback(true);
      } finally {
        window.clearTimeout(timer);
        if (!action.signal.aborted) setWaiting(false);
      }
    };
    void load().catch(() => {
      if (!action.signal.aborted) { notify('无法读取草稿', 'error'); close(); }
    });
    // Refreshing the current book must not interrupt a running suggestion or overwrite edits.
    return () => { if (!activeBook.current) action.abort(); };
  }, [bookId, close, connection, notify, preferences.demoMode, ready, request]);
  useEffect(() => () => controller.current?.abort(), []);

  if (!draft || !book) return null;
  if (waiting) return <Sheet open title="AI 正在填写" onClose={close} footer={
    <Button variant="secondary" onClick={() => { controller.current?.abort(); setWaiting(false); }}>直接用本机填写</Button>}>
    <div className="payment-progress" role="status"><LoaderCircle className="spin" size={18} />
      {draft.merchant || draft.source} · ¥{draft.amount}</div>
  </Sheet>;
  const { preset, possibleDuplicate } = paymentPreset(draft, book, accounts, records, suggestion);
  const notices = [fallback && 'AI 暂时不可用，已用本机填写。', possibleDuplicate && '当天已有同金额记录，请留意重复。',
    !preset.account_id && draft.account && ('未唯一匹配到' + draft.account + '，可手动选择账户。')].filter(Boolean);
  const remove = () => { void finish(draft.id).catch(() => notify('草稿未能清理，请勿重复提交', 'error')); };
  return <RecordFormSheet open preset={preset} key={draft.id} onSaved={remove}
    payment={{ heading: draft.sample ? '示例 · 不会入账' : suggestion ? '通知记账 · AI 填写' : '通知记账 · 本机填写',
      sample: draft.sample, notice: notices.join(' ') }}
    onClose={() => { if (draft.sample) remove(); close(); }} />;
}
