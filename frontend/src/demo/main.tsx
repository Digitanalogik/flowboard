// First, because it also replaces a Local Storage that the browser refuses.
import './storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HashRouter } from 'react-router-dom';
import App from '../App';
import '../styles.css';
import './demo.css';
import { DemoBar } from './DemoBar';
import { answerInBrowser } from './server';

answerInBrowser();

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
});

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

// The view is in the address after `#`, so a static host needs no rewrite rule.
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <App />
        <DemoBar />
      </HashRouter>
    </QueryClientProvider>
  </StrictMode>
);
