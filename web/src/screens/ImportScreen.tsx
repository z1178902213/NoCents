import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import type { ImportPreview, ImportResult } from '../types';
import { formatDate } from '../utils/date';
import { formatMoney } from '../utils/money';
import { Button, Field, InlineNotice, Sheet, TopBar } from '../components/ui';

export function ImportScreen() {
  const { book, accounts, refreshBook, notify, navigate, preferences, exitDemo } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [requestedSheet, setRequestedSheet] = useState<string>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const loadPreview = async (selected: File, sheet?: string) => {
    if (!book) return;
    if (preferences.demoMode) {
      notify('Excel 导入由真实服务器解析。请先退出示例并连接服务器。', 'error');
      return;
    }
    setBusy(true);
    setRequestedSheet(sheet);
    setPreviewError('');
    setResult(null);
    try {
      setPreview(await realApi.previewImport(book.id, selected, sheet));
    } catch (reason) {
      setPreview(null);
      setPreviewError(reason instanceof Error ? reason.message : 'Excel 预览失败');
    } finally {
      setBusy(false);
    }
  };
  const commit = async () => {
    if (!book || !preview) return;
    setBusy(true);
    try {
      const response = await realApi.commitImport(book.id, preview.session_id);
      setResult(response);
      setPreview(null);
      setConfirmOpen(false);
      await refreshBook();
      notify(`已导入 ${response.imported} 笔`, 'success');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '导入失败', 'error');
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="page utility-page import-page">
      <TopBar title="Excel 导入" back />
      {preferences.demoMode && <InlineNotice tone="warning"><span>示例账本不模拟服务器 Excel 解析。</span><Button size="small" variant="secondary" onClick={exitDemo}>退出示例</Button></InlineNotice>}
      <section className="card file-task-card">
        <span className="file-task-icon"><FileSpreadsheet size={26} /></span>
        <h2>{file ? file.name : book?.name || '未选择账本'}</h2>
        <p>{file ? `目标账本 · ${book?.name || '未选择账本'}` : '选择 .xlsx 文件，预览工作表后再入账。'}</p>
        <input ref={input} className="visually-hidden" tabIndex={-1} aria-label="选择账单文件" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { const selected = event.target.files?.[0]; event.target.value = ''; if (selected) { setFile(selected); setPreview(null); void loadPreview(selected); } }} />
        <Button size="large" variant={preview || result ? 'secondary' : 'primary'} icon={<Upload size={18} />} loading={busy} disabled={!book || preferences.demoMode} onClick={() => input.current?.click()}>{file ? '重新选择 Excel' : '选择 Excel 文件'}</Button>
      </section>
      {previewError && <InlineNotice tone="error"><span>{previewError}</span><Button variant="secondary" size="small" disabled={busy || !file} onClick={() => file && void loadPreview(file, requestedSheet)}>重试预览</Button></InlineNotice>}
      {preview && <>
        <section className="card form-card">
          <Field label="工作表"><select value={preview.sheet} disabled={busy} onChange={(event) => file && void loadPreview(file, event.target.value)}>{preview.sheets.map((sheet) => <option value={sheet} key={sheet}>{sheet}</option>)}</select></Field>
          <div className="import-counts"><div><span>可预览行</span><strong>{preview.rows.length}</strong></div><div><span>错误行</span><strong>{preview.errors.length}</strong></div></div>
        </section>
        {preview.warnings.length > 0 && <InlineNotice tone="warning"><AlertTriangle size={21} /><details><summary>导入提示 {preview.warnings.length} 条</summary>{preview.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</details></InlineNotice>}
        {preview.errors.length > 0 && <InlineNotice tone="error"><div>
          <strong>需要核对的行</strong>
          {preview.errors.slice(0, 3).map(item => <p key={item.row}>第 {item.row} 行：{item.error}</p>)}
          {preview.errors.length > 3 && <details><summary>查看其余 {preview.errors.length - 3} 行</summary>
            {preview.errors.slice(3).map(item => <p key={item.row}>第 {item.row} 行：{item.error}</p>)}
          </details>}
        </div></InlineNotice>}
        <section className="detail-section"><div className="section-heading"><h2>数据预览</h2><span>{preview.rows.length} 行</span></div><div className="card import-preview-list">{preview.rows.slice(0, 10).map((row, index) => <div key={`${row.source_id || row.id}-${index}`}><span className="import-row-date">{formatDate(row.date)}</span><span><strong>{row.title || '未命名'}</strong><span>{accounts.find((account) => account.id === row.account_id)?.name || '未指定'} · {book?.categories.find((category) => category.id === row.category_id)?.name || '未分类'}</span></span><strong>{formatMoney(row.amount, row.currency)}</strong></div>)}</div>{preview.rows.length > 10 && <p className="form-help">仅显示前 10 行，确认后导入全部可预览记录。</p>}</section>
        <Button size="large" disabled={!preview.rows.length || busy} onClick={() => setConfirmOpen(true)}>确认导入当前工作表</Button>
      </>}
      {result && <section className="card import-result"><CheckCircle2 size={29} /><h2>导入完成</h2><div><span>新增 {result.imported} 笔</span><span>跳过 {result.skipped} 笔</span></div>{result.warnings.length > 0 && <details><summary>导入提示 {result.warnings.length} 条</summary>{result.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</details>}<Button onClick={() => navigate('records')}>查看明细</Button></section>}

      <Sheet open={confirmOpen} dismissDisabled={busy} onClose={() => setConfirmOpen(false)} title="确认导入？" footer={<Button size="large" loading={busy} onClick={commit}>导入 {preview?.rows.length || 0} 行</Button>}><p className="confirm-copy">导入到“{book?.name}”的“{preview?.sheet}”工作表，请确认目标和工作表无误。</p><Button variant="ghost" disabled={busy} onClick={() => setConfirmOpen(false)}>返回预览</Button></Sheet>
    </main>
  );
}
