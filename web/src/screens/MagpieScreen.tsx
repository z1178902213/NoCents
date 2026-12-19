import { HelpBubble } from '../components/HelpBubble';
import { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Pencil, Plus, RefreshCw, Route, ServerCog, Square, UserCheck } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { openExternal } from '../api/native';
import type { MagpieProvider, MagpieRoute, MagpieStatus, WorkBuddyAuth, WorkBuddyCapability } from '../types';
import { newId } from '../utils/money';
import { Button, Field, IconButton, InlineNotice, Sheet, TopBar } from '../components/ui';

const providerStatusLabels: Record<string, string> = { ready: '可用', off: '停用', error: '异常', not_ready: '待配置' };

const authStatusLabels: Record<string, string> = {
  waiting: '等待授权', installing: '准备中', done: '已完成', canceled: '已取消', failed: '授权失败',
};

function compatibility(member: string) {
  const separator = member.indexOf('/');
  return separator < 0 ? { provider_id: member, model: member } : { provider_id: member.slice(0, separator), model: member.slice(separator + 1) };
}

export function MagpieScreen() {
  const { notify } = useApp();
  const [status, setStatus] = useState<MagpieStatus | null>(null);
  const [providers, setProviders] = useState<MagpieProvider[]>([]);
  const [capability, setCapability] = useState<WorkBuddyCapability | null>(null);
  const [routes, setRoutes] = useState<MagpieRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const lastPollError = useRef('');
  const lastAuthNotice = useRef('');
  const [editing, setEditing] = useState<MagpieRoute | null>(null);
  const [routeEditorOpen, setRouteEditorOpen] = useState(false);
  const [routeForm, setRouteForm] = useState({ id: '', name: '', members: '', routing: '', affinity: '' });
  const [saving, setSaving] = useState(false);
  const [auth, setAuth] = useState<WorkBuddyAuth | null>(null);
  const [callbackUrl, setCallbackUrl] = useState('');
  const load = async (announce = false) => {
    setLoading(true);
    setLoadError('');
    try {
      const nextStatus = await realApi.magpieStatus();
      setStatus(nextStatus);
      if (nextStatus.management) {
        const [providerResult, routeResult] = await Promise.all([realApi.magpieProviders(), realApi.magpieRoutes()]);
        setProviders(providerResult.providers);
        setCapability(providerResult.workbuddy);
        setRoutes(routeResult.routes);
      } else {
        setProviders([]);
        setRoutes([]);
        setCapability(null);
      }
      if (announce) notify(nextStatus.message || '状态已更新', nextStatus.connected ? 'success' : 'error');
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : 'Magpie 状态读取失败');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!auth?.id || !auth.supported || ['done', 'failed', 'canceled'].includes(auth.state || '')) return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const next = await realApi.workBuddyStatus(auth.id!);
        if (active) { lastPollError.current = ''; setAuth(next); }
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : '授权状态读取失败';
        if (active && message !== lastPollError.current) { lastPollError.current = message; notify(message, 'error'); }
      }
    }, 2200);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [auth?.id, auth?.state, auth?.supported, notify]);
  useEffect(() => {
    if (!auth || !['done', 'failed', 'canceled'].includes(auth.state || '')) return;
    const key = `${auth.id}:${auth.state}`;
    if (lastAuthNotice.current === key) return;
    lastAuthNotice.current = key;
    notify(auth.message || (auth.state === 'done' ? '授权成功' : auth.state === 'failed' ? '授权失败' : '授权已取消'), auth.state === 'failed' ? 'error' : auth.state === 'done' ? 'success' : 'default');
  }, [auth, notify]);
  const openRoute = (route?: MagpieRoute) => {
    setRouteEditorOpen(true);
    setEditing(route || null);
    setRouteForm(route ? { id: route.id, name: route.name, members: route.members.join('\n'), routing: route.routing || '', affinity: route.affinity || '' } : { id: newId(), name: '', members: '', routing: '', affinity: '' });
  };
  const saveRoute = async () => {
    const members = routeForm.members.split('\n').map((item) => item.trim()).filter(Boolean);
    if (!routeForm.id.trim() || !routeForm.name.trim() || !members.length) return;
    setSaving(true);
    try {
      const first = compatibility(members[0]);
      const route: MagpieRoute = {
        ...(editing || {}),
        id: routeForm.id.trim(),
        name: routeForm.name.trim(),
        members,
        ...first,
        routing: routeForm.routing.trim(),
        affinity: routeForm.affinity.trim(),
      };
      const result = await realApi.updateMagpieRoutes([route]);
      setRoutes(result.routes);
      setRouteEditorOpen(false);
      setEditing(null);
      notify('路由已保存并重新读取真实配置', 'success');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '路由保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };
  const startAuth = async () => {
    setSaving(true);
    setCallbackUrl('');
    try {
      const result = await realApi.startWorkBuddy();
      setAuth(result);
      if (!['done', 'failed', 'canceled'].includes(result.state || '')) notify(result.message || '授权已发起');
      if (result.supported && result.url) openExternal(result.url);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '无法发起授权', 'error');
    } finally {
      setSaving(false);
    }
  };
  const submitCallback = async () => {
    if (!auth?.id || !callbackUrl.trim()) return;
    setSaving(true);
    try {
      const result = await realApi.workBuddyCallback(auth.id, callbackUrl.trim());
      setAuth(result);
      setCallbackUrl('');
      if (!['done', 'failed', 'canceled'].includes(result.state || '')) notify('回调已提交', 'success');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '回调提交失败', 'error');
    } finally {
      setSaving(false);
    }
  };
  const cancelAuth = async () => {
    if (!auth?.id) return;
    setSaving(true);
    try {
      setAuth(await realApi.cancelWorkBuddy(auth.id));
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '取消失败', 'error');
    } finally {
      setSaving(false);
    }
  };
  return (
    <main className="page">
      <TopBar title="Magpie 状态与授权" back action={<IconButton label="刷新状态" disabled={loading || saving} onClick={() => void load(true)}><RefreshCw size={21} /></IconButton>} />
      <section className="card form-card">
        <div className="form-card-heading"><span className="settings-item-icon"><ServerCog size={23} /></span><div><h2>{loading ? '正在检查网关' : loadError ? '暂时无法读取网关' : status?.connected ? 'Magpie 已连接' : 'Magpie 未连接'}</h2><p>{status?.version ? status.version.replace(/^v?/, 'v') : ''}</p></div></div>
        {loadError && <InlineNotice tone="error"><span role="alert">{loadError}</span><Button size="small" variant="secondary" onClick={() => void load()}>重试</Button></InlineNotice>}
        {!loading && !status?.connected && status?.message && <InlineNotice tone="warning">{status.message}</InlineNotice>}
        <div className="status-detail-row"><span>管理 API</span><strong>{status?.management ? '可用' : '不可用'}</strong></div>
        {status?.manager_url && <div className="status-detail-row"><span>网关地址</span><strong>{status.manager_url}</strong></div>}
      </section>
      {!loading && !loadError && status?.management && (
        <>
          <section className="detail-section"><div className="section-heading"><h2>供应商</h2><span>{providers.length} 个</span></div><div className="card provider-list">{!providers.length && <p className="utility-empty">暂无供应商</p>}{providers.map((provider) => <div key={provider.id}><span><strong>{provider.name}</strong><span>{provider.id} · {provider.type}</span></span><span className={`provider-status status-${provider.status}`}>{providerStatusLabels[provider.status] || provider.status}</span></div>)}</div></section>
          <section className="detail-section"><div className="section-heading"><h2>模型路由</h2><Button size="small" variant="ghost" icon={<Plus size={18} />} onClick={() => openRoute()}>添加</Button></div><div className="card route-list">{!routes.length && <p className="utility-empty">暂无模型路由</p>}{routes.map((route) => <div key={route.id}><Route size={20} /><span><strong>{route.name}</strong><span>{route.members.join(' → ')}</span></span><IconButton label={`编辑${route.name}`} onClick={() => openRoute(route)}><Pencil size={19} /></IconButton></div>)}</div></section>
        </>
      )}
      <section className="card form-card workbuddy-card">
        <div className="form-card-heading">
          <span className="settings-item-icon"><UserCheck size={23} /></span>
          <div className="help-label">
            <h2>WorkBuddy 授权</h2>
            {auth?.instructions && <HelpBubble label="授权说明">{auth.instructions}</HelpBubble>}
          </div>
        </div>
        {capability && <InlineNotice><span>{capability.detected ? `已检测：${capability.agent_id || 'WorkBuddy'}${capability.plugin ? ' · 插件型' : ''}` : '未检测到 WorkBuddy'}</span></InlineNotice>}
        {!auth && <Button loading={saving} disabled={loading || Boolean(loadError)} onClick={startAuth}>检查并发起授权</Button>}
        {auth && <div className="auth-state">
          {auth.state && <div className="status-detail-row"><span>授权状态</span><strong>{authStatusLabels[auth.state] ?? auth.state}</strong></div>}
          {auth.supported && auth.url && <Button variant="secondary" icon={<ExternalLink size={19} />} onClick={() => openExternal(auth.url!)}>打开厂商授权页</Button>}
          {auth.code && <div className="auth-code"><code>{auth.code}</code><IconButton label="复制授权码" onClick={() => {
            if (!navigator.clipboard) return notify('无法自动复制，请手动选择授权码', 'error');
            void navigator.clipboard.writeText(auth.code!)
              .then(() => notify('授权码已复制', 'success'))
              .catch(() => notify('复制失败，请手动选择授权码', 'error'));
          }}><Copy size={20} /></IconButton></div>}
          {!auth.supported && <InlineNotice tone="warning">需在 Magpie 内授权</InlineNotice>}
          {auth.paste_callback && auth.id && !['done', 'failed', 'canceled'].includes(auth.state || '') && <Field label="粘贴回调 URL"><textarea rows={3} disabled={saving} value={callbackUrl} onChange={(event) => setCallbackUrl(event.target.value)} placeholder="http:// 或 https://" /></Field>}
          {auth.paste_callback && !['done', 'failed', 'canceled'].includes(auth.state || '') && <Button loading={saving} disabled={!callbackUrl.trim()} onClick={submitCallback}>提交回调并继续查询</Button>}
          {auth.supported && auth.id && !['done', 'failed', 'canceled'].includes(auth.state || '') && <Button variant="ghost" icon={<Square size={18} />} loading={saving} onClick={cancelAuth}>取消授权</Button>}
          {(!auth.supported || ['done', 'failed', 'canceled'].includes(auth.state || '')) && <Button variant="secondary" onClick={() => { setAuth(null); setCallbackUrl(''); }}>关闭本次状态</Button>}
        </div>}
      </section>
      <Sheet open={routeEditorOpen} dismissDisabled={saving} onClose={() => { if (saving) return; setRouteEditorOpen(false); setEditing(null); setRouteForm({ id: '', name: '', members: '', routing: '', affinity: '' }); }} title={editing ? '编辑路由' : '添加路由'} wide footer={<Button size="large" loading={saving} disabled={!routeForm.id.trim() || !routeForm.name.trim() || !routeForm.members.trim()} onClick={saveRoute}>保存路由</Button>}>
        <fieldset className="entry-fieldset" disabled={saving}>
        <Field label="名称"><input value={routeForm.name} onChange={(event) => setRouteForm((previous) => ({ ...previous, name: event.target.value }))} /></Field>
        <Field label="模型顺序"><textarea rows={5} value={routeForm.members} onChange={(event) => setRouteForm((previous) => ({ ...previous, members: event.target.value }))} autoCapitalize="none" /></Field>
        <details className="route-advanced"><summary>高级选项</summary>
        <Field label="路由 ID"><input value={routeForm.id} onChange={(event) => setRouteForm((previous) => ({ ...previous, id: event.target.value }))} disabled={Boolean(editing)} /></Field>
        <Field label="路由策略（Routing）"><input value={routeForm.routing} onChange={(event) => setRouteForm((previous) => ({ ...previous, routing: event.target.value }))} /></Field>
        <Field label="亲和性（Affinity）"><input value={routeForm.affinity} onChange={(event) => setRouteForm((previous) => ({ ...previous, affinity: event.target.value }))} /></Field>
        </details>
        </fieldset>
      </Sheet>
    </main>
  );
}
