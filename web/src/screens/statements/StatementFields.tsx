import { useEffect, useState } from 'react';
import { useApp } from '../../AppContext';
import type { StatementOptions } from '../../api/statements';
import { ChoiceField } from '../../components/ChoiceField';
import { MonthGrid } from '../../components/DatePicker';
import { BalanceAnchor, SignedBalance } from '../../components/BalanceAnchor';
import { HelpBubble } from '../../components/HelpBubble';
import { Field, Sheet } from '../../components/ui';
import { resolveAccountIcon } from '../../utils/accountIcons';
import { currentMonth, formatMonth } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { validAnchorDate, validBalance } from '../../utils/statements';
import type { Account } from '../../types';
import { CalendarDays } from 'lucide-react';

export function useStatementLock(busy: boolean) {
  useEffect(() => {
    if (!busy) return;
    const block = (event: Event) => event.preventDefault();
    window.addEventListener('jianzhang:back', block);
    return () => window.removeEventListener('jianzhang:back', block);
  }, [busy]);
}

export function accountOptions(accounts: Account[]) {
  return accounts.map(account => ({
    value: account.id, icon: resolveAccountIcon(account),
    label: account.name + (account.currency === 'CNY' ? '' : ' · ' + account.currency),
  }));
}

export function validSettings(value: StatementOptions) {
  if (value.mode === 'batch') return true;
  return !!value.account_id && !!value.month && validAnchorDate(value.anchor_date || '') &&
    [value.opening, value.closing, value.anchor_balance].every(amount => validBalance(amount || ''));
}

export function StatementFields({ value, change }: { value: StatementOptions; change: (v: StatementOptions) => void }) {
  const { accounts } = useApp();
  const [calendar, setCalendar] = useState(false);
  const account = accounts.find(item => item.id === value.account_id);
  const { month, mode } = value;
  const update = (fields: Partial<StatementOptions>) => change({ ...value, ...fields });
  const reconcile = mode === 'reconcile';
  if (!reconcile && !accounts.length) return null;
  const choices = accountOptions(accounts);
  const label = reconcile ? '对账账户' : '默认账户';
  return <div className="stmt-fields">
    <div className={reconcile ? 'stmt-pair' : ''}>
      <Field label={label}>
        <ChoiceField label={label} value={account?.id || ''}
          options={[{ value: '', label: reconcile ? '选择账户' : '自动匹配' }, ...choices]}
          onChange={id => {
            if (id !== value.account_id) update({ account_id: id, opening: '', closing: '', anchor_date: '', anchor_balance: '' });
          }} />
      </Field>
      {reconcile && <Field label="账期">
        <button type="button" className="choice-trigger" aria-haspopup="dialog" onClick={() => setCalendar(true)}>
          <span>{month ? formatMonth(month) : '选择月份'}</span><CalendarDays size={16} aria-hidden />
        </button>
      </Field>}
    </div>
    {reconcile && <>
      <div className="stmt-pair">
        <SignedBalance label="期初余额" value={value.opening || ''} change={opening => update({ opening })} />
        <SignedBalance label="期末余额" value={value.closing || ''} change={closing => update({ closing })} />
      </div>
      {account?.anchor_date && <p className="stmt-muted">当前基准日 {account.anchor_date}
        {account.anchor_balance && ' · ' + formatMoney(account.anchor_balance, account.currency)}</p>}
      <BalanceAnchor date={value.anchor_date || ''} balance={value.anchor_balance || ''}
        change={(anchor_date, anchor_balance) => update({ anchor_date, anchor_balance })} />
      <Sheet open={calendar} title="选择账期" onClose={() => setCalendar(false)}>
        <MonthGrid value={month || currentMonth()} onChange={next => {
          if (month !== next) update({ month: next, opening: '', closing: '' });
          setCalendar(false);
        }} />
      </Sheet>
    </>}
  </div>;
}

export function StatementAI({ enabled, onChange, hasFiles }: {
  enabled: boolean; onChange: (enabled: boolean) => void; hasFiles: boolean;
}) {
  return <div>
    <div className="stmt-split">
      <div className="anchor-label">AI 辅助核对
        <HelpBubble label="AI 辅助核对说明">表格优先按列读取，模型只接收辅助分类所需的脱敏文字。关闭后只解析可读取文字的文件。</HelpBubble>
      </div>
      <button className="stmt-toggle" type="button" role="switch" aria-label="AI 辅助核对"
        aria-checked={enabled} onClick={() => onChange(!enabled)}><span /></button>
    </div>
    {hasFiles && <p className="stmt-muted" role="status">{enabled
      ? '图片和扫描页将发送给已配置的 AI 模型，可能含敏感信息。请先检查或遮挡隐私内容。'
      : '已关闭 AI，图片和扫描页无法识别。'}</p>}
  </div>;
}
