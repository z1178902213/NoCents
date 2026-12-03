import { useState } from 'react';
import { BookOpen, Check, ChevronDown, Plus, Settings2 } from 'lucide-react';
import { useApp } from '../AppContext';
import { Button, IconButton, Sheet } from './ui';

export function BookSwitcher() {
  const { books, book, switchBook, navigate, preferences } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="book-switcher" type="button" onClick={() => setOpen(true)}>
        <span className="ro-book-dot" aria-hidden />
        <strong>{book?.name || (preferences.demoMode ? '示例账本' : '选择账本')}</strong>
        {book && <span className="ro-book-currency">{book.currency}</span>}
        <ChevronDown size={14} aria-hidden />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="切换账本">
        <div className="book-list">
          {books.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`book-option ${item.id === book?.id ? 'selected' : ''}`}
              onClick={() => {
                switchBook(item.id);
                setOpen(false);
              }}
            >
              <span className="book-mark"><BookOpen size={20} /></span>
              <span><strong>{item.name}</strong><span>{item.currency}</span></span>
              {item.id === book?.id && <Check size={22} />}
            </button>
          ))}
        </div>
        <div className="sheet-action-row">
          <Button variant="secondary" icon={<Plus size={20} />} onClick={() => { setOpen(false); navigate('books', 'new'); }}>新建账本</Button>
          <IconButton label="管理账本" onClick={() => { setOpen(false); navigate('books'); }}><Settings2 size={22} /></IconButton>
        </div>
      </Sheet>
    </>
  );
}
