import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './utils/Logger';
import { uiLogger } from './utils/UILogger';
import { ErrorBoundary } from './components/ErrorBoundary';

uiLogger.init();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
