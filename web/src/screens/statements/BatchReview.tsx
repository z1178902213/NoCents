import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, RefreshCw, Undo2 } from 'lucide-react';
import { useApp } from '../../AppContext';
import { ApiError } from '../../api/client';
import type { Balance, Batch, Decision, StatementOptions } from '../../api/statements';
import { Button, Sheet, TopBar } from '../../components/ui';
import { formatMoney } from '../../utils/money';
import { defaultReceiptLimit } from '../../utils/receiptAccounts';
import { decisionList, initialReview, reviewError, summarizeDecisionAmounts, type ReviewItem } from '../../utils/statements';
import { actionLabels } from './EntryEditor';
import { AdjustmentSheet, StatementBalance } from './StatementBalance';
import { StatementEntries } from './StatementEntries';
import { StatementAI, StatementFields, useStatementLock, validSettings } from './StatementFields';
import { StatementMapping } from './StatementMapping';
import { CancelBatch } from './StatementHistory';
import { SignedBalance } from '../../components/BalanceAnchor';

type Prompt = 'commit' | 'retry' | 'undo' | 'adjust' | 'mapping';
type Preview = { rows: ReviewItem[]; value?: Balance | null; error?: string };
const changes: Record<string, string> = {
  ...actionLabels, adjustment: '余额调整', adjust: '余额调整', anchor: '余额基准',
  replace_adjustment: '冲回调整', create_account: '新建账户', undo: '撤销',
};

function historyLine(batch: Batch) {
  return <details className="ro-card stmt-changes">
    <summary>操作记录 · {batch.changes.length} 项<ChevronDown size={16} aria-hidden /></summary>
    {batch.changes.map((item, index) => <div key={index} className="stmt-split">
      <span>{changes[item.action] || item.action} · {item.title}</span>
      {item.amount && <strong>{formatMoney(item.amount, item.currency, { symbol: !!item.currency })}</strong>}
    </div>)}
  </details>;
}

function DecisionSummary({ rows, decisions, change }: { rows: ReviewItem[]; decisions: Decision[]; change: (rows: ReviewItem[]) => void }) {
  const amounts = useMemo(() => summarizeDecisionAmounts(rows), [rows]);
  const plans = new Map<string, ReviewItem[]>();
  for (const row of rows) {
    if (!row.checked || row.applied || !row.suggestion || row.record.account_id || !['create', 'replace'].includes(row.action)) continue;
    const key = [row.suggestion.type, row.suggestion.name, row.record.currency].join('/');
    if (!plans.has(key)) plans.set(key, []);
    plans.get(key)!.push(row);
  }
  return <section className="ro-card statement-card stmt-summary">
    <div className="stmt-split">
      <h2>已选 {decisions.length} 笔</h2>
      <span className="stmt-muted">{Object.entries(actionLabels).map(([action, label]) => {
        const count = decisions.filter(item => item.action === action).length;
        return count ? label + ' ' + count : '';
      }).filter(Boolean).join(' · ')}</span>
    </div>
    {amounts.map(({ currency, income, expense }) => <div className="stmt-pair" key={currency}>
      <span>新增收入<strong data-flow="income">{formatMoney(income, currency)}</strong></span>
      <span>{expense.startsWith('-') ? '新增净退款' : '新增支出'}<strong data-flow="expense">{formatMoney(expense.replace(/^-/, ''), currency)}</strong></span>
    </div>)}
    {[...plans.entries()].map(([key, group]) => {
      const first = group[0];
      const selected = group.filter(item => item.create_account).length;
      const limit = defaultReceiptLimit(first.suggestion, first.record.currency);
      return <div className="stmt-account-plan" key={key}>
        <span>{selected ? '入账时新建' : '不新建'}「{first.suggestion?.name}」{selected ? ' · ' + selected + ' 笔' : ''}
          {!!selected && limit && <small>默认额度 1 万元</small>}</span>
        <button type="button" className="text-button" onClick={() => {
          const ids = new Set(group.map(item => item.id));
          change(rows.map(item => ids.has(item.id) ? { ...item, create_account: !selected } : item));
        }}>{selected ? '取消新建' : '恢复新建'}</button>
      </div>;
    })}
  </section>;
}

function RetryOptions({ batch, busy, close, retry }: {
  batch: Batch; busy: boolean; close: () => void; retry: (options: Partial<StatementOptions>) => void;
}) {
  const { mode, month, opening, closing, account_id, anchor_date, anchor_balance, use_ai } = batch.options;
  const [settings, setSettings] = useState<StatementOptions>({ mode, month, opening, closing, account_id,
    anchor_date, anchor_balance, use_ai: use_ai !== false });
  return <Sheet open className="stmt-sheet" title="重新核对" onClose={close} dismissDisabled={busy}
    footer={<Button size="large" disabled={!validSettings(settings)} loading={busy} onClick={() => retry(settings)}>重新核对</Button>}>
    <fieldset className="entry-fieldset stmt-fields" disabled={busy}>
      {!batch.applied ? <StatementFields value={settings} change={setSettings} /> :
        mode === 'reconcile' && <div className="stmt-pair">
          <SignedBalance label="期初余额" value={settings.opening || ''} change={opening => setSettings({ ...settings, opening })} />
          <SignedBalance label="期末余额" value={settings.closing || ''} change={closing => setSettings({ ...settings, closing })} />
        </div>}
      <StatementAI enabled={!!settings.use_ai} hasFiles onChange={use_ai => setSettings({ ...settings, use_ai })} />
      <p className="stmt-muted">重新核对会刷新尚未提交的修改。</p>
    </fieldset>
  </Sheet>;
}

export function BatchReview({ batch, onUpdate }: { batch: Batch; onUpdate: (batch: Batch) => void }) {
  const { statements, accounts, notify, refreshBook, navigate } = useApp();
  const { api, cache } = statements;
  const done = batch.status === 'done';
  const undone = batch.status === 'undone';
  const locked = done || undone;
  const reconcile = batch.mode === 'reconcile';
  const account = accounts.find(item => item.id === batch.options.account_id);
  const [rows, setRows] = useState(() => {
    const draft = cache.get(batch.id);
    return initialReview(batch.entries, draft?.revision === batch.revision ? draft.rows : []);
  });
  const [preview, setPreview] = useState<Preview>();
  const [prompt, setPrompt] = useState<Prompt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const submitting = useRef(false);
  useStatementLock(busy);
  const decisions = useMemo(() => locked ? [] : decisionList(rows), [locked, rows]);
  const problem = useMemo(() => reviewError(rows), [rows]);
  const needsPreview = reconcile && decisions.length > 0 && !problem;
  const previewReady = !needsPreview || preview?.rows === rows;
  const previewError = needsPreview && preview?.rows === rows ? preview.error : '';
  const recheck = conflict && !locked && (previewError || error).includes('重新核对');
  const balance = needsPreview && preview?.rows === rows ? preview.value : batch.balance;
  const failed = batch.status === 'failed';
  const partial = batch.status === 'partial';
  const retryable = !locked && (failed || partial);
  const editable = !locked && !failed && rows.some(row => !row.applied);
  const priorAnchor = account?.anchor_date && !batch.options.anchor_date ? account.anchor_date : '';
  const anchor = !batch.applied && batch.options.anchor_date;
  const sensitive = decisions.filter(item => item.action === 'delete' || item.action === 'replace' ||
    item.replace_adjustment);
  const sensitiveIds = new Set(sensitive.map(item => item.id));
  const onlyCreate = decisions.every(item => item.action === 'create');
  const onlyLink = decisions.length > 0 && decisions.every(item => item.action === 'link');
  const submitLabel = (onlyCreate ? '确认入账 ' : onlyLink ? '确认关联 ' : '确认处理 ') + decisions.length + ' 笔';
  const title = reconcile ? '智能对账' : '批量补账';
  const message = undone ? '已撤销' : done ? '已完成' : failed ? '处理失败' : partial ? '部分完成' : '待确认';
  const close = () => setPrompt(undefined);
  const edit = (next: ReviewItem[]) => {
    setRows(next);
    setError('');
    cache.set(batch.id, { revision: batch.revision, rows: next });
  };

  useEffect(() => {
    if (!api || !needsPreview) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const next = await api.preview(batch, decisions, controller.signal);
        if (controller.signal.aborted) return;
        setPreview({ rows, value: next.balance });
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 409) setConflict(true);
        setPreview({ rows, error: cause instanceof Error ? cause.message : '试算失败' });
      }
    }, 260);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, batch, decisions, needsPreview, rows]);

  const run = async (op: Prompt | 'reload', request: () => Promise<Batch>) => {
    if (submitting.current || !api) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await request();
      cache.delete(batch.id);
      if (op === 'commit' && result.status !== 'done') {
        cache.set(batch.id, { revision: result.revision, rows: initialReview(result.entries, rows) });
      }
      if (op === 'commit' || op === 'adjust' || op === 'undo') {
        await refreshBook();
        notify(op === 'undo' ? '已撤销本批操作' : op === 'adjust' ? '差额已处理' : '已处理 ' + decisions.length + ' 笔', 'success');
      }
      if (op === 'reload') {
        setRows(initialReview(result.entries));
        setConflict(false);
      }
      close();
      onUpdate(result);
      window.scrollTo({ top: 0, behavior: 'instant' });
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : '操作未完成，请重试';
      setConflict(cause instanceof ApiError && cause.status === 409);
      setError(text);
      notify(text, 'error');
      if (cause instanceof ApiError && cause.status === 409) close();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  const commit = () => {
    if (decisions.length && previewReady && !previewError && !conflict && !problem) {
      void run('commit', () => api!.commit(batch, decisions));
    }
  };
  const refresh = () => void run('reload', () => api!.get(batch.id));
  const retry = (options: Partial<StatementOptions>) => void run('retry', () => api!.retry(batch.id, options));
  const priorMessage = [account?.name, batch.options.month, batch.applied ? '已处理 ' + batch.applied + ' 笔' : '',
    batch.pending && !locked ? '待核对 ' + batch.pending + ' 笔' : ''].filter(Boolean).join(' · ');
  return <main className="page statement-page" aria-busy={busy}>
    <TopBar title={title} back={!busy} action={!busy && <button type="button" className="text-button" onClick={() => navigate('home')}>返回概览</button>} />
    <fieldset className="entry-fieldset stmt-fields" disabled={busy}>
      <section className="ro-card statement-card">
        <div className="stmt-split"><h2>{message}</h2><span className="stmt-muted">{priorMessage}</span></div>
        <div className="stmt-details-line">
          <details className="stmt-files-detail">
            <summary>{batch.files.length} 个文件 · {batch.created_at.slice(0, 10)}<ChevronDown size={15} aria-hidden /></summary>
            <p>{batch.created_at.slice(0, 16).replace('T', ' ')}</p>
            {batch.files.map((file, index) => <p key={index}>{file}</p>)}
          </details>
          {!locked && !retryable && !recheck && <button type="button" className="text-button"
            onClick={() => setPrompt('retry')}>重新核对</button>}
        </div>
        {priorAnchor && <p className="stmt-muted">余额基准日 {priorAnchor}，当天及更早的补账不改变当前余额。</p>}
        {anchor && !locked && <p>确认后以 {anchor} 日终余额为基准。当天及更早的补账不改变当前余额。</p>}
        {(partial || failed) && batch.message && <p>{batch.message}</p>}
        {batch.warnings.length > 0 && <div className="stmt-warnings">
          <p>{batch.warnings[0]}</p>
          {batch.warnings.length > 1 && <details><summary>另有 {batch.warnings.length - 1} 条提示</summary>
            {batch.warnings.slice(1).map((text, index) => <p key={index}>{text}</p>)}
          </details>}
        </div>}
        {!locked && batch.mappings.length > 0 && <Button onClick={() => setPrompt('mapping')}>匹配账单列</Button>}
        {retryable && <button type="button" className="text-button stmt-inline-action"
          onClick={() => setPrompt('retry')}><RefreshCw size={16} aria-hidden />
          重试未完成部分</button>}
      </section>
      {balance && !undone && <StatementBalance value={balance} committed={done || !decisions.length}
        loading={!previewReady} onAdjust={done || (!decisions.length && !failed) ? () => setPrompt('adjust') : undefined} />}
      {editable && <DecisionSummary rows={rows} decisions={decisions} change={edit} />}
      {batch.changes.length > 0 && historyLine(batch)}
      {batch.can_undo && !undone && <Button variant="secondary" icon={<Undo2 size={17} />}
        onClick={() => setPrompt('undo')}>撤销本批</Button>}
      {rows.length > 0 && <StatementEntries rows={rows} change={edit} readonly={locked || failed} />}
      {!locked && !batch.applied && !batch.can_undo && <CancelBatch id={batch.id} />}
    </fieldset>
    {(editable || error || previewError || conflict) && <div className="stmt-dock">
      {(problem || previewError || error || conflict) && <div className="stmt-split stmt-feedback">
        <span role="alert">{problem || previewError || error || '账本已变化，请重新读取'}</span>
        {conflict && <button type="button" onClick={recheck ? () => setPrompt('retry') : refresh} disabled={busy}>
          {recheck ? '重新核对' : '重新读取'}
        </button>}
        {!conflict && previewError && <button type="button" onClick={() => setRows([...rows])}>重试</button>}
      </div>}
      {editable && <Button size="large" disabled={!decisions.length || !previewReady || !!previewError || conflict || !!problem}
        loading={busy} onClick={() => sensitive.length || anchor ? setPrompt('commit') : commit()}>
        {previewReady ? decisions.length ? submitLabel : '请选择流水' : '正在试算'}
      </Button>}
    </div>}
    {prompt === 'mapping' && <StatementMapping requests={batch.mappings} busy={busy} close={close} onSave={mappings => retry({ mappings })} />}
    {prompt === 'retry' && <RetryOptions batch={batch} busy={busy} close={close} retry={retry} />}
    {prompt === 'adjust' && balance && <AdjustmentSheet value={balance} busy={busy} close={close}
      onSave={(type, reason) => void run('adjust', () => api!.adjust(batch, type, reason))} />}
    {prompt === 'commit' && <Sheet open title="确认本批变更" dismissDisabled={busy} onClose={close}
      footer={<Button size="large" loading={busy} onClick={commit}>{submitLabel}</Button>}>
      {anchor && <p>设置 {anchor} 日终余额基准{batch.options.anchor_balance
        ? ' ' + formatMoney(batch.options.anchor_balance, account?.currency) : '，沿用账本当天余额'}。</p>}
      {rows.filter(row => sensitiveIds.has(row.id)).map(row => <div className="stmt-confirm" key={row.id}>
        <strong>{actionLabels[row.action]} · {row.record.title}</strong>
        <span>{formatMoney(row.record.amount, row.record.currency)}</span>
        {row.replace_adjustment && <p>同时冲回 {row.replaces_adjustment?.date} 的余额调整。</p>}
        {row.create_account && <p>同时创建账户「{row.suggestion?.name}」。</p>}
      </div>)}
    </Sheet>}
    {prompt === 'undo' && <Sheet open title="撤销本批操作？"
      dismissDisabled={busy} onClose={close} footer={<div className="form-actions">
        <Button variant="secondary" disabled={busy} onClick={close}>保留</Button>
        <Button variant="danger" loading={busy} onClick={() => void run('undo', () => api!.undo(batch))}>确认撤销</Button>
      </div>}>
      <p className="confirm-copy">本批新增的流水会移除，原账和余额变更会恢复。如有后续编辑，撤销会停止。</p>
    </Sheet>}
  </main>;
}
