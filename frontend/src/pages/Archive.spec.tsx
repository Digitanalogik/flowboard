import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, WorkflowState } from '../types';
import { ArchivePage } from './Archive';

const apiMocks = vi.hoisted(() => ({
  tasks: vi.fn(),
  restoreTask: vi.fn(),
  deleteTask: vi.fn(),
}));

vi.mock('../api', () => ({ api: apiMocks }));

const done: WorkflowState = {
  id: 'done',
  name: 'Done',
  position: 0,
  color: '#16a34a',
  isCompletionState: true,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

function archivedTask(id: string, title: string): Task {
  return {
    id,
    title,
    description: '',
    stateId: done.id,
    state: done,
    assigneeId: null,
    assignee: null,
    priority: 'MEDIUM',
    dueDate: null,
    position: 0,
    version: 1,
    archivedAt: '2026-10-02T10:00:00Z',
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-02T10:00:00Z',
  };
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

describe('ArchivePage per-task pending locks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.tasks.mockResolvedValue([
      archivedTask('task-c', 'Archived C'),
      archivedTask('task-d', 'Archived D'),
    ]);
  });

  afterEach(cleanup);

  it('locks only the task being restored while other archived tasks stay interactive', async () => {
    const restoreC = deferred<Task>();
    apiMocks.restoreTask.mockReturnValue(restoreC.promise);

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <ArchivePage notify={vi.fn()} />
      </QueryClientProvider>
    );

    const cardC = (await screen.findByText('Archived C')).closest('article');
    const cardD = screen.getByText('Archived D').closest('article');
    if (!cardC || !cardD) {
      throw new Error('Expected archived task cards to render');
    }

    fireEvent.click(within(cardC).getByRole('button', { name: 'Restore' }));

    expect(
      within(cardC).getByRole('button', { name: 'Restore' })
    ).toBeDisabled();
    expect(
      within(cardC).getByRole('button', { name: 'Delete forever' })
    ).toBeDisabled();
    expect(
      within(cardD).getByRole('button', { name: 'Restore' })
    ).toBeEnabled();
    expect(
      within(cardD).getByRole('button', { name: 'Delete forever' })
    ).toBeEnabled();

    await act(async () => {
      restoreC.resolve(archivedTask('task-c', 'Archived C'));
      await restoreC.promise;
    });
  });
});
