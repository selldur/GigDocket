import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles/tokens.css';
import './styles/base.css';
import './styles/nav-pill.css';
import './styles/sheets.css';
import './styles/forms.css';
import './styles/filters.css';
import './styles/splits.css';
import './styles/cards.css';
import './styles/charts.css';
import './styles/maintenance.css';
import './styles/import.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
