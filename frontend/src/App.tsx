import { useCallback, useEffect, useState } from 'react';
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
import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { api, ApiError, UNAUTHORIZED_EVENT } from './api';
import { Modal } from './components/Modal';
import {
  AssigneeManager,
  StateManager,
  combineTaskCounts,
  type TaskCounts,
} from './components/Managers';
import { ToastProvider, useToasts } from './components/Toast';
import { ArchivePage } from './pages/Archive';
import { Board } from './pages/Board';
import type { SessionInfo, Task } from './types';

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
  const location = useLocation();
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
  // BL-17 / AUD-23: the shell used to fetch `['tasks', false]` on every route,
  // so opening `/archive` downloaded the whole active board for nothing. The
  // list is only needed on `/board` (where `pages/Board.tsx` also observes it)
  // or while a manager modal is open, because its deletion warnings count the
  // affected active and archived tasks.
  const managerOpen = manager !== null;
  const onBoard = location.pathname === '/board';
  const activeTasksQuery = useQuery({
    queryKey: ['tasks', false],
    queryFn: ({ signal }) => api.tasks(false, signal),
    enabled: !signedOut && (onBoard || managerOpen),
  });
  // `['tasks', true]` shares its cache key with `pages/Archive.tsx`, so an
  // open manager on `/archive` reuses the archive list instead of refetching.
  const archivedTasksQuery = useQuery({
    queryKey: ['tasks', true],
    queryFn: ({ signal }) => api.tasks(true, signal),
    enabled: !signedOut && managerOpen,
  });
  const taskCounts = combineTaskCounts({
    active: activeTasksQuery,
    archived: archivedTasksQuery,
  });
  // A deletion warning must not trust these cached lists: only the active list
  // is polled (by `pages/Board.tsx`), so a task archived or restored by another
  // client would otherwise drop out of both counts. Opening a warning therefore
  // refetches both lists and reports a failed or pending list as its own state
  // instead of reading it as zero tasks.
  const refreshTaskCounts = useCallback(async (): Promise<TaskCounts> => {
    try {
      await queryClient.refetchQueries({ queryKey: ['tasks'] });
    } catch {
      // `refetchQueries` swallows refetch errors by default; the query states
      // read below report the failure.
    }
    const source = (queryKey: readonly unknown[]) => {
      const state = queryClient.getQueryState<Task[]>(queryKey);
      return {
        data: state?.data,
        // A paused fetch (browser offline) returns from `refetchQueries`
        // without fetching, so it is still unchecked, not a fresh zero.
        isPending:
          !state ||
          state.status === 'pending' ||
          state.fetchStatus === 'paused',
        isError: state?.status === 'error',
      };
    };
    return combineTaskCounts({
      active: source(['tasks', false]),
      archived: source(['tasks', true]),
    });
  }, [queryClient]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('flowboard-theme', theme);
    // The media queries in index.html only cover the first paint. From here on
    // the app's own theme decides, which can differ from the system scheme.
    const surface = getComputedStyle(document.documentElement)
      .getPropertyValue('--surface')
      .trim();
    if (!surface) return;
    document
      .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
      .forEach(meta => {
        meta.content = surface;
      });
  }, [theme]);

  // Tells tabs, history entries and the app switcher apart.
  useEffect(() => {
    const page = signedOut
      ? 'Sign in'
      : location.pathname === '/archive'
        ? 'Archive'
        : 'Board';
    document.title = `${page} · Flowboard`;
  }, [location.pathname, signedOut]);

  // BL-49: a sign-in that ended at the provider returns here with a marker
  // instead of a dead-end JSON error page. Explain it once and remove the
  // marker so a reload does not repeat the message.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get('signin');
    if (outcome !== 'cancelled' && outcome !== 'failed') return;
    url.searchParams.delete('signin');
    window.history.replaceState(
      {},
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
    push(
      'error',
      outcome === 'cancelled'
        ? 'Sign-in was cancelled.'
        : 'Sign-in failed. Please try again.'
    );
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
    } catch (error) {
      // A 401 means the session already ended (expired or revoked elsewhere),
      // so there is nothing left to sign out: drop to the sign-in screen
      // quietly. Any other failure is real — the session is still valid on the
      // server, so keep the UI signed in and report it.
      const alreadyGone = error instanceof ApiError && error.status === 401;
      if (!alreadyGone) {
        push('error', 'Sign out failed. Check your connection and try again.');
        setSigningOut(false);
        return;
      }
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
          <AssigneeManager
            taskCounts={taskCounts}
            refreshTaskCounts={refreshTaskCounts}
            notify={notify}
          />
        </Modal>
      )}
      {manager === 'states' && (
        <Modal title="Manage workflow" onClose={() => setManager(null)} wide>
          <StateManager
            taskCounts={taskCounts}
            refreshTaskCounts={refreshTaskCounts}
            notify={notify}
          />
        </Modal>
      )}
    </div>
  );
}
