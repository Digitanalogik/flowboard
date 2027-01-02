import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Columns3,
  FileJson,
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
  useNavigate,
} from 'react-router-dom';
import { api, ApiError, UNAUTHORIZED_EVENT } from './api';
import { ManageServerBoard } from './components/ManageServerBoard';
import { Modal } from './components/Modal';
import {
  AssigneeManager,
  StateManager,
  combineTaskCounts,
  type TaskCounts,
} from './components/Managers';
import { ToastProvider, useToasts } from './components/Toast';
import { t } from './i18n';
import { ArchivePage } from './pages/Archive';
import { Board } from './pages/Board';
import type { SessionInfo, Task } from './types';

type Theme = 'light' | 'dark';

/**
 * A sign-in that ends without a session comes back with this query parameter
 * instead of a dead-end JSON error page.
 */
const SIGN_IN_MARKER = 'signin';
const SIGN_IN_TOASTS = new Map([
  ['cancelled', () => t('Sign-in was cancelled.')],
  ['denied', () => t('That account has no access to this board.')],
  ['failed', () => t('Sign-in failed. Please try again.')],
]);

function signInOutcome(): string | null {
  return new URLSearchParams(window.location.search).get(SIGN_IN_MARKER);
}

function addressWithoutMarker(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete(SIGN_IN_MARKER);
  return `${url.pathname}${url.search}`;
}

/**
 * Session view shown when the API reports an enforced, unauthenticated
 * browser. Sign-in navigates to the backend's Authorization Code + PKCE
 * handshake, which returns to the same SPA route after minting the cookies.
 */
function SignInScreen({ languageSwitch }: { languageSwitch: ReactNode }) {
  // Remembered while this screen is open: the marker leaves the address at
  // once, but the person needs the reason until they act on it.
  const [denied] = useState(() => signInOutcome() === 'denied');
  const signInUrl = api.loginUrl(addressWithoutMarker());
  return (
    <div className="app-shell">
      <main className="route-content">
        <section className="empty-state" aria-labelledby="signin-heading">
          <h1 id="signin-heading" className="page-heading">
            {t('Sign in to Flowboard')}
          </h1>
          {denied ? (
            <p className="inline-error" role="alert">
              {t(
                'This account has no access to the board. Ask the person who runs Flowboard to add you, or use another account.'
              )}
            </p>
          ) : (
            <p className="muted">
              {t(
                'Use your organisation account to view and edit the shared board.'
              )}
            </p>
          )}
          {/* A provider such as Google would otherwise sign the refused
              account in again without asking. */}
          <a
            className="button primary"
            href={denied ? `${signInUrl}&prompt=select_account` : signInUrl}
          >
            <LogIn size={17} aria-hidden="true" />
            <span>
              {denied ? t('Sign in with another account') : t('Sign in')}
            </span>
          </a>
          {languageSwitch}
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

/** What another edition of the app, such as `src/demo`, can change. */
interface Edition {
  /** The name in page titles. */
  name?: string;
  /** Replaces the logo and the name in the header. */
  brand?: ReactNode;
  languageSwitch?: ReactNode;
  /** False when the edition has its own place for export and import. */
  managesBoard?: boolean;
}

export default function App(edition: Edition) {
  return (
    <ToastProvider>
      <AppContent {...edition} />
    </ToastProvider>
  );
}

function AppContent({
  name = 'Flowboard',
  brand,
  languageSwitch,
  managesBoard = true,
}: Edition) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [manager, setManager] = useState<
    'assignees' | 'states' | 'board' | null
  >(null);
  const [signingOut, setSigningOut] = useState(false);
  const { push } = useToasts();
  // A failing probe (trusted-LAN backend, older API, stubbed tests) is not an
  // authorization decision: the board renders and each data request still has
  // to pass the server guard. Only an explicit `authenticated: false` switches
  // the UI to the sign-in screen.
  const { data: session, isPending: sessionPending } = useQuery({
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
  const managerOpen = manager === 'assignees' || manager === 'states';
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
    const chrome = getComputedStyle(document.documentElement)
      .getPropertyValue('--chrome')
      .trim();
    if (!chrome) return;
    document
      .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
      .forEach(meta => {
        meta.content = chrome;
      });
  }, [theme]);

  // Tells tabs, history entries and the app switcher apart.
  const page = signedOut
    ? t('Sign in')
    : location.pathname === '/archive'
      ? t('Archive')
      : t('Board');
  useEffect(() => {
    document.title = `${page} · ${name}`;
  }, [name, page]);

  // Explain a failed sign-in once, and take the marker out of the address so
  // that a reload does not repeat it. The router does the removal, because it
  // would otherwise put the marker back with the next filter.
  useEffect(() => {
    const outcome = signInOutcome();
    const message = SIGN_IN_TOASTS.get(outcome ?? '');
    if (message === undefined) return;
    // The sign-in screen explains a refusal itself. The board opens instead
    // when another account is still signed in, so wait for the session.
    if (outcome === 'denied' && sessionPending) return;
    navigate(addressWithoutMarker(), { replace: true });
    if (outcome === 'denied' && signedOut) return;
    push('error', message());
  }, [navigate, push, sessionPending, signedOut]);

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
        push(
          'error',
          t('Sign out failed. Check your connection and try again.')
        );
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
    return <SignInScreen languageSwitch={languageSwitch} />;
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
        {brand ?? (
          <div className="brand">
            <span className="brand-mark">
              <Columns3 size={21} />
            </span>
            <div>
              <strong>{name}</strong>
              <small>{t('Shared workspace')}</small>
            </div>
          </div>
        )}
        <nav aria-label={t('Primary navigation')}>
          <NavLink to="/board">
            <Workflow size={17} />
            {t('Board')}
          </NavLink>
          <NavLink to="/archive">
            <Archive size={17} />
            {t('Archive')}
          </NavLink>
        </nav>
        <div className={`header-actions ${managesBoard ? 'is-full' : ''}`}>
          <button
            className="button ghost"
            aria-label={t('Assignees')}
            onClick={() => setManager('assignees')}
          >
            <Users size={17} aria-hidden="true" />
            <span>{t('Assignees')}</span>
          </button>
          <button
            className="button ghost"
            aria-label={t('Workflow')}
            onClick={() => setManager('states')}
          >
            <Settings2 size={17} aria-hidden="true" />
            <span>{t('Workflow')}</span>
          </button>
          {managesBoard && (
            <button
              className="button ghost"
              aria-label={t('Manage board')}
              onClick={() => setManager('board')}
            >
              <FileJson size={17} aria-hidden="true" />
              <span>{t('Manage')}</span>
            </button>
          )}
          {signedInLabel !== undefined && (
            <>
              <span className="muted session-identity" title={signedInLabel}>
                {signedInLabel.length > 18
                  ? `${signedInLabel.slice(0, 17)}…`
                  : signedInLabel}
              </span>
              <button
                className="button ghost"
                aria-label={t('Sign out {name}', { name: signedInLabel })}
                disabled={signingOut}
                onClick={() => void signOut()}
              >
                <LogOut size={17} aria-hidden="true" />
                <span>{t('Sign out')}</span>
              </button>
            </>
          )}
          {languageSwitch}
          <button
            className="icon-button theme-toggle"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={
              theme === 'dark'
                ? t('Switch to light theme')
                : t('Switch to dark theme')
            }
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
      {manager === 'board' && (
        <ManageServerBoard
          languageSwitch={languageSwitch}
          // The server decides. This only hides a button that it would refuse.
          canImport={!principal || principal.roles.includes('admin')}
          onClose={() => setManager(null)}
          notify={notify}
        />
      )}
      {manager === 'assignees' && (
        <Modal
          title={t('Manage assignees')}
          onClose={() => setManager(null)}
          wide
        >
          <AssigneeManager
            taskCounts={taskCounts}
            refreshTaskCounts={refreshTaskCounts}
            notify={notify}
          />
        </Modal>
      )}
      {manager === 'states' && (
        <Modal
          title={t('Manage workflow')}
          onClose={() => setManager(null)}
          wide
        >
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
