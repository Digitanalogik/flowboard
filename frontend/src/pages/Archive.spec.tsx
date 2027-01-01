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

function archivedTask(id: string, title: string, description = ''): Task {
  return {
    id,
    title,
    description,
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
/**
 * BL-19: the archive search and the way back to the board were untested. The
 * filter runs client-side over the loaded list, so a title-only match, a
 * description-only match, a phrase that matches nothing and a cleared search
 * are all observable here, and a restore is observable through the request it
 * sends plus the refreshed list the card disappears from.
 */
describe('ArchivePage search and restore (BL-19)', () => {
  const invoice = archivedTask(
    'task-a',
    'Invoice follow-up',
    'Chased the accounting team about the March invoice.'
  );
  const warehouse = archivedTask('task-b', 'Warehouse visit');
  const release = archivedTask(
    'task-c',
    'Release notes draft',
    'Schedule the pallet pickup before the release.'
  );

  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.tasks.mockResolvedValue([invoice, warehouse, release]);
    apiMocks.restoreTask.mockResolvedValue(warehouse);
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

  /** Archived card titles, in render order. */
  function cardTitles(): (string | null)[] {
    return screen
      .queryAllByRole('heading', { level: 2 })
      .map(heading => heading.textContent);
  }

  it('narrows the archive by title and by description, and shows everything again when the search is cleared', async () => {
    renderArchive(vi.fn());
    await screen.findByText('Invoice follow-up');
    expect(cardTitles()).toEqual([
      'Invoice follow-up',
      'Warehouse visit',
      'Release notes draft',
    ]);

    const search = screen.getByLabelText('Search archived tasks');
    fireEvent.change(search, { target: { value: 'warehouse' } });
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse visit']));

    // 'accounting' and 'pallet' appear in descriptions only, never in a title.
    fireEvent.change(search, { target: { value: 'accounting' } });
    await waitFor(() => expect(cardTitles()).toEqual(['Invoice follow-up']));
    fireEvent.change(search, { target: { value: '  PICKUP  ' } });
    await waitFor(() => expect(cardTitles()).toEqual(['Release notes draft']));

    fireEvent.change(search, { target: { value: 'nothing like this' } });
    await waitFor(() => expect(cardTitles()).toEqual([]));
    expect(screen.getByText('No archived tasks match.')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: '' } });
    await waitFor(() => expect(cardTitles()).toHaveLength(3));
    expect(
      screen.queryByText('No archived tasks match.')
    ).not.toBeInTheDocument();
  });

  it('restores a search match, reports it and drops the card from the archive list', async () => {
    let archived: Task[] = [invoice, warehouse, release];
    apiMocks.tasks.mockImplementation(async (archivedOnly: boolean) =>
      archivedOnly ? [...archived] : []
    );
    apiMocks.restoreTask.mockImplementation(async (id: string) => {
      const restored = archived.find(task => task.id === id);
      if (!restored) throw new Error(`Unknown archived task ${id}`);
      archived = archived.filter(task => task.id !== id);
      return restored;
    });
    const notify = vi.fn();
    renderArchive(notify);
    await screen.findByText('Warehouse visit');

    fireEvent.change(screen.getByLabelText('Search archived tasks'), {
      target: { value: 'warehouse' },
    });
    const card = screen.getByText('Warehouse visit').closest('article');
    if (!card) throw new Error('Expected the archived card to render');
    fireEvent.click(within(card).getByRole('button', { name: 'Restore' }));

    // TanStack Query passes a mutation context as the second argument.
    await waitFor(() =>
      expect(apiMocks.restoreTask.mock.calls[0]?.[0]).toBe('task-b')
    );
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith('Task restored to the board.')
    );
    // The refreshed archive list no longer holds the restored card, so the
    // board list is the only place it can be seen now.
    await waitFor(() => expect(cardTitles()).toEqual([]));
    expect(screen.getByText('No archived tasks match.')).toBeInTheDocument();
  });
});
