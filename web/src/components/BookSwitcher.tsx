import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useApp } from '../AppContext';
import { BookManager } from './BookManager';

export function BookSwitcher() {
  const { book, preferences } = useApp();
  const [open, setOpen] = useState(false);
  const bookName = book?.name || (preferences.demoMode ? '示例账本' : '选择账本');
  return <>
    <button className="book-switcher" type="button" data-no-page-swipe aria-label={`切换账本：${bookName}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <strong>{bookName}</strong>
      <ChevronDown size={14} aria-hidden />
    </button>
    {open && <BookManager open onClose={() => setOpen(false)} />}
  </>;
}
