import { HelpBubble } from '../components/HelpBubble';
import { FundSwitch } from '../components/FundSwitch';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronRight,
  CopyCheck,
  House,
  ImagePlus,
  Layers2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Tag,
  Wallet,
} from 'lucide-react';
import { useApp } from '../AppContext';
import { createReceiptPicker } from '../api/native';
import { DatePicker } from '../components/DatePicker';
import { CancelRecognitionSheet } from '../components/CancelRecognitionSheet';
import { AccountIcon } from '../components/AccountIcon';
import { ReceiptAccountSheet, type ReceiptAccountSelection } from '../components/ReceiptAccountSheet';
import { ImageGrid } from '../components/Images';
import { DiscardRecordChanges, RecordFields, RecordFormSheet } from '../components/RecordForm';
import { Button, InlineNotice, LoadingBlock, Sheet, TopBar } from '../components/ui';
import type { Candidate, RecognitionTask, RecordInput } from '../types';
import { formatMoney, isPositiveAmount, newId, sumAmounts } from '../utils/money';
import { flowTitle, normalizeRecordInput } from '../utils/recordForm';
import { ReceiptItemsLink } from '../components/ReceiptItems';
import { categoryReviewField, mergeReceiptCategories, receiptCategoryText } from '../utils/recordCategories';
import { TransactionTimeField } from '../components/TimePicker';
import { manualReceiptDate, mergeReceiptTime, withConfirmedTime, keepReviewedTask, mergeReceiptDate, receiptInput, reviewCandidates, withConfirmedDate, withReceiptDate, withReceiptImages } from '../utils/receiptImages';
import { fusionNotice, mergeFusionReview, missingReceiptFields, modelFeedback, needsFusionReview, pendingFusionReviews,
  recognitionFeedback, recognitionProgress, reviewKey } from '../utils/recognitionStatus';
import { applyReceiptAccount, defaultReceiptLimit, missingRequiredAccount, receiptAccountPlan, receiptPosting, receiptSides, sharedSuggestion, withMatchedReceiptAccounts, type AccountSide } from '../utils/receiptAccounts';
import { resolveAccountIcon } from '../utils/accountIcons';

function RecognitionProgress({ task, count, reconnecting }: {
  task: RecognitionTask; count: number; reconnecting: boolean;
}) {
  // A retry reuses the original task's creation date. Time the wait for this attempt.
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.max(0, Math.floor((Date.now() - start) / 1000))), 1000);
    return () => clearInterval(timer);
  }, []);
  const progress = recognitionProgress(task, count, seconds, reconnecting);
  return <section className="receipt-progress-panel" aria-label="识别进度">
    <div role="status" aria-live="polite">
      <strong><span className="help-label">{progress.title}
        {!reconnecting && <HelpBubble label="识别进度说明">{progress.hint}</HelpBubble>}
      </span></strong>
      {reconnecting && <p>{progress.hint}</p>}
    </div>
    <span role="timer" aria-label="本次等待时间">{progress.time}</span>
  </section>;
}

function ModelResults({ task }: { task: RecognitionTask }) {
  const feedback = modelFeedback(task);
  if (!feedback) return null;
  return <details className="receipt-models" open={task.status !== 'done' || feedback.failed > 0}>
    <summary>
      {feedback.failed ? <AlertCircle size={16} aria-hidden /> : <Sparkles size={16} aria-hidden />}
      <span role="status">{feedback.summary}</span>
      <ChevronRight size={16} aria-hidden />
    </summary>
    <ul>
      {feedback.rows.map(row => <li key={row.model}>
        <span>{row.model}</span><span data-status={row.status}>{row.detail}</span>
      </li>)}
    </ul>
  </details>;
}

const timeHints: Record<NonNullable<Candidate['time_source']>, string> = {
  explicit: '交易时间', exif: '拍摄时间', media: '相册时间', capture: '拍摄时间',
  filename: '文件名', status_bar: '状态栏', manual: '手动选择', unknown: '',
};

const dateHints: Record<NonNullable<Candidate['date_source']>, string> = {
  explicit: '票面日期', relative: '按图推算', exif: '照片日期', media: '相册日期', capture: '拍摄日期',
  filename: '文件名', modified: '修改日期', local: '本地日期', unknown: '', manual: '手动选择',
};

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
    startStatement,
    updateRecognitionTask,
    finishRecognitionTasks,
    notify,
    preferences,
    exitDemo,
  } = useApp();
  const routeTask = tasks.find((item) => item.id === route.id && item.book_id === book?.id);
  const [serverTask, setTask] = useState<RecognitionTask | null>(routeTask || null);
  const cacheKey = reviewKey(preferences.serverUrl, book?.id ?? '', route.id ?? '');
  const [savedReview] = useState<{ result?: Candidate[]; selected?: string[]; checked?: string[]; note?: string | null; perReceipt?: boolean }>(() => {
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
  const [checked, setChecked] = useState(() => new Set(savedReview.checked));
  const firstPending = useRef<HTMLDivElement>(null);
  const [draftNote, setDraftNote] = useState<string | null>(savedReview.note ?? null);
  const note = draftNote ?? task?.note ?? '';
  const [editing, setEditing] = useState<Candidate | null>(null);
  const dateSelected = useRef(false);
  const timeSelected = useRef(false);
  const [editForm, setEditForm] = useState<RecordInput | null>(null);
  const [discardEdit, setDiscardEdit] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [accountSelection, setAccountSelection] = useState<ReceiptAccountSelection | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState<Candidate | 'manual' | null>(null);
  const [manualImages, setManualImages] = useState<string[] | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [picker] = useState(createReceiptPicker);
  const [readingFiles, setReadingFiles] = useState(false);
  useLayoutEffect(() => picker.cancel, [picker, route.id, book?.id, preferences.serverUrl, preferences.accessKey, preferences.demoMode]);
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
      ? { result: result ?? (savedReview.result ? task.result : undefined), selected: [...selected], checked: [...checked], note: draftNote, perReceipt: true }
      : { note: draftNote };
    try { sessionStorage.setItem(cacheKey, JSON.stringify(review)); }
    catch { /* Review remains available while this screen is open. */ }
  }, [cacheKey, checked, draftNote, result, savedReview, selected, task]);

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
    () => task?.result.filter((candidate) => liveSources.has(candidate.source_id) && !submittedSources.has(candidate.source_id) && !ignoredSources.has(candidate.source_id))
      .map(row => withMatchedReceiptAccounts(withReceiptDate(row, task), accounts)) || [],
    [accounts, ignoredSources, liveSources, submittedSources, task],
  );
  const selectedCandidates = visibleCandidates.filter((candidate) => selected.has(candidate.id));
  const pending = pendingFusionReviews(selectedCandidates, task?.model_runs, checked);
  const newAccounts = new Set(selectedCandidates.flatMap(row => receiptSides.flatMap(side => {
    const plan = receiptAccountPlan(row, side, accounts);
    return plan.action === 'create' ? [JSON.stringify([row.currency, plan.hint.type, plan.hint.name])] : [];
  })));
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
    dateSelected.current = false;
    timeSelected.current = false;
    setEditing(candidate);
    setEditForm(receiptInput(candidate));
  };
  const closeEditor = () => {
    setDiscardEdit(false);
    setEditing(null);
    setEditForm(null);
  };
  const beforeDismissEditor = () => {
    if (editing && editForm && JSON.stringify(editForm) !== JSON.stringify(receiptInput(editing))) { setDiscardEdit(true); return false; }
    return true;
  };
  const saveEdit = () => {
    if (!task || !editing || !editForm) return;
    const normalized = normalizeRecordInput(editForm).record;
    const uncertain = editing.uncertain.filter((field) => {
      if (field === 'amount') return !isPositiveAmount(editForm.amount);
      if (field === 'account_id' || field === 'account') return !editForm.account_id;
      if (field === 'to_account_id') return editForm.type === 'transfer' && !editForm.to_account_id;
      if (categoryReviewField(field)) return !normalized.category_id && !editing.category_id && field !== 'additional_category_ids';
      return true;
    });
    const updated: Candidate = { ...editing, ...normalized, id: editing.id, source_id: editing.source_id, uncertain };
    if (updated.type !== editing.type || updated.currency !== editing.currency) {
      updated.account_suggestion = updated.to_account_suggestion = undefined;
    }
    updated.skippedAccountSides = receiptSides.filter(side => !updated[side] &&
      (editing[side] || editing.skippedAccountSides?.includes(side)));
    let saved = dateSelected.current ? withConfirmedDate({ ...updated, date: editing.date }, updated.date) : updated;
    if (timeSelected.current) saved = withConfirmedTime({ ...saved, transaction_time: editing.transaction_time }, updated.transaction_time ?? null);
    setResult(task.result.map(candidate => candidate.id === editing.id ? saved : candidate));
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
    const sameTarget = rest.every(candidate => candidate.to_account_id === first.to_account_id);
    const { needsReview: reviewCategories, ...mergedCategories } = mergeReceiptCategories(candidates);
    const mergedDate = mergeReceiptDate(candidates);
    const merged: Candidate = {
      ...first,
      ...mergeFusionReview(candidates),
      fusion_amounts: undefined, fusion_dates: undefined,
      date: mergedDate.date,
      date_source: mergedDate.date_source,
      ...mergeReceiptTime(candidates),
      id: newId(),
      skippedAccountSides: receiptSides.filter(side => candidates.some(item => item.skippedAccountSides?.includes(side))),
      amount: sumAmounts(candidates.map((candidate) => candidate.amount)),
      account_id: sameAccount ? first.account_id : null,
      account_suggestion: sameAccount ? sharedSuggestion(candidates, 'account_suggestion') : undefined,
      to_account_id: sameTarget ? first.to_account_id : null,
      to_account_suggestion: sameTarget ? sharedSuggestion(candidates, 'to_account_suggestion') : undefined,
      to_amount: null,
      ...mergedCategories,
      tags: [...new Set(candidates.flatMap((candidate) => candidate.tags))],
      images: [...new Set(candidates.flatMap((candidate) => candidate.images))],
      items: [],
      mergedSourceIds: [...new Set(candidates.flatMap((candidate) => [candidate.source_id, ...(candidate.mergedSourceIds || [])]))].filter((id) => id !== first.source_id),
      uncertain: [...new Set([...first.uncertain.filter(field => !categoryReviewField(field)), ...(mergedDate.needsReview ? ['date'] : []),
        ...(rest.some(item => item.uncertain.includes('images')) ? ['images'] : []),
        ...(!sameAccount ? ['account_id'] : []), ...(!sameTarget ? ['to_account_id'] : []),
        ...(reviewCategories ? ['category_id'] : [])])],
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
    if (missingReceiptFields(candidate, task?.images.length ?? 0).includes('images')) return setPicking(candidate);
    const original = records.find((record) => record.id === candidate.duplicate_id && record.book_id === book.id);
    if (!original) return notify('找不到原记录，请先刷新', 'error');
    setSubmitting(true);
    try {
      await api.updateRecord(book.id, original.id, { images: [...new Set([...original.images, ...candidate.images])] });
      removeCandidate(candidate);
      await refreshBook();
      notify('图片已补充到旧记录，没有新增支出', 'success');
      if (visibleCandidates.length === 1) navigate('home');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '补充图片失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };
  const submit = async () => {
    if (!book || !task || submitting || !selectedCandidates.length) return;
    if (pending.length) {
      firstPending.current?.focus({ preventScroll: true });
      firstPending.current?.scrollIntoView({ block: 'center' });
      return;
    }
    if (validSelected.length !== selectedCandidates.length) return notify('请补齐所选记录的名称和金额，或取消选择', 'error');
    for (const candidate of validSelected) {
      for (const side of receiptSides) {
        if (missingRequiredAccount(candidate, side, accounts)) {
          setAccountSelection({ candidate, side });
          return notify('请选择收付款账户', 'error');
        }
      }
    }
    const unresolved = validSelected.find(candidate => missingReceiptFields(candidate, task.images.length).includes('images'));
    if (unresolved && task.images.length) return setPicking(unresolved);
    const undated = validSelected.find(candidate => !candidate.date);
    if (undated) { openEditor(undated); return notify('请选择交易日期', 'error'); }
    setSubmitting(true);
    setError('');
    try {
      const payload = validSelected.map(candidate => receiptPosting(candidate, accounts));
      await api.batchRecords(book.id, payload);
      dismissSources(validSelected.flatMap(candidate => [candidate.source_id, ...(candidate.mergedSourceIds || [])]));
      await refreshBook();
      notify(`已记录 ${validSelected.length} 笔${newAccounts.size ? '，已关联账户' : ''}`, 'success');
      navigate('home');
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '提交失败，可安全重试';
      setError(message);
      notify(message, 'error');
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

  const returnHome = <button type="button" className="receipt-home" disabled={submitting}
    onClick={() => navigate('home')}><House size={17} aria-hidden />返回概览</button>;
  if (!book) return <main className="page"><TopBar title="图片记账" action={returnHome} /><LoadingBlock /></main>;
  if (!task) return <main className="page"><TopBar title="图片记账" action={returnHome} />{error ? <InlineNotice tone="error">{error}</InlineNotice> : <LoadingBlock label="正在读取识别任务" />}</main>;
  const processing = task.status === 'queued' || task.status === 'processing';
  const failed = task.status === 'failed';
  const done = task.status === 'done';
  const hadResults = Boolean(serverTask?.result.length);
  const keepReview = done && keepReviewedTask(serverTask?.result || [], visibleCandidates, !!(result || savedReview.result));
  const restart = (extra: File[] = []) => {
    if (submitting || loading) return;
    if (keepReview) {
      if (extra.length) void startRecognition(extra, draftNote?.trim() || '');
      return;
    }
    const files = task.id.startsWith('local-') ? [...(draft?.files || []), ...extra] : extra;
    void startRecognition(files, note.trim(), task.images, task.id);
  };
  const addPhotos = async () => {
    if (readingFiles) return;
    setReadingFiles(true);
    try {
      await picker.pick(restart, () => fileInput.current?.click(), message => notify(message, 'error'));
    } finally {
      setReadingFiles(false);
    }
  };
  const photos = [...task.images, ...(draft?.previews || [])];
  const openManual = () => photos.length > 1 ? setPicking('manual') : setManualImages(photos);
  const chooseImages = (images: string[]) => {
    if (picking === 'manual') setManualImages(images);
    else setResult(task.result.map(row => row.id === picking?.id ? withReceiptImages(row, images, task) : row));
    setPicking(null);
  };
  const title = done ? '确认识别结果' : failed ? (task.id.startsWith('local-') ? '图片上传失败' : '图片识别失败') : '图片记账';
  const hasCandidates = visibleCandidates.length > 0;
  const feedback = recognitionFeedback(visibleCandidates.map(row => ({
    duplicate_id: row.duplicate_id, uncertain: missingReceiptFields(row, task.images.length),
  })));
  const summary = `${photos.length} 张原图 · ${book.name}`;

  return (
    <main className="page recognition-page ro-recognition-page receipt-review" inert={readingFiles} aria-busy={readingFiles || submitting}>
      <header className="receipt-header">
        <div><h1>{title}</h1><p>{summary}</p></div>
        {returnHome}
      </header>

      <section className={`receipt-sources ${processing || failed ? 'expanded' : ''}`} aria-label="来源图片">
        {photos.length > 0 && <ImageGrid compact images={photos} title="原始图片" className="recognition-thumbnails" />}
        {!processing && <div className="receipt-source-actions">
          <button type="button" disabled={submitting || loading || readingFiles} onClick={() => void addPhotos()}>
            <ImagePlus size={17} aria-hidden />{readingFiles ? '正在读取图片' : keepReview ? '单独识别新图' : '追加图片'}</button>
          <button type="button" aria-expanded={noteOpen} disabled={submitting || loading} onClick={() => setNoteOpen(open => !open)}>
            <Pencil size={16} aria-hidden />{keepReview ? '新图说明' : note.trim() ? '修改识别说明' : '补充说明'}
          </button>
          {(failed || hasCandidates || !hadResults) && <button type="button" className="receipt-cancel"
            disabled={submitting || loading} onClick={() => setCancelling(true)}>取消任务</button>}
        </div>}
        {!preferences.demoMode && !processing && photos.length > 0 && (hasCandidates || !hadResults) &&
          <button type="button" className="text-button receipt-to-batch" disabled={submitting || loading || readingFiles}
            onClick={() => startStatement(draft?.files || [], task, note)}>
            <Layers2 size={16} aria-hidden />改用批量补账
          </button>}
        <input ref={fileInput} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple
          onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; picker.input(files); }} />
        {noteOpen && !processing && <div className="receipt-note recognition-note">
          <label><span className="visually-hidden">{keepReview ? '新图说明' : '重新识别时的说明'}</span>
            <textarea rows={2} value={keepReview ? draftNote ?? '' : note} onChange={event => setDraftNote(event.target.value)} placeholder="补充说明" />
          </label>
          {keepReview ? <HelpBubble label="新图说明">新图单独识别，已核对的内容保留在原任务中。</HelpBubble> :
            <Button size="small" variant="secondary" disabled={!photos.length || submitting || loading} icon={<RefreshCw size={16} />} onClick={() => restart()}>重新识别</Button>}
        </div>}
      </section>

      {processing && <RecognitionProgress task={task} count={photos.length} reconnecting={!!error} />}
      {(!processing || !error) && <ModelResults task={task} />}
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
      {error && !processing && <InlineNotice tone="error"><AlertCircle size={19} /><span>{error}</span></InlineNotice>}

      {done && hasCandidates && <>
        {feedback && <div className="receipt-feedback" role="status"><Sparkles size={16} aria-hidden />{feedback}</div>}
        <div className="receipt-list-heading"><h2>{visibleCandidates.length} 笔待入账</h2>
          {visibleCandidates.length > 1 && <button type="button" disabled={submitting || selectedCandidates.length < 2} onClick={() => mergeCandidates(selectedCandidates)}><Layers2 size={15} aria-hidden />合并所选</button>}
        </div>
        <div className="candidate-list">
          {visibleCandidates.map((candidate, index) => {
            const account = accounts.find(item => item.id === candidate.account_id);
            const destination = accounts.find(item => item.id === candidate.to_account_id);
            const missing: AccountSide[] = [];
            if (!account && candidate.fund_flow !== 'borrow_spend') missing.push('account_id');
            if (candidate.type === 'transfer' && !destination) missing.push('to_account_id');
            const original = candidate.duplicate_id ? records.find(item => item.id === candidate.duplicate_id) : null;
            const chosen = selected.has(candidate.id);
            const label = candidate.title || '未命名记录';
            const notice = needsFusionReview(candidate, task.model_runs) && fusionNotice(candidate, task.model_runs);
            const approved = checked.has(candidate.id);
            const reviewImages = missingReceiptFields(candidate, task.images.length).includes('images');
            const dateHint = candidate.date_source && dateHints[candidate.date_source];
            const income = candidate.type === 'income' || candidate.type === 'refund';
            const hasAmount = isPositiveAmount(candidate.amount);
            const money = hasAmount
              ? `${candidate.type === 'expense' ? '-' : income ? '+' : ''}${formatMoney(candidate.amount, candidate.currency)}`
              : '补充金额';
            return (
              <article className={`candidate-card ${chosen ? 'selected' : ''}`} key={candidate.id}>
                <div className="candidate-card-top">
                  <button type="button" className="candidate-check" disabled={submitting} aria-label={`${chosen ? '取消选择' : '选择'}${label}`} aria-pressed={chosen}
                    onClick={() => toggle(candidate.id)}><span className="candidate-checkbox" aria-hidden>{chosen && <Check size={16} strokeWidth={3} />}</span></button>
                  <button type="button" className={`candidate-main ${money.length > 12 ? 'has-long-amount' : ''}`} aria-label={`编辑${label}`} disabled={submitting} onClick={() => openEditor(candidate)}>
                    <span className="candidate-title"><strong>{label}</strong><Pencil size={14} aria-hidden /></span>
                    <strong data-flow={hasAmount ? candidate.type : undefined} className={`candidate-amount ${income ? 'income' : ''}`}>{money}</strong>
                  </button>
                </div>
                <div className={candidate.images.length === 1 ? 'receipt-evidence single' : 'receipt-evidence'}>
                  <ImageGrid compact images={candidate.images} title="凭证" className="candidate-images"
                  onRemove={submitting ? undefined : imageIndex => setResult(task.result.map(item => item.id === candidate.id
                    ? withReceiptImages(item, item.images.filter((_, current) => current !== imageIndex), task) : item))} />
                  <div className="receipt-metadata">
                  <DatePicker label="交易日期" value={candidate.date.slice(0, 10)} disabled={submitting}
                    onChange={date => setResult(task.result.map(item => item.id === candidate.id ? withConfirmedDate(item, date) : item))}>
                    <span className="receipt-date"><CalendarDays size={15} aria-hidden />{candidate.date.slice(0, 10) || '选择日期'}</span>
                    {dateHint && candidate.date && <small>{dateHint}</small>}
                  </DatePicker>
                  <TransactionTimeField compact value={candidate.transaction_time} disabled={submitting}
                    hint={candidate.time_source && timeHints[candidate.time_source]}
                    onChange={time => setResult(task.result.map(item => item.id === candidate.id ? withConfirmedTime(item, time) : item))} />
                  {(account || destination || candidate.fund_flow === 'borrow_spend') && <span>
                    <Wallet size={15} aria-hidden />{candidate.fund_flow === 'borrow_spend' ? '借款' : candidate.type === 'transfer'
                      ? `${account?.name || '待选'} → ${destination?.name || '待选'}` : account?.name}
                  </span>}
                  <span><Tag size={15} aria-hidden />{receiptCategoryText(candidate, book.categories)}</span>
                  </div>
                </div>
                <ReceiptItemsLink value={candidate} disabled={submitting} onEdit={() => openEditor(candidate)} />
                {missing.map(side => {
                  const to = side === 'to_account_id';
                  const hint = to ? candidate.to_account_suggestion : candidate.account_suggestion;
                  const role = to ? '转入账户' : candidate.type === 'transfer' ? '转出账户' : income ? '到账账户' : '付款账户';
                  const plan = receiptAccountPlan(candidate, side, accounts);
                  const optional = candidate.type !== 'transfer' && !candidate.fund_flow;
                  const skip = plan.action === 'skip';
                  const action = plan.action === 'create' ? '入账时自动创建' : plan.action === 'reuse' ? '入账时自动关联'
                    : skip ? '本笔不关联' : optional ? '未匹配到唯一账户，本笔不关联' : '请选择账户';
                  const limit = plan.action === 'create' && defaultReceiptLimit(hint, candidate.currency);
                  return <div className="receipt-account-plan" key={side}>
                  <button type="button" className="receipt-account-choice"
                    disabled={submitting} onClick={() => setAccountSelection({ candidate, side })}>
                    {hint ? <AccountIcon id={resolveAccountIcon(hint)} size={30} /> : <Wallet size={16} aria-hidden />}
                    <span>{hint && <small>{role} · {action}</small>}{hint?.name || role}
                      {!optional && limit && <small>默认额度 1 万元</small>}</span>
                    <strong>{hint ? plan.action === 'review' ? '选择账户' : '调整' : '选择或新建'}</strong><ChevronRight size={16} aria-hidden />
                  </button>
                  {hint && optional && plan.action !== 'review' && <div className="receipt-account-options">
                    <small>{limit ? '默认额度 1 万元' : plan.action === 'create' ? '期初余额为 0' : ''}</small>
                    <button type="button" className="receipt-account-skip" disabled={submitting}
                    onClick={() => setResult(task.result.map(item => item.id !== candidate.id ? item : { ...item,
                      skippedAccountSides: skip ? item.skippedAccountSides?.filter(key => key !== side) : [...(item.skippedAccountSides || []), side],
                    }))}>{skip ? '恢复关联' : '本笔不关联'}</button></div>}
                  </div>;
                })}
                <FundSwitch compact disabled={submitting} value={candidate} change={next =>
                  setResult(task.result.map(item => item.id === candidate.id ? { ...candidate, ...next, source_id: candidate.source_id, id: candidate.id } : item))} />
                {notice && <div className="receipt-fusion-check" data-checked={approved}
                  ref={pending[0]?.id === candidate.id ? firstPending : undefined} tabIndex={-1}>
                  {approved ? <Check size={16} aria-hidden /> : <AlertCircle size={16} aria-hidden />}
                  <span>{approved ? '已核对识别结果' : notice}</span>
                  <div>
                    {!approved && <button type="button" disabled={submitting} onClick={() => openEditor(candidate)}>修改</button>}
                    <button type="button" disabled={submitting} onClick={() => setChecked(previous => {
                      const next = new Set(previous);
                      if (approved) next.delete(candidate.id);
                      else next.add(candidate.id);
                      return next;
                    })}>{approved ? '重新核对' : '确认无误'}</button>
                  </div>
                </div>}
                {candidate.duplicate_id && <div className="duplicate-box receipt-duplicate">
                  <strong><CopyCheck size={17} aria-hidden />可能与旧账重复</strong>
                  {original && <button type="button" className="receipt-original" disabled={submitting} onClick={() => navigate('record', original.id)}>
                    <span>{original.title} · {formatMoney(original.amount, original.currency)}<small>{original.date.slice(0, 10)} · {accounts.find(item => item.id === original.account_id)?.name || '未选账户'} · {original.images.length} 张图</small></span>
                    <ArrowUpRight size={17} aria-hidden />
                  </button>}
                  <div className="duplicate-actions">
                  <Button size="small" variant="secondary" disabled={submitting || !original || !candidate.images.length || (!!notice && !approved)} onClick={() => void attachToOriginal(candidate)}>仅给旧账补图</Button>
                    <Button size="small" variant="ghost" disabled={submitting} onClick={() => setResult(task.result.map(item => item.id === candidate.id ? { ...item, duplicate_id: null } : item))}>保留两笔消费</Button>
                  </div>
                </div>}
                <div className="receipt-card-foot">
                  <div className="receipt-tags">{candidate.tags.map(tag => <span key={tag}>#{tag}</span>)}</div>
                  <div className="receipt-card-actions">
                    {task.images.length > 0 && (task.images.length > 1 || !candidate.images.length || reviewImages) &&
                      <button type="button" className="receipt-change-images" disabled={submitting} onClick={() => setPicking(candidate)}>
                        <ImagePlus size={16} aria-hidden />{reviewImages ? '核对凭证' : candidate.images.length ? '调整凭证' : '选凭证'}
                      </button>}
                    {index > 0 && <button type="button" disabled={submitting} onClick={() => mergeCandidates([visibleCandidates[index - 1], candidate])}>合并到上笔</button>}
                    <button type="button" disabled={submitting} onClick={() => removeCandidate(candidate)}>移除</button></div>
                </div>
              </article>
            );
          })}
        </div>
        <div className="recognition-submit-bar">
          <Button size="large" disabled={!selectedCandidates.length} loading={submitting} onClick={submit}>
            {pending.length ? `先核对 ${pending.length} 笔识别结果` :
              newAccounts.size ? `新建 ${newAccounts.size} 个账户并记 ${selectedCandidates.length} 笔` : `提交 ${selectedCandidates.length} 笔入账`}
          </Button>
        </div>
      </>}
      {done && !hasCandidates && <section className="receipt-status"><span className="receipt-status-icon"><Check size={23} /></span>
        <div><h2>{hadResults ? '账目已处理' : '未识别到账目'}</h2></div>
        <div className="receipt-recovery"><Button variant="secondary" onClick={() => hadResults ? navigate('records') : openManual()}>{hadResults ? '查看流水' : '手动记账'}</Button></div>
      </section>}
      {cancelling && <CancelRecognitionSheet ids={[task.id]} onClose={() => setCancelling(false)} onCancelled={() => navigate('home')} />}
      {accountSelection && <ReceiptAccountSheet selection={accountSelection} onClose={() => setAccountSelection(null)}
        onUse={account => {
          setResult(task.result.map(item => item.id === accountSelection.candidate.id
            ? applyReceiptAccount(item, accountSelection.side, account) : item));
          setAccountSelection(null);
        }} />}
      <Sheet open={Boolean(editing)} onClose={closeEditor} beforeDismiss={beforeDismissEditor} title="编辑候选" wide footer={<Button size="large" onClick={saveEdit}>保存候选</Button>}>
        {editForm && <RecordFields receipt value={editForm} onChange={setEditForm}
          onTimeSelected={() => { timeSelected.current = true; }} onDateSelected={() => { dateSelected.current = true; }} />}
        {!isPositiveAmount(editForm?.amount || '') && <InlineNotice tone="warning">请填写金额后再提交。</InlineNotice>}
      </Sheet>
      <DiscardRecordChanges open={discardEdit} onContinue={() => setDiscardEdit(false)} onDiscard={closeEditor} />
      {picking && <ReceiptPicker title={picking === 'manual' ? '手动记账' : picking.title} sources={picking === 'manual' ? photos : task.images}
        initial={picking === 'manual' ? [] : picking.images} onSave={chooseImages} onClose={() => setPicking(null)} />}
      <RecordFormSheet open={manualImages !== null} onClose={() => setManualImages(null)}
        preset={{ ...manualReceiptDate(manualImages ?? [], { images: photos, date_context: task.date_context }),
          note: task.note, images: task.images.filter(src => manualImages?.includes(src)) }}
        initialFiles={draft?.files.filter((_, i) => manualImages?.includes(draft.previews[i]))}
        onSaved={(_, keptAll) => {
          if (keptAll && manualImages?.length === photos.length) finishRecognitionTasks([task]);
          else notify('已入账，其余图片仍保留在原任务中', 'success');
          navigate('home');
        }} />
    </main>
  );
}
