import { useApp } from '../AppContext';
import { BookManager } from '../components/BookManager';

/** Non-home entry points use the same modal without replacing the current page. */
export function BooksScreen() {
  const { route, goBack } = useApp();
  return <BookManager open initialCreate={route.id === 'new'} onClose={goBack} />;
}
