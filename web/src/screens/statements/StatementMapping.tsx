import { useState } from 'react';
import type { ColumnMap, MappingRequest } from '../../api/statements';
import { ChoiceField } from '../../components/ChoiceField';
import { Button, Sheet } from '../../components/ui';
import { mappingProblem } from '../../utils/statements';

const columnLabels: Record<string, string> = {
  date: '交易日期或日期时间', posted_date: '入账日', transaction_time: '交易时分',
  amount: '金额', income_amount: '收入金额', expense_amount: '支出金额',
  direction: '收支方向', type: '交易类型', title: '交易名称', merchant: '商户或交易对方',
  account_text: '账户', to_account_text: '转入账户', currency: '币种', balance: '余额',
  status: '交易状态', reference: '流水号', channel: '支付渠道', tags: '标签', note: '备注',
};

export function StatementMapping({ requests, busy, onSave, close }: {
  requests: MappingRequest[]; busy: boolean; onSave: (mappings: Record<string, ColumnMap>) => void; close: () => void;
}) {
  const [mappings, setMappings] = useState<Record<string, ColumnMap>>(() =>
    Object.fromEntries(requests.map(req => [req.key, { ...req.suggested }])));
  const [page, setPage] = useState(0);
  const request = requests[page];
  const map = mappings[request.key];
  const error = mappingProblem(map, request.headers.length);
  const last = page === requests.length - 1;
  const update = (col: number, field: string) => {
    const next = Object.fromEntries(Object.entries(map).filter(([, value]) => value !== col));
    if (field) next[field] = col;
    setMappings({ ...mappings, [request.key]: next });
  };
  return <Sheet open className="stmt-sheet" title={requests.length === 1 ? '匹配账单列' : '匹配账单列 ' + (page + 1) + '/' + requests.length}
    dismissDisabled={busy} onClose={close}
    footer={<>
      {error && <p className="field-error" role="status">{error}</p>}
      <div className="form-actions">
        {page > 0 && <Button variant="secondary" disabled={busy} onClick={() => setPage(page - 1)}>上一个</Button>}
        <Button loading={busy} disabled={!!error} onClick={() => last ? onSave(mappings) : setPage(page + 1)}>
          {last ? '保存并重新读取' : '下一个'}
        </Button>
      </div>
    </>}>
    <p className="stmt-muted">{[request.file, request.sheet].filter(Boolean).join(' · ')}</p>
    <div className="stmt-map" key={request.key}>
      {request.headers.map((header, index) => {
        const field = Object.keys(map).find(key => map[key] === index) || '';
        const label = header || '第 ' + (index + 1) + ' 列';
        const options = Object.entries(columnLabels).map(([value, label]) => ({
          value, label, disabled: map[value] != null && map[value] !== index,
        }));
        return <div key={index}>
          <span><strong>{label}</strong>
            <span className="stmt-muted">{request.sample.map(row => row[index]).filter(Boolean).slice(0, 2).join(' · ')}</span>
          </span>
          <ChoiceField label={label} value={field} options={[{ value: '', label: '忽略此列' }, ...options]}
            onChange={value => update(index, value)} />
        </div>;
      })}
    </div>
    <p className="stmt-muted">下次会沿用当前账本中相同表头的列设置。</p>
  </Sheet>;
}
