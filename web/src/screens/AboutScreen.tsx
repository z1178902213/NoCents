import { useApp } from '../AppContext';
import { Button, TopBar } from '../components/ui';

export function AboutScreen() {
  const { launcher, navigate, preferences } = useApp();
  return (
    <main className="page">
      <TopBar title="关于" back />
      <section className="about-brand"><img src={launcher.src} width="80" height="80" alt="" /><h2>智账</h2><p>版本 1.5.2（构建 27）</p></section>
      {preferences.demoMode && <p className="page-intro">示例模式</p>}
      <div className="page-action-row"><Button variant="secondary" onClick={() => navigate('server')}>服务器设置</Button><Button onClick={() => navigate('backup')}>备份与恢复</Button></div>
    </main>
  );
}
