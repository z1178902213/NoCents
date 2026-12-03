import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ChevronDown, ExternalLink, Eye, EyeOff, ListRestart, Route, ServerCog } from 'lucide-react';
import { useApp } from '../AppContext';
import { ApiError, RealApi } from '../api/client';
import { openExternal } from '../api/native';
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

export function AiScreen({ embedded = false }: { embedded?: boolean }) {
  const { preferences } = useApp();
  const api = useMemo(() => {
    const client = new RealApi();
    client.configure(preferences.serverUrl, preferences.accessKey);
    return client;
  }, [preferences.serverUrl, preferences.accessKey]);
  return <AiSettingsForm key={`${preferences.serverUrl}\u0000${preferences.accessKey}`} api={api} embedded={embedded} />;
}

function AiSettingsForm({ embedded, api }: { embedded: boolean; api: RealApi }) {
  const { navigate, notify } = useApp();
  const [settings, setSettings] = useState<AiSettings>(blankSettings);
  const [saved, setSaved] = useState<AiSettings>(blankSettings);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [showAdminKey, setShowAdminKey] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [models, setModels] = useState<string[] | null>(null);
  const [customModel, setCustomModel] = useState(false);
  const [readingModels, setReadingModels] = useState(false);
  const [modelError, setModelError] = useState('');
  const modelVersion = useRef(0);
  const [openingWeb, setOpeningWeb] = useState(false);
  const [webLink, setWebLink] = useState('');
  const refreshOnReturn = useRef(false);
  const [loadError, setLoadError] = useState<{ message: string; auth: boolean } | null>(null);
  const requestVersion = useRef(0);
  const [clearKey, setClearKey] = useState(false);
  const readModels = useCallback(async () => {
    const version = ++modelVersion.current;
    setReadingModels(true);
    setModelError('');
    try {
      const response = await api.getModels();
      if (version === modelVersion.current) setModels([...new Set(response.models.filter(Boolean))]);
    } catch (reason) {
      if (version === modelVersion.current) setModelError(reason instanceof Error ? reason.message : '模型列表读取失败');
    } finally {
      if (version === modelVersion.current) setReadingModels(false);
    }
  }, [api]);
  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setLoadError(null);
    try {
      const loaded = await api.getSettings();
      if (version !== requestVersion.current) return;
      const current = { ...blankSettings, ...loaded };
      setSettings(current);
      setSaved(current);
      if (current.ai_provider === 'magpie') void readModels();
    } catch (reason) {
      if (version === requestVersion.current) setLoadError({
        message: reason instanceof Error ? reason.message : '无法读取 AI 设置',
        auth: reason instanceof ApiError && (reason.status === 401 || reason.status === 403),
      });
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [api, readModels]);
  useEffect(() => {
    void load();
    return () => { requestVersion.current++; modelVersion.current++; };
  }, [load]);
  const update = <K extends keyof AiSettings>(key: K, value: AiSettings[K]) => {
    if (key !== 'ai_model' && key !== 'magpie_workbuddy_agent') {
      modelVersion.current++;
      setModels(null);
      setModelError('');
      setReadingModels(false);
    }
    setSettings((previous) => ({ ...previous, [key]: value }));
  };
  const bundled = settings.ai_provider === 'magpie' && settings.magpie_bundled;
  const connectionChanged = settings.ai_provider !== saved.ai_provider || (!bundled && (
    Boolean(settings.ai_api_key || clearKey) || (settings.ai_provider === 'direct'
      ? settings.ai_base_url.trim() !== saved.ai_base_url
      : settings.magpie_url.trim() !== saved.magpie_url || Boolean(settings.magpie_admin_key))
  ));
  useEffect(() => {
    const refreshAfterConfiguration = () => {
      if (!refreshOnReturn.current || document.visibilityState !== 'visible') return;
      refreshOnReturn.current = false;
      if (!connectionChanged && settings.ai_provider === 'magpie') void readModels();
    };
    window.addEventListener('focus', refreshAfterConfiguration);
    document.addEventListener('visibilitychange', refreshAfterConfiguration);
    return () => {
      window.removeEventListener('focus', refreshAfterConfiguration);
      document.removeEventListener('visibilitychange', refreshAfterConfiguration);
    };
  }, [connectionChanged, settings.ai_provider, readModels]);
  const configureProviders = async () => {
    const native = Capacitor.isNativePlatform();
    const tab = native ? null : window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    setOpeningWeb(true);
    setWebLink('');
    try {
      const { url } = await api.openMagpieWeb();
      if (!url.startsWith('/magpie/launch?')) throw new Error('服务器未返回供应商配置入口');
      const launch = new URL((api.serverUrl || location.origin) + url, location.origin);
      if (native) openExternal(launch.href);
      else if (tab && !tab.closed) tab.location.replace(launch.href);
      else {
        setWebLink(launch.href);
        return;
      }
      refreshOnReturn.current = true;
    } catch (reason) {
      tab?.close();
      notify(reason instanceof Error ? reason.message : '无法打开供应商配置', 'error');
    } finally {
      setOpeningWeb(false);
    }
  };
  const save = async (showToast = true, connectionOnly = false) => {
    if (loading || loadError) {
      notify('请先成功读取当前服务器的 AI 设置', 'error');
      return false;
    }
    setSaving(true);
    try {
      const next = await api.updateSettings({
        ai_provider: settings.ai_provider,
        ...(settings.ai_provider === 'direct' ? { ai_base_url: settings.ai_base_url.trim() }
          : !bundled ? { magpie_url: settings.magpie_url.trim() } : {}),
        ...(!bundled && settings.ai_api_key ? { ai_api_key: settings.ai_api_key } : {}),
        ...(!bundled && clearKey ? { clear_key: true } : {}),
        ...(settings.ai_provider === 'magpie' && !bundled && settings.magpie_admin_key ? { magpie_admin_key: settings.magpie_admin_key } : {}),
        ...(!connectionOnly ? { ai_model: settings.ai_model.trim(), magpie_workbuddy_agent: settings.magpie_workbuddy_agent?.trim() || '' } : {}),
      });
      const current = { ...blankSettings, ...next, ai_api_key: '', magpie_admin_key: '' };
      setSaved(current);
      setSettings(connectionOnly ? { ...current, ai_model: settings.ai_model, magpie_workbuddy_agent: settings.magpie_workbuddy_agent } : current);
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
      const response = await api.testAi(vision);
      notify(response.message, response.ok ? 'success' : 'error');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '测试失败', 'error');
    } finally {
      setSaving(false);
    }
  };
  const loadModels = async () => {
    if (connectionChanged && !(await save(false, true))) return;
    await readModels();
  };
  const modelList = models || [];
  const missingModel = Boolean(settings.ai_model) && !modelList.includes(settings.ai_model);
  const customOption = 'custom';
  const form = (
    <section className={embedded ? 'ro-card ro-service-card ro-ai-card' : 'card form-card'} aria-label={embedded ? 'AI 图像识别服务' : undefined}>
      {embedded && <h2 className="ro-service-heading">AI 图像识别服务</h2>}
      <fieldset className="entry-fieldset" disabled={saving}>
      <Segmented label="AI 提供方" value={settings.ai_provider} onChange={value => {
        if (value === settings.ai_provider) return;
        setWebLink('');
        update('ai_provider', value);
        if (value === 'magpie' && value === saved.ai_provider && (settings.magpie_bundled || (
          settings.magpie_url.trim() === saved.magpie_url && !settings.magpie_admin_key && !settings.ai_api_key && !clearKey
        ))) void readModels();
      }} options={[{ value: 'direct', label: '直接模型 API' }, { value: 'magpie', label: settings.magpie_bundled ? '内置 Magpie' : 'Magpie 网关' }]} />
      {settings.ai_provider === 'direct' ? (
        <Field label="兼容接口地址" ><input value={settings.ai_base_url} onChange={(event) => update('ai_base_url', event.target.value)} placeholder="https://api.example.com/v1" inputMode="url" autoCapitalize="none" /></Field>
      ) : !bundled && (
        <Field label="Magpie 地址" hint="填写简账服务器能访问的网关地址。"><input value={settings.magpie_url} onChange={(event) => update('magpie_url', event.target.value)} placeholder="http://服务器地址:3425" inputMode="url" autoCapitalize="none" /></Field>
      )}
      {!bundled && <Field label={settings.ai_key_set ? '模型密钥 · 已配置' : '模型密钥'} hint="可选，留空保留现有密钥"><div className="password-input"><input type={showKey ? 'text' : 'password'} value={settings.ai_api_key} onChange={(event) => update('ai_api_key', event.target.value)} placeholder={settings.ai_key_set ? '留空保持不变' : '输入 API Key'} autoComplete="off" /><IconButton label={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>}
      {!bundled && settings.ai_key_set && <label className="check-line"><input type="checkbox" checked={clearKey} onChange={(event) => setClearKey(event.target.checked)} />保存时清除已配置密钥</label>}
      <Field label="识别模型"><select name="ai_model" value={customModel ? customOption : settings.ai_model ? 'model:' + settings.ai_model : ''} onChange={event => {
        const value = event.target.value;
        setCustomModel(value === customOption);
        if (value !== customOption) update('ai_model', value.slice(6));
      }}>
        <option value="" disabled>选择模型</option>
        {missingModel && <option value={'model:' + settings.ai_model}>{settings.ai_model}</option>}
        {modelList.map(model => <option key={model} value={'model:' + model}>{model}</option>)}
        <option value={customOption}>手动输入型号…</option>
      </select></Field>
      {customModel && <Field label="自定义型号"><input name="custom_model" value={settings.ai_model} onChange={event => update('ai_model', event.target.value)} autoCapitalize="none" spellCheck={false} placeholder="输入模型 ID" /></Field>}
      {modelError ? <InlineNotice tone="error"><span role="alert">{modelError}</span></InlineNotice>
        : !customModel && models !== null && !readingModels && (missingModel || models.length === 0) && <InlineNotice tone="warning"><span role="status">{missingModel ? '当前型号未出现在可用模型中，已保留选择。' : '暂无可用模型。'}</span></InlineNotice>}
      <Button className={embedded ? 'ro-model-list-button' : undefined} variant="secondary" icon={<ListRestart size={19} />} loading={readingModels} onClick={loadModels}>
        {readingModels ? '正在读取模型' : connectionChanged ? '保存连接并读取模型' : models === null && !modelError ? '读取模型列表' : '刷新模型列表'}
      </Button>
      {bundled && settings.magpie_web_available && <>
        {webLink ? <a className="button button-secondary button-normal" href={webLink} target="_blank" rel="noopener noreferrer"
          onClick={() => { refreshOnReturn.current = true; setWebLink(''); }}>打开供应商配置 <ExternalLink size={17} /></a>
          : <Button variant="secondary" icon={<ExternalLink size={17} />} loading={openingWeb} onClick={configureProviders}>配置供应商</Button>}
      </>}
      <div className={embedded ? 'ro-service-actions' : 'form-actions'}><Button variant="secondary" loading={saving || loading} onClick={() => test(false)}>测试连接</Button><Button variant="secondary" loading={saving || loading} onClick={() => test(true)}>测试图片识别</Button></div>
      <Button className={embedded ? 'ro-save-ai-button' : undefined} variant="primary" loading={saving || loading} onClick={() => save()}>保存 AI 设置</Button>
      </fieldset>
    </section>
  );
  const magpieManagement = settings.ai_provider === 'magpie' && (
    <section className={embedded ? 'ro-card ro-advanced-card' : 'card advanced-card'}>
      <button type="button" className="advanced-heading" aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)}><span><ServerCog size={22} /><strong>Magpie 高级管理</strong></span><ChevronDown size={21} className={advanced ? 'rotate' : ''} /></button>
      {advanced && <fieldset className="entry-fieldset advanced-body" disabled={saving}>
        {!bundled && <Field label={settings.magpie_admin_key_set ? '管理密钥（已配置）' : '管理密钥'} hint="用于管理路由，留空保留现有密钥"><div className="password-input"><input type={showAdminKey ? 'text' : 'password'} value={settings.magpie_admin_key || ''} onChange={(event) => update('magpie_admin_key', event.target.value)} autoComplete="off" /><IconButton label={showAdminKey ? '隐藏管理密钥' : '显示管理密钥'} onClick={() => setShowAdminKey((value) => !value)}>{showAdminKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>}
        <Field label="WorkBuddy Agent ID" hint="可选，留空时自动检测"><input value={settings.magpie_workbuddy_agent || ''} onChange={(event) => update('magpie_workbuddy_agent', event.target.value)} autoCapitalize="none" /></Field>
        <Button variant="secondary" icon={<Route size={20} />} onClick={() => navigate('magpie')}>状态、路由与 WorkBuddy 授权</Button>
      </fieldset>}
    </section>
  );
  let content;
  if (loading) {
    content = <InlineNotice><span role="status">正在读取 AI 设置</span></InlineNotice>;
  } else if (loadError) {
    content = <section className="card form-card" aria-label="AI 服务连接">
      <p role="alert">{loadError.message}</p>
      <div className="form-actions">
        <Button variant={loadError.auth ? 'primary' : 'secondary'} onClick={() => navigate('server')}>{loadError.auth ? '设置服务器访问密钥' : '服务器设置'}</Button>
        <Button variant={loadError.auth ? 'secondary' : 'primary'} onClick={load}>重新读取 AI 设置</Button>
      </div>
    </section>;
  } else {
    content = <>{form}{magpieManagement}</>;
  }
  if (embedded) return content;
  return (
    <main className="page">
      <TopBar title="AI 图像识别服务" back />
      {content}
    </main>
  );
}
