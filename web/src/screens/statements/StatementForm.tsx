import { FileUp, ImagePlus, Images, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../../AppContext';
import { createReceiptPicker } from '../../api/native';
import type { StatementMode, StatementOptions } from '../../api/statements';
import { ImageGrid } from '../../components/Images';
import { Button, Field, IconButton, InlineNotice, Segmented, Sheet, TopBar } from '../../components/ui';
import { currentMonth } from '../../utils/date';
import { receiptDateContext } from '../../utils/receiptDates';
import { unpackStatements } from '../../utils/statementUpload';
import { StatementAI, StatementFields, useStatementLock, validSettings } from './StatementFields';

const accepted = [
  '.csv', '.tsv', '.txt', '.xls', '.xlsx', '.pdf', '.zip', 'text/csv', 'text/plain', 'text/tab-separated-values',
  'application/pdf', 'application/zip', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'image/*',
].join(',');
const imageFile = (file: File) => file.type.startsWith('image/') || /\.(?:jpe?g|png|webp|heic|heif|bmp)$/i.test(file.name);

function SelectedImages({ files, existing }: { files: File[]; existing: string[] }) {
  const [previews, setPreviews] = useState<string[]>([]);
  useEffect(() => {
    const urls = files.filter(imageFile).map(file => URL.createObjectURL(file));
    setPreviews(urls);
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, [files]);
  return <ImageGrid images={[...existing, ...previews]} compact title="所选账单" />;
}

export function StatementForm() {
  const { route, statements, book, accounts, startRecognition, navigate } = useApp();
  const input = statements.input?.id === route.id ? statements.input : null;
  const task = input?.task;
  const existing = task?.images || [];
  const [files, setFiles] = useState<File[]>(input?.files || []);
  const [picker] = useState(createReceiptPicker);
  const pickerInput = useRef<HTMLInputElement>(null);
  const documentInput = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState<StatementOptions>(() => route.name === 'reconcile'
    ? { mode: 'reconcile', month: currentMonth(), account_id: route.id || '', use_ai: true }
    : { mode: 'batch', use_ai: true, note: input?.note || task?.note || '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [unlock, setUnlock] = useState(false);
  const [password, setPassword] = useState('');
  const [wrongPassword, setWrongPassword] = useState(false);
  const active = useRef(false);
  const locked = useRef(false);
  const count = files.length + existing.length;
  const canSubmit = count && validSettings(value) && (!value.account_id || accounts.some(item => item.id === value.account_id));
  const allowSingle = !task && files.length > 0 && files.every(imageFile);
  const ai = <StatementAI enabled={!!value.use_ai} hasFiles={!!count} onChange={use_ai => setValue({ ...value, use_ai })} />;
  useStatementLock(!!busy);
  useLayoutEffect(() => {
    active.current = true;
    return () => { picker.cancel(); active.current = false; };
  }, [picker, statements.api]);
  const append = (added: File[]) => {
    if (!active.current || !added.length) return;
    setError('');
    setFiles(old => [...old, ...added]);
  };
  const closeUnlock = () => {
    setUnlock(false);
    setPassword('');
    setWrongPassword(false);
  };
  const upload = async () => {
    const api = statements.api;
    if (locked.current || !canSubmit || !api) return;
    locked.current = true;
    setBusy('正在读取文件');
    setError('');
    try {
      const opened = await unpackStatements(files, password || undefined);
      if (!active.current) return;
      closeUnlock();
      setBusy('正在上传');
      const options: StatementOptions = {
        mode: value.mode,
        ...(value.account_id && { account_id: value.account_id }),
        ...(value.mode === 'reconcile' && {
          month: value.month,
          opening: value.opening?.replace(/\.$/, '') || undefined,
          closing: value.closing?.replace(/\.$/, '') || undefined,
          anchor_date: value.anchor_date || undefined,
          anchor_balance: value.anchor_date && value.anchor_balance?.replace(/\.$/, '') || undefined,
        }),
        use_ai: value.use_ai,
        note: value.note?.trim() || undefined,
        images: existing.length ? existing : undefined,
        task_id: task && !task.id.startsWith('local-') ? task.id : undefined,
        date_context: receiptDateContext(opened, existing, task),
      };
      const result = await api.create(opened, options);
      if (statements.remember(result, task) && active.current) navigate('batch', result.id);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '未能读取账单';
      if (message === '请输入账单解锁密码') {
        setWrongPassword(!!password);
        setPassword('');
        setUnlock(true);
      } else {
        closeUnlock();
        setError(message);
      }
    } finally {
      locked.current = false;
      setBusy('');
    }
  };
  return <main className="page statement-page" aria-busy={!!busy}>
    <TopBar title="整理账单" back={!busy} action={!busy && !count &&
      <button type="button" className="text-button" onClick={() => navigate('batches')}>记账批次</button>} />
    <fieldset disabled={!!busy} className="entry-fieldset stmt-fields">
      <Segmented<StatementMode> label="记账方式" value={value.mode} options={[
        { label: '批量补账', value: 'batch' }, { label: '智能对账', value: 'reconcile' },
      ]} onChange={mode => setValue({ ...value, mode, month: value.month || currentMonth() })} />
      <section className="ro-card statement-card">
        <div className="stmt-split">
          <h2>{count ? '已选 ' + count + ' 个文件' : '选择账单'}</h2>
          <span className="stmt-muted">{book?.name}</span>
        </div>
        {!!count && ai}
        <SelectedImages files={files} existing={existing} />
        {files.length > 0 && <ul className="stmt-files">{files.map((file, index) =>
          <li key={index}>
            <span>{file.name}</span>
            {index >= (task ? input?.files.length || 0 : 0) && <IconButton label={'移除 ' + file.name} onClick={() => {
              setFiles(old => old.filter((_, i) => i !== index));
              setError('');
            }}><X size={16} aria-hidden /></IconButton>}
          </li>)}</ul>}
        <div className="stmt-pair">
          <Button variant="secondary" icon={<ImagePlus size={18} />} onClick={() => {
            void picker.pick(append, () => pickerInput.current?.click(), setError);
          }}>从相册选图</Button>
          <Button variant="secondary" icon={<FileUp size={18} />} onClick={() => documentInput.current?.click()}>选择文件</Button>
        </div>
        <input ref={pickerInput} className="visually-hidden" type="file" tabIndex={-1} aria-hidden accept="image/*" multiple
          onChange={event => { picker.input(Array.from(event.target.files || [])); event.target.value = ''; }} />
        <input ref={documentInput} className="visually-hidden" type="file" tabIndex={-1} aria-hidden accept={accepted} multiple
          onChange={event => { append(Array.from(event.target.files || [])); event.target.value = ''; }} />
        {!count && <p className="stmt-muted">截图、CSV、TSV、TXT、XLS、XLSX、PDF 或 ZIP</p>}
        {allowSingle && <button type="button" className="text-button stmt-inline-action"
          onClick={() => void startRecognition(files, value.note)}>
          <Images size={16} aria-hidden />改用普通图片记账
        </button>}
        {task && <p className="stmt-muted">将重新读取原图。批次生成后原识图任务会移出待办，原任务中的修改不会带入。</p>}
      </section>
      <section className="ro-card statement-card">
        <StatementFields value={value} change={setValue} />
        {value.mode === 'reconcile' && !accounts.length && <InlineNotice tone="warning">请先在「资产」添加对账账户</InlineNotice>}
        <Field label="补充说明">
          <input value={value.note || ''} maxLength={1000} placeholder="可选" onChange={event => setValue({ ...value, note: event.target.value })} />
        </Field>
        {!count && ai}
      </section>
      {error && <InlineNotice tone="error"><span role="alert">{error}</span></InlineNotice>}
    </fieldset>
    <div className="stmt-dock">
      <Button size="large" disabled={!canSubmit} loading={!!busy} onClick={() => void upload()}>
        {busy || (value.mode === 'reconcile' ? '开始对账' : '识别账单')}
      </Button>
    </div>
    <Sheet open={unlock} title="解锁账单" dismissDisabled={!!busy} onClose={closeUnlock}
      footer={<div className="form-actions">
        <Button variant="secondary" disabled={!!busy} onClick={closeUnlock}>取消</Button>
        <Button loading={!!busy} disabled={!password} onClick={() => void upload()}>本机解锁</Button>
      </div>}>
      <Field label="账单密码" error={wrongPassword ? '密码不正确，请重试' : undefined}>
        <input type="password" autoComplete="off" value={password} disabled={!!busy}
          onKeyDown={event => { if (event.key === 'Enter' && password) void upload(); }}
          onChange={event => setPassword(event.target.value)} />
      </Field>
      <p className="stmt-muted">密码仅在本机使用。解锁后的文件将上传到当前账本服务。</p>
    </Sheet>
  </main>;
}
