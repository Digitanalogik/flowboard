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

describe('ArchivePage permanent deletion confirmation (BL-16)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.tasks.mockResolvedValue([
      archivedTask('task-c', 'Archived C'),
      archivedTask('task-d', 'Archived D'),
    ]);
    apiMocks.deleteTask.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  function renderArchive(notify: (message: string, error?: boolean) => void) {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    return render(
      <QueryClientProvider client={client}>
        <ArchivePage notify={notify} />
      </QueryClientProvider>
    );
  }

  it('deletes an archived task only after an accessible confirmation and reports the outcome', async () => {
    const notify = vi.fn();
    renderArchive(notify);
    const cardC = (await screen.findByText('Archived C')).closest('article');
    if (!cardC) throw new Error('Expected archived task cards to render');

    fireEvent.click(
      within(cardC).getByRole('button', { name: 'Delete forever' })
    );
    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete archived task',
    });
    expect(dialog).toHaveTextContent(
      'Permanently delete “Archived C”? This cannot be undone.'
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(apiMocks.deleteTask).not.toHaveBeenCalled();

    fireEvent.click(
      within(cardC).getByRole('button', { name: 'Delete forever' })
    );
    fireEvent.click(
      within(
        screen.getByRole('alertdialog', { name: 'Delete archived task' })
      ).getByRole('button', { name: 'Delete forever' })
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await waitFor(() => expect(apiMocks.deleteTask).toHaveBeenCalledTimes(1));
    // TanStack Query passes a mutation context as the second argument.
    expect(apiMocks.deleteTask.mock.calls[0][0]).toBe('task-c');
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith('Archived task permanently deleted.')
    );
  });

  it('closes the confirmation immediately and locks only the task being deleted', async () => {
    const removal = deferred<void>();
    apiMocks.deleteTask.mockReturnValue(removal.promise);
    renderArchive(vi.fn());

    const cardC = (await screen.findByText('Archived C')).closest('article');
    const cardD = screen.getByText('Archived D').closest('article');
    if (!cardC || !cardD) {
      throw new Error('Expected archived task cards to render');
    }

    fireEvent.click(
      within(cardC).getByRole('button', { name: 'Delete forever' })
    );
    fireEvent.click(
      within(
        screen.getByRole('alertdialog', { name: 'Delete archived task' })
      ).getByRole('button', { name: 'Delete forever' })
    );

    // The dialog never sticks around waiting for the request.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => expect(apiMocks.deleteTask).toHaveBeenCalledTimes(1));

    expect(
      within(cardC).getByRole('button', { name: 'Delete forever' })
    ).toBeDisabled();
    expect(
      within(cardC).getByRole('button', { name: 'Restore' })
    ).toBeDisabled();
    expect(
      within(cardD).getByRole('button', { name: 'Delete forever' })
    ).toBeEnabled();

    await act(async () => {
      removal.resolve();
      await removal.promise;
    });
  });
});
