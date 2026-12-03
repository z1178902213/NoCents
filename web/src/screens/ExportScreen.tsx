import { useState } from 'react';
import { Download, FileSpreadsheet, FileText, LoaderCircle } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { saveBlob } from '../api/native';
import { Button, InlineNotice, TopBar } from '../components/ui';

function csvCell(value: string | null | undefined) {
  return `"${String(value || '').replace(/"/g, '""')}"`;
}

export function ExportScreen() {
  const { book, records, accounts, preferences, exitDemo, notify } = useApp();
  const [busy, setBusy] = useState('');
  const exportFile = async (format: 'csv' | 'xlsx') => {
    if (!book) return;
    setBusy(format);
    try {
      const filename = `${book.name.replace(/[\\/:*?"<>|]/g, '-')}-${new Date().toISOString().slice(0, 10)}.${format}`;
      const blob = preferences.demoMode
        ? new Blob([`﻿${demoCsv()}`], { type: 'text/csv;charset=utf-8' })
        : await realApi.download(`/books/${book.id}/export?format=${format}`);
      const saved = await saveBlob(blob, filename);
      notify(saved === 'downloaded' ? '导出文件已开始下载' : '文件已保存到文档目录的“简账”文件夹', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : '导出失败', 'error');
    } finally {
      setBusy('');
    }
  };
  const demoCsv = () => {
    const header = ['日期', '类型', '名称', '金额', '币种', '账户', '转入账户', '分类', '标签', '商家', '备注'];
    const rows = records.filter((record) => record.book_id === book?.id).map((record) => [
      record.date,
      record.type,
      record.title,
      record.amount,
      record.currency,
      accounts.find((account) => account.id === record.account_id)?.name || '未指定',
      accounts.find((account) => account.id === record.to_account_id)?.name || '',
      book?.categories.find((category) => category.id === record.category_id)?.name || '',
      record.tags.join('|'),
      record.merchant,
      record.note,
    ]);
    return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  };
  return (
    <main className="page utility-page export-page">
      <TopBar title="导出当前账本" back />
      <div className="utility-section-heading"><div><h2>{book?.name || '未选择账本'}</h2><p>{records.length} 笔流水</p></div></div>
      {preferences.demoMode && <InlineNotice><span>示例模式可直接导出本地 CSV。真实 XLSX 和完整备份由服务器生成。</span><Button size="small" variant="secondary" onClick={exitDemo}>退出示例</Button></InlineNotice>}
      <div className="export-options">
        <button type="button" className="card" aria-busy={busy === 'xlsx'} disabled={Boolean(busy) || !book || preferences.demoMode} onClick={() => void exportFile('xlsx')}><span className="settings-item-icon"><FileSpreadsheet size={25} /></span><span><strong>Excel 工作簿</strong><span>{busy === 'xlsx' ? '正在导出…' : preferences.demoMode ? '需要连接真实服务器' : '保留完整字段和记录'}</span></span>{busy === 'xlsx' ? <LoaderCircle className="spin" size={19} aria-hidden /> : <Download size={19} aria-label="导出 XLSX" />}</button>
        <button type="button" className="card" aria-busy={busy === 'csv'} disabled={Boolean(busy) || !book} onClick={() => void exportFile('csv')}><span className="settings-item-icon"><FileText size={25} /></span><span><strong>CSV 表格</strong><span>{busy === 'csv' ? '正在导出…' : '可用 Excel 或其他表格工具打开'}</span></span>{busy === 'csv' ? <LoaderCircle className="spin" size={19} aria-hidden /> : <Download size={19} aria-label="导出 CSV" />}</button>
      </div>

    </main>
  );
}
