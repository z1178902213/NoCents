import { useEffect, useState } from 'react';
import { ChevronDown, Eye, EyeOff, ListRestart, Route, ServerCog, Sparkles } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import type { AiSettings } from '../types';
import { Button, Field, IconButton, InlineNotice, Segmented, TopBar } from '../components/ui';

const blankSettings: AiSettings = {
  ai_base_url: '',
  ai_api_key: '',
  ai_key_set: false,
  ai_model: '',
  ai_provider: 'direct',
  magpie_url: 'http://127.0.0.1:3425',
  magpie_admin_key: '',
  magpie_admin_key_set: false,
  magpie_workbuddy_agent: '',
};

export function AiScreen() {
  const { navigate, notify } = useApp();
  const [settings, setSettings] = useState<AiSettings>(blankSettings);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [showAdminKey, setShowAdminKey] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [clearKey, setClearKey] = useState(false);
  const load = async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      setSettings({ ...blankSettings, ...(await realApi.getSettings()) });
    } catch (reason) {
      setLoadFailed(true);
      notify(reason instanceof Error ? reason.message : '无法读取 AI 设置', 'error');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);
  const update = <K extends keyof AiSettings>(key: K, value: AiSettings[K]) => {
    setSettings((previous) => ({ ...previous, [key]: value }));
  };
  const save = async (showToast = true) => {
    setSaving(true);
    try {
      const saved = await realApi.updateSettings({
        ai_provider: settings.ai_provider,
        ai_base_url: settings.ai_base_url.trim(),
        ai_model: settings.ai_model.trim(),
        magpie_url: settings.magpie_url.trim(),
        ...(settings.ai_api_key ? { ai_api_key: settings.ai_api_key } : {}),
        ...(clearKey ? { clear_key: true } : {}),
        ...(settings.magpie_admin_key ? { magpie_admin_key: settings.magpie_admin_key } : {}),
        magpie_workbuddy_agent: settings.magpie_workbuddy_agent?.trim() || '',
      });
      setSettings({ ...blankSettings, ...saved, magpie_admin_key: '' });
      setClearKey(false);
      if (showToast) notify('AI 设置已保存', 'success');
      return true;
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '保存失败', 'error');
      return false;
    } finally {
      setSaving(false);
    }
  };
  const test = async (vision: boolean) => {
    if (!(await save(false))) return;
    setSaving(true);
    try {
      const response = await realApi.testAi(vision);
      notify(response.message, response.ok ? 'success' : 'error');
      if (response.models) setModels(response.models);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '测试失败', 'error');
    } finally {
      setSaving(false);
    }
  };
  const loadModels = async () => {
    if (!(await save(false))) return;
    setSaving(true);
    try {
      const response = await realApi.getModels();
      setModels(response.models);
      notify(response.models.length ? `读取到 ${response.models.length} 个模型` : '接口返回了空模型列表', response.models.length ? 'success' : 'default');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '模型列表读取失败', 'error');
    } finally {
      setSaving(false);
    }
  };
  return (
    <main className="page">
      <TopBar title="AI 接入" back />
      <section className="card form-card">
        <div className="form-card-heading"><span className="settings-item-icon"><Sparkles size={23} /></span><div><h2>图片识别服务</h2></div></div>
        <Segmented label="AI 提供方" value={settings.ai_provider} onChange={(value) => update('ai_provider', value)} options={[{ value: 'direct', label: '直接模型 API' }, { value: 'magpie', label: 'Magpie 网关' }]} />
        {settings.ai_provider === 'direct' ? (
          <Field label="兼容接口地址" hint="填写 OpenAI 兼容接口根地址，服务器会规范化 /v1"><input value={settings.ai_base_url} onChange={(event) => update('ai_base_url', event.target.value)} placeholder="https://api.example.com/v1" inputMode="url" autoCapitalize="none" /></Field>
        ) : (
          <Field label="Magpie 地址" hint="无管理密钥也可使用普通兼容模型接口"><input value={settings.magpie_url} onChange={(event) => update('magpie_url', event.target.value)} placeholder="http://127.0.0.1:3425" inputMode="url" autoCapitalize="none" /></Field>
        )}
        <Field label={settings.ai_key_set ? '模型密钥 · 已配置' : '模型密钥'} hint="可选，留空保留现有密钥"><div className="password-input"><input type={showKey ? 'text' : 'password'} value={settings.ai_api_key} onChange={(event) => update('ai_api_key', event.target.value)} placeholder={settings.ai_key_set ? '留空保持不变' : '输入 API Key'} autoComplete="off" /><IconButton label={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>
        {settings.ai_key_set && <label className="check-line"><input type="checkbox" checked={clearKey} onChange={(event) => setClearKey(event.target.checked)} />保存时清除已配置密钥</label>}
        <Field label="模型"><input list="ai-model-options" value={settings.ai_model} onChange={(event) => update('ai_model', event.target.value)} placeholder="选择或输入支持图片的模型" autoCapitalize="none" /><datalist id="ai-model-options">{models.map((model) => <option value={model} key={model} />)}</datalist></Field>
        <Button variant="secondary" icon={<ListRestart size={19} />} loading={saving} onClick={loadModels}>读取模型列表</Button>
        <div className="form-actions three"><Button variant="secondary" loading={saving} onClick={() => test(false)}>测试连接</Button><Button loading={saving} onClick={() => test(true)}>测试图片识别</Button></div>
        <Button variant="ghost" loading={saving} onClick={() => save()}>保存 AI 设置</Button>
      </section>
      {settings.ai_provider === 'magpie' && (
        <section className="card advanced-card">
          <button type="button" className="advanced-heading" onClick={() => setAdvanced((value) => !value)}><span><ServerCog size={22} /><strong>Magpie 高级管理</strong></span><ChevronDown size={21} className={advanced ? 'rotate' : ''} /></button>
          {advanced && <div className="advanced-body">
            <Field label={settings.magpie_admin_key_set ? '管理密钥（已配置）' : '管理密钥'} hint="用于管理路由，留空保留现有密钥"><div className="password-input"><input type={showAdminKey ? 'text' : 'password'} value={settings.magpie_admin_key || ''} onChange={(event) => update('magpie_admin_key', event.target.value)} autoComplete="off" /><IconButton label={showAdminKey ? '隐藏管理密钥' : '显示管理密钥'} onClick={() => setShowAdminKey((value) => !value)}>{showAdminKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>
            <Field label="WorkBuddy Agent ID" hint="可选，留空时自动检测"><input value={settings.magpie_workbuddy_agent || ''} onChange={(event) => update('magpie_workbuddy_agent', event.target.value)} autoCapitalize="none" /></Field>
            <Button variant="secondary" icon={<Route size={20} />} onClick={() => navigate('magpie')}>状态、路由与 WorkBuddy 授权</Button>
          </div>}
        </section>
      )}
      {loadFailed && <Button variant="secondary" onClick={load}>重新读取 AI 设置</Button>}
      {loading && <InlineNotice>正在读取服务器 AI 设置</InlineNotice>}
      <p className="page-intro">使用测试图片，不上传账目</p>
    </main>
  );
}
