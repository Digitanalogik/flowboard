// First, because it also replaces a Local Storage that the browser refuses.
import './storage';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HashRouter, MemoryRouter } from 'react-router-dom';
import App from '../App';
import '../styles.css';
import './demo.css';
import './theme.css';
import { Brand } from './Brand';
import { DemoBar } from './DemoBar';
import { answerInBrowser } from './server';

answerInBrowser();

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
});

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

/** False in a preview that shows the file inside another page (`srcdoc`). */
function hasOwnAddress(): boolean {
  try {
    const { origin, href } = window.location;
    new URL('/board', origin === 'null' ? href : origin);
    window.history.replaceState(window.history.state, '');
    return true;
  } catch {
    return false;
  }
}

// The view is in the address after `#`, so a static host needs no rewrite rule.
const Router = hasOwnAddress() ? HashRouter : MemoryRouter;
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Router>
        <App name="Todoviestin" brand={<Brand />} />
        <DemoBar />
      </Router>
    </QueryClientProvider>
  </StrictMode>
);
