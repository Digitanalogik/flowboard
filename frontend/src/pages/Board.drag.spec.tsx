import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assignee, Task, WorkflowState } from '../types';
import { Board } from './Board';

const dndHarness = vi.hoisted(() => ({ props: null as Record<string, (...args: never[]) => unknown> | null }));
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
  return {
    DndContext: ({ children, ...props }: { children: React.ReactNode }) => {
      dndHarness.props = props as typeof dndHarness.props;
      return React.createElement('div', { 'data-testid': 'dnd-context' }, children);
    },
    DragOverlay: ({ children }: { children: React.ReactNode }) => React.createElement('div', { 'data-testid': 'drag-overlay' }, children),
    KeyboardSensor: class KeyboardSensor {},
    PointerSensor: class PointerSensor {},
    closestCorners: vi.fn(),
    useDroppable: vi.fn(() => ({ isOver: false, setNodeRef: vi.fn() })),
    useSensor: vi.fn(() => ({})),
    useSensors: vi.fn((...sensors: unknown[]) => sensors),
  };
});

vi.mock('@dnd-kit/sortable', async () => {
  const React = await import('react');
  return {
    SortableContext: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    sortableKeyboardCoordinates: vi.fn(),
    useSortable: vi.fn(() => ({
      attributes: {},
      isDragging: false,
      listeners: {},
      setNodeRef: vi.fn(),
      transform: null,
      transition: undefined,
    })),
    verticalListSortingStrategy: vi.fn(),
  };
});

const todo = { id: 'todo', name: 'To do', color: '#2563eb', position: 0, isCompletionState: false } as WorkflowState;
const done = { id: 'done', name: 'Done', color: '#16a34a', position: 1, isCompletionState: true } as WorkflowState;
const assignees: Assignee[] = [];

function task(id: string, title: string, state: WorkflowState, position: number): Task {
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
    archivedAt: null,
    createdAt: '2026-09-29T12:00:00.000Z',
    updatedAt: '2026-09-29T12:00:00.000Z',
  };
}

const tasks = [task('task-a', 'Task A', todo, 0), task('task-b', 'Task B', done, 0)];

function renderBoard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <Board notify={vi.fn()} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('Board drag feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dndHarness.props = null;
    apiMocks.states.mockResolvedValue([todo, done]);
    apiMocks.assignees.mockResolvedValue(assignees);
    apiMocks.tasks.mockResolvedValue(tasks);
    apiMocks.moveTask.mockResolvedValue(tasks[0]);
  });

  it('keeps an overlay under the cursor and projects one placeholder into the target column', async () => {
    apiMocks.moveTask.mockReturnValue(new Promise(() => {}));
    renderBoard();
    await screen.findByRole('main', { name: 'Kanban board' });

    act(() => {
      dndHarness.props?.onDragStart({ active: { id: 'task-a' } } as never);
    });

    expect(within(screen.getByTestId('drag-overlay')).getByText('Task A')).toBeInTheDocument();

    const dragEvent = {
      active: { id: 'task-a', rect: { current: { translated: { top: 100, height: 40 } } } },
      over: { id: 'task-b', rect: { top: 100, height: 100 } },
    };
    act(() => {
      dndHarness.props?.onDragOver(dragEvent as never);
    });

    const sourceColumn = document.querySelector<HTMLElement>('[data-state-id="todo"]')!;
    const targetColumn = document.querySelector<HTMLElement>('[data-state-id="done"]')!;
    expect(within(sourceColumn).queryByText('Task A')).not.toBeInTheDocument();
    expect(within(targetColumn).getByText('Task A').closest('.task-card')).toHaveClass('drag-placeholder');
    expect(targetColumn).toHaveClass('column-over');
    expect(within(screen.getByTestId('drag-overlay')).getByText('Task A')).toBeInTheDocument();

    act(() => {
      dndHarness.props?.onDragEnd(dragEvent as never);
    });

    expect(within(sourceColumn).queryByText('Task A')).not.toBeInTheDocument();
    expect(within(targetColumn).getByText('Task A').closest('.task-card')).not.toHaveClass('drag-placeholder');
    await waitFor(() => expect(apiMocks.moveTask).toHaveBeenCalledWith('task-a', 'done', 0));
    expect(screen.getByTestId('drag-overlay')).toBeEmptyDOMElement();
  });
});
