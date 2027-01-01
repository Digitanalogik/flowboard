import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import type { Assignee, SessionInfo, WorkflowState } from './types';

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

vi.mock('./pages/Board', () => ({
  Board: () => <div data-testid="board-stub">Board</div>,
}));

vi.mock('./pages/Archive', () => ({
  ArchivePage: () => <div data-testid="archive-stub">Archive</div>,
}));

const trustedLanSession: SessionInfo = {
  authenticated: true,
  mode: 'disabled_trusted_lan',
  principal: {
    actorId: 'local-trusted-lan',
    actorType: 'human',
    roles: ['viewer', 'member', 'admin'],
    scopes: [],
    workspaceId: 'default',
  },
};

const stamp = {
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const todo: WorkflowState = {
  id: 'todo',
  name: 'To do',
  color: '#2563eb',
  position: 0,
  isCompletionState: false,
  ...stamp,
};

const ada: Assignee = {
  id: 'p1',
  name: 'Ada',
  avatarColor: '#6366f1',
  ...stamp,
};

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function renderApp(client: QueryClient, path: string) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('App lazy task loading (BL-17, AUD-23)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.session.mockResolvedValue(trustedLanSession);
    apiMocks.logout.mockResolvedValue(undefined);
    apiMocks.tasks.mockResolvedValue([]);
    apiMocks.states.mockResolvedValue([todo]);
    apiMocks.assignees.mockResolvedValue([ada]);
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

  it('does not request active tasks on /archive until a manager modal opens', async () => {
    renderApp(makeClient(), '/archive');
    expect(await screen.findByTestId('archive-stub')).toBeInTheDocument();
    await act(async () => {
      await Promise.resolve();
    });
    expect(apiMocks.tasks).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Assignees' }));
    expect(
      await screen.findByRole('dialog', { name: 'Manage assignees' })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.tasks.mock.calls.map(call => call[0]).sort()).toEqual([
        false,
        true,
      ])
    );
  });

  it('loads active tasks on /board without archived counts until a manager opens', async () => {
    renderApp(makeClient(), '/board');
    expect(await screen.findByTestId('board-stub')).toBeInTheDocument();
    await waitFor(() => expect(apiMocks.tasks).toHaveBeenCalledTimes(1));
    expect(apiMocks.tasks.mock.calls[0][0]).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Workflow' }));
    expect(
      await screen.findByRole('dialog', { name: 'Manage workflow' })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.tasks.mock.calls.some(call => call[0] === true)).toBe(
        true
      )
    );
  });

  it('surfaces unknown task counts instead of zero when the task requests fail', async () => {
    apiMocks.tasks.mockRejectedValue(new Error('Request failed (503)'));
    apiMocks.assignees.mockResolvedValue([ada]);
    renderApp(makeClient(), '/archive');
    expect(await screen.findByTestId('archive-stub')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Assignees' }));
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    expect(dialog).toHaveTextContent('Task counts could not be loaded');
    expect(dialog).not.toHaveTextContent('0 assigned');
  });
});
