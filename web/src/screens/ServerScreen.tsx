import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Eye, EyeOff, Server, Wifi } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { Button, Field, IconButton, InlineNotice, TopBar } from '../components/ui';

export function ServerScreen() {
  const { preferences, updatePreferences, notify } = useApp();
  const [serverUrl, setServerUrl] = useState(preferences.serverUrl);
  const [accessKey, setAccessKey] = useState(preferences.accessKey);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const validUrl = !serverUrl.trim() || /^https?:\/\//i.test(serverUrl.trim());
  const save = () => {
    if (!validUrl) {
      notify('服务器地址需以 http:// 或 https:// 开头', 'error');
      return false;
    }
    updatePreferences({ serverUrl: serverUrl.trim(), accessKey: accessKey.trim() });
    notify('服务器设置已保存', 'success');
    return true;
  };
  const test = async () => {
    if (!validUrl) {
      notify('服务器地址需以 http:// 或 https:// 开头', 'error');
      return;
    }
    setTesting(true);
    realApi.configure(serverUrl, accessKey);
    try {
      const health = await realApi.health();
      updatePreferences({ serverUrl: serverUrl.trim(), accessKey: accessKey.trim() });
      notify(`连接成功，服务版本 ${health.version}`, 'success');
    } catch (error) {
      realApi.configure(preferences.serverUrl, preferences.accessKey);
      notify(error instanceof Error ? error.message : '连接失败，请检查地址和访问密钥', 'error');
    } finally {
      setTesting(false);
    }
  };
  return (
    <main className="page">
      <TopBar title="服务器" back />
      {preferences.demoMode && <InlineNotice>当前仍显示示例账本。保存服务器设置后，请在设置页退出示例以访问真实数据。</InlineNotice>}
      <section className="card form-card">
        <div className="form-card-heading"><span className="settings-item-icon"><Server size={23} /></span><div><h2>账本服务</h2><p>正式记录只保存在你配置的服务器中。</p></div></div>
        <Field label="服务器地址" hint={Capacitor.isNativePlatform() ? '填写手机可访问的服务器地址' : '使用当前网页的服务器时可留空'}><input value={serverUrl} onChange={(event) => setServerUrl(event.target.value)} placeholder="http://192.168.1.10:8317" inputMode="url" autoCapitalize="none" autoCorrect="off" /></Field>
        <Field label="访问密钥" hint="仅当服务器启用 ACCESS_KEY 时填写"><div className="password-input"><input type={showKey ? 'text' : 'password'} value={accessKey} onChange={(event) => setAccessKey(event.target.value)} placeholder="可选" autoComplete="off" /><IconButton label={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>
        <div className="form-actions"><Button variant="secondary" onClick={save} disabled={!validUrl}>保存设置</Button><Button icon={<Wifi size={20} />} loading={testing} onClick={test}>测试连接</Button></div>
      </section>
    </main>
  );
}
