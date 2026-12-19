import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useApp } from '../AppContext';
import { RealApi } from '../api/client';
import { checkLedger, clearVisionTest } from '../utils/serviceChecks';
import type { ServiceResult } from '../utils/serviceChecks';
import { ServiceCheck } from '../components/ServiceCheck';
import { Button, Field, IconButton, InlineNotice, TopBar } from '../components/ui';

export function ServerScreen({ embedded = false }: { embedded?: boolean }) {
  const { preferences, updatePreferences, refreshBooks, notify, connection } = useApp();
  const [serverUrl, setServerUrl] = useState(preferences.serverUrl);
  const [accessKey, setAccessKey] = useState(preferences.accessKey);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ServiceResult | null>(null);
  const changed = serverUrl.trim() !== preferences.serverUrl || accessKey.trim() !== preferences.accessKey;
  const validUrl = (() => {
    if (!serverUrl.trim()) return true;
    try {
      const address = new URL(serverUrl.trim());
      return ['http:', 'https:'].includes(address.protocol) && Boolean(address.hostname);
    } catch { return false; }
  })();
  const save = () => {
    if (!validUrl) {
      notify('请填写完整的 http:// 或 https:// 服务器地址', 'error');
      return false;
    }
    if (changed) {
      clearVisionTest();
      updatePreferences({ serverUrl: serverUrl.trim(), accessKey: accessKey.trim() });
    } else if (connection !== 'online' && !preferences.demoMode) {
      void refreshBooks();
    }
    notify('服务器设置已保存', 'success');
    return true;
  };
  const test = async () => {
    if (!validUrl) {
      notify('请填写完整的 http:// 或 https:// 服务器地址', 'error');
      return;
    }
    setTesting(true);
    const probe = new RealApi();
    probe.configure(serverUrl, accessKey);
    const next = await checkLedger(probe);
    setResult(next);
    setTesting(false);
    if (next.ok && !changed && connection === 'offline' && !preferences.demoMode) void refreshBooks();
  };
  const connectionLabel = { online: '账本已连接', offline: '未连接，请检查地址和密钥', checking: '正在连接', demo: '示例模式' }[connection];
  const detail = testing ? '正在检查账本访问权限'
    : result ? result.message + (result.ok && changed ? '，保存后生效' : '')
    : changed ? '新设置尚未保存' : connectionLabel;
  const form = (
    <section className={embedded ? 'ro-card ro-service-card ro-server-card' : 'card form-card'} aria-label={embedded ? '账本同步服务器' : undefined}>
      {embedded && <h2 className="ro-service-heading">账本同步服务器</h2>}
      <fieldset className="entry-fieldset" disabled={testing} onChange={() => setResult(null)}>
      <Field label="服务器地址" error={validUrl ? undefined : '请填写完整的 http:// 或 https:// 地址'}><input value={serverUrl} aria-invalid={!validUrl} onChange={(event) => setServerUrl(event.target.value)} placeholder="http://192.168.1.10:8317" inputMode="url" autoCapitalize="none" autoCorrect="off" /></Field>
      <Field label="访问密钥"><div className="password-input"><input type={showKey ? 'text' : 'password'} value={accessKey} onChange={(event) => setAccessKey(event.target.value)} placeholder="输入密钥" autoComplete="off" /><IconButton label={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>
      </fieldset>
      <ServiceCheck label="账本连接" detail={detail}
        state={testing ? 'checking' : result ? result.ok ? 'passed' : 'failed' : 'idle'}
        action={result?.ok === false ? '重试' : '测试'} disabled={!validUrl} onClick={test} />
      <Button onClick={save} disabled={!validUrl || testing}>保存设置</Button>
    </section>
  );
  if (embedded) return form;
  return (
    <main className="page">
      <TopBar title="账本同步服务器" back />
      {preferences.demoMode && <InlineNotice>示例模式</InlineNotice>}
      {form}
    </main>
  );
}
