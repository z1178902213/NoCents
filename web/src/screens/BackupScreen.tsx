import { useRef, useState } from 'react';
import { ArchiveRestore, DatabaseBackup, ChevronDown, Download, Upload } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { saveBlob } from '../api/native';
import { Button, InlineNotice, Sheet, TopBar } from '../components/ui';

export function BackupScreen() {
  const { preferences, exitDemo, refreshBooks, notify } = useApp();
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const download = async () => {
    setBusy(true);
    try {
      const blob = await realApi.download('/backup');
      const saved = await saveBlob(blob, `简账完整备份-${new Date().toISOString().slice(0, 10)}.zip`);
      notify(saved === 'downloaded' ? '完整备份已开始下载' : '完整备份已保存到文档目录的“简账”文件夹', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : '备份下载失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const restore = async () => {
    if (!file) return;
    setBusy(true);
    try {
      await realApi.restoreBackup(file);
      await refreshBooks();
      setFile(null);
      setConfirmOpen(false);
      notify('备份已恢复，账本列表已重新加载', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : '恢复失败，请检查备份文件', 'error');
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="page utility-page backup-page">
      <TopBar title="备份与恢复" back />
      {preferences.demoMode && <InlineNotice tone="warning"><span>完整备份包含真实服务器数据，示例模式不会生成假备份。</span><Button size="small" variant="secondary" onClick={exitDemo}>退出示例</Button></InlineNotice>}
      <section className="card file-task-card">
        <span className="file-task-icon"><DatabaseBackup size={26} /></span>
        <h2>备份所有账本</h2>
        <p>将流水、账户和原始凭证保存为 ZIP 文件。连接密钥单独保管。</p>
        <Button size="large" icon={<Download size={18} />} loading={busy} disabled={preferences.demoMode} onClick={download}>下载 ZIP 备份</Button>
      </section>
      <details className="card restore-panel">
        <summary><ArchiveRestore size={21} /><strong>从备份恢复</strong><ChevronDown size={18} /></summary>
        <div><p>恢复将替换服务器上的全部账本和图片。请先下载当前备份。</p>
          <input ref={input} className="visually-hidden" tabIndex={-1} aria-label="选择备份文件" type="file" accept=".zip,application/zip" onChange={event => { setFile(event.target.files?.[0] || null); event.target.value = ''; }} />
          <Button variant="secondary" icon={<Upload size={18} />} disabled={preferences.demoMode || busy} onClick={() => input.current?.click()}>{file ? '重新选择备份' : '选择 ZIP 备份'}</Button>
          {file && <><p className="selected-file-name">{file.name}</p><Button variant="danger" disabled={busy} onClick={() => setConfirmOpen(true)}>确认恢复此文件</Button></>}
        </div>
      </details>
      <Sheet open={confirmOpen} dismissDisabled={busy} onClose={() => setConfirmOpen(false)} title="替换当前服务器数据？" footer={<Button size="large" variant="danger" loading={busy} onClick={restore}>我已确认，开始恢复</Button>}><p className="confirm-copy">文件：{file?.name}。将用此备份替换所有现有账本和图片。请确认已经保存当前备份。</p><Button variant="ghost" disabled={busy} onClick={() => setConfirmOpen(false)}>取消</Button></Sheet>
    </main>
  );
}
