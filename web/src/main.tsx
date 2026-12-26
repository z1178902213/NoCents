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
import './styles/appearance.css';
import './styles/pages.css';
import './styles/service-appearance.css';
import './styles/receipt-appearance.css';
import './styles/sheet-appearance.css';
import './styles/appearance-controls.css';
import './styles/aurora.css';
import './styles/dark.css';
import './styles/materials.css';
import './styles/visual-rhythm.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
