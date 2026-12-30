import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assignee, Task, WorkflowState } from '../types';
import { Board } from './Board';

const dndHarness = vi.hoisted(() => ({
  props: null as Record<string, (...args: never[]) => unknown> | null,
  keyboardTarget: null as
    ((target: { stateId: string; targetIndex: number }) => void) | null,
  sensors: [] as { sensor: unknown; options: unknown }[],
}));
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

vi.mock('../api', () => ({ api: apiMocks }));

vi.mock('@dnd-kit/core', async () => {
  const React = await import('react');
  const actual =
    await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    DndContext: ({ children, ...props }: { children: React.ReactNode }) => {
      dndHarness.props = props as typeof dndHarness.props;
      return React.createElement(
        'div',
        { 'data-testid': 'dnd-context' },
        children
      );
    },
    DragOverlay: ({ children }: { children: React.ReactNode }) =>
      React.createElement('div', { 'data-testid': 'drag-overlay' }, children),
    KeyboardSensor: class KeyboardSensor {},
    MouseSensor: class MouseSensor {},
    TouchSensor: class TouchSensor {},
    closestCorners: vi.fn(),
    useDroppable: vi.fn(() => ({ isOver: false, setNodeRef: vi.fn() })),
    useSensor: vi.fn(
      (
        sensor: unknown,
        options?: {
          onTargetChange?: (target: {
            stateId: string;
            targetIndex: number;
          }) => void;
        }
      ) => {
        dndHarness.sensors.push({ sensor, options });
        if (options?.onTargetChange) {
          dndHarness.keyboardTarget = options.onTargetChange;
        }
        return {};
      }
    ),
    useSensors: vi.fn((...sensors: unknown[]) => sensors),
  };
});

vi.mock('@dnd-kit/sortable', async () => {
  const React = await import('react');
  return {
    SortableContext: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    sortableKeyboardCoordinates: vi.fn(),
    useSortable: vi.fn(() => ({
      attributes: {},
      isDragging: false,
      listeners: {},
      setNodeRef: vi.fn(),
      setActivatorNodeRef: vi.fn(),
      transform: null,
      transition: undefined,
    })),
    verticalListSortingStrategy: vi.fn(),
  };
});

const todo = {
  id: 'todo',
  name: 'To do',
  color: '#2563eb',
  position: 0,
  isCompletionState: false,
} as WorkflowState;
const done = {
  id: 'done',
  name: 'Done',
  color: '#16a34a',
  position: 1,
  isCompletionState: true,
} as WorkflowState;
const assignees: Assignee[] = [];

function task(
  id: string,
  title: string,
  state: WorkflowState,
  position: number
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
    position,
    version: 1,
    archivedAt: null,
    createdAt: '2026-09-29T12:00:00.000Z',
    updatedAt: '2026-09-29T12:00:00.000Z',
  };
}

const tasks = [
  task('task-a', 'Task A', todo, 0),
  task('task-b', 'Task B', done, 0),
];

function renderBoard(initialEntry = '/board') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const notify = vi.fn();
  const view = render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={client}>
        <Board notify={notify} />
      </QueryClientProvider>
    </MemoryRouter>
  );
  return { ...view, client, notify };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const dragEvent = {
  active: {
    id: 'task-a',
    rect: { current: { translated: { top: 100, height: 40 } } },
  },
  over: { id: 'task-b', rect: { top: 100, height: 100 } },
};

function startAndHover() {
  act(() => {
    dndHarness.props?.onDragStart({ active: { id: 'task-a' } } as never);
  });
  act(() => {
    dndHarness.props?.onDragOver(dragEvent as never);
  });
}

describe('Board drag feedback', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    dndHarness.props = null;
    dndHarness.keyboardTarget = null;
    dndHarness.sensors = [];
    apiMocks.states.mockResolvedValue([todo, done]);
    apiMocks.assignees.mockResolvedValue(assignees);
    apiMocks.tasks.mockResolvedValue(tasks);
    apiMocks.moveTask.mockResolvedValue(tasks[0]);
  });

  it('keeps the destination rendered before query cancellation and while the move is pending', async () => {
    const cancellation = deferred<void>();
    apiMocks.moveTask.mockReturnValue(new Promise(() => {}));
    const { client } = renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    vi.spyOn(client, 'cancelQueries').mockReturnValue(cancellation.promise);

    act(() => {
      dndHarness.props?.onDragStart({ active: { id: 'task-a' } } as never);
    });

    expect(
      within(screen.getByTestId('drag-overlay')).getByText('Task A')
    ).toBeInTheDocument();

    act(() => {
      dndHarness.props?.onDragOver(dragEvent as never);
    });

    const sourceColumn = document.querySelector<HTMLElement>(
      '[data-state-id="todo"]'
    );
    const targetColumn = document.querySelector<HTMLElement>(
      '[data-state-id="done"]'
    );
    if (!sourceColumn || !targetColumn)
      throw new Error('Expected todo and done columns to be rendered');
    expect(within(sourceColumn).queryByText('Task A')).not.toBeInTheDocument();
    expect(
      within(targetColumn).getByText('Task A').closest('.task-card')
    ).toHaveClass('drag-placeholder');
    expect(targetColumn).toHaveClass('column-over');
    expect(
      within(screen.getByTestId('drag-overlay')).getByText('Task A')
    ).toBeInTheDocument();

    act(() => {
      dndHarness.props?.onDragEnd(dragEvent as never);
    });

    expect(within(sourceColumn).queryByText('Task A')).not.toBeInTheDocument();
    expect(
      within(targetColumn).getByText('Task A').closest('.task-card')
    ).not.toHaveClass('drag-placeholder');
    expect(apiMocks.moveTask).not.toHaveBeenCalled();
    expect(
      client
        .getQueryData<Task[]>(['tasks', false])
        ?.find(task => task.id === 'task-a')?.stateId
    ).toBe('todo');
    // A second activation cannot erase the pending projection during handoff.
    act(() => {
      dndHarness.props?.onDragStart({ active: { id: 'task-b' } } as never);
    });
    expect(screen.getByTestId('drag-overlay')).toBeEmptyDOMElement();
    await act(async () => {
      cancellation.resolve();
      await cancellation.promise;
    });
    await waitFor(() =>
      expect(apiMocks.moveTask).toHaveBeenCalledWith('task-a', 'done', 0)
    );
    expect(screen.getByTestId('drag-overlay')).toBeEmptyDOMElement();
  });

  it('persists the displayed slot even if the release rectangle has changed', async () => {
    apiMocks.moveTask.mockReturnValue(new Promise(() => {}));
    renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    startAndHover();
    act(() => {
      dndHarness.props?.onDragEnd({
        ...dragEvent,
        over: { ...dragEvent.over, rect: { top: 0, height: 20 } },
      } as never);
    });
    await waitFor(() =>
      expect(apiMocks.moveTask).toHaveBeenCalledWith('task-a', 'done', 0)
    );
  });

  it.each(['onDragCancel', 'outside'])(
    'restores the original order on %s without saving',
    async ending => {
      renderBoard();
      await screen.findByRole('main', { name: 'Kanban board' });
      startAndHover();
      act(() => {
        if (ending === 'outside')
          dndHarness.props?.onDragEnd({ ...dragEvent, over: null } as never);
        else dndHarness.props?.onDragCancel(dragEvent as never);
      });
      expect(
        document.querySelector('[data-state-id="todo"] [data-task-id="task-a"]')
      ).toBeInTheDocument();
      expect(
        document.querySelector('.drag-placeholder')
      ).not.toBeInTheDocument();
      expect(apiMocks.moveTask).not.toHaveBeenCalled();
    }
  );

  it('rolls back a failed move and clears the pending lock', async () => {
    const request = deferred<Task>();
    apiMocks.moveTask.mockReturnValue(request.promise);
    const { notify } = renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    startAndHover();
    act(() => {
      dndHarness.props?.onDragEnd(dragEvent as never);
    });
    await waitFor(() => expect(apiMocks.moveTask).toHaveBeenCalledOnce());
    await act(async () => {
      request.reject(new Error('Could not save position'));
    });
    await waitFor(() =>
      expect(
        screen.getByRole('main', { name: 'Kanban board' })
      ).toHaveAttribute('aria-busy', 'false')
    );
    expect(
      document.querySelector('[data-state-id="todo"] [data-task-id="task-a"]')
    ).toBeInTheDocument();
    expect(notify).toHaveBeenCalledWith('Could not save position', true);
    act(() => {
      dndHarness.props?.onDragStart({ active: { id: 'task-a' } } as never);
    });
    expect(
      within(screen.getByTestId('drag-overlay')).getByText('Task A')
    ).toBeInTheDocument();
  });

  it('keeps the preview snapshot during a refetch and rejects stale ordering on release', async () => {
    const { client, notify } = renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    startAndHover();
    act(() => {
      client.setQueryData(['tasks', false], [tasks[1]]);
    });
    await screen.findByText('1 shown');
    expect(
      within(screen.getByTestId('drag-overlay')).getByText('Task A')
    ).toBeInTheDocument();
    act(() => {
      dndHarness.props?.onDragEnd(dragEvent as never);
    });
    expect(apiMocks.moveTask).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      expect.stringContaining('board changed'),
      true
    );
    expect(
      document.querySelector('[data-task-id="task-a"]')
    ).not.toBeInTheDocument();
  });

  it('keeps keyboard focus on the drag handle across cross-column projection and cancel', async () => {
    renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });

    const initialHandle = document.querySelector<HTMLButtonElement>(
      '[data-state-id="todo"] [data-task-id="task-a"] .drag-handle'
    );
    expect(initialHandle).not.toBeNull();
    initialHandle?.focus();
    expect(document.activeElement).toBe(initialHandle);

    act(() => {
      dndHarness.props?.onDragStart({
        active: { id: 'task-a' },
        activatorEvent: new KeyboardEvent('keydown', { code: 'Space' }),
      } as never);
    });
    act(() => {
      dndHarness.keyboardTarget?.({ stateId: 'done', targetIndex: 0 });
    });
    // Subsequent onDragOver during a keyboard drag must not recalculate target.
    act(() => {
      dndHarness.props?.onDragOver(dragEvent as never);
    });

    const projectedHandle = document.querySelector<HTMLButtonElement>(
      '[data-state-id="done"] [data-task-id="task-a"] .drag-handle'
    );
    expect(projectedHandle).not.toBeNull();
    expect(document.activeElement).toBe(projectedHandle);
    expect(
      document.querySelector('[data-state-id="done"] .task-card')
    ).toHaveAttribute('data-task-id', 'task-a');

    act(() => {
      dndHarness.props?.onDragCancel(dragEvent as never);
    });

    const restoredHandle = document.querySelector<HTMLButtonElement>(
      '[data-state-id="todo"] [data-task-id="task-a"] .drag-handle'
    );
    expect(restoredHandle).not.toBeNull();
    expect(document.activeElement).toBe(restoredHandle);
  });

  it('configures MouseSensor (distance: 6) and TouchSensor (delay: 180, tolerance: 6)', async () => {
    renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });

    const mouseConfig = dndHarness.sensors.find(
      entry => (entry.sensor as { name?: string })?.name === 'MouseSensor'
    );
    const touchConfig = dndHarness.sensors.find(
      entry => (entry.sensor as { name?: string })?.name === 'TouchSensor'
    );
    expect(mouseConfig?.options).toEqual({
      activationConstraint: { distance: 6 },
    });
    expect(touchConfig?.options).toEqual({
      activationConstraint: { delay: 180, tolerance: 6 },
    });
  });

  it('locks only the task being quick-assigned while other tasks remain assignable', async () => {
    const alice: Assignee = {
      id: 'alice',
      name: 'Alice',
      avatarColor: '#2563eb',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    };
    apiMocks.assignees.mockResolvedValue([alice]);
    const pendingAssign = deferred<Task>();
    apiMocks.updateTask.mockReturnValue(pendingAssign.promise);

    renderBoard();
    const selectA = await screen.findByLabelText('Assignee for Task A');
    const selectB = screen.getByLabelText('Assignee for Task B');

    fireEvent.change(selectA, { target: { value: 'alice' } });

    await waitFor(() => expect(selectA).toBeDisabled());
    expect(selectB).toBeEnabled();

    await act(async () => {
      pendingAssign.resolve({
        ...tasks[0],
        assigneeId: 'alice',
        assignee: alice,
      });
      await pendingAssign.promise;
    });

    await waitFor(() => expect(selectA).toBeEnabled());
  });

  it('keeps the board locked and the destination visible until the post-move refresh settles', async () => {
    const { client } = renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    apiMocks.moveTask.mockResolvedValue({
      ...tasks[0],
      stateId: 'done',
      state: done,
      position: 0,
    });
    const refresh = deferred<unknown>();
    vi.spyOn(client, 'invalidateQueries').mockReturnValue(
      refresh.promise as never
    );
    startAndHover();
    act(() => {
      dndHarness.props?.onDragEnd(dragEvent as never);
    });
    await waitFor(() => expect(apiMocks.moveTask).toHaveBeenCalledOnce());

    expect(screen.getByRole('main', { name: 'Kanban board' })).toHaveAttribute(
      'aria-busy',
      'true'
    );
    const moved = document.querySelector<HTMLElement>(
      '[data-state-id="done"] [data-task-id="task-a"]'
    );
    expect(moved).not.toBeNull();
    expect(moved).not.toHaveClass('drag-placeholder');
    act(() => {
      dndHarness.props?.onDragStart({ active: { id: 'task-b' } } as never);
    });
    expect(screen.getByTestId('drag-overlay')).toBeEmptyDOMElement();
    expect(apiMocks.moveTask).toHaveBeenCalledTimes(1);

    await act(async () => {
      refresh.resolve(undefined);
      await refresh.promise;
    });
    await waitFor(() =>
      expect(
        screen.getByRole('main', { name: 'Kanban board' })
      ).toHaveAttribute('aria-busy', 'false')
    );
    act(() => {
      dndHarness.props?.onDragStart({ active: { id: 'task-a' } } as never);
    });
    expect(
      within(screen.getByTestId('drag-overlay')).getByText('Task A')
    ).toBeInTheDocument();
  });

  it('rolls back a failed move while preserving concurrent metadata edits and removals', async () => {
    const request = deferred<Task>();
    apiMocks.moveTask.mockReturnValue(request.promise);
    const { client, notify } = renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    startAndHover();
    act(() => {
      dndHarness.props?.onDragEnd(dragEvent as never);
    });
    await waitFor(() => expect(apiMocks.moveTask).toHaveBeenCalledOnce());
    const updated = tasks
      .filter(task => task.id !== 'task-b')
      .map(task =>
        task.id === 'task-a'
          ? {
              ...task,
              title: 'Edited elsewhere',
              description: 'Concurrent notes',
            }
          : task
      );
    apiMocks.tasks.mockResolvedValue(updated);
    act(() => {
      client.setQueryData<Task[]>(['tasks', false], updated);
    });
    const refresh = deferred<unknown>();
    vi.spyOn(client, 'invalidateQueries').mockReturnValue(
      refresh.promise as never
    );

    await act(async () => {
      request.reject(new Error('Could not save position'));
    });
    await waitFor(() =>
      expect(
        document.querySelector<HTMLElement>(
          '[data-state-id="todo"] [data-task-id="task-a"]'
        )
      ).toHaveTextContent('Edited elsewhere')
    );
    const restored = document.querySelector<HTMLElement>(
      '[data-state-id="todo"] [data-task-id="task-a"]'
    );
    expect(restored).not.toBeNull();
    expect(restored).toHaveTextContent('Concurrent notes');
    expect(
      document.querySelector('[data-task-id="task-b"]')
    ).not.toBeInTheDocument();
    expect(notify).toHaveBeenCalledWith('Could not save position', true);

    await act(async () => {
      refresh.resolve(undefined);
      await refresh.promise;
    });
    await waitFor(() =>
      expect(
        screen.getByRole('main', { name: 'Kanban board' })
      ).toHaveAttribute('aria-busy', 'false')
    );
  });

  it('does not save a drag that releases on its original slot', async () => {
    renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    act(() => {
      dndHarness.props?.onDragStart({ active: { id: 'task-a' } } as never);
    });
    act(() => {
      dndHarness.props?.onDragEnd({
        active: { id: 'task-a' },
        over: { id: 'task-a', rect: { top: 0, height: 40 } },
      } as never);
    });
    expect(apiMocks.moveTask).not.toHaveBeenCalled();
    expect(document.querySelector('.drag-placeholder')).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-state-id="todo"] [data-task-id="task-a"]')
    ).toBeInTheDocument();
  });

  it('persists the logical keyboard target even when the release event has no over', async () => {
    renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    act(() => {
      dndHarness.props?.onDragStart({
        active: { id: 'task-a' },
        activatorEvent: new KeyboardEvent('keydown', { code: 'Space' }),
      } as never);
    });
    act(() => {
      dndHarness.keyboardTarget?.({ stateId: 'done', targetIndex: 0 });
    });
    act(() => {
      dndHarness.props?.onDragEnd({
        active: { id: 'task-a' },
        over: null,
      } as never);
    });

    await waitFor(() =>
      expect(apiMocks.moveTask).toHaveBeenCalledWith('task-a', 'done', 0)
    );
  });

  it('cancels without saving when the destination column disappears before release', async () => {
    const { client } = renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });
    startAndHover();
    act(() => {
      client.setQueryData(['states'], [todo]);
    });
    await waitFor(() =>
      expect(
        document.querySelector('[data-state-id="done"]')
      ).not.toBeInTheDocument()
    );
    act(() => {
      dndHarness.props?.onDragEnd(dragEvent as never);
    });
    expect(apiMocks.moveTask).not.toHaveBeenCalled();
    expect(document.querySelector('.drag-placeholder')).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-state-id="todo"] [data-task-id="task-a"]')
    ).toBeInTheDocument();
  });

  it('ignores drag activation while a filter is active', async () => {
    renderBoard('/board?q=Task%20A');
    await screen.findByRole('main', { name: 'Kanban board' });
    act(() => {
      dndHarness.props?.onDragStart({ active: { id: 'task-a' } } as never);
    });
    expect(screen.getByTestId('drag-overlay')).toBeEmptyDOMElement();
    act(() => {
      dndHarness.props?.onDragEnd(dragEvent as never);
    });
    expect(apiMocks.moveTask).not.toHaveBeenCalled();
  });
});
