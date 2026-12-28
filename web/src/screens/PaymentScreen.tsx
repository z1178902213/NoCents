import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { BellDot, ChevronRight, LoaderCircle, Trash2 } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { payments, supportsPayments, type PaymentOpen, type PaymentStatus } from '../api/payments';
import { requestDailyReminderPermission } from '../api/reminder';
import { Button, IconButton, Sheet, TopBar } from '../components/ui';
import { HelpBubble } from '../components/HelpBubble';
import { RecordFormSheet } from '../components/RecordForm';
import { paymentHint, paymentPreset, type PaymentDraft } from '../utils/paymentDraft';
import { paymentControls, paymentMode } from '../utils/paymentStatus';
import '../styles/reminder.css';
import '../styles/payment.css';

const refreshEvent = 'zz:payments-changed';
const openEvent = 'zz:payment-draft';
const previewId = 'local-preview';

function arrival(at: number) {
  return new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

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
  const [testing, setTesting] = useState(false);
  const [checking, setChecking] = useState<'connect' | 'notifications'>();
  const [confirmOff, setConfirmOff] = useState(false);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++revision.current;
    try {
      const next = await payments.status();
      if (version === revision.current) setStatus(next);
    } catch {
      if (version === revision.current) notify('无法读取通知权限，请重新打开应用', 'error');
    }
  }, [notify]);
  useEffect(() => {
    const changed = payments.addListener('changed', refresh);
    void refresh();
    const sub = CapacitorApp.addListener('appStateChange', e => { if (e.isActive) void refresh(); });
    window.addEventListener(refreshEvent, refresh);
    return () => {
      revision.current++;
      window.removeEventListener(refreshEvent, refresh);
      void sub.then(s => s.remove());
      void changed.then(s => s.remove());
    };
  }, [refresh]);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); }
    catch (error) { notify(error instanceof Error ? error.message : '操作失败，请重试', 'error'); }
    finally { await refresh(); setBusy(false); }
  };
  const toggle = async () => {
    await run(async () => {
      if (status?.enabled) {
        if ((await payments.status()).drafts.length) { setConfirmOff(true); return; }
        await payments.setEnabled({ enabled: false });
        return;
      }
      if (!await requestDailyReminderPermission()) {
        notify('请允许智账发送通知', 'error');
        return;
      }
      const next = await payments.setEnabled({ enabled: true });
      if (!next.access) await payments.openAccess();
    });
  };
  const test = async () => {
    setTesting(true);
    try {
      await payments.sample();
      notify('已收到测试通知，点开示例即可预览');
    } catch (error) {
      notify(error instanceof Error ? error.message : '测试未完成，请检查通知权限', 'error');
    } finally {
      setTesting(false);
      await refresh();
    }
  };
  const { label, canTest, recover, last } = paymentControls(status);
  return <main className="page reminder-page payment-page">
    <TopBar title="通知记账" back />
    <section className="card reminder-switch-card">
      <span className="reminder-bell"><BellDot size={25} /></span>
      <div className="reminder-switch-copy">
        <div className="help-label">
          <h2 role="status">{label}</h2>
          <HelpBubble label="通知权限与测试说明">
            请让支付应用显示通知详情，并在系统通知使用权中允许智账读取相应应用。断线时请允许智账自启动和后台运行，再重新授予通知使用权。
            连接恢复后，智账会自动补查开启以来近 24 小时内仍在通知栏的支付提醒。已清除的通知无法补查。
            「测试通知通道」检查智账能否收到自己的测试通知，无法确认其他应用是否会发通知。「本机预览」不经过系统，也不保存草稿。
          </HelpBubble>
        </div>
      </div>
      <button className={'reminder-switch' + (status?.enabled ? ' on' : '')} type="button" role="switch"
        aria-label="监听支付通知" aria-checked={!!status?.enabled} disabled={busy || !status}
        onClick={() => void toggle()}><span /></button>
    </section>
    <section className="card payment-options">
      <button disabled={busy} onClick={() => void run(() => payments.openAccess())}>
        通知使用权<strong>{!status ? '检查中' : status.access ? '已允许' : '去授权'}</strong><ChevronRight size={17} />
      </button>
      <button disabled={busy} onClick={() => void run(async () => {
        if (!status?.display && await requestDailyReminderPermission() && (await payments.status()).display) return;
        await payments.openNotifications();
      })}>
        智账发送通知<strong>{!status ? '检查中' : status.channelBlocked ? '记账渠道已关闭' : status.display ? '已允许' : '去开启'}</strong><ChevronRight size={17} />
      </button>
      {status?.enabled && status.access && <button disabled={busy} onClick={() => void run(() => payments.openAppSettings())}>
        后台运行<strong>系统设置</strong><ChevronRight size={17} />
      </button>}
      {recover && <button disabled={busy} onClick={() => void run(async () => {
        if (recover === 'settings') return payments.openAccess();
        setChecking('connect');
        try {
          await payments.reconnect();
          notify('监听已连接，正在补查通知栏');
        } finally { setChecking(undefined); }
      })}>
        恢复连接<strong>{checking === 'connect' ? '连接中…' : recover === 'settings' ? '重新授权' : '重试'}</strong><ChevronRight size={17} />
      </button>}
      {status?.enabled && status.access && status.connected && <button disabled={busy || testing} onClick={() => void run(async () => {
        setChecking('notifications');
        try {
          const { added } = await payments.catchUp();
          notify(added ? '已补回 ' + added + ' 条草稿' : '通知栏里没有可补回的新支付提醒');
        } finally { setChecking(undefined); }
      })}>
        补查通知栏<strong>{checking === 'notifications' ? '检查中…' : '近 24 小时'}</strong><ChevronRight size={17} />
      </button>}
      <button disabled={busy || testing || !canTest} onClick={() => void test()}>
        测试通知通道<strong>{testing ? '等待接收' : '发送示例'}</strong><ChevronRight size={17} />
      </button>
      <button disabled={busy} onClick={() => openDraft(previewId, false)}>
        本机预览<strong>无须授权</strong><ChevronRight size={17} />
      </button>
    </section>
    {status?.enabled && <p className="payment-status" role="status">
      {recover ? '请允许智账后台运行和自启动。仍未连接时，点「通知使用权」重新授权。'
        : last ? <><span>最近处理 {arrival(last.at)}</span><span>{last.reason}</span></> : '近 24 小时暂无处理记录'}
    </p>}
    <div className="payment-heading">
      <h2>本机草稿{status?.drafts.length ? ' · ' + status.drafts.length : ''}</h2>
      <HelpBubble label="通知记账说明">
        仅在本机提取支付宝、微信支付、淘宝、美团等支持应用及部分银行的消费或退款信息，跳过验证码和普通聊天。提交前不会入账。
        点「AI 填写」才将来源、商户、交易类型和账本分类、标签发送给主模型。草稿保留 24 小时，最多 30 条。
        同一笔消费可能由不同应用分别提醒，提交前请留意重复。
      </HelpBubble>
    </div>
    {status && !status.drafts.length && <p className="payment-empty">收到消费或退款提醒后，点通知即可填写。</p>}
    {status?.drafts.map(draft => <article className="card payment-draft" key={draft.id}>
      <header><span>{draft.sample ? '示例 · ' : ''}{draft.merchant || draft.source}</span>
        <strong>{draft.type === 'refund' ? '退款 ' : ''}¥{draft.amount}</strong></header>
      <div className="payment-meta">{draft.merchant ? draft.source + ' · ' : ''}
        {arrival(draft.at)}</div>
      <footer>
        <Button size="small" onClick={() => openDraft(draft.id, false)}>本机填写</Button>
        {!draft.sample && <Button size="small" variant="secondary" onClick={() => openDraft(draft.id, true)}>AI 填写</Button>}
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
  const [readOnly, setReadOnly] = useState(false);
  const current = useRef<PaymentOpen | undefined>(undefined);
  const controller = useRef<AbortController | undefined>(undefined);
  const activeBook = useRef('');
  const close = useCallback(() => {
    controller.current?.abort();
    activeBook.current = '';
    current.current = undefined;
    setRequest(undefined); setDraft(undefined); setSuggestion(undefined);
    setWaiting(false); setFallback(false); setReadOnly(false);
  }, []);
  useEffect(() => {
    if (!supportsPayments()) return;
    const receive = (choice: PaymentOpen) => {
      if (current.current?.id === choice.id) return;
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
    const resume = CapacitorApp.addListener('appStateChange', event => { if (event.isActive) void take(); });
    void take();
    return () => {
      window.removeEventListener(openEvent, fromList);
      void sub.then(s => s.remove());
      void resume.then(s => s.remove());
    };
  }, [notify]);

  const bookId = book?.id;
  // The book list can arrive one render before AppProvider starts loading its
  // accounts. The editor snapshots its initial values, so wait for that effect.
  const [observedBook, setObservedBook] = useState(book);
  useEffect(() => { setObservedBook(book); }, [book]);
  const ready = observedBook === book && !loading && connection !== 'checking';
  useEffect(() => {
    if (activeBook.current && activeBook.current !== bookId) close();
  }, [bookId, close]);
  useEffect(() => {
    if (!request || activeBook.current || (!ready && request.id !== previewId)) return;
    const action = new AbortController();
    controller.current = action;
    const load = async () => {
      const item = request.id === previewId ? await payments.preview()
        : (await payments.status()).drafts.find(d => d.id === request.id);
      if (action.signal.aborted) return;
      if (!item) { notify('这条通知已处理或已过期'); close(); return; }
      const mode = paymentMode(item.sample, request.ai, !!bookId && connection === 'online' && !preferences.demoMode);
      activeBook.current = bookId || 'preview';
      setReadOnly(mode === 'offline' || !bookId);
      setDraft(item);
      if (mode !== 'ai' || !bookId) return;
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

  if (!draft) return null;
  const remove = () => { void finish(draft.id).catch(() => notify('草稿未能清理，请勿重复提交', 'error')); };
  const dismiss = () => {
    if (draft.sample && request?.id !== previewId) remove();
    close();
  };
  if (readOnly || !book) return <Sheet open title={draft.sample ? '本机示例 · 不会入账' : '本机草稿'} onClose={dismiss}
    footer={<Button onClick={dismiss}>知道了</Button>}>
    <p>{draft.merchant || draft.source} · {draft.type === 'refund' ? '退款' : '支出'} ¥{draft.amount}</p>
    <p className="payment-meta">{arrival(draft.at)}{draft.account && ' · ' + draft.account}</p>
    {!draft.sample && <p>连接真实账本后，可从「我的 → 通知记账」继续填写。</p>}
  </Sheet>;
  if (waiting) return <Sheet open title="AI 正在填写" onClose={close} footer={
    <Button variant="secondary" onClick={() => { controller.current?.abort(); setWaiting(false); }}>直接用本机填写</Button>}>
    <div className="payment-progress" role="status"><LoaderCircle className="spin" size={18} />
      {draft.merchant || draft.source} · ¥{draft.amount}</div>
  </Sheet>;
  const { preset, possibleDuplicate } = paymentPreset(draft, book, accounts, records, suggestion);
  const notices = [fallback && 'AI 暂时不可用，已用本机填写。', possibleDuplicate && '当天已有同金额记录，请留意重复。',
    !preset.account_id && draft.account && ('未唯一匹配到' + draft.account + '，可手动选择账户。')].filter(Boolean);
  return <RecordFormSheet open preset={preset} key={draft.id} onSaved={remove}
    payment={{ heading: draft.sample ? '示例 · 不会入账' : suggestion ? '通知记账 · AI 填写' : '通知记账 · 本机填写',
      sample: draft.sample, notice: notices.join(' ') }}
    onClose={dismiss} />;
}
