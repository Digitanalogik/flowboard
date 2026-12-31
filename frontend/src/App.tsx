import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Columns3,
  LogIn,
  LogOut,
  Moon,
  Settings2,
  Sun,
  Users,
  Workflow,
} from 'lucide-react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { api, UNAUTHORIZED_EVENT } from './api';
import { Modal } from './components/Modal';
import { AssigneeManager, StateManager } from './components/Managers';
import { ToastProvider, useToasts } from './components/Toast';
import { ArchivePage } from './pages/Archive';
import { Board } from './pages/Board';
import type { SessionInfo } from './types';

type Theme = 'light' | 'dark';

/**
 * Session view shown when the API reports an enforced, unauthenticated
 * browser. Sign-in navigates to the backend's Authorization Code + PKCE
 * handshake, which returns to the same SPA route after minting the cookies.
 */
function SignInScreen() {
  const target =
    typeof window === 'undefined'
      ? '/board'
      : `${window.location.pathname}${window.location.search}`;
  return (
    <div className="app-shell">
      <main className="route-content">
        <section className="empty-state" aria-labelledby="signin-heading">
          <h1 id="signin-heading" className="page-heading">
            Sign in to Flowboard
          </h1>
          <p className="muted">
            Use your organisation account to view and edit the shared board.
          </p>
          <a className="button primary" href={api.loginUrl(target)}>
            <LogIn size={17} aria-hidden="true" />
            <span>Sign in</span>
          </a>
        </section>
      </main>
    </div>
  );
}

function initialTheme(): Theme {
  const stored = localStorage.getItem('flowboard-theme');
  if (stored === 'light' || stored === 'dark') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export default function App() {
  return (
    <ToastProvider>
      <AppContent />
    </ToastProvider>
  );
}

function AppContent() {
  const queryClient = useQueryClient();
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [manager, setManager] = useState<'assignees' | 'states' | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const { push } = useToasts();
  // A failing probe (trusted-LAN backend, older API, stubbed tests) is not an
  // authorization decision: the board renders and each data request still has
  // to pass the server guard. Only an explicit `authenticated: false` switches
  // the UI to the sign-in screen.
  const { data: session } = useQuery({
    queryKey: ['session'],
    queryFn: () => api.session(),
    retry: false,
    staleTime: 60_000,
  });
  const signedOut = session?.authenticated === false;
  const { data: activeTasks = [] } = useQuery({
    queryKey: ['tasks', false],
    queryFn: ({ signal }) => api.tasks(false, signal),
    enabled: !signedOut,
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('flowboard-theme', theme);
  }, [theme]);

  // BL-49: a sign-in the user cancelled at the provider returns here with a
  // marker instead of a dead-end JSON error page. Explain it once and remove
  // the marker so a reload does not repeat the message.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('signin') !== 'cancelled') return;
    url.searchParams.delete('signin');
    window.history.replaceState(
      {},
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
    push('error', 'Sign-in was cancelled.');
  }, [push]);

  // 401 from any request (board poll, mutation, refetch) clears cached board
  // data immediately and drops the UI back to the sign-in screen.
  useEffect(() => {
    const handleUnauthorized = () => {
      queryClient.setQueryData<SessionInfo>(['session'], {
        authenticated: false,
        mode: 'enforced',
        principal: null,
      });
      // Drop every cached board resource (states, assignees, tasks) but keep
      // the explicit signed-out session entry so no stale refetch re-auths.
      queryClient.removeQueries({
        predicate: query => query.queryKey[0] !== 'session',
      });
    };
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    return () =>
      window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
  }, [queryClient]);

  const signOut = async () => {
    setSigningOut(true);
    try {
      await api.logout();
    } catch {
      // A failed sign-out is not a sign-out: the session is still valid on the
      // server, so a reload would find the user signed in again. Keep the UI
      // signed in and say so instead of pretending the session ended.
      push('error', 'Sign out failed. Check your connection and try again.');
      setSigningOut(false);
      return;
    }
    queryClient.setQueryData<SessionInfo>(['session'], {
      authenticated: false,
      mode: 'enforced',
      principal: null,
    });
    queryClient.removeQueries({
      predicate: query => query.queryKey[0] !== 'session',
    });
    setSigningOut(false);
  };

  const notify = (message: string, error = false) =>
    push(error ? 'error' : 'success', message);

  if (signedOut) {
    return <SignInScreen />;
  }

  const principal =
    session?.mode === 'enforced' && session.authenticated
      ? session.principal
      : null;
  const signedInLabel = principal
    ? (principal.email ?? principal.actorId)
    : undefined;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark">
            <Columns3 size={21} />
          </span>
          <div>
            <strong>Flowboard</strong>
            <small>Shared workspace</small>
          </div>
        </div>
        <nav aria-label="Primary navigation">
          <NavLink to="/board">
            <Workflow size={17} />
            Board
          </NavLink>
          <NavLink to="/archive">
            <Archive size={17} />
            Archive
          </NavLink>
        </nav>
        <div className="header-actions">
          <button
            className="button ghost"
            aria-label="Assignees"
            onClick={() => setManager('assignees')}
          >
            <Users size={17} aria-hidden="true" />
            <span>Assignees</span>
          </button>
          <button
            className="button ghost"
            aria-label="Workflow"
            onClick={() => setManager('states')}
          >
            <Settings2 size={17} aria-hidden="true" />
            <span>Workflow</span>
          </button>
          {signedInLabel !== undefined && (
            <>
              <span className="muted session-identity" title={signedInLabel}>
                {signedInLabel.length > 18
                  ? `${signedInLabel.slice(0, 17)}…`
                  : signedInLabel}
              </span>
              <button
                className="button ghost"
                aria-label={`Sign out ${signedInLabel}`}
                disabled={signingOut}
                onClick={() => void signOut()}
              >
                <LogOut size={17} aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </>
          )}
          <button
            className="icon-button theme-toggle"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
          </button>
        </div>
      </header>
      <div className="route-content">
        <Routes>
          <Route path="/board" element={<Board notify={notify} />} />
          <Route path="/archive" element={<ArchivePage notify={notify} />} />
          <Route path="*" element={<Navigate to="/board" replace />} />
        </Routes>
      </div>
      {manager === 'assignees' && (
        <Modal title="Manage assignees" onClose={() => setManager(null)} wide>
          <AssigneeManager tasks={activeTasks} notify={notify} />
        </Modal>
      )}
      {manager === 'states' && (
        <Modal title="Manage workflow" onClose={() => setManager(null)} wide>
          <StateManager tasks={activeTasks} notify={notify} />
        </Modal>
      )}
    </div>
  );
}
