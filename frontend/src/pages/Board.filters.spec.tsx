import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assignee, Task, WorkflowState } from '../types';
import { Board } from './Board';

const apiMocks = vi.hoisted(() => ({
  states: vi.fn(),
  assignees: vi.fn(),
  tasks: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  moveTask: vi.fn(),
  archiveTask: vi.fn(),
  deleteTask: vi.fn(),
}));

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return { ...actual, api: { ...actual.api, ...apiMocks } };
});

vi.mock('@dnd-kit/core', async () => {
  const React = await import('react');
  const actual =
    await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    DndContext: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', { 'data-testid': 'dnd-context' }, children),
    DragOverlay: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', { 'data-testid': 'drag-overlay' }, children),
    KeyboardSensor: class KeyboardSensor {},
    MouseSensor: class MouseSensor {},
    TouchSensor: class TouchSensor {},
    useDroppable: vi.fn(() => ({ isOver: false, setNodeRef: vi.fn() })),
    useSensor: vi.fn(() => ({})),
    useSensors: vi.fn((...sensors: unknown[]) => sensors),
  };
});

vi.mock('@dnd-kit/sortable', async () => {
  const React = await import('react');
  return {
    SortableContext: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    useSortable: vi.fn(() => ({
      attributes: {},
      isDragging: false,
      listeners: {},
      setNodeRef: vi.fn(),
      setActivatorNodeRef: vi.fn(),
      transform: null,
      transition: undefined,
    })),
  };
});

const todo: WorkflowState = {
  id: 'todo',
  name: 'To do',
  color: '#2563eb',
  position: 0,
  isCompletionState: false,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};
const done: WorkflowState = {
  id: 'done',
  name: 'Done',
  color: '#16a34a',
  position: 1,
  isCompletionState: true,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};
const alice: Assignee = {
  id: 'alice',
  name: 'Alice',
  avatarColor: '#2563eb',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

function task(
  id: string,
  title: string,
  state: WorkflowState,
  overrides: Partial<Task> = {}
): Task {
  return {
    id,
    title,
    description: '',
    stateId: state.id,
    state,
    assigneeId: null,
    assignee: null,
    priority: 'MEDIUM',
    dueDate: null,
    position: 0,
    version: 1,
    archivedAt: null,
    createdAt: '2026-09-29T12:00:00.000Z',
    updatedAt: '2026-09-29T12:00:00.000Z',
    ...overrides,
  };
}

const tasks: Task[] = [
  task('task-a', 'Alpha task', todo, {
    description: 'first',
    priority: 'HIGH',
  }),
  task('task-b', 'Beta task', todo, {
    assigneeId: alice.id,
    assignee: alice,
    priority: 'HIGH',
    position: 1,
  }),
  task('task-c', 'Alpha done', done, { priority: 'HIGH' }),
  task('task-d', 'Gamma', todo, {
    description: 'Alpha mention',
    priority: 'LOW',
    position: 2,
  }),
];

function renderBoard(initialEntry = '/board') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const notify = vi.fn();
  const router = createMemoryRouter(
    [{ path: '/board', element: <Board notify={notify} /> }],
    { initialEntries: [initialEntry] }
  );
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  return { ...view, client, notify, router };
}

describe('Board URL filters', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.states.mockResolvedValue([todo, done]);
    apiMocks.assignees.mockResolvedValue([alice]);
    apiMocks.tasks.mockResolvedValue(tasks);
  });

  it('hydrates all four filters from the URL and applies AND semantics including Unassigned', async () => {
    renderBoard('/board?q=alpha&state=todo&assignee=unassigned&priority=HIGH');
    await screen.findByRole('main', { name: 'Kanban board' });

    expect(screen.getByLabelText('Search title and description')).toHaveValue(
      'alpha'
    );
    expect(screen.getByLabelText('Filter by state')).toHaveValue('todo');
    expect(screen.getByLabelText('Filter by assignee')).toHaveValue(
      'unassigned'
    );
    expect(screen.getByLabelText('Filter by priority')).toHaveValue('HIGH');
    expect(screen.getByText('1 shown')).toBeInTheDocument();
    expect(
      document.querySelector('[data-state-id="todo"]')
    ).toBeInTheDocument();
    expect(
      document.querySelector('[data-state-id="done"]')
    ).not.toBeInTheDocument();
    expect(screen.getByText('Alpha task')).toBeInTheDocument();
    expect(screen.queryByText('Beta task')).not.toBeInTheDocument();
  });

  it('shows the whole board when its filters name rows that are gone', async () => {
    const { client } = renderBoard('/board?state=todo&assignee=alice');
    await screen.findByText('1 shown');

    // Somebody else imports a board, and every row gets a new id.
    const next = { ...todo, id: 'new-todo' };
    apiMocks.states.mockResolvedValue([next]);
    apiMocks.assignees.mockResolvedValue([{ ...alice, id: 'new-alice' }]);
    apiMocks.tasks.mockResolvedValue([task('new-task', 'Imported', next)]);
    await client.refetchQueries();

    expect(await screen.findByText('Imported')).toBeInTheDocument();
    expect(screen.getByLabelText('Filter by state')).toHaveValue('');
    expect(screen.getByLabelText('Filter by assignee')).toHaveValue('');
    // Nothing is filtered, so cards can be dragged again.
    expect(screen.queryByText(/Dragging is paused/)).not.toBeInTheDocument();
  });

  it('stores search updates on the URL while preserving other filters', async () => {
    const { router } = renderBoard(
      '/board?q=alpha&state=todo&assignee=unassigned&priority=HIGH&extra=keep'
    );
    await screen.findByRole('main', { name: 'Kanban board' });
    const search = screen.getByLabelText('Search title and description');

    fireEvent.change(search, { target: { value: 'beta' } });

    await waitFor(() =>
      expect(router.state.location.search).toContain('q=beta')
    );
    expect(search).toHaveValue('beta');
    const params = new URLSearchParams(router.state.location.search);
    expect(params.get('state')).toBe('todo');
    expect(params.get('assignee')).toBe('unassigned');
    expect(params.get('priority')).toBe('HIGH');
    expect(params.get('extra')).toBe('keep');
    expect(router.state.historyAction).toBe('REPLACE');
    expect(screen.getByText('0 shown')).toBeInTheDocument();
  });

  it('updates select filters in place without dropping unrelated query parameters', async () => {
    const { router } = renderBoard('/board?state=todo&extra=keep');
    await screen.findByRole('main', { name: 'Kanban board' });

    fireEvent.change(screen.getByLabelText('Filter by assignee'), {
      target: { value: 'alice' },
    });

    await waitFor(() =>
      expect(
        new URLSearchParams(router.state.location.search).get('assignee')
      ).toBe('alice')
    );
    const params = new URLSearchParams(router.state.location.search);
    expect(params.get('state')).toBe('todo');
    expect(params.get('extra')).toBe('keep');
    expect(screen.getByText('1 shown')).toBeInTheDocument();
  });

  it('removes one filter without disturbing the remaining filters', async () => {
    const { router } = renderBoard(
      '/board?q=alpha&state=todo&assignee=unassigned&priority=HIGH&extra=keep'
    );
    await screen.findByRole('main', { name: 'Kanban board' });

    fireEvent.change(screen.getByLabelText('Filter by priority'), {
      target: { value: '' },
    });

    await waitFor(() =>
      expect(
        new URLSearchParams(router.state.location.search).get('priority')
      ).toBeNull()
    );
    const params = new URLSearchParams(router.state.location.search);
    expect(params.get('q')).toBe('alpha');
    expect(params.get('state')).toBe('todo');
    expect(params.get('assignee')).toBe('unassigned');
    expect(params.get('extra')).toBe('keep');
    expect(screen.getByText('2 shown')).toBeInTheDocument();
  });

  it('clears every filter and restores the full board', async () => {
    const { router } = renderBoard(
      '/board?q=alpha&state=todo&assignee=unassigned&priority=HIGH&extra=keep'
    );
    await screen.findByRole('main', { name: 'Kanban board' });

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(screen.getByLabelText('Search title and description')).toHaveValue(
      ''
    );
    expect(screen.getByLabelText('Filter by state')).toHaveValue('');
    expect(screen.getByLabelText('Filter by assignee')).toHaveValue('');
    expect(screen.getByLabelText('Filter by priority')).toHaveValue('');
    expect(screen.getByText('4 shown')).toBeInTheDocument();
    expect(
      document.querySelector('[data-state-id="done"]')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Clear filters' })
    ).not.toBeInTheDocument();
  });

  it('disables dragging while any filter is active and restores it after clearing', async () => {
    renderBoard('/board?q=Alpha');
    await screen.findByRole('main', { name: 'Kanban board' });

    const handles = screen.getAllByRole('button', { name: /^Drag / });
    expect(handles.length).toBeGreaterThan(0);
    for (const handle of handles) {
      expect(handle).toHaveAttribute('aria-disabled', 'true');
    }

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Clear filters' })
      ).not.toBeInTheDocument()
    );
    for (const handle of screen.getAllByRole('button', { name: /^Drag / })) {
      expect(handle).toHaveAttribute('aria-disabled', 'false');
    }
  });
});
