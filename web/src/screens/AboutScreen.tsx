import { BookOpen, Database, Images, ShieldCheck } from 'lucide-react';
import { useApp } from '../AppContext';
import { Button, TopBar } from '../components/ui';

export function AboutScreen() {
  const { navigate, preferences } = useApp();
  return (
    <main className="page">
      <TopBar title="关于" back />
      <section className="about-brand"><span><BookOpen size={32} /></span><h2>简账</h2><p>个人 AI 记账 · 版本 1.0.7</p></section>
      <section className="card about-list">
        <div><Images size={22} /><span><strong>图片辅助录入</strong><span>选图后由真实服务器识别，候选确认后才入账。</span></span></div>
        <div><Database size={22} /><span><strong>独立数据源</strong><span>账本、账户、图片和统计按账本隔离，不做跨账本汇总。</span></span></div>
        <div><ShieldCheck size={22} /><span><strong>连接密钥</strong><span>模型密钥保存在服务器，设备上保存访问密钥。</span></span></div>
      </section>
      {preferences.demoMode && <p className="page-intro">当前为本地示例模式。</p>}
      <div className="page-action-row"><Button variant="secondary" onClick={() => navigate('server')}>服务器设置</Button><Button onClick={() => navigate('backup')}>备份与恢复</Button></div>
    </main>
  );
}
