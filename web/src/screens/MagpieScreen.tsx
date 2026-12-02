import { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Pencil, Plus, RefreshCw, Route, ServerCog, Square, UserCheck } from 'lucide-react';
import { useApp } from '../AppContext';
import { realApi } from '../api/client';
import { openExternal } from '../api/native';
import type { MagpieProvider, MagpieRoute, MagpieStatus, WorkBuddyAuth, WorkBuddyCapability } from '../types';
import { newId } from '../utils/money';
import { Button, Field, IconButton, InlineNotice, Sheet, TopBar } from '../components/ui';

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
      }
      if (announce) notify(nextStatus.message || '状态已更新', nextStatus.connected ? 'success' : 'error');
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : 'Magpie 状态读取失败', 'error');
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
        ...(routeForm.routing ? { routing: routeForm.routing } : {}),
        ...(routeForm.affinity ? { affinity: routeForm.affinity } : {}),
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
      <TopBar title="Magpie 状态与授权" back action={<IconButton label="刷新状态" onClick={() => void load(true)}><RefreshCw size={21} /></IconButton>} />
      <section className="card form-card">
        <div className="form-card-heading"><span className="settings-item-icon"><ServerCog size={23} /></span><div><h2>{status?.connected ? 'Magpie 已连接' : 'Magpie 未连接'}</h2><p>{status?.version ? `版本 ${status.version}` : '尚未确认版本'}</p></div></div>
        <InlineNotice tone={status?.connected ? 'success' : 'warning'}><span>{status?.message || (loading ? '正在探测真实进程' : '暂无状态')}</span></InlineNotice>
        <div className="status-detail-row"><span>管理 API</span><strong>{status?.management ? '可用' : '不可用'}</strong></div>
        {status?.manager_url && <div className="status-detail-row"><span>网关地址</span><strong>{status.manager_url}</strong></div>}
      </section>
      {status?.management ? (
        <>
          <section className="detail-section"><div className="section-heading"><h2>Providers</h2><span>{providers.length} 个</span></div><div className="card provider-list">{providers.map((provider) => <div key={provider.id}><span><strong>{provider.name}</strong><span>{provider.id} · {provider.type}</span></span><span className={`provider-status status-${provider.status}`}>{provider.status}</span></div>)}</div></section>
          <section className="detail-section"><div className="section-heading"><h2>模型路由</h2><Button size="small" variant="ghost" icon={<Plus size={18} />} onClick={() => openRoute()}>添加</Button></div><div className="card route-list">{routes.map((route) => <div key={route.id}><Route size={20} /><span><strong>{route.name}</strong><span>{route.members.join(' → ')}</span></span><IconButton label={`编辑${route.name}`} onClick={() => openRoute(route)}><Pencil size={19} /></IconButton></div>)}</div><p className="form-help">按 members 顺序保存。upsert 不会删除未提交的其他路由，多组写入也不是事务。</p></section>
        </>
      ) : <InlineNotice><span>普通 Magpie 模型仍可在 AI 设置中使用。配置管理密钥并确认管理 API 可用后，才能读取 providers 和编辑路由。</span></InlineNotice>}
      <section className="card form-card workbuddy-card">
        <div className="form-card-heading"><span className="settings-item-icon"><UserCheck size={23} /></span><div><h2>WorkBuddy 授权</h2><p>只显示服务器实际检测到并支持的能力。</p></div></div>
        {capability && <InlineNotice><span>{capability.detected ? `已检测：${capability.agent_id || 'WorkBuddy'}${capability.plugin ? ' · 插件型' : ''}` : '未检测到 WorkBuddy'}</span></InlineNotice>}
        {!auth && <Button loading={saving} onClick={startAuth}>检查并发起授权</Button>}
        {auth && <div className="auth-state">
          {auth.state && <div className="status-detail-row"><span>实际状态</span><strong>{auth.state}</strong></div>}
          {auth.supported && auth.url && <Button variant="secondary" icon={<ExternalLink size={19} />} onClick={() => openExternal(auth.url!)}>打开厂商授权页</Button>}
          {auth.code && <div className="auth-code"><code>{auth.code}</code><IconButton label="复制授权码" onClick={() => {
            if (!navigator.clipboard) return notify('无法自动复制，请手动选择授权码', 'error');
            void navigator.clipboard.writeText(auth.code!)
              .then(() => notify('授权码已复制', 'success'))
              .catch(() => notify('复制失败，请手动选择授权码', 'error'));
          }}><Copy size={20} /></IconButton></div>}
          {!auth.supported && <p className="auth-instructions">当前管理 API 不能代替插件完成授权。请在 Magpie 应用内完成插件授权，然后回到 AI 设置选择实际返回的 workbuddy/* 模型。</p>}
          {auth.instructions && <p className="auth-instructions">{auth.instructions}</p>}
          {auth.paste_callback && auth.id && <Field label="粘贴回调 URL"><textarea rows={3} value={callbackUrl} onChange={(event) => setCallbackUrl(event.target.value)} placeholder="http:// 或 https://" /></Field>}
          {auth.paste_callback && <Button loading={saving} disabled={!callbackUrl.trim()} onClick={submitCallback}>提交回调并继续查询</Button>}
          {auth.supported && auth.id && !['done', 'failed', 'canceled'].includes(auth.state || '') && <Button variant="ghost" icon={<Square size={18} />} loading={saving} onClick={cancelAuth}>取消授权</Button>}
          {['done', 'failed', 'canceled'].includes(auth.state || '') && <Button variant="secondary" onClick={() => setAuth(null)}>关闭本次状态</Button>}
        </div>}
      </section>
      <Sheet open={routeEditorOpen} onClose={() => { setRouteEditorOpen(false); setEditing(null); setRouteForm({ id: '', name: '', members: '', routing: '', affinity: '' }); }} title={editing ? '编辑路由' : '添加路由'} wide footer={<Button size="large" loading={saving} disabled={!routeForm.name.trim() || !routeForm.members.trim()} onClick={saveRoute}>保存并重新读取</Button>}>
        <Field label="路由 ID"><input value={routeForm.id} onChange={(event) => setRouteForm((previous) => ({ ...previous, id: event.target.value }))} disabled={Boolean(editing)} /></Field>
        <Field label="名称"><input value={routeForm.name} onChange={(event) => setRouteForm((previous) => ({ ...previous, name: event.target.value }))} /></Field>
        <Field label="Members" hint="每行一项，按真实 provider/model[:effort] 或 group/id 顺序填写"><textarea rows={5} value={routeForm.members} onChange={(event) => setRouteForm((previous) => ({ ...previous, members: event.target.value }))} autoCapitalize="none" /></Field>
        <Field label="Routing（可选）"><input value={routeForm.routing} onChange={(event) => setRouteForm((previous) => ({ ...previous, routing: event.target.value }))} /></Field>
        <Field label="Affinity（可选）"><input value={routeForm.affinity} onChange={(event) => setRouteForm((previous) => ({ ...previous, affinity: event.target.value }))} /></Field>
      </Sheet>
    </main>
  );
}
