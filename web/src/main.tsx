import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './styles/home-refresh.css';
import './styles/records-settings.css';
import './styles/recognition-refresh.css';
import './styles/ro.css';
import './styles/ro-settings.css';
import './styles/ro-analytics.css';
import './styles/task-pages.css';
import './styles/nav-glass.css';
import './styles/popups.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
