import { useRef } from 'react';
import { ChartNoAxesColumnIncreasing, CreditCard, House, Plus, UserRound } from 'lucide-react';
import { useApp } from '../AppContext';
import type { MainPage } from '../types';

const items = [
  { id: 'home' as const, label: '概览', icon: House },
  { id: 'report' as const, label: '统计', icon: ChartNoAxesColumnIncreasing },
  { id: 'accounts' as const, label: '资产', icon: CreditCard },
  { id: 'settings' as const, label: '我的', icon: UserRound },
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
              <Icon size={19} strokeWidth={current === item.id ? 2.2 : 2} aria-hidden />
              <span>{item.label}</span>
            </button>
          );
        })}
        <button type="button" className="nav-add" disabled={loading} aria-label="记一笔"
          onClick={() => book ? images.current?.click() : navigate('books', 'new')}>
          <Plus size={24} strokeWidth={2.5} aria-hidden />
        </button>
      </nav>
      <input ref={images} className="visually-hidden" tabIndex={-1} aria-hidden="true" type="file" accept="image/*" multiple
        onChange={event => {
          const files = Array.from(event.target.files || []);
          event.target.value = '';
          if (files.length) void startRecognition(files).catch(() => undefined);
        }} />
    </>
  );
}
