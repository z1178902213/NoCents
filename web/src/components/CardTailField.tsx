import { Field } from './ui';

export function CardTailField({ value, onChange, error }: {
  value: string; onChange: (value: string) => void; error?: string;
}) {
  return <Field label="卡号后四位（选填）" error={error}>
    <input inputMode="numeric" autoComplete="off" value={value} aria-invalid={!!error}
      placeholder="用于识别同一银行的不同卡片"
      onChange={event => {
        const next = event.target.value.normalize('NFKC');
        if (/^\d{0,4}$/.test(next)) onChange(next);
      }} />
  </Field>;
}
