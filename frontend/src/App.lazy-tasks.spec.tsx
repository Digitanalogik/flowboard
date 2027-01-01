import {
  QueryClient,
  QueryClientProvider,
  onlineManager,
} from '@tanstack/react-query';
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
import type { Assignee, SessionInfo, Task, WorkflowState } from './types';

const apiMocks = vi.hoisted(() => ({
  session: vi.fn(),
  logout: vi.fn(),
  loginUrl: (returnTo: string) =>
    `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`,
  tasks: vi.fn(),
  states: vi.fn(),
  assignees: vi.fn(),
  deleteState: vi.fn(),
  deleteAssignee: vi.fn(),
  updateState: vi.fn(),
  updateAssignee: vi.fn(),
  createState: vi.fn(),
  createAssignee: vi.fn(),
  reorderStates: vi.fn(),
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

const emptyOne: WorkflowState = {
  id: 'e1',
  name: 'Empty One',
  color: '#f59e0b',
  position: 1,
  isCompletionState: false,
  ...stamp,
};

const ada: Assignee = {
  id: 'p1',
  name: 'Ada',
  avatarColor: '#6366f1',
  ...stamp,
};

function taskFixture(
  id: string,
  state: WorkflowState,
  archivedAt: string | null = null
): Task {
  return {
    id,
    title: `Task ${id}`,
    description: '',
    stateId: state.id,
    state,
    assigneeId: ada.id,
    assignee: ada,
    priority: 'MEDIUM',
    dueDate: null,
    position: 0,
    version: 1,
    archivedAt,
    ...stamp,
  };
}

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
    apiMocks.states.mockResolvedValue([todo, emptyOne]);
    apiMocks.assignees.mockResolvedValue([ada]);
    apiMocks.deleteState.mockResolvedValue(undefined);
    apiMocks.deleteAssignee.mockResolvedValue(undefined);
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

  it('counts a task archived by another client instead of calling the column empty', async () => {
    let active = [taskFixture('t1', emptyOne)];
    let archived: Task[] = [];
    apiMocks.tasks.mockImplementation(async (isArchived: boolean) =>
      isArchived ? archived : active
    );
    const client = makeClient();
    renderApp(client, '/board');
    await screen.findByTestId('board-stub');
    fireEvent.click(screen.getByRole('button', { name: 'Workflow' }));
    await screen.findByLabelText('Name for Empty One');
    await waitFor(() =>
      expect(apiMocks.tasks.mock.calls.some(call => call[0] === true)).toBe(
        true
      )
    );

    // Another client archives the task; only the active list is polled.
    active = [];
    archived = [taskFixture('t1', emptyOne, '2026-10-02T00:00:00Z')];
    await act(async () => {
      await client.refetchQueries({ queryKey: ['tasks', false] });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent(
      'Move 1 archived task(s) before deleting “Empty One”'
    );
    expect(
      screen.queryByRole('alertdialog', { name: 'Delete workflow state' })
    ).not.toBeInTheDocument();
  });

  it('never calls a state empty when only the archived list fails', async () => {
    apiMocks.tasks.mockImplementation(async (isArchived: boolean) => {
      if (isArchived) throw new Error('Request failed (503)');
      return [];
    });
    renderApp(makeClient(), '/board');
    await screen.findByTestId('board-stub');
    fireEvent.click(screen.getByRole('button', { name: 'Workflow' }));
    await screen.findByLabelText('Name for Empty One');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent('Task counts could not be loaded');
    expect(box).not.toHaveTextContent('Delete the empty');
  });

  it('never calls a state empty when only the active list fails', async () => {
    apiMocks.tasks.mockImplementation(async (isArchived: boolean) => {
      if (!isArchived) throw new Error('Request failed (503)');
      return [];
    });
    renderApp(makeClient(), '/board');
    await screen.findByTestId('board-stub');
    fireEvent.click(screen.getByRole('button', { name: 'Workflow' }));
    await screen.findByLabelText('Name for Empty One');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent('Task counts could not be loaded');
    expect(box).not.toHaveTextContent('Delete the empty');
  });

  it('counts an archived task in the assignee warning after another client archives it', async () => {
    let active = [taskFixture('t1', emptyOne)];
    let archived: Task[] = [];
    apiMocks.tasks.mockImplementation(async (isArchived: boolean) =>
      isArchived ? archived : active
    );
    const client = makeClient();
    renderApp(client, '/board');
    await screen.findByTestId('board-stub');
    fireEvent.click(screen.getByRole('button', { name: 'Assignees' }));
    await screen.findByLabelText('Name for Ada');
    await waitFor(() =>
      expect(apiMocks.tasks.mock.calls.some(call => call[0] === true)).toBe(
        true
      )
    );

    active = [];
    archived = [taskFixture('t1', emptyOne, '2026-10-02T00:00:00Z')];
    await act(async () => {
      await client.refetchQueries({ queryKey: ['tasks', false] });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    expect(dialog).toHaveTextContent(
      '1 archived task will also become Unassigned.'
    );
    expect(dialog).not.toHaveTextContent('No archived tasks');
  });

  it('does not query task lists after a signed-out session settles', async () => {
    apiMocks.session.mockResolvedValue({
      authenticated: false,
      mode: 'enforced',
      principal: null,
    });
    const client = makeClient();
    renderApp(client, '/board');
    expect(
      await screen.findByRole('heading', { name: 'Sign in to Flowboard' })
    ).toBeInTheDocument();
    const initialCalls = apiMocks.tasks.mock.calls.length;
    await act(async () => {
      await client.refetchQueries({ queryKey: ['tasks'] });
    });
    expect(apiMocks.tasks).toHaveBeenCalledTimes(initialCalls);
  });

  it('treats a paused offline count refresh as unchecked instead of empty', async () => {
    renderApp(makeClient(), '/board');
    await screen.findByTestId('board-stub');
    fireEvent.click(screen.getByRole('button', { name: 'Workflow' }));
    await screen.findByLabelText('Name for Empty One');
    await waitFor(() =>
      expect(apiMocks.tasks.mock.calls.some(call => call[0] === true)).toBe(
        true
      )
    );

    // Offline: the refresh pauses without fetching, so the cached counts must
    // not pass as a fresh check.
    onlineManager.setOnline(false);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
      const box = await screen.findByRole('alertdialog', {
        name: 'Choose task destination',
      });
      await waitFor(() =>
        expect(box).toHaveTextContent('Task counts are still loading')
      );
      expect(box).not.toHaveTextContent('Delete the empty');
      expect(
        screen.queryByRole('alertdialog', { name: 'Delete workflow state' })
      ).not.toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });
});
