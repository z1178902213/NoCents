import { FundSwitch } from '../components/FundSwitch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronRight,
  CopyCheck,
  ImagePlus,
  Layers2,
  Pencil,
  Plus,
  RefreshCw,
  Tag,
  Wallet,
} from 'lucide-react';
import { useApp } from '../AppContext';
import { ImageGrid } from '../components/Images';
import { DiscardRecordChanges, RecordFields, RecordFormSheet } from '../components/RecordForm';
import { Button, InlineNotice, LoadingBlock, Sheet, TopBar } from '../components/ui';
import type { Candidate, RecognitionTask, RecordInput } from '../types';
import { formatMoney, isPositiveAmount, newId, sumAmounts } from '../utils/money';
import { flowTitle, normalizeRecordInput } from '../utils/recordForm';
import { reviewCandidates, withReceiptImages } from '../utils/receiptImages';

function withoutCandidateMeta(candidate: Candidate): RecordInput {
  const { uncertain: _uncertain, duplicate_id: _duplicate, mergedSourceIds: _merged, ...input } = candidate;
  return input;
}

function ReceiptPicker({ title, sources, initial, onSave, onClose }: {
  title: string; sources: string[]; initial: string[]; onSave: (images: string[]) => void; onClose: () => void;
}) {
  const [selection, setSelection] = useState(initial);
  return <Sheet open onClose={onClose} title="选择凭证"
    footer={<Button size="large" onClick={() => onSave(selection)}>{selection.length ? `确定（${selection.length} 张）` : '不附凭证'}</Button>}>
    <p className="receipt-picker-title">{title}</p>
    <div className="receipt-picker">
      {sources.map((src, index) => {
        const chosen = selection.includes(src);
        return <div key={src}>
          <ImageGrid compact images={[src]} title={`来源图 ${index + 1}`} />
          <button type="button" aria-pressed={chosen} onClick={() => setSelection(chosen
            ? selection.filter(image => image !== src) : [...selection, src])}>
            图 {index + 1}<span>{chosen && <Check size={16} aria-hidden />}</span>
          </button>
        </div>;
      })}
    </div>
  </Sheet>;
}

export function RecognitionScreen() {
  const { route, book } = useApp();
  return <RecognitionReview key={`${book?.id}/${route.id}`} />;
}

function RecognitionReview() {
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
    updateRecognitionTask,
    finishRecognitionTask,
    notify,
    preferences,
    exitDemo,
  } = useApp();
  const routeTask = tasks.find((item) => item.id === route.id && item.book_id === book?.id);
  const [serverTask, setTask] = useState<RecognitionTask | null>(routeTask || null);
  const cacheKey = `jianzhang:review:v1:${preferences.serverUrl}/${book?.id}/${route.id}`;
  const [savedReview] = useState<{ result?: Candidate[]; selected?: string[]; note?: string | null; perReceipt?: boolean }>(() => {
    try { return JSON.parse(sessionStorage.getItem(cacheKey) || '{}') || {}; }
    catch { return {}; }
  });
  const [result, setResult] = useState<Candidate[] | undefined>(savedReview.perReceipt ? savedReview.result : undefined);
  const task = useMemo(() => serverTask && serverTask.status === 'done'
    ? { ...serverTask, result: result ?? reviewCandidates({ images: serverTask.images, result: savedReview.result ?? serverTask.result }) }
    : serverTask, [result, savedReview, serverTask]);
  const [loading, setLoading] = useState(!routeTask);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(savedReview.selected));
  const [draftNote, setDraftNote] = useState<string | null>(savedReview.note ?? null);
  const note = draftNote ?? task?.note ?? '';
  const [editing, setEditing] = useState<Candidate | null>(null);
  const [editForm, setEditForm] = useState<RecordInput | null>(null);
  const [discardEdit, setDiscardEdit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState<Candidate | 'manual' | null>(null);
  const [manualImages, setManualImages] = useState<string[] | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const initializedTask = useRef('');

  useEffect(() => {
    if (!submitting) return;
    const keepReviewOpen = (event: Event) => event.preventDefault();
    window.addEventListener('jianzhang:back', keepReviewOpen);
    return () => window.removeEventListener('jianzhang:back', keepReviewOpen);
  }, [submitting]);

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
    if (!task || task.status !== 'done' || initializedTask.current === task.id) return;
    initializedTask.current = task.id;
    if (!savedReview.selected) setSelected(new Set(task.result.filter(candidate => isPositiveAmount(candidate.amount)).map(candidate => candidate.id)));
  }, [savedReview, task]);
  useEffect(() => {
    if (!task || (task.status !== 'done' && draftNote === null)) return;
    const review = task.status === 'done'
      ? { result: result ?? (savedReview.result ? task.result : undefined), selected: [...selected], note: draftNote, perReceipt: true }
      : { note: draftNote };
    try { sessionStorage.setItem(cacheKey, JSON.stringify(review)); }
    catch { /* Review remains available while this screen is open. */ }
  }, [cacheKey, draftNote, result, savedReview, selected, task]);

  const updateTask = useCallback((next: RecognitionTask) => {
    if (next.book_id !== book?.id) throw new Error('任务与当前账本不匹配');
    updateRecognitionTask(next);
    setTask(next);
  }, [book?.id, updateRecognitionTask]);

  useEffect(() => {
    if (!book || !route.id || route.id.startsWith('local-') || (task && task.status !== 'queued' && task.status !== 'processing')) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api.getTask(book.id, route.id!);
        if (!active) return;
        updateTask(next);
        setError('');
        if (next.status === 'queued' || next.status === 'processing') timer = setTimeout(poll, 1600);
      } catch (reason) {
        if (active) {
          const message = reason instanceof Error ? reason.message : '任务加载失败';
          setError(message);
          timer = setTimeout(poll, 4000);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, book, route.id, task?.id, task?.status, updateTask]);

  const submittedSources = useMemo(() => new Set(records.map((record) => record.source_id).filter(Boolean)), [records]);
  const ignoredSources = useMemo(() => new Set(dismissedSources), [dismissedSources]);
  // Cached reviews can predate a deletion on another device.
  const liveSources = useMemo(() => new Set(serverTask?.result.map(row => row.source_id)), [serverTask]);
  const visibleCandidates = useMemo(
    () => task?.result.filter((candidate) => liveSources.has(candidate.source_id) && !submittedSources.has(candidate.source_id) && !ignoredSources.has(candidate.source_id)) || [],
    [ignoredSources, liveSources, submittedSources, task],
  );
  const selectedCandidates = visibleCandidates.filter((candidate) => selected.has(candidate.id));
  const validSelected = selectedCandidates.filter((candidate) => isPositiveAmount(candidate.amount) && flowTitle(candidate));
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
  const closeEditor = () => {
    setDiscardEdit(false);
    setEditing(null);
    setEditForm(null);
  };
  const beforeDismissEditor = () => {
    if (editing && editForm && JSON.stringify(editForm) !== JSON.stringify(withoutCandidateMeta(editing))) { setDiscardEdit(true); return false; }
    return true;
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
    setResult(task.result.map(candidate => candidate.id === editing.id ? updated : candidate));
    if (isPositiveAmount(updated.amount)) setSelected((previous) => new Set(previous).add(updated.id));
    closeEditor();
  };
  const removeCandidate = (candidate: Candidate) => {
    if (!task) return;
    dismissSources([candidate.source_id, ...(candidate.mergedSourceIds || [])]);
    setResult(task.result.filter(item => item.id !== candidate.id));
    setSelected((previous) => {
      const next = new Set(previous);
      next.delete(candidate.id);
      return next;
    });
  };
  const mergeCandidates = (candidates: Candidate[]) => {
    if (candidates.length < 2) return notify('请先选择至少两笔候选', 'error');
    if (candidates.some(candidate => !isPositiveAmount(candidate.amount))) return notify('请先补充所选候选的金额，再合并', 'error');
    if (new Set(candidates.map(candidate => `${candidate.type}:${candidate.currency}`)).size !== 1) return notify('不同币种或收支类型不能合并', 'error');
    if (!task) return;
    const [first, ...rest] = candidates;
    if (rest.some(r => (r.fund_flow || null) !== (first.fund_flow || null) || (r.advance_party || '') !== (first.advance_party || '')))
      return notify('不同往来类型或对象不能合并', 'error');
    const sameAccount = rest.every((candidate) => candidate.account_id === first.account_id);
    const sameCategory = rest.every((candidate) => candidate.category_id === first.category_id);
    const merged: Candidate = {
      ...first,
      meal_kcal: null,
      id: newId(),
      amount: sumAmounts(candidates.map((candidate) => candidate.amount)),
      account_id: sameAccount ? first.account_id : null,
      category_id: sameCategory ? first.category_id : null,
      tags: [...new Set(candidates.flatMap((candidate) => candidate.tags))],
      images: [...new Set(candidates.flatMap((candidate) => candidate.images))],
      items: [],
      mergedSourceIds: [...new Set(candidates.flatMap((candidate) => [candidate.source_id, ...(candidate.mergedSourceIds || [])]))].filter((id) => id !== first.source_id),
      uncertain: [...new Set([...first.uncertain, ...(rest.some(item => item.uncertain.includes('images')) ? ['images'] : []), ...(!sameAccount ? ['account_id'] : []), ...(!sameCategory ? ['category_id'] : [])])],
      duplicate_id: null,
    };
    const mergedIds = new Set(candidates.map((candidate) => candidate.id));
    const firstIndex = task.result.findIndex(candidate => mergedIds.has(candidate.id));
    const remaining = task.result.filter(candidate => !mergedIds.has(candidate.id));
    remaining.splice(firstIndex, 0, merged);
    setResult(remaining);
    setSelected(previous => new Set([...previous].filter(id => !mergedIds.has(id))).add(merged.id));
    notify('候选已合并，请核对后提交', 'success');
  };
  const attachToOriginal = async (candidate: Candidate) => {
    if (!book || !candidate.duplicate_id || !candidate.images.length) return;
    if (candidate.uncertain.includes('images')) return setPicking(candidate);
    const original = records.find((record) => record.id === candidate.duplicate_id && record.book_id === book.id);
    if (!original) return notify('找不到原记录，请先刷新', 'error');
    setSubmitting(true);
    try {
      await api.updateRecord(book.id, original.id, { images: [...new Set([...original.images, ...candidate.images])] });
      removeCandidate(candidate);
      await refreshBook();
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
    const missing = validSelected.find(r => r.fund_flow && r.fund_flow !== 'borrow_spend' && !r.account_id);
    if (missing) { openEditor(missing); return notify('请选择收付款账户', 'error'); }
    const unresolved = validSelected.find(candidate => candidate.uncertain.includes('images'));
    if (unresolved && task.images.length) return setPicking(unresolved);
    setSubmitting(true);
    setError('');
    try {
      const payload = validSelected.map((candidate) => ({
        ...normalizeRecordInput(withoutCandidateMeta(candidate), candidate).record,
        id: candidate.id || newId(),
        account_id: candidate.fund_flow === 'borrow_spend' ? null : candidate.account_id,
        merged_source_ids: candidate.mergedSourceIds,
      }));
      await api.batchRecords(book.id, payload);
      dismissSources(validSelected.flatMap(candidate => [candidate.source_id, ...(candidate.mergedSourceIds || [])]));
      await refreshBook();
      window.dispatchEvent(new Event('zz:recorded'));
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

  const restart = (extra: File[] = []) => {
    if (!task || submitting || loading) return;
    const files = task.id.startsWith('local-') ? [...(draft?.files || []), ...extra] : extra;
    void startRecognition(files, note.trim(), task.images, task.id);
  };

  if (!book) return <main className="page"><TopBar title="图片记账" back /><LoadingBlock /></main>;
  if (!task) return <main className="page"><TopBar title="图片记账" back />{error ? <InlineNotice tone="error">{error}</InlineNotice> : <LoadingBlock label="正在读取识别任务" />}</main>;
  const processing = task.status === 'queued' || task.status === 'processing';
  const uploading = processing && task.id.startsWith('local-');
  const failed = task.status === 'failed';
  const done = task.status === 'done';
  const hadResults = Boolean(serverTask?.result.length);
  const photos = [...task.images, ...(draft?.previews || [])];
  const openManual = () => photos.length > 1 ? setPicking('manual') : setManualImages(photos);
  const chooseImages = (images: string[]) => {
    if (picking === 'manual') setManualImages(images);
    else setResult(task.result.map(row => row.id === picking?.id ? withReceiptImages(row, images) : row));
    setPicking(null);
  };
  const title = done ? '确认识别结果' : failed ? (task.id.startsWith('local-') ? '图片上传失败' : '图片识别失败') : '图片记账';
  const hasCandidates = visibleCandidates.length > 0;
  const summary = `${photos.length} 张原图 · ${book.name}`;

  return (
    <main className="page recognition-page ro-recognition-page receipt-review">
      <header className="receipt-header">
        <div><h1>{title}</h1><p>{summary}</p></div>
        <button type="button" className="receipt-later" disabled={submitting} onClick={() => navigate('home')}>稍后处理 <ChevronRight size={16} aria-hidden /></button>
      </header>

      <section className={`receipt-sources ${processing || failed ? 'expanded' : ''}`} aria-label="来源图片">
        {photos.length > 0 && <ImageGrid compact images={photos} title="原始图片" className="recognition-thumbnails" />}
        {!processing && <div className="receipt-source-actions">
          <button type="button" disabled={submitting || loading} onClick={() => fileInput.current?.click()}><ImagePlus size={17} aria-hidden />追加图片</button>
          <button type="button" aria-expanded={noteOpen} disabled={submitting || loading} onClick={() => setNoteOpen(open => !open)}>
            <Pencil size={16} aria-hidden />{note.trim() ? '修改识别说明' : '补充说明'}
          </button>
        </div>}
        <input ref={fileInput} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple
          onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) restart(files); }} />
        {noteOpen && !processing && <div className="receipt-note recognition-note">
          <label><span className="visually-hidden">重新识别时的说明</span>
            <textarea rows={2} value={note} onChange={event => setDraftNote(event.target.value)} placeholder="补充说明" />
          </label>
          <Button size="small" variant="secondary" disabled={!photos.length || submitting || loading} icon={<RefreshCw size={16} />} onClick={() => restart()}>重新识别</Button>
        </div>}
      </section>

      {processing && <section className="receipt-progress-panel" aria-label="识别进度" role="status" aria-live="polite">
        <ol className="receipt-steps">
          {['上传原图', task.status === 'queued' && !uploading ? '等待识别' : '识别账目', '核对入账'].map((label, index) =>
            <li key={label} className={index < (uploading ? 0 : 1) ? 'complete' : ''} aria-current={index === (uploading ? 0 : 1) ? 'step' : undefined}>
              <span aria-hidden>{index === 0 && !uploading && <Check size={12} strokeWidth={3} />}</span>{label}
            </li>)}
        </ol>
      </section>}
      {failed && <section className="receipt-status receipt-failure" role="alert">
        <span className="receipt-status-icon"><AlertCircle size={23} aria-hidden /></span>
        {!preferences.demoMode && task.error && <p>{task.error}</p>}
        <div className="receipt-recovery">
          {preferences.demoMode
            ? <Button size="small" variant="secondary" onClick={exitDemo}>返回我的账本</Button>
            : <Button size="small" icon={<RefreshCw size={17} />} loading={loading} onClick={retry}>重试</Button>}
          <Button size="small" variant="secondary" icon={<Plus size={17} />} onClick={openManual}>手动记账</Button>
        </div>
      </section>}
      {error && <InlineNotice tone="error"><AlertCircle size={19} /><span>{error}</span></InlineNotice>}

      {done && hasCandidates && <>
        <div className="receipt-list-heading"><h2>{visibleCandidates.length} 笔待核对</h2>
          {visibleCandidates.length > 1 && <button type="button" disabled={submitting || selectedCandidates.length < 2} onClick={() => mergeCandidates(selectedCandidates)}><Layers2 size={15} aria-hidden />合并所选</button>}
        </div>
        <div className="candidate-list">
          {visibleCandidates.map((candidate, index) => {
            const category = book.categories.find(item => item.id === candidate.category_id);
            const account = accounts.find(item => item.id === candidate.account_id);
            const original = candidate.duplicate_id ? records.find(item => item.id === candidate.duplicate_id) : null;
            const chosen = selected.has(candidate.id);
            const label = candidate.title || '未命名记录';
            const income = candidate.type === 'income' || candidate.type === 'refund';
            const money = isPositiveAmount(candidate.amount)
              ? `${candidate.type === 'expense' ? '-' : income ? '+' : ''}${formatMoney(candidate.amount, candidate.currency)}`
              : '补充金额';
            return (
              <article className={`candidate-card ${chosen ? 'selected' : ''}`} key={candidate.id}>
                <div className="candidate-card-top">
                  <button type="button" className="candidate-check" disabled={submitting} aria-label={`${chosen ? '取消选择' : '选择'}${label}`} aria-pressed={chosen}
                    onClick={() => toggle(candidate.id)}><span className="candidate-checkbox" aria-hidden>{chosen && <Check size={16} strokeWidth={3} />}</span></button>
                  <button type="button" className={`candidate-main ${money.length > 12 ? 'has-long-amount' : ''}`} aria-label={`编辑${label}`} disabled={submitting} onClick={() => openEditor(candidate)}>
                    <span className="candidate-title"><strong>{label}{candidate.type === 'expense' && candidate.fund_flow !== 'advance' && !!candidate.meal_kcal && ` · 约 ${candidate.meal_kcal} 千卡`}</strong><Pencil size={14} aria-hidden /></span>
                    <strong className={`candidate-amount ${income ? 'income' : ''}`}>{money}</strong>
                  </button>
                </div>
                <div className={candidate.images.length === 1 ? 'receipt-evidence single' : 'receipt-evidence'}>
                  <ImageGrid compact images={candidate.images} title="凭证" className="candidate-images"
                  onRemove={submitting ? undefined : imageIndex => setResult(task.result.map(item => item.id === candidate.id
                    ? withReceiptImages(item, item.images.filter((_, current) => current !== imageIndex)) : item))} />
                  <div className="receipt-metadata">
                  <span><CalendarDays size={15} aria-hidden />{candidate.date.slice(0, 10)}</span>
                  <span><Wallet size={15} aria-hidden />{candidate.fund_flow === 'borrow_spend' ? '借款' : account?.name || '未选账户'}</span>
                  <span><Tag size={15} aria-hidden />{category?.name || '未分类'}</span>
                  </div>
                </div>
                <FundSwitch compact disabled={submitting} value={candidate} change={next =>
                  setResult(task.result.map(item => item.id === candidate.id ? { ...candidate, ...next, source_id: candidate.source_id, id: candidate.id } : item))} />
                {candidate.uncertain.some(field => field !== 'images' && (field !== 'amount' || isPositiveAmount(candidate.amount))) && <button type="button" className="receipt-uncertain" disabled={submitting} onClick={() => openEditor(candidate)}>
                  <AlertCircle size={17} aria-hidden />{!candidate.account_id ? '核对付款账户' : candidate.uncertain.includes('amount') && isPositiveAmount(candidate.amount) ? '核对金额' : '核对识别字段'}<ChevronRight size={16} aria-hidden />
                </button>}
                {candidate.duplicate_id && <div className="duplicate-box receipt-duplicate">
                  <strong><CopyCheck size={17} aria-hidden />可能与旧账重复</strong>
                  {original && <button type="button" className="receipt-original" disabled={submitting} onClick={() => navigate('record', original.id)}>
                    <span>{original.title} · {formatMoney(original.amount, original.currency)}<small>{original.date.slice(0, 10)} · {accounts.find(item => item.id === original.account_id)?.name || '未选账户'} · {original.images.length} 张图</small></span>
                    <ArrowUpRight size={17} aria-hidden />
                  </button>}
                  <div className="duplicate-actions">
                  <Button size="small" variant="secondary" disabled={submitting || !original || !candidate.images.length} onClick={() => void attachToOriginal(candidate)}>仅给旧账补图</Button>
                    <Button size="small" variant="ghost" disabled={submitting} onClick={() => setResult(task.result.map(item => item.id === candidate.id ? { ...item, duplicate_id: null } : item))}>保留两笔消费</Button>
                  </div>
                </div>}
                <div className="receipt-card-foot">
                  <div className="receipt-tags">{candidate.tags.map(tag => <span key={tag}>#{tag}</span>)}</div>
                  <div className="receipt-card-actions">
                    {task.images.length > 0 && (task.images.length > 1 || !candidate.images.length || candidate.uncertain.includes('images')) &&
                      <button type="button" className="receipt-change-images" disabled={submitting} onClick={() => setPicking(candidate)}>
                        <ImagePlus size={16} aria-hidden />{candidate.uncertain.includes('images') ? '核对凭证' : candidate.images.length ? '调整凭证' : '选凭证'}
                      </button>}
                    {index > 0 && <button type="button" disabled={submitting} onClick={() => mergeCandidates([visibleCandidates[index - 1], candidate])}>合并到上笔</button>}
                    <button type="button" disabled={submitting} onClick={() => removeCandidate(candidate)}>移除</button></div>
                </div>
              </article>
            );
          })}
        </div>
        <div className="recognition-submit-bar">
          <Button size="large" disabled={!selectedCandidates.length} loading={submitting} onClick={submit}>提交 {selectedCandidates.length} 笔入账</Button>
        </div>
      </>}
      {done && !hasCandidates && <section className="receipt-status"><span className="receipt-status-icon"><Check size={23} /></span>
        <div><h2>{hadResults ? '账目已处理' : '未识别到账目'}</h2></div>
        <div className="receipt-recovery"><Button variant="secondary" onClick={() => hadResults ? navigate('records') : openManual()}>{hadResults ? '查看流水' : '手动记账'}</Button></div>
      </section>}
      <Sheet open={Boolean(editing)} onClose={closeEditor} beforeDismiss={beforeDismissEditor} title="编辑候选" wide footer={<Button size="large" onClick={saveEdit}>保存候选</Button>}>
        {editForm && <RecordFields value={editForm} onChange={setEditForm} />}
        {!isPositiveAmount(editForm?.amount || '') && <InlineNotice tone="warning">请填写金额后再提交。</InlineNotice>}
      </Sheet>
      <DiscardRecordChanges open={discardEdit} onContinue={() => setDiscardEdit(false)} onDiscard={closeEditor} />
      {picking && <ReceiptPicker title={picking === 'manual' ? '手动记账' : picking.title} sources={picking === 'manual' ? photos : task.images}
        initial={picking === 'manual' ? [] : picking.images} onSave={chooseImages} onClose={() => setPicking(null)} />}
      <RecordFormSheet open={manualImages !== null} onClose={() => setManualImages(null)}
        preset={{ note: task.note, images: task.images.filter(src => manualImages?.includes(src)) }}
        initialFiles={draft?.files.filter((_, i) => manualImages?.includes(draft.previews[i]))}
        onSaved={(_, keptAll) => {
          if (keptAll && manualImages?.length === photos.length) finishRecognitionTask(task);
          else notify('已入账，其余图片仍保留在原任务中', 'success');
          navigate('records');
        }} />
    </main>
  );
}
