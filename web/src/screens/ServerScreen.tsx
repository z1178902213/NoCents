import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Eye, EyeOff, Wifi } from 'lucide-react';
import { useApp } from '../AppContext';
import { RealApi } from '../api/client';
import { Button, Field, IconButton, InlineNotice, TopBar } from '../components/ui';

export function ServerScreen({ embedded = false }: { embedded?: boolean }) {
  const { preferences, updatePreferences, refreshBooks, notify, connection } = useApp();
  const [serverUrl, setServerUrl] = useState(preferences.serverUrl);
  const [accessKey, setAccessKey] = useState(preferences.accessKey);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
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
    updatePreferences({ serverUrl: serverUrl.trim(), accessKey: accessKey.trim() });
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
    try {
      const health = await probe.health();
      await probe.listBooks();
      const address = serverUrl.trim();
      const key = accessKey.trim();
      if (address === preferences.serverUrl && key === preferences.accessKey) {
        if (connection !== 'online' && !preferences.demoMode) await refreshBooks();
      } else {
        updatePreferences({ serverUrl: address, accessKey: key });
      }
      notify(`连接成功，服务版本 ${health.version}`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : '连接失败，请检查地址和访问密钥', 'error');
    } finally {
      setTesting(false);
    }
  };
  const connectionLabel = connection === 'online' ? '已连通' : connection === 'offline' ? '未连接' : connection === 'demo' ? '示例模式' : '检查中';
  const form = (
    <section className={embedded ? 'ro-card ro-service-card ro-server-card' : 'card form-card'} aria-label={embedded ? '账本同步服务器' : undefined}>
      {embedded && <div className="ro-service-heading"><h2>账本同步服务器</h2><span className="ro-status-pill">{connectionLabel}</span></div>}
      <fieldset className="entry-fieldset" disabled={testing}>
      <Field label="服务器地址" error={validUrl ? undefined : '请填写完整的 http:// 或 https:// 地址'} hint={Capacitor.isNativePlatform() ? '填写手机可访问的服务器地址' : '使用当前网页的服务器时可留空'}><input value={serverUrl} aria-invalid={!validUrl} onChange={(event) => setServerUrl(event.target.value)} placeholder="http://192.168.1.10:8317" inputMode="url" autoCapitalize="none" autoCorrect="off" /></Field>
      <Field label="访问密钥" hint="仅当服务器启用 ACCESS_KEY 时填写"><div className="password-input"><input type={showKey ? 'text' : 'password'} value={accessKey} onChange={(event) => setAccessKey(event.target.value)} placeholder="输入密钥" autoComplete="off" /><IconButton label={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>
      </fieldset>
      {embedded ? (
        <div className="ro-service-actions">
          <Button variant="secondary" loading={testing} disabled={!validUrl} onClick={test}>测试连接</Button>
          <Button onClick={save} disabled={!validUrl || testing}>保存设置</Button>
        </div>
      ) : (
        <div className="form-actions"><Button variant="secondary" icon={<Wifi size={18} />} loading={testing} disabled={!validUrl} onClick={test}>测试连接</Button><Button onClick={save} disabled={!validUrl || testing}>保存设置</Button></div>
      )}
    </section>
  );
  if (embedded) return form;
  return (
    <main className="page">
      <TopBar title="账本同步服务器" back />
      {preferences.demoMode && <InlineNotice>当前仍显示示例账本。保存服务器设置后，请在设置页退出示例以访问真实数据。</InlineNotice>}
      {form}
    </main>
  );
}
