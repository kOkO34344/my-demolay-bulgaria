import './styles/fonts.css';
import './styles/globals.css';
import './i18n';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import { AppProviders } from './app/providers';
import { initMonitoring, reportError } from './lib/monitoring';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

void initMonitoring(import.meta.env);

createRoot(container, {
  onUncaughtError: (error, info) => reportError(error, { componentStack: info.componentStack }),
  onCaughtError: (error, info) => reportError(error, { componentStack: info.componentStack }),
  onRecoverableError: (error, info) => reportError(error, { componentStack: info.componentStack }),
}).render(
  <StrictMode>
    <AppProviders>
      <App />
    </AppProviders>
  </StrictMode>,
);
