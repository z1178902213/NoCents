import { useEffect, useState } from 'react';
import { ChevronDown, Download, RefreshCw } from 'lucide-react';
import { useApp } from '../AppContext';
import { Button, TopBar } from '../components/ui';
import { HelpBubble } from '../components/HelpBubble';
import { cancelDownload, checkForUpdates, downloadUpdate, installUpdate, requestInstallPermission, useUpdates } from '../api/updates';
import { formatReleaseNotes, releaseUrl, updateState } from '../utils/appUpdates';
import '../styles/app-updates.css';

function UpdateCard() {
  const { build, release, phase, error, progress } = useUpdates();
  const [expanded, setExpanded] = useState(false);
  const state = release && updateState(release, build);
  const available = state === 'available';
  const pending = phase === 'downloading' || phase === 'cancelling';
  const checking = phase === 'checking';
  const notes = formatReleaseNotes(release?.body || '');
  const collapsed = pending || ['ready', 'permission', 'installing'].includes(phase);
  const toggleNotes = collapsed || state === 'current' || state === 'ahead';
  const showNotes = !toggleNotes || expanded;
  const title = checking ? '正在检查更新' : collapsed ? '更新至 ' + release?.version : available ? '发现新版本 ' + release?.version :
    state === 'missing' ? '新版本 ' + release?.version :
    state === 'current' ? '已是最新版本' : state === 'ahead' ? '当前版本较新' : '应用更新';

  return <section className="card app-update" aria-label="应用更新">
    <header>
      <h2 aria-live="polite">{title}</h2>
      <HelpBubble label="在线升级说明">安卓每天自动检查 GitHub 稳定版，点击下载后才会获取与本机同渠道的安装包。校验通过后由系统确认安装。检查更新不会发送账本信息。</HelpBubble>
      {release && !pending && phase !== 'installing' &&
        <button type="button" aria-label="重新检查更新" disabled={checking} onClick={() => void checkForUpdates()}>
          <RefreshCw aria-hidden size={17} className={checking ? 'spin' : ''} />
        </button>}
    </header>
    {error && <p role="alert">{error}</p>}
    {release && toggleNotes && notes.length > 0 &&
      <button type="button" className="release-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {state === 'ahead' ? '查看 ' + release.version + ' 更新内容' : '本次更新内容'}
        <ChevronDown size={17} aria-hidden />
      </button>}
    {release && showNotes && notes.length > 0 && <div className="release-notes">
      {notes.map(({ title, lines }, i) => <div key={i}>
        {title && <h3>{title}</h3>}
        <ul>{lines.map((line, j) => <li key={j}>{line}</li>)}</ul>
      </div>)}
    </div>}
    {state === 'missing' && <p>这个版本暂缺可验证的同渠道安装包，请稍后再检查。</p>}
    {!release && <Button variant="secondary" loading={checking} onClick={() => void checkForUpdates()}>
      {checking ? '连接 GitHub' : error ? '重新检查' : '检查更新'}
    </Button>}
    {release && build.id === 'web' && <a className="release-web" href={releaseUrl + '/tag/v' + release.version}
      target="_blank" rel="noopener noreferrer">在 GitHub 查看发布页</a>}
    {available && release?.asset && phase === 'idle' &&
      <Button icon={<Download size={18} aria-hidden />} onClick={() => { setExpanded(false); void downloadUpdate(); }}>
        下载更新 · {(release.asset.size / 1048576).toFixed(1)} MB
      </Button>}
    {pending && <div className="update-progress">
      <div><span>{phase === 'cancelling' ? '正在取消' : progress === 100 ? '正在校验安装包' : '正在下载 ' + progress + '%'}</span>
        <button type="button" disabled={phase === 'cancelling'} onClick={() => void cancelDownload()}>取消下载</button>
      </div>
      <progress aria-label="安装包下载进度" max="100" value={progress} />
    </div>}
    {phase === 'permission' && <>
      <p>校验已通过。请在系统设置中允许此应用安装更新，然后返回这里继续。</p>
      <Button onClick={() => void requestInstallPermission()}>去授权安装</Button>
    </>}
    {(phase === 'ready' || phase === 'installing') && <Button loading={phase === 'installing'}
      onClick={() => void installUpdate()}>{phase === 'installing' ? '正在验证' : '安装更新'}</Button>}
  </section>;
}

export function AboutScreen() {
  const { launcher, navigate, preferences } = useApp();
  const { build, release } = useUpdates();
  useEffect(() => { void checkForUpdates(false); }, []);
  return (
    <main className="page about-page">
      <TopBar title="关于智账" back />
      <section className={release && updateState(release, build) === 'available' ? 'about-brand compact-brand' : 'about-brand'}>
        <img src={launcher.src} width="72" height="72" alt="" />
        <h2>{build.id === 'cn.jianzhang.app.receiptqa' ? '智账新版' : '智账'}</h2>
        <p>版本 {build.version}（构建 {build.build}）</p>
      </section>
      {preferences.demoMode && <p className="page-intro">示例模式</p>}
      <UpdateCard />
      <div className="page-action-row"><Button variant="secondary" onClick={() => navigate('server')}>服务器设置</Button><Button variant="secondary" onClick={() => navigate('backup')}>备份与恢复</Button></div>
    </main>
  );
}
