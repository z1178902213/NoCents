import { BookOpen, Database, Images, ShieldCheck } from 'lucide-react';
import { useApp } from '../AppContext';
import { Button, TopBar } from '../components/ui';

export function AboutScreen() {
  const { navigate, preferences } = useApp();
  return (
    <main className="page">
      <TopBar title="关于简账" back />
      <section className="about-brand"><span><BookOpen size={32} /></span><h1>简账</h1><p>个人 AI 记账 · 版本 1.0.0</p></section>
      <section className="card about-list">
        <div><Images size={22} /><span><strong>图片辅助录入</strong><span>选图后由真实服务器识别，候选确认后才入账。</span></span></div>
        <div><Database size={22} /><span><strong>独立数据源</strong><span>账本、账户、图片和统计按账本隔离，不做跨账本汇总。</span></span></div>
        <div><ShieldCheck size={22} /><span><strong>不内置密钥</strong><span>模型密钥与访问密钥由用户配置，示例数据不会上传。</span></span></div>
      </section>
      <section className="card info-card"><h2>当前模式</h2><p>{preferences.demoMode ? '正在查看本地示例账本。示例中的 AI 不会返回模拟识别结果。' : '正在使用真实服务器模式。连接状态与服务器地址可在服务器设置中检查。'}</p></section>
      <div className="page-action-row"><Button variant="secondary" onClick={() => navigate('server')}>服务器设置</Button><Button onClick={() => navigate('backup')}>备份与恢复</Button></div>
    </main>
  );
}
