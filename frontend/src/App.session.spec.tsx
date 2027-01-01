import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { BrowserRouter, useSearchParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { ApiError } from './api';
import type { SessionInfo } from './types';

const apiMocks = vi.hoisted(() => ({
  session: vi.fn(),
  logout: vi.fn(),
  loginUrl: (returnTo: string) =>
    `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`,
  tasks: vi.fn(),
  states: vi.fn(),
  assignees: vi.fn(),
}));

vi.mock('./api', async importOriginal => {
  const actual = await importOriginal<typeof import('./api')>();
  return { ...actual, api: apiMocks };
});

// Like the real board, the stub keeps its filters in the address. It also shows
// the address as the router knows it, which follows the browser's with a delay.
vi.mock('./pages/Board', () => ({
  Board: function BoardStub() {
    const [params, setParams] = useSearchParams();
    const search = () => {
      const next = new URLSearchParams(params);
      next.set('q', 'plan');
      setParams(next, { replace: true });
    };
    return (
      <div data-testid="board-stub">
        <span data-testid="router-search">{params.toString()}</span>
        <button onClick={search}>Search for plan</button>
      </div>
    );
  },
}));

vi.mock('./pages/Archive', () => ({
  ArchivePage: () => <div data-testid="archive-stub">Archive</div>,
}));

const signedOutSession: SessionInfo = {
  authenticated: false,
  mode: 'enforced',
  principal: null,
};

const signedInSession: SessionInfo = {
  authenticated: true,
  mode: 'enforced',
  principal: {
    actorId: 'oidc|ada',
    actorType: 'human',
    roles: ['viewer', 'member'],
    scopes: [],
    workspaceId: 'default',
    email: 'ada@example.test',
  },
};

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function renderApp(client: QueryClient, address = '/board') {
  window.history.replaceState({}, '', address);
  return render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>
  );
}

describe('App session UI (BL-49)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.tasks.mockResolvedValue([]);
    apiMocks.logout.mockResolvedValue(undefined);
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: () => ({
        matches: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
  });

  afterEach(cleanup);

  it('shows the sign-in screen for an explicit unauthenticated session', async () => {
    apiMocks.session.mockResolvedValue(signedOutSession);
    const client = makeClient();
    renderApp(client);
    expect(
      await screen.findByRole('heading', { name: 'Sign in to Flowboard' })
    ).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Sign in' });
    expect(link.getAttribute('href')).toMatch(/^\/api\/auth\/login\?returnTo=/);
    expect(screen.queryByTestId('board-stub')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /sign out/i })
    ).not.toBeInTheDocument();
  });

  it('renders the signed-in user and clears cached board data on sign-out', async () => {
    apiMocks.session.mockResolvedValue(signedInSession);
    const client = makeClient();
    renderApp(client);
    expect(await screen.findByTestId('board-stub')).toBeInTheDocument();
    expect(await screen.findByText('ada@example.test')).toBeInTheDocument();
    const signOut = await screen.findByRole('button', {
      name: 'Sign out ada@example.test',
    });
    client.setQueryData(['states'], [{ id: 'todo' }]);
    client.setQueryData(['tasks', false], [{ id: 't1' }]);

    fireEvent.click(signOut);

    expect(
      await screen.findByRole('heading', { name: 'Sign in to Flowboard' })
    ).toBeInTheDocument();
    expect(apiMocks.logout).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(['states'])).toBeUndefined();
    expect(client.getQueryData(['tasks', false])).toBeUndefined();
    expect(client.getQueryData<SessionInfo>(['session'])).toEqual(
      signedOutSession
    );
  });

  it('falls back to the board when the session probe fails', async () => {
    apiMocks.session.mockRejectedValue(new Error('Request failed (404)'));
    const client = makeClient();
    renderApp(client);
    expect(await screen.findByTestId('board-stub')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Sign in to Flowboard' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /sign out/i })
    ).not.toBeInTheDocument();
  });

  it('hides the identity and Sign out button in trusted-LAN mode', async () => {
    apiMocks.session.mockResolvedValue({
      authenticated: true,
      mode: 'disabled_trusted_lan',
      principal: {
        actorId: 'local-trusted-lan',
        actorType: 'human',
        roles: ['viewer', 'member', 'admin'],
        scopes: [],
        workspaceId: 'default',
      },
    });
    renderApp(makeClient());
    expect(await screen.findByTestId('board-stub')).toBeInTheDocument();
    // Auth is off: there is nobody to sign out, and the synthetic LAN actor id
    // is not a user name to show in the header.
    expect(
      screen.queryByRole('button', { name: /sign out/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('local-trusted-lan')).not.toBeInTheDocument();
  });

  it('keeps the user signed in and reports the failure when sign-out fails', async () => {
    apiMocks.session.mockResolvedValue(signedInSession);
    apiMocks.logout.mockRejectedValue(new Error('Request failed (503)'));
    const client = makeClient();
    renderApp(client);
    const signOut = await screen.findByRole('button', {
      name: 'Sign out ada@example.test',
    });

    fireEvent.click(signOut);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Sign out failed/i
    );
    expect(
      screen.queryByRole('heading', { name: 'Sign in to Flowboard' })
    ).not.toBeInTheDocument();
    expect(client.getQueryData<SessionInfo>(['session'])).toEqual(
      signedInSession
    );
  });

  it('explains a cancelled sign-in and strips the marker from the URL', async () => {
    apiMocks.session.mockResolvedValue(signedOutSession);
    renderApp(makeClient(), '/board?signin=cancelled');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Sign-in was cancelled/i
    );
    expect(window.location.search).toBe('');
  });

  it('signs out quietly when the session has already expired', async () => {
    apiMocks.session.mockResolvedValue(signedInSession);
    apiMocks.logout.mockRejectedValue(
      new ApiError('Authentication required', 401)
    );
    renderApp(makeClient());
    const signOut = await screen.findByRole('button', {
      name: 'Sign out ada@example.test',
    });

    fireEvent.click(signOut);

    expect(
      await screen.findByRole('heading', { name: 'Sign in to Flowboard' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports a failed sign-in distinctly from a cancellation', async () => {
    apiMocks.session.mockResolvedValue(signedOutSession);
    renderApp(makeClient(), '/board?signin=failed');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Sign-in failed/i
    );
    expect(window.location.search).toBe('');
  });

  it('keeps a refusal on the sign-in screen and offers another account', async () => {
    apiMocks.session.mockResolvedValue(signedOutSession);
    renderApp(makeClient(), '/board?q=plan&signin=denied');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /This account has no access/i
    );
    expect(
      screen.getByRole('heading', { name: 'Sign in to Flowboard' })
    ).toBeInTheDocument();
    // The next attempt returns to the same place, without the marker, and asks
    // the provider which account to use.
    const link = screen.getByRole('link', {
      name: 'Sign in with another account',
    });
    const href = new URL(link.getAttribute('href') ?? '', 'http://app.test');
    expect(href.pathname).toBe('/api/auth/login');
    expect(Object.fromEntries(href.searchParams)).toEqual({
      returnTo: '/board?q=plan',
      prompt: 'select_account',
    });
    expect(window.location.search).toBe('?q=plan');

    // Late answers from the board's own requests must not hide the reason.
    act(() => {
      window.dispatchEvent(new Event('flowboard:unauthorized'));
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      /This account has no access/i
    );
  });

  it('explains a refusal when a board request reports 401 before the session does', async () => {
    apiMocks.session.mockReturnValue(new Promise(() => undefined));
    renderApp(makeClient(), '/board?signin=denied');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('flowboard:unauthorized'));
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /This account has no access/i
    );
    expect(window.location.search).toBe('');
  });

  it('reports a refusal once in a toast while another account is signed in', async () => {
    apiMocks.session.mockResolvedValue(signedInSession);
    renderApp(makeClient(), '/board?signin=denied');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /That account has no access/i
    );
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByTestId('board-stub')).toBeInTheDocument();
    expect(window.location.search).toBe('');

    // The router has to forget the marker too, or the next filter brings it
    // back and a reload repeats the message.
    await waitFor(() =>
      expect(screen.getByTestId('router-search')).toBeEmptyDOMElement()
    );
    fireEvent.click(screen.getByRole('button', { name: 'Search for plan' }));
    expect(window.location.search).toBe('?q=plan');

    // That refusal is over: signing out later must not accuse this account.
    fireEvent.click(
      screen.getByRole('button', { name: 'Sign out ada@example.test' })
    );
    expect(
      await screen.findByRole('link', { name: 'Sign in' })
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/This account has no access/i)
    ).not.toBeInTheDocument();
  });

  it('ignores a marker it does not know', async () => {
    apiMocks.session.mockResolvedValue(signedOutSession);
    renderApp(makeClient(), '/board?signin=constructor');
    expect(
      await screen.findByRole('link', { name: 'Sign in' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('drops to the sign-in screen and clears the cache on a 401 event', async () => {
    apiMocks.session.mockResolvedValue(signedInSession);
    const client = makeClient();
    renderApp(client);
    expect(await screen.findByText('ada@example.test')).toBeInTheDocument();
    client.setQueryData(['tasks', true], [{ id: 'archived' }]);

    act(() => {
      window.dispatchEvent(new Event('flowboard:unauthorized'));
    });

    expect(
      await screen.findByRole('heading', { name: 'Sign in to Flowboard' })
    ).toBeInTheDocument();
    expect(client.getQueryData(['tasks', true])).toBeUndefined();
  });
});
