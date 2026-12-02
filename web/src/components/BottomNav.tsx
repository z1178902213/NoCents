import { useRef } from 'react';
import { ChartNoAxesColumnIncreasing, House, List, Plus, Settings } from 'lucide-react';
import { useApp } from '../AppContext';
import type { MainPage } from '../types';

const items = [
  { id: 'home' as const, label: '首页', icon: House },
  { id: 'records' as const, label: '明细', icon: List },
  { id: 'report' as const, label: '分析', icon: ChartNoAxesColumnIncreasing },
  { id: 'settings' as const, label: '设置', icon: Settings },
];

export function BottomNav({ current }: { current: MainPage }) {
  const { navigate, book, loading, startRecognition } = useApp();
  const images = useRef<HTMLInputElement>(null);
  return (
    <>
      <nav className="bottom-nav" aria-label="主导航">
        {items.map((item, index) => {
          const Icon = item.icon;
          return (
            <button type="button" key={item.id} className={current === item.id ? 'active' : ''}
              style={{ gridColumn: index < 2 ? index + 1 : index + 2 }}
              aria-current={current === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}>
              <Icon size={25} strokeWidth={current === item.id ? 2.2 : 1.8} aria-hidden />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button type="button" className="nav-add" disabled={loading}
          onClick={() => book ? images.current?.click() : navigate('books', 'new')}>
          <span className="nav-add-icon"><Plus size={30} strokeWidth={2.2} aria-hidden /></span>
          <span>记一笔</span>
        </button>
      </nav>
      <input ref={images} className="visually-hidden" type="file" accept="image/*" multiple
        onChange={event => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) void startRecognition(files).catch(() => undefined);
        }} />
    </>
  );
}
