import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { Flowboard } from './Flowboard';
import { savedLanguage, speak } from './i18n/language';
import './styles.css';

/**
 * BL-50 multi-client convergence policy (parent `BL-26`, evidence `AUD-30`).
 *
 * - `refetchOnWindowFocus` (the v5 browser default, now explicit) makes a client
 *   that returns to the tab converge with a single request instead of waiting
 *   for its next poll.
 * - `refetchOnReconnect` covers dropped connections the same way.
 * - `refetchIntervalInBackground: false` keeps hidden tabs silent, so only the
 *   tab a user is actually watching polls.
 * - There is deliberately **no** client-wide `refetchInterval` default.
 *   `App.tsx` observes `['tasks', false]` for its manager modals and cannot see
 *   drag or draft state, so a global interval would keep polling through an
 *   active drag or an open task editor. The adaptive board poll and its pause
 *   gate live in `pages/Board.tsx`, next to `activeTaskId` and the editor draft.
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      refetchIntervalInBackground: false,
    },
  },
});

speak(savedLanguage());

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Flowboard />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);
