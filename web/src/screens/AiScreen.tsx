import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { ChevronDown, ExternalLink, Eye, EyeOff, LoaderCircle, Route, ServerCog } from 'lucide-react';
import { useApp } from '../AppContext';
import { ApiError, RealApi } from '../api/client';
import { openExternal } from '../api/native';
import type { AiSettings } from '../types';
import { assistants, fusionIssue, modelCountLabel, providerCounts } from '../utils/aiModels';
import { checkVision, clearVisionTest, connectionChanged, rememberVisionTest, restoreVisionTest, visionBlock } from '../utils/serviceChecks';
import type { ServiceResult } from '../utils/serviceChecks';
import { ServiceCheck } from '../components/ServiceCheck';
import { HelpBubble } from '../components/HelpBubble';
import { VisionModels } from '../components/VisionModels';
import { Button, Field, IconButton, InlineNotice, Segmented, TopBar } from '../components/ui';
import '../styles/vision-models.css';

type MagpieTarget = 'providers' | 'network';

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
  const [readingModels, setReadingModels] = useState(false);
  const [modelError, setModelError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [testing, setTesting] = useState(false);
  const [vision, setVision] = useState<ServiceResult | null>(null);
  const modelVersion = useRef(0);
  const [openingWeb, setOpeningWeb] = useState<MagpieTarget | null>(null);
  const [webLink, setWebLink] = useState<{ target: MagpieTarget; href: string } | null>(null);
  const [configTab, setConfigTab] = useState<Window | null>(null);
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
      setVision(restoreVisionTest(api.serverUrl, current));
      setSettings(current);
      setSaved(current);
      if (current.ai_provider === 'magpie' || current.ai_base_url.trim()) void readModels();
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
  const clearLastTest = () => {
    setVision(null);
    clearVisionTest();
  };
  const resetCheck = (resetList: boolean) => {
    clearLastTest();
    setSaveError('');
    if (resetList) {
      modelVersion.current++;
      setModels(null);
      setModelError('');
      setReadingModels(false);
    }
  };
  const update = <K extends keyof AiSettings>(key: K, value: AiSettings[K]) => {
    resetCheck(key !== 'ai_model' && key !== 'magpie_workbuddy_agent');
    setSettings((previous) => ({ ...previous, [key]: value }));
  };
  const bundled = settings.ai_provider === 'magpie' && settings.magpie_bundled;
  const changed = connectionChanged(settings, saved, clearKey);
  const fusionModels = assistants(settings);
  const issue = fusionIssue(settings.ai_model, fusionModels);
  const block = visionBlock(settings, saved, clearKey);
  useEffect(() => {
    const refreshAfterConfiguration = () => {
      if (!refreshOnReturn.current || document.visibilityState !== 'visible') return;
      refreshOnReturn.current = false;
      if (configTab?.closed) setConfigTab(null);
      if (!changed && settings.ai_provider === 'magpie') void readModels();
    };
    // Some browsers never blur the original page when a separate popup is opened.
    const watch = configTab && window.setInterval(() => {
      if (!configTab.closed) return;
      setConfigTab(null);
      refreshOnReturn.current = true;
      refreshAfterConfiguration();
    }, 600);
    const resume = Capacitor.isNativePlatform() && CapacitorApp.addListener('resume', refreshAfterConfiguration);
    window.addEventListener('focus', refreshAfterConfiguration);
    document.addEventListener('visibilitychange', refreshAfterConfiguration);
    return () => {
      if (watch) window.clearInterval(watch);
      if (resume) void resume.then(handle => handle.remove());
      window.removeEventListener('focus', refreshAfterConfiguration);
      document.removeEventListener('visibilitychange', refreshAfterConfiguration);
    };
  }, [changed, settings.ai_provider, readModels, configTab]);
  const configureMagpie = async (target: MagpieTarget) => {
    const native = Capacitor.isNativePlatform();
    const tab = native ? null : window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    setOpeningWeb(target);
    setWebLink(null);
    try {
      const { url } = await api.openMagpieWeb(target);
      if (!url.startsWith('/magpie/launch?')) throw new Error('服务器未返回 Magpie 设置入口');
      resetCheck(false);
      const launch = new URL((api.serverUrl || location.origin) + url, location.origin);
      if (native) openExternal(launch.href);
      else if (tab && !tab.closed) {
        tab.location.replace(launch.href);
        setConfigTab(tab);
      }
      else {
        setWebLink({ target, href: launch.href });
        return;
      }
      refreshOnReturn.current = true;
    } catch (reason) {
      tab?.close();
      notify(reason instanceof Error ? reason.message : '无法打开 Magpie 设置', 'error');
    } finally {
      setOpeningWeb(null);
    }
  };
  const magpieButton = (target: MagpieTarget) => webLink?.target === target ?
    <a className="text-button" href={webLink.href} target="_blank" rel="noopener noreferrer"
      onClick={() => { refreshOnReturn.current = true; setWebLink(null); }}>
      {target === 'providers' ? '打开供应商配置' : '打开网络代理'} <ExternalLink aria-hidden size={15} />
    </a> :
    <button type="button" className="text-button" onClick={() => configureMagpie(target)}>
      {target === 'providers' ? '登录 / 添加供应商' : '设置与测试'}
      {openingWeb === target ? <LoaderCircle aria-hidden className="spin" size={15} /> : <ExternalLink aria-hidden size={15} />}
    </button>;
  const save = async (showToast = true, connectionOnly = false) => {
    if (!connectionOnly && issue) return false;
    if (loading || loadError) {
      notify('请先成功读取当前服务器的 AI 设置', 'error');
      return false;
    }
    setSaving(true);
    setSaveError('');
    try {
      const next = await api.updateSettings({
        ai_provider: settings.ai_provider,
        ...(settings.ai_provider === 'direct' ? { ai_base_url: settings.ai_base_url.trim() }
          : !bundled ? { magpie_url: settings.magpie_url.trim() } : {}),
        ...(!bundled && settings.ai_api_key ? { ai_api_key: settings.ai_api_key } : {}),
        ...(!bundled && clearKey ? { clear_key: true } : {}),
        ...(settings.ai_provider === 'magpie' && !bundled && settings.magpie_admin_key ? { magpie_admin_key: settings.magpie_admin_key } : {}),
        ...(!connectionOnly ? {
          ai_model: settings.ai_model.trim(),
          ...(Array.isArray(settings.ai_fusion_models) ? { ai_fusion_models: fusionModels } : {}),
          magpie_workbuddy_agent: settings.magpie_workbuddy_agent?.trim() || '',
        } : {}),
      });
      const current = { ...blankSettings, ...next, ai_api_key: '', magpie_admin_key: '' };
      if (block || changed) clearLastTest();
      setSaved(current);
      setSettings(connectionOnly ? {
        ...current, ai_model: settings.ai_model, magpie_workbuddy_agent: settings.magpie_workbuddy_agent,
        ai_fusion_models: current.ai_provider === 'magpie' ? settings.ai_fusion_models : current.ai_fusion_models,
      } : current);
      setClearKey(false);
      if (changed && !connectionOnly) void readModels();
      if (showToast) notify('AI 设置已保存', 'success');
      return true;
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : '保存失败，请重试');
      return false;
    } finally {
      setSaving(false);
    }
  };
  const test = async () => {
    if (testing || saving || block) return;
    const version = requestVersion.current;
    setTesting(true);
    const response = await checkVision(api, settings, saved, clearKey);
    if (version !== requestVersion.current) return;
    setVision(rememberVisionTest(api.serverUrl, saved, response));
    setTesting(false);
  };
  const loadModels = async () => {
    if (changed && !(await save(false, true))) return;
    await readModels();
  };
  const providers = providerCounts(models ?? []);
  const modelDetail = readingModels ? '正在读取' : modelError || (changed ? '新连接尚未保存'
    : models === null ? '未读取' : models.length ? modelCountLabel(models, settings.ai_provider === 'magpie') : '暂无可用模型');
  const visionDetail = testing ? '正在识别测试图' : block || vision?.message || '';
  const form = (
    <section className={embedded ? 'ro-card ro-service-card ro-ai-card' : 'card form-card ai-settings-form'} aria-label={embedded ? 'AI 图像识别服务' : undefined}>
      {embedded && <h2 className="ro-service-heading">AI 图像识别服务</h2>}
      <fieldset className="entry-fieldset vision-settings" disabled={saving || testing || !!openingWeb}>
      <Segmented label="AI 提供方" value={settings.ai_provider} onChange={value => {
        if (value === settings.ai_provider) return;
        setWebLink(null);
        update('ai_provider', value);
      }} options={[{ value: 'direct', label: '直接模型 API' }, { value: 'magpie', label: settings.magpie_bundled ? '内置 Magpie' : 'Magpie 网关' }]} />
      <div className="vision-source">
        {settings.ai_provider === 'direct' ? (
          <Field label="兼容接口地址" ><input value={settings.ai_base_url} onChange={(event) => update('ai_base_url', event.target.value)} placeholder="https://api.example.com/v1" inputMode="url" autoCapitalize="none" /></Field>
        ) : !bundled && (
          <Field label="Magpie 地址"><input value={settings.magpie_url} onChange={(event) => update('magpie_url', event.target.value)} placeholder="http://服务器地址:3425" inputMode="url" autoCapitalize="none" /></Field>
        )}
        {!bundled && <Field label={settings.ai_key_set ? '模型密钥 · 已配置' : '模型密钥'}><div className="password-input"><input type={showKey ? 'text' : 'password'} value={settings.ai_api_key} onChange={(event) => update('ai_api_key', event.target.value)} placeholder={settings.ai_key_set ? '留空保持不变' : '输入 API Key'} autoComplete="off" /><IconButton label={showKey ? '隐藏密钥' : '显示密钥'} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>}
        {!bundled && settings.ai_key_set && <label className="check-line"><input type="checkbox" checked={clearKey} onChange={(event) => { resetCheck(true); setClearKey(event.target.checked); }} />保存时清除已配置密钥</label>}
        {settings.ai_provider === 'magpie' && <section className="vision-providers" aria-label="供应商">
          <div className="vision-row">
            <strong className="help-label">供应商{bundled && settings.magpie_web_available &&
              <HelpBubble label="供应商登录说明">在 Magpie 点「添加供应商」，选择 ChatGPT（Codex）、WorkBuddy 等。完成授权后返回，模型列表会自动刷新。</HelpBubble>}
            </strong>
            {bundled && settings.magpie_web_available && magpieButton('providers')}
          </div>
          {!modelError && providers.length > 0 &&
            <p className="vision-provider-list">{providers.map(({ id, name, count }) =>
              <span key={id}>{name} <small>{count} 个模型</small></span>)}</p>}
        </section>}
        {bundled && settings.magpie_network_available && <div className="vision-row vision-network">
          <strong className="help-label">网络代理
            <HelpBubble label="网络代理说明">在 Magpie 选「自定义」，填服务器能连到的代理地址，保存后点「测试」。只给一个账号使用时，在登录页选「代理」。请用 HTTPS 连接服务器后再填写密码。</HelpBubble>
          </strong>
          {magpieButton('network')}
        </div>}
        <ServiceCheck label="模型列表" detail={modelDetail}
          state={readingModels ? 'checking' : modelError ? 'failed' : models?.length ? 'passed' : 'idle'}
          action={changed ? '保存并读取' : modelError ? '重试' : models === null ? '读取' : '刷新'} onClick={loadModels} />
      </div>
      <div className="vision-recognition">
        <VisionModels key={settings.ai_provider} settings={settings} models={models}
          onChange={(primary, others) => {
            resetCheck(false);
            setSettings(previous => ({
              ...previous, ai_model: primary,
              ...(Array.isArray(previous.ai_fusion_models) ? { ai_fusion_models: others } : {}),
            }));
          }} />
        <ServiceCheck label="图片识别" detail={visionDetail}
          help="用服务器生成的示例图测试已保存的模型，不会发送你的账单图片。"
          state={testing ? 'checking' : vision ? vision.ok ? 'passed' : 'failed' : 'idle'}
          action={vision?.ok === false ? '重试' : '测试'} disabled={Boolean(block)} onClick={test} />
      </div>
      {saveError && <p className="service-save-error" role="alert">{saveError}</p>}
      <Button className={embedded ? 'ro-save-ai-button' : undefined} variant="primary" disabled={!!issue} loading={saving || loading} onClick={() => save()}>保存 AI 设置</Button>
      </fieldset>
    </section>
  );
  const magpieManagement = settings.ai_provider === 'magpie' && (
    <section className={embedded ? 'ro-card ro-advanced-card' : 'card advanced-card'}>
      <button type="button" className="advanced-heading" aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)}><span><ServerCog size={22} /><strong>Magpie 高级管理</strong></span><ChevronDown size={21} className={advanced ? 'rotate' : ''} /></button>
      {advanced && <fieldset className="entry-fieldset advanced-body" disabled={saving || testing || !!openingWeb}>
        {!bundled && <Field label={settings.magpie_admin_key_set ? '管理密钥（已配置）' : '管理密钥'}><div className="password-input"><input type={showAdminKey ? 'text' : 'password'} value={settings.magpie_admin_key || ''} onChange={(event) => update('magpie_admin_key', event.target.value)} autoComplete="off" /><IconButton label={showAdminKey ? '隐藏管理密钥' : '显示管理密钥'} onClick={() => setShowAdminKey((value) => !value)}>{showAdminKey ? <EyeOff size={20} /> : <Eye size={20} />}</IconButton></div></Field>}
        <Field label="WorkBuddy Agent ID"><input value={settings.magpie_workbuddy_agent || ''} onChange={(event) => update('magpie_workbuddy_agent', event.target.value)} autoCapitalize="none" /></Field>
        <Button variant="secondary" icon={<Route size={20} />} onClick={() => { clearLastTest(); navigate('magpie'); }}>状态、路由与 WorkBuddy 授权</Button>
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
