import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CopyCheck,
  ImagePlus,
  Layers2,
  Pencil,
  Plus,
  RefreshCw,
  ScanLine,
  Send,
  Trash2,
} from 'lucide-react';
import { useApp } from '../AppContext';
import { ImageGrid } from '../components/Images';
import { RecordFields, RecordFormSheet } from '../components/RecordForm';
import { Button, InlineNotice, LoadingBlock, Sheet, TopBar } from '../components/ui';
import type { Candidate, RecognitionTask, RecordInput } from '../types';
import { formatDate } from '../utils/date';
import { formatMoney, isPositiveAmount, newId, sumAmounts } from '../utils/money';
import { normalizeRecordInput } from '../utils/recordForm';

function withoutCandidateMeta(candidate: Candidate): RecordInput {
  const { uncertain: _uncertain, duplicate_id: _duplicate, mergedSourceIds: _merged, ...input } = candidate;
  return input;
}

export function RecognitionScreen() {
  const {
    api,
    book,
    accounts,
    records,
    tasks,
    route,
    drafts,
    dismissedSources,
    dismissSources,
    navigate,
    refreshBook,
    startRecognition,
    notify,
    preferences,
    exitDemo,
  } = useApp();
  const routeTask = tasks.find((item) => item.id === route.id && item.book_id === book?.id);
  const [task, setTask] = useState<RecognitionTask | null>(routeTask || null);
  const [loading, setLoading] = useState(!routeTask);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<Candidate | null>(null);
  const [editForm, setEditForm] = useState<RecordInput | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const initializedTask = useRef('');
  const lastPollError = useRef('');

  useEffect(() => {
    if (routeTask) {
      setTask(routeTask);
      setLoading(false);
    }
  }, [routeTask]);

  useEffect(() => {
    if (!book || !route.id) return;
    if (task && task.book_id !== book.id) {
      notify('识别任务属于另一账本，已返回首页', 'error');
      navigate('home');
    }
  }, [book, navigate, notify, route.id, task]);

  useEffect(() => {
    setNote(task?.note || '');
  }, [task?.id]);

  useEffect(() => {
    if (!task || task.status !== 'done' || initializedTask.current === task.id) return;
    initializedTask.current = task.id;
    setSelected(new Set(task.result.filter((candidate) => isPositiveAmount(candidate.amount)).map((candidate) => candidate.id)));
  }, [task]);

  const updateTask = useCallback((next: RecognitionTask) => {
    if (next.book_id !== book?.id) throw new Error('任务与当前账本不匹配');
    setTask(next);
  }, [book?.id]);

  useEffect(() => {
    if (!book || !route.id || (task && task.status !== 'queued' && task.status !== 'processing')) return;
    let active = true;
    const poll = async () => {
      try {
        const next = await api.getTask(book.id, route.id!);
        if (!active) return;
        updateTask(next);
        setError('');
        lastPollError.current = '';
        if ((next.status === 'done' || next.status === 'failed') && task?.status !== next.status) {
          notify(next.status === 'done' ? '识别完成，请确认账目' : next.error || '图片识别失败，可稍后重试', next.status === 'done' ? 'success' : 'error');
          await refreshBook();
        }
      } catch (reason) {
        if (active) {
          const message = reason instanceof Error ? reason.message : '任务加载失败';
          setError(message);
          if (message !== lastPollError.current) { lastPollError.current = message; notify(message, 'error'); }
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void poll();
    const timer = task?.status === 'queued' || task?.status === 'processing' ? window.setInterval(poll, 1600) : undefined;
    return () => {
      active = false;
      if (timer) window.clearInterval(timer);
    };
  }, [api, book, notify, refreshBook, route.id, task?.id, task?.status, updateTask]);

  const submittedSources = useMemo(() => new Set(records.map((record) => record.source_id).filter(Boolean)), [records]);
  const ignoredSources = useMemo(() => new Set(dismissedSources), [dismissedSources]);
  const visibleCandidates = useMemo(
    () => task?.result.filter((candidate) => !submittedSources.has(candidate.source_id) && !ignoredSources.has(candidate.source_id)) || [],
    [ignoredSources, submittedSources, task],
  );
  const selectedCandidates = visibleCandidates.filter((candidate) => selected.has(candidate.id));
  const validSelected = selectedCandidates.filter((candidate) => isPositiveAmount(candidate.amount) && candidate.title.trim());
  const draft = task ? drafts[task.id] : undefined;

  const toggle = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const openEditor = (candidate: Candidate) => {
    setEditing(candidate);
    setEditForm(withoutCandidateMeta(candidate));
  };
  const saveEdit = () => {
    if (!task || !editing || !editForm) return;
    const uncertain = editing.uncertain.filter((field) => {
      if (field === 'amount') return !isPositiveAmount(editForm.amount);
      if (field === 'account_id' || field === 'account') return !editForm.account_id;
      if (field === 'category_id' || field === 'category') return !editForm.category_id;
      return true;
    });
    const normalized = normalizeRecordInput(editForm, editing).record;
    const updated: Candidate = { ...editing, ...normalized, id: editing.id, source_id: editing.source_id, uncertain };
    setTask({ ...task, result: task.result.map((candidate) => candidate.id === editing.id ? updated : candidate) });
    if (isPositiveAmount(updated.amount)) setSelected((previous) => new Set(previous).add(updated.id));
    setEditing(null);
    setEditForm(null);
  };
  const removeCandidate = (candidate: Candidate) => {
    if (!task) return;
    dismissSources([candidate.source_id, ...(candidate.mergedSourceIds || [])]);
    setTask({ ...task, result: task.result.filter((item) => item.id !== candidate.id) });
    setSelected((previous) => {
      const next = new Set(previous);
      next.delete(candidate.id);
      return next;
    });
  };
  const mergeSelected = () => {
    if (selectedCandidates.length < 2) return notify('请先选择至少两笔候选', 'error');
    if (selectedCandidates.some((candidate) => !isPositiveAmount(candidate.amount))) return notify('请先补充所选候选的金额，再合并', 'error');
    if (!task) return;
    const [first, ...rest] = selectedCandidates;
    const sameAccount = rest.every((candidate) => candidate.account_id === first.account_id);
    const sameCategory = rest.every((candidate) => candidate.category_id === first.category_id);
    const merged: Candidate = {
      ...first,
      id: newId(),
      amount: sumAmounts(selectedCandidates.map((candidate) => candidate.amount)),
      account_id: sameAccount ? first.account_id : null,
      category_id: sameCategory ? first.category_id : null,
      tags: [...new Set(selectedCandidates.flatMap((candidate) => candidate.tags))],
      images: [...new Set(selectedCandidates.flatMap((candidate) => candidate.images))],
      items: [],
      mergedSourceIds: [...new Set(selectedCandidates.flatMap((candidate) => [candidate.source_id, ...(candidate.mergedSourceIds || [])]))].filter((id) => id !== first.source_id),
      uncertain: [...new Set([...first.uncertain, ...(!sameAccount ? ['account_id'] : []), ...(!sameCategory ? ['category_id'] : [])])],
      duplicate_id: null,
    };
    const mergedIds = new Set(selectedCandidates.map((candidate) => candidate.id));
    setTask({ ...task, result: [...task.result.filter((candidate) => !mergedIds.has(candidate.id)), merged] });
    setSelected(new Set([merged.id]));
    notify('候选已合并，请核对后提交', 'success');
  };
  const attachToOriginal = async (candidate: Candidate) => {
    if (!book || !candidate.duplicate_id) return;
    const original = records.find((record) => record.id === candidate.duplicate_id && record.book_id === book.id);
    if (!original) return notify('找不到原记录，请先刷新', 'error');
    setSubmitting(true);
    try {
      await api.updateRecord(book.id, original.id, { images: [...new Set([...original.images, ...candidate.images])] });
      dismissSources([candidate.source_id, ...(candidate.mergedSourceIds || [])]);
      await refreshBook();
      removeCandidate(candidate);
      notify('图片已补充到旧记录，没有新增支出', 'success');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '补充图片失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };
  const submit = async () => {
    if (!book || !task || !selectedCandidates.length) return;
    if (validSelected.length !== selectedCandidates.length) return notify('请补齐所选记录的名称和金额，或取消选择', 'error');
    setSubmitting(true);
    setError('');
    try {
      const payload = validSelected.map((candidate) => ({
        ...normalizeRecordInput(withoutCandidateMeta(candidate), candidate).record,
        id: candidate.id || newId(),
      }));
      await api.batchRecords(book.id, payload);
      dismissSources(validSelected.flatMap((candidate) => candidate.mergedSourceIds || []));
      await refreshBook();
      notify(`已记录 ${validSelected.length} 笔`, 'success');
      navigate('records');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '提交失败，可安全重试', 'error');
    } finally {
      setSubmitting(false);
    }
  };
  const retry = async () => {
    if (!book || !task) return;
    setLoading(true);
    try {
      if (task.id.startsWith('local-')) {
        const localFiles = draft?.files || [];
        if (!localFiles.length && !task.images.length) throw new Error('本机图片已不可用，请重新选择图片');
        await startRecognition(localFiles, note, task.images, task.id);
        return;
      }
      const next = await api.retryTask(book.id, task.id);
      updateTask(next);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '重试失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  if (!book) return <main className="page"><TopBar title="图片记账" back /><LoadingBlock /></main>;
  if (!task) return <main className="page"><TopBar title="图片记账" back />{error ? <InlineNotice tone="error">{error}</InlineNotice> : <LoadingBlock label="正在读取识别任务" />}</main>;
  const processing = task.status === 'queued' || task.status === 'processing';
  return (
    <main className="page recognition-page">
      <TopBar title={processing ? '正在识别' : task.status === 'failed' ? '识别未完成' : '确认识别结果'} back action={<Button size="small" variant="ghost" onClick={() => navigate('home')}>稍后</Button>} />
      <section className="recognition-source" aria-label="来源图片">
        <div className="recognition-source-main">
          <ImageGrid images={[...task.images, ...(draft?.previews || [])]} title="识别图片" className="recognition-thumbnails" />
          <div className="recognition-source-side">
            <span className="recognition-source-count">{task.images.length + (draft?.files.length || 0)} 张</span>
            <Button className="recognition-add-image" size="small" variant="ghost" icon={<ImagePlus size={19} />} aria-label="追加图片并重新识别" onClick={() => fileInput.current?.click()}>加图片</Button>
          </div>
        </div>
        <details className="recognition-note">
          <summary>
            <span>补充说明</span>
            <span className="recognition-note-summary-meta">{note.trim() && <span>已填写</span>}<ChevronDown className="recognition-note-chevron" size={19} aria-hidden /></span>
          </summary>
          <div className="recognition-note-body">
            <label className="recognition-note-field">
              <span className="visually-hidden">补充说明</span>
              <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="例如：两张图是同一笔" />
            </label>
            <div className="recognition-source-actions">
              <Button size="small" variant="secondary" icon={<RefreshCw size={18} />} aria-label="按补充说明重新识别" onClick={() => void startRecognition([], note, task.images).catch(() => undefined)}>重新识别</Button>
            </div>
          </div>
        </details>
        <input ref={fileInput} className="visually-hidden" type="file" accept="image/*" multiple onChange={(event) => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) void startRecognition(files, note, task.images).catch(() => undefined); }} />
      </section>
      {processing && <section className="recognition-processing"><span className="recognition-scan" aria-hidden><ScanLine size={26} /></span><div className="recognition-processing-copy" role="status" aria-live="polite"><h2>正在识别图片</h2><p>可稍后回来查看</p></div><Button variant="secondary" icon={<ArrowLeft size={19} />} aria-label="返回首页" onClick={() => navigate('home')}>返回首页</Button></section>}
      {task.status === 'failed' && <InlineNotice tone="error"><AlertCircle size={22} /><span>{preferences.demoMode ? '示例模式不能识别图片。' : task.error || '识别失败，图片已保留。'}</span><div className="notice-actions recognition-failure-actions">{preferences.demoMode ? <><Button size="small" variant="secondary" onClick={() => navigate('ai')}>配置 AI</Button><Button size="small" variant="ghost" onClick={exitDemo}>退出示例</Button></> : <Button size="small" variant="secondary" icon={<RefreshCw size={18} />} loading={loading} onClick={retry}>重试</Button>}<Button size="small" variant="ghost" icon={<Plus size={18} />} onClick={() => setManualOpen(true)}>手动记账</Button></div></InlineNotice>}
      {error && <InlineNotice tone="error">{error}</InlineNotice>}
      {task.status === 'done' && (
        <>
          <div className="candidate-toolbar"><div className="candidate-heading"><h2>候选记录</h2><span>{visibleCandidates.length} 笔</span></div><Button size="small" variant="ghost" icon={<Layers2 size={18} />} disabled={selectedCandidates.length < 2} onClick={mergeSelected}>合并所选</Button></div>
          <div className="candidate-list">
            {visibleCandidates.map((candidate) => {
              const category = book.categories.find((item) => item.id === candidate.category_id);
              const account = accounts.find((item) => item.id === candidate.account_id);
              const original = candidate.duplicate_id ? records.find((record) => record.id === candidate.duplicate_id) : null;
              return (
                <article className={`candidate-card ${selected.has(candidate.id) ? 'selected' : ''}`} key={candidate.id}>
                  <div className="candidate-card-top">
                    <button type="button" className="candidate-check" aria-label={selected.has(candidate.id) ? `取消选择${candidate.title}` : `选择${candidate.title}`} aria-pressed={selected.has(candidate.id)} onClick={() => toggle(candidate.id)}><span className="candidate-checkbox" aria-hidden>{selected.has(candidate.id) && <Check size={17} strokeWidth={3} />}</span></button>
                    <button type="button" className={`candidate-main ${formatMoney(candidate.amount, candidate.currency).length > 10 ? 'has-long-amount' : ''}`} aria-label={`编辑${candidate.title || '未命名记录'}`} onClick={() => openEditor(candidate)}>
                      <span className="candidate-title"><strong>{candidate.title || '未命名记录'}</strong><Pencil size={17} /></span>
                      <strong className={`candidate-amount ${candidate.type === 'income' || candidate.type === 'refund' ? 'income' : ''}`}>{isPositiveAmount(candidate.amount) ? `${candidate.type === 'expense' ? '-' : candidate.type === 'income' || candidate.type === 'refund' ? '+' : ''}${formatMoney(candidate.amount, candidate.currency)}` : '补充金额'}</strong>
                    </button>
                  </div>
                  <ImageGrid images={candidate.images} title={`${candidate.title}图片`} className="candidate-images" />
                  <button type="button" className="candidate-meta" onClick={() => openEditor(candidate)}><span>{formatDate(candidate.date, true)}</span><span>{account?.name || '未指定账户'}</span><span className="candidate-category">{category?.name || '未分类'}</span><ChevronRight size={18} /></button>
                  {candidate.tags.length > 0 && <div className="detail-tags candidate-tags">{candidate.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>}
                  {candidate.uncertain.length > 0 && <div className="uncertain-line"><AlertCircle size={18} /><span>需核对：{candidate.uncertain.includes('amount') ? '金额' : !candidate.account_id ? '账户' : '标记字段'}</span></div>}
                  {candidate.duplicate_id && <div className="duplicate-box"><span className="duplicate-label"><CopyCheck size={18} />疑似重复</span><div className="duplicate-actions">{original && <button type="button" className="text-button" onClick={() => navigate('record', original.id)}>查看原记录</button>}<Button size="small" variant="ghost" disabled={submitting || !original} onClick={() => void attachToOriginal(candidate)}>补图到原记录</Button></div></div>}
                  <div className="candidate-actions"><Button size="small" variant="ghost" icon={<Pencil size={17} />} onClick={() => openEditor(candidate)}>编辑</Button><Button size="small" variant="ghost" icon={<Trash2 size={17} />} onClick={() => removeCandidate(candidate)}>移除</Button></div>
                </article>
              );
            })}
          </div>
          {!visibleCandidates.length && <div className="recognition-empty"><InlineNotice><Check size={21} />没有待提交候选。</InlineNotice></div>}
          <div className="recognition-submit-bar"><Button size="large" icon={<Send size={20} />} disabled={!selectedCandidates.length} loading={submitting} onClick={submit}>提交 {validSelected.length} 笔</Button></div>
        </>
      )}
      <Sheet open={Boolean(editing)} onClose={() => { setEditing(null); setEditForm(null); }} title="编辑候选" wide footer={<Button size="large" onClick={saveEdit}>保存候选</Button>}>
        {editForm && <RecordFields value={editForm} onChange={setEditForm} />}
        {!isPositiveAmount(editForm?.amount || '') && <InlineNotice tone="warning">请填写金额后再提交。</InlineNotice>}
      </Sheet>
      <RecordFormSheet open={manualOpen} onClose={() => setManualOpen(false)} preset={{ note: task.note, images: task.images }} />
    </main>
  );
}
