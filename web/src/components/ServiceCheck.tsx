import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { Button } from './ui';
import { HelpBubble } from './HelpBubble';

export function ServiceCheck({ label, detail, state, action, disabled, onClick, help }: {
  label: string;
  detail: string;
  help?: string;
  state: 'idle' | 'checking' | 'passed' | 'failed';
  action: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="service-check" data-state={state}>
      <div className="service-check-copy">
        <strong className="help-label">{label}{help && <HelpBubble label={label + '测试说明'}>{help}</HelpBubble>}</strong>
        {detail && <div role={state === 'failed' ? 'alert' : 'status'}>
          {state === 'passed' && <CheckCircle2 size={15} aria-hidden />}
          {state === 'failed' && <AlertCircle size={15} aria-hidden />}
          <span>{detail}</span>
        </div>}
      </div>
      <Button variant="secondary" aria-label={action + label} loading={state === 'checking'} disabled={disabled} onClick={onClick}>
        {state === 'checking' ? null : action}
      </Button>
    </div>
  );
}
