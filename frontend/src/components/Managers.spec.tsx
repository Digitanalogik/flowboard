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
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assignee, Task, WorkflowState } from '../types';
import {
  AssigneeManager,
  StateManager,
  combineTaskCounts,
  type TaskCounts,
} from './Managers';

const apiMocks = vi.hoisted(() => ({
  assignees: vi.fn(),
  createAssignee: vi.fn(),
  updateAssignee: vi.fn(),
  deleteAssignee: vi.fn(),
  states: vi.fn(),
  createState: vi.fn(),
  updateState: vi.fn(),
  reorderStates: vi.fn(),
  deleteState: vi.fn(),
}));

vi.mock('../api', () => ({ api: apiMocks }));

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
const done: WorkflowState = {
  id: 'done',
  name: 'Done',
  color: '#22c55e',
  position: 2,
  isCompletionState: true,
  ...stamp,
};
const ada: Assignee = {
  id: 'p1',
  name: 'Ada',
  avatarColor: '#6366f1',
  ...stamp,
};
const bea: Assignee = {
  id: 'p2',
  name: 'Bea',
  avatarColor: '#16a34a',
  ...stamp,
};

const assignedTask: Task = {
  id: 'task-1',
  title: 'Task 1',
  description: '',
  stateId: todo.id,
  state: todo,
  assigneeId: ada.id,
  assignee: ada,
  priority: 'MEDIUM',
  dueDate: null,
  position: 0,
  version: 1,
  archivedAt: null,
  ...stamp,
};

const archivedAssignedTask: Task = {
  ...assignedTask,
  id: 'task-2',
  title: 'Archived task 2',
  archivedAt: '2026-10-02T10:00:00Z',
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

/** BL-17: known task counts from both `['tasks', false]` and `['tasks', true]`. */
function readyCounts(active: Task[] = [], archived: Task[] = []): TaskCounts {
  return { status: 'ready', active, archived };
}

/** Cached snapshot plus a refresh that resolves with the same counts. */
function countsProps(active: Task[] = [], archived: Task[] = []) {
  const snapshot = readyCounts(active, archived);
  return {
    taskCounts: snapshot,
    refreshTaskCounts: () => Promise.resolve(snapshot),
  };
}

function statusProps(status: TaskCounts['status']) {
  const snapshot: TaskCounts = { status, active: [], archived: [] };
  return {
    taskCounts: snapshot,
    refreshTaskCounts: () => Promise.resolve(snapshot),
  };
}

function renderWithClient(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>
  );
  return { client, ...result };
}

describe('AssigneeManager confirmations (BL-16)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.assignees.mockResolvedValue([ada, bea]);
    apiMocks.deleteAssignee.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  async function confirmAssigneeDelete(name: string) {
    fireEvent.click(screen.getByRole('button', { name: `Delete ${name}` }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Delete assignee' })
    );
  }

  it('deletes an assignee only after the confirmation, keeping the original wording', async () => {
    renderWithClient(
      <AssigneeManager {...countsProps([assignedTask])} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Ada');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent(
        'Delete Ada? 1 assigned task will become Unassigned.'
      )
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(apiMocks.deleteAssignee).not.toHaveBeenCalled();

    await confirmAssigneeDelete('Ada');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.deleteAssignee).toHaveBeenCalledTimes(1)
    );
    // TanStack Query passes a mutation context as the second argument.
    expect(apiMocks.deleteAssignee.mock.calls[0][0]).toBe('p1');
  });

  it('does not drop a second deletion while the first is still pending', async () => {
    const firstDelete = deferred();
    apiMocks.deleteAssignee
      .mockReturnValueOnce(firstDelete.promise)
      .mockResolvedValueOnce(undefined);
    renderWithClient(<AssigneeManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Ada');

    await confirmAssigneeDelete('Ada');
    await waitFor(() =>
      expect(apiMocks.deleteAssignee).toHaveBeenCalledTimes(1)
    );
    expect(apiMocks.deleteAssignee.mock.calls[0][0]).toBe('p1');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // The first request is still in flight; the second confirmation must still
    // send its request and must not leave a dead dialog behind.
    await confirmAssigneeDelete('Bea');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.deleteAssignee).toHaveBeenCalledTimes(2)
    );
    expect(apiMocks.deleteAssignee.mock.calls.map(args => args[0])).toEqual([
      'p1',
      'p2',
    ]);

    await act(async () => {
      firstDelete.resolve();
      await firstDelete.promise;
    });
  });
});

describe('StateManager confirmations (BL-16)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.states.mockResolvedValue([todo, emptyOne]);
    apiMocks.deleteState.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it('confirms an empty workflow-state deletion before sending the request', async () => {
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Empty One');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent('Delete the empty “Empty One” state?')
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(apiMocks.deleteState).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const secondDialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    fireEvent.click(
      within(secondDialog).getByRole('button', { name: 'Delete state' })
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('e1', undefined)
    );
  });

  it('does not drop a second empty-state deletion while the first is pending', async () => {
    const emptyTwo: WorkflowState = {
      id: 'e2',
      name: 'Empty Two',
      color: '#f59e0b',
      position: 2,
      isCompletionState: false,
      ...stamp,
    };
    apiMocks.states.mockResolvedValue([todo, emptyOne, emptyTwo]);
    const firstDelete = deferred();
    apiMocks.deleteState
      .mockReturnValueOnce(firstDelete.promise)
      .mockResolvedValueOnce(undefined);
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Empty Two');

    const confirmDelete = async (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Delete ${name}` }));
      const dialog = await screen.findByRole('alertdialog', {
        name: 'Delete workflow state',
      });
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Delete state' })
      );
    };

    await confirmDelete('Empty One');
    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('e1', undefined)
    );
    await confirmDelete('Empty Two');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => expect(apiMocks.deleteState).toHaveBeenCalledTimes(2));
    expect(apiMocks.deleteState).toHaveBeenLastCalledWith('e2', undefined);

    await act(async () => {
      firstDelete.resolve();
      await firstDelete.promise;
    });
  });

  it('keeps the inline destination dialog for a state that still has tasks', async () => {
    renderWithClient(
      <StateManager {...countsProps([assignedTask])} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for To do');

    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent(
      'Move 1 active task(s) before deleting “To do”'
    );
    expect(
      screen.queryByRole('alertdialog', { name: 'Delete workflow state' })
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(box).getByRole('button', { name: 'Move tasks & delete' })
    );
    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('todo', 'e1')
    );
  });
});

describe('StateManager completion states (BL-10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.states.mockResolvedValue([todo, emptyOne, done]);
  });

  afterEach(cleanup);

  function rowFor(name: string): HTMLElement {
    const row = screen
      .getByLabelText(`Name for ${name}`)
      .closest<HTMLElement>('.state-row');
    if (!row) throw new Error(`No state row rendered for ${name}`);
    return row;
  }

  function rowCheckbox(name: string): HTMLElement {
    return within(rowFor(name)).getByRole('checkbox', {
      name: 'Completion column',
    });
  }

  it('reflects the completion flag on each state row', async () => {
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Done');

    expect(rowCheckbox('Done')).toBeChecked();
    expect(rowCheckbox('To do')).not.toBeChecked();
    expect(rowCheckbox('Empty One')).not.toBeChecked();
  });

  it('sends the toggled completion flag in both directions when saving a row', async () => {
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Done');

    fireEvent.click(rowCheckbox('To do'));
    fireEvent.click(
      within(rowFor('To do')).getByRole('button', { name: 'Save' })
    );
    await waitFor(() =>
      expect(apiMocks.updateState).toHaveBeenCalledWith('todo', {
        name: 'To do',
        color: '#2563eb',
        isCompletionState: true,
      })
    );

    fireEvent.click(rowCheckbox('Done'));
    fireEvent.click(
      within(rowFor('Done')).getByRole('button', { name: 'Save' })
    );
    await waitFor(() =>
      expect(apiMocks.updateState).toHaveBeenCalledWith('done', {
        name: 'Done',
        color: '#22c55e',
        isCompletionState: false,
      })
    );
  });

  it('creates a completion state and resets the checkbox afterwards', async () => {
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for To do');

    const createCheckbox = screen.getByRole('checkbox', {
      name: 'Mark as completion column',
    });
    expect(createCheckbox).not.toBeChecked();

    fireEvent.change(screen.getByLabelText('New workflow state name'), {
      target: { value: 'Review' },
    });
    fireEvent.click(createCheckbox);
    fireEvent.click(screen.getByRole('button', { name: 'Add state' }));

    // TanStack Query passes a mutation context as the second argument.
    await waitFor(() =>
      expect(apiMocks.createState).toHaveBeenCalledWith(
        {
          name: 'Review',
          color: '#f59e0b',
          isCompletionState: true,
        },
        expect.anything()
      )
    );
    await waitFor(() => expect(createCheckbox).not.toBeChecked());
  });

  it('sends isCompletionState false when the create checkbox stays unchecked', async () => {
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for To do');

    fireEvent.change(screen.getByLabelText('New workflow state name'), {
      target: { value: 'Backlog' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add state' }));

    await waitFor(() =>
      expect(apiMocks.createState).toHaveBeenCalledWith(
        {
          name: 'Backlog',
          color: '#f59e0b',
          isCompletionState: false,
        },
        expect.anything()
      )
    );
  });
});

describe('combineTaskCounts (BL-17)', () => {
  const loaded = { data: [] as Task[], isPending: false, isError: false };

  it('reports ready only when both task lists loaded without error', () => {
    expect(combineTaskCounts({ active: loaded, archived: loaded })).toEqual({
      status: 'ready',
      active: [],
      archived: [],
    });
  });

  it('reports an archived-list failure even when active tasks loaded', () => {
    expect(
      combineTaskCounts({
        active: loaded,
        archived: { ...loaded, isError: true, data: undefined },
      }).status
    ).toBe('error');
  });

  it('reports an active-list failure even when archived tasks loaded', () => {
    expect(
      combineTaskCounts({
        active: { ...loaded, isError: true, data: undefined },
        archived: loaded,
      }).status
    ).toBe('error');
  });

  it('reports loading while either list is pending', () => {
    expect(
      combineTaskCounts({
        active: loaded,
        archived: { ...loaded, isPending: true, data: undefined },
      }).status
    ).toBe('loading');
    expect(
      combineTaskCounts({
        active: { ...loaded, isPending: true, data: undefined },
        archived: loaded,
      }).status
    ).toBe('loading');
  });
});

describe('AssigneeManager task counts (BL-17)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.assignees.mockResolvedValue([ada, bea]);
  });

  afterEach(cleanup);

  it('surfaces archived task counts alongside active ones in the delete warning', async () => {
    renderWithClient(
      <AssigneeManager
        {...countsProps(
          [assignedTask],
          [
            { ...archivedAssignedTask, id: 'task-2' },
            { ...archivedAssignedTask, id: 'task-3' },
          ]
        )}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Ada');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent(
        'Delete Ada? 1 assigned task will become Unassigned. 2 archived tasks will also become Unassigned.'
      )
    );
  });

  it('reports unknown counts instead of zero while task counts are loading or failed', async () => {
    const { unmount } = renderWithClient(
      <AssigneeManager {...statusProps('loading')} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    let dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent('Task counts are still loading')
    );
    expect(dialog).not.toHaveTextContent('0 assigned');
    unmount();

    renderWithClient(
      <AssigneeManager {...statusProps('error')} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent('Task counts could not be loaded')
    );
    expect(dialog).not.toHaveTextContent('0 assigned');
  });

  it('treats a rejected count refresh as unknown rather than zero', async () => {
    renderWithClient(
      <AssigneeManager
        taskCounts={readyCounts()}
        refreshTaskCounts={() => Promise.reject(new Error('counts offline'))}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent('Task counts could not be loaded')
    );
    expect(dialog).not.toHaveTextContent('0 assigned');
  });

  it('does not show stale counts while the fresh counts are loading', async () => {
    let resolve!: (counts: TaskCounts) => void;
    renderWithClient(
      <AssigneeManager
        taskCounts={readyCounts()}
        refreshTaskCounts={() =>
          new Promise<TaskCounts>(done => {
            resolve = done;
          })
        }
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    await act(async () => {
      await Promise.resolve();
    });
    // While the refresh is in flight the dialog may not assert stale counts.
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    expect(dialog).toHaveTextContent(
      'Checking active and archived task counts'
    );
    expect(dialog).not.toHaveTextContent('0 assigned');

    await act(async () => {
      resolve(readyCounts([], [archivedAssignedTask]));
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent(
        '1 archived task will also become Unassigned.'
      )
    );
  });
});

describe('StateManager task counts (BL-17)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.states.mockResolvedValue([todo, emptyOne]);
    apiMocks.deleteState.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it('asks for a destination when only archived tasks remain in the state', async () => {
    const archivedInTodo: Task = {
      ...archivedAssignedTask,
      stateId: todo.id,
      state: todo,
    };
    renderWithClient(
      <StateManager {...countsProps([], [archivedInTodo])} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for To do');

    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent(
      'Move 1 archived task(s) before deleting “To do”'
    );
    expect(
      screen.queryByRole('alertdialog', { name: 'Delete workflow state' })
    ).not.toBeInTheDocument();

    fireEvent.click(
      within(box).getByRole('button', { name: 'Move tasks & delete' })
    );
    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('todo', 'e1')
    );
  });

  it('never calls a state empty while task counts are failed or loading', async () => {
    const { unmount } = renderWithClient(
      <StateManager {...statusProps('error')} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for To do');
    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    let box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent('Task counts could not be loaded');
    expect(
      screen.queryByRole('alertdialog', { name: 'Delete workflow state' })
    ).not.toBeInTheDocument();
    unmount();

    renderWithClient(
      <StateManager {...statusProps('loading')} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for To do');
    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent('Task counts are still loading');
    expect(
      screen.queryByRole('alertdialog', { name: 'Delete workflow state' })
    ).not.toBeInTheDocument();
  });

  it('holds a stale empty-column confirmation until the refreshed counts agree', async () => {
    let resolve!: (counts: TaskCounts) => void;
    const refreshTaskCounts = vi.fn(
      () =>
        new Promise<TaskCounts>(done => {
          resolve = done;
        })
    );
    renderWithClient(
      <StateManager
        taskCounts={readyCounts()}
        refreshTaskCounts={refreshTaskCounts}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for To do');
    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(refreshTaskCounts).toHaveBeenCalledTimes(1);
    // The cached empty snapshot opens the dialog in a neutral checking state,
    // never calling the column empty while the refreshed lists are pending.
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    expect(dialog).toHaveTextContent(
      'Checking active and archived task counts before deleting “To do”'
    );
    expect(dialog).not.toHaveTextContent('Delete the empty');

    // Confirming while the check is running must not delete the column.
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Delete state' })
    );
    expect(apiMocks.deleteState).not.toHaveBeenCalled();

    const archivedInTodo: Task = {
      ...archivedAssignedTask,
      stateId: todo.id,
      state: todo,
    };
    await act(async () => {
      resolve(readyCounts([], [archivedInTodo]));
    });
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent(
      'Move 1 archived task(s) before deleting “To do”'
    );
    expect(apiMocks.deleteState).not.toHaveBeenCalled();
  });

  it('deletes a confirmed-empty column once the refreshed counts agree', async () => {
    let resolve!: (counts: TaskCounts) => void;
    renderWithClient(
      <StateManager
        taskCounts={readyCounts()}
        refreshTaskCounts={() =>
          new Promise<TaskCounts>(done => {
            resolve = done;
          })
        }
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Empty One');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Delete state' })
    );
    expect(apiMocks.deleteState).not.toHaveBeenCalled();

    await act(async () => {
      resolve(readyCounts());
    });
    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('e1', undefined)
    );
  });
});

function stateRowFor(name: string): HTMLElement {
  const row = screen
    .getByLabelText(`Name for ${name}`)
    .closest<HTMLElement>('.state-row');
  if (!row) throw new Error(`No state row rendered for ${name}`);
  return row;
}

describe('manager row drafts across background refetches (BL-17)', () => {
  afterEach(cleanup);

  it('keeps a dirty assignee draft while clean rows adopt fresh server data', async () => {
    vi.clearAllMocks();
    apiMocks.assignees.mockResolvedValue([ada, bea]);
    const { client } = renderWithClient(
      <AssigneeManager {...countsProps()} notify={vi.fn()} />
    );
    fireEvent.change(await screen.findByLabelText('Name for Ada'), {
      target: { value: 'Ada Lovelace' },
    });

    apiMocks.assignees.mockResolvedValue([
      { ...ada, name: 'Ada Byron', avatarColor: '#111827' },
      { ...bea, name: 'Bea Smith' },
    ]);
    await act(async () => {
      await client.refetchQueries({ queryKey: ['assignees'] });
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Name for Ada Byron')).toHaveValue(
        'Ada Lovelace'
      )
    );
    expect(screen.getByLabelText('Color for Ada Byron')).toHaveValue('#111827');
    expect(screen.getByLabelText('Name for Bea Smith')).toHaveValue(
      'Bea Smith'
    );
  });

  it('treats a draft reverted to the server value as clean again', async () => {
    vi.clearAllMocks();
    apiMocks.assignees.mockResolvedValue([ada]);
    const { client } = renderWithClient(
      <AssigneeManager {...countsProps()} notify={vi.fn()} />
    );
    const name = await screen.findByLabelText('Name for Ada');
    fireEvent.change(name, { target: { value: 'Ada Lovelace' } });
    fireEvent.change(name, { target: { value: 'Ada' } });

    apiMocks.assignees.mockResolvedValue([{ ...ada, name: 'Ada Byron' }]);
    await act(async () => {
      await client.refetchQueries({ queryKey: ['assignees'] });
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Name for Ada Byron')).toHaveValue(
        'Ada Byron'
      )
    );
  });

  it('reconciles a saved assignee row with the refetched server value', async () => {
    vi.clearAllMocks();
    apiMocks.assignees.mockResolvedValue([ada]);
    apiMocks.updateAssignee.mockResolvedValue({
      ...ada,
      name: 'Ada Lovelace',
    });
    const { client } = renderWithClient(
      <AssigneeManager {...countsProps()} notify={vi.fn()} />
    );
    fireEvent.change(await screen.findByLabelText('Name for Ada'), {
      target: { value: 'Ada Lovelace' },
    });
    apiMocks.assignees.mockResolvedValue([{ ...ada, name: 'Ada Lovelace' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(apiMocks.updateAssignee).toHaveBeenCalledTimes(1)
    );
    await act(async () => {
      await client.refetchQueries({ queryKey: ['assignees'] });
    });

    apiMocks.assignees.mockResolvedValue([
      { ...ada, name: 'Renamed elsewhere' },
    ]);
    await act(async () => {
      await client.refetchQueries({ queryKey: ['assignees'] });
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Name for Renamed elsewhere')).toHaveValue(
        'Renamed elsewhere'
      )
    );
  });

  it('closes a pending assignee confirmation when the row disappears on refetch', async () => {
    vi.clearAllMocks();
    apiMocks.assignees.mockResolvedValue([ada, bea]);
    const { client } = renderWithClient(
      <AssigneeManager {...countsProps()} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Delete assignee' })
    ).toBeInTheDocument();

    apiMocks.assignees.mockResolvedValue([bea]);
    await act(async () => {
      await client.refetchQueries({ queryKey: ['assignees'] });
    });
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
  });
});

describe('state row drafts across background refetches (BL-17)', () => {
  afterEach(cleanup);

  it('keeps dirty state row edits while clean rows adopt fresh server data', async () => {
    vi.clearAllMocks();
    apiMocks.states.mockResolvedValue([todo, emptyOne, done]);
    const { client } = renderWithClient(
      <StateManager {...countsProps()} notify={vi.fn()} />
    );
    fireEvent.change(await screen.findByLabelText('Name for To do'), {
      target: { value: 'Backlog' },
    });
    fireEvent.click(
      within(stateRowFor('To do')).getByRole('checkbox', {
        name: 'Completion column',
      })
    );

    apiMocks.states.mockResolvedValue([
      { ...todo, name: 'To do (server)' },
      { ...emptyOne, isCompletionState: true },
      { ...done, name: 'Complete' },
    ]);
    await act(async () => {
      await client.refetchQueries({ queryKey: ['states'] });
    });

    await waitFor(() =>
      expect(screen.getByLabelText('Name for To do (server)')).toHaveValue(
        'Backlog'
      )
    );
    expect(
      within(stateRowFor('To do (server)')).getByRole('checkbox', {
        name: 'Completion column',
      })
    ).toBeChecked();
    expect(
      within(stateRowFor('Empty One')).getByRole('checkbox', {
        name: 'Completion column',
      })
    ).toBeChecked();
    expect(screen.getByLabelText('Name for Complete')).toHaveValue('Complete');
  });

  it('reconciles a saved state row with the refetched server value', async () => {
    vi.clearAllMocks();
    apiMocks.states.mockResolvedValue([todo, emptyOne]);
    apiMocks.updateState.mockResolvedValue({ ...todo, name: 'Backlog' });
    const { client } = renderWithClient(
      <StateManager {...countsProps()} notify={vi.fn()} />
    );
    fireEvent.change(await screen.findByLabelText('Name for To do'), {
      target: { value: 'Backlog' },
    });
    apiMocks.states.mockResolvedValue([{ ...todo, name: 'Backlog' }, emptyOne]);
    fireEvent.click(
      within(stateRowFor('To do')).getByRole('button', { name: 'Save' })
    );
    await waitFor(() => expect(apiMocks.updateState).toHaveBeenCalledTimes(1));
    await act(async () => {
      await client.refetchQueries({ queryKey: ['states'] });
    });

    apiMocks.states.mockResolvedValue([
      { ...todo, name: 'Renamed elsewhere' },
      emptyOne,
    ]);
    await act(async () => {
      await client.refetchQueries({ queryKey: ['states'] });
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Name for Renamed elsewhere')).toHaveValue(
        'Renamed elsewhere'
      )
    );
  });
});

describe('StateManager destination and confirmation safety (BL-17)', () => {
  const emptyTwo: WorkflowState = {
    id: 'e2',
    name: 'Empty Two',
    color: '#f59e0b',
    position: 2,
    isCompletionState: false,
    ...stamp,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.states.mockResolvedValue([todo, emptyOne, emptyTwo]);
    apiMocks.deleteState.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it('never substitutes another column when the chosen destination disappears', async () => {
    const { client } = renderWithClient(
      <StateManager {...countsProps([assignedTask])} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for To do');

    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(
      within(box).getByRole('combobox', { name: 'Destination state' })
    ).toHaveValue('e1');

    // Another client deletes the column the user had chosen.
    apiMocks.states.mockResolvedValue([todo, emptyTwo]);
    await act(async () => {
      await client.refetchQueries({ queryKey: ['states'] });
    });
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Destination state' })
      ).toHaveValue('')
    );
    expect(box).toHaveTextContent(
      'Choose a destination column before deleting.'
    );
    expect(
      within(box).getByRole('button', { name: 'Move tasks & delete' })
    ).toBeDisabled();
    expect(apiMocks.deleteState).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByRole('combobox', { name: 'Destination state' }),
      { target: { value: 'e2' } }
    );
    fireEvent.click(
      within(box).getByRole('button', { name: 'Move tasks & delete' })
    );
    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('todo', 'e2')
    );
  });

  it('keeps a second empty-state confirmation open when the first deletion finishes', async () => {
    const firstDelete = deferred();
    apiMocks.deleteState
      .mockReturnValueOnce(firstDelete.promise)
      .mockResolvedValueOnce(undefined);
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Empty Two');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const firstDialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    fireEvent.click(
      within(firstDialog).getByRole('button', { name: 'Delete state' })
    );
    await waitFor(() => expect(apiMocks.deleteState).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty Two' }));
    const pendingDialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    expect(pendingDialog).toHaveTextContent('Empty Two');

    apiMocks.states.mockResolvedValue([todo, emptyTwo]);
    await act(async () => {
      firstDelete.resolve();
      await firstDelete.promise;
    });
    await waitFor(() =>
      expect(
        screen.getByRole('alertdialog', { name: 'Delete workflow state' })
      ).toHaveTextContent('Empty Two')
    );
  });

  it('keeps a second confirmation open when an earlier column with tasks finishes', async () => {
    const firstDelete = deferred();
    apiMocks.deleteState
      .mockReturnValueOnce(firstDelete.promise)
      .mockResolvedValueOnce(undefined);
    renderWithClient(
      <StateManager
        {...countsProps([
          { ...assignedTask, stateId: emptyOne.id, state: emptyOne },
        ])}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Empty Two');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    fireEvent.click(
      within(box).getByRole('button', { name: 'Move tasks & delete' })
    );
    await waitFor(() => expect(apiMocks.deleteState).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty Two' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    expect(dialog).toHaveTextContent('Empty Two');

    apiMocks.states.mockResolvedValue([todo, emptyTwo]);
    await act(async () => {
      firstDelete.resolve();
      await firstDelete.promise;
    });
    await waitFor(() =>
      expect(
        screen.getByRole('alertdialog', { name: 'Delete workflow state' })
      ).toHaveTextContent('Empty Two')
    );
  });

  it('focuses the destination dialog and returns focus to the row after Cancel', async () => {
    renderWithClient(
      <StateManager {...countsProps([assignedTask])} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for To do');
    const deleteButton = screen.getByRole('button', { name: 'Delete To do' });
    deleteButton.focus();
    fireEvent.click(deleteButton);

    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveFocus();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
    expect(deleteButton).toHaveFocus();
  });
});

describe('trimmed names reconcile with the server (BL-17)', () => {
  afterEach(cleanup);

  it('treats an assignee name saved with trailing whitespace as clean', async () => {
    vi.clearAllMocks();
    let server: Assignee = { ...ada };
    apiMocks.assignees.mockImplementation(async () => [{ ...server }]);
    apiMocks.updateAssignee.mockImplementation(
      async (_id: string, input: Partial<Assignee>) => {
        server = { ...server, ...input };
        return server;
      }
    );
    const { client } = renderWithClient(
      <AssigneeManager {...countsProps()} notify={vi.fn()} />
    );
    fireEvent.change(await screen.findByLabelText('Name for Ada'), {
      target: { value: 'Ada Lovelace ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(apiMocks.updateAssignee).toHaveBeenCalledWith('p1', {
        name: 'Ada Lovelace',
        avatarColor: '#6366f1',
      })
    );
    await waitFor(() =>
      expect(apiMocks.assignees.mock.calls.length).toBeGreaterThanOrEqual(2)
    );

    // Another client renames the row; the cleaned row must follow it instead
    // of keeping the trailing-space draft that would overwrite this rename.
    server = { ...server, name: 'Ada Byron', avatarColor: '#111111' };
    await act(async () => {
      await client.refetchQueries({ queryKey: ['assignees'] });
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Name for Ada Byron')).toHaveValue(
        'Ada Byron'
      )
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(apiMocks.updateAssignee).toHaveBeenLastCalledWith('p1', {
        name: 'Ada Byron',
        avatarColor: '#111111',
      })
    );
  });

  it('treats a state name saved with trailing whitespace as clean', async () => {
    vi.clearAllMocks();
    let server: WorkflowState = { ...todo };
    apiMocks.states.mockImplementation(async () => [server, emptyOne]);
    apiMocks.updateState.mockImplementation(
      async (_id: string, input: Partial<WorkflowState>) => {
        server = { ...server, ...input };
        return server;
      }
    );
    const { client } = renderWithClient(
      <StateManager {...countsProps()} notify={vi.fn()} />
    );
    fireEvent.change(await screen.findByLabelText('Name for To do'), {
      target: { value: 'Backlog ' },
    });
    fireEvent.click(
      within(stateRowFor('To do')).getByRole('button', { name: 'Save' })
    );
    await waitFor(() =>
      expect(apiMocks.updateState).toHaveBeenCalledWith('todo', {
        name: 'Backlog',
        color: '#2563eb',
        isCompletionState: false,
      })
    );

    server = { ...server, name: 'Backlog' };
    await act(async () => {
      await client.refetchQueries({ queryKey: ['states'] });
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Name for Backlog')).toHaveValue('Backlog')
    );

    server = { ...server, name: 'Renamed elsewhere' };
    await act(async () => {
      await client.refetchQueries({ queryKey: ['states'] });
    });
    await waitFor(() =>
      expect(screen.getByLabelText('Name for Renamed elsewhere')).toHaveValue(
        'Renamed elsewhere'
      )
    );
  });
});

describe('count-check cancellation and dialog handoff (BL-17 round 2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.assignees.mockResolvedValue([ada, bea]);
    apiMocks.states.mockResolvedValue([todo, emptyOne]);
    apiMocks.deleteState.mockResolvedValue(undefined);
    apiMocks.deleteAssignee.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  it('does not reopen a cancelled assignee check when the counts arrive', async () => {
    let resolve!: (counts: TaskCounts) => void;
    renderWithClient(
      <AssigneeManager
        taskCounts={readyCounts()}
        refreshTaskCounts={() =>
          new Promise<TaskCounts>(done => {
            resolve = done;
          })
        }
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete assignee',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await act(async () => {
      resolve(readyCounts([], [archivedAssignedTask]));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('does not reopen a cancelled empty-column check when the counts arrive', async () => {
    let resolve!: (counts: TaskCounts) => void;
    renderWithClient(
      <StateManager
        taskCounts={readyCounts()}
        refreshTaskCounts={() =>
          new Promise<TaskCounts>(done => {
            resolve = done;
          })
        }
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Empty One');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await act(async () => {
      resolve(readyCounts());
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('does not reopen a cancelled destination check when the counts arrive', async () => {
    let resolve!: (counts: TaskCounts) => void;
    renderWithClient(
      <StateManager
        taskCounts={readyCounts([assignedTask])}
        refreshTaskCounts={() =>
          new Promise<TaskCounts>(done => {
            resolve = done;
          })
        }
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for To do');
    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await act(async () => {
      resolve(readyCounts([assignedTask]));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('focuses a fresh destination dialog when Delete is clicked on a second row', async () => {
    const taskInEmptyOne: Task = {
      ...assignedTask,
      id: 'task-2',
      stateId: emptyOne.id,
      state: emptyOne,
    };
    renderWithClient(
      <StateManager
        {...countsProps([assignedTask, taskInEmptyOne])}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for To do');
    const firstDelete = screen.getByRole('button', { name: 'Delete To do' });
    firstDelete.focus();
    fireEvent.click(firstDelete);
    let box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveFocus();
    expect(box).toHaveTextContent(
      'Move 1 active task(s) before deleting “To do”'
    );

    const secondDelete = screen.getByRole('button', {
      name: 'Delete Empty One',
    });
    secondDelete.focus();
    fireEvent.click(secondDelete);
    box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent(
      'Move 1 active task(s) before deleting “Empty One”'
    );
    expect(box).toHaveFocus();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
    expect(secondDelete).toHaveFocus();
  });

  it('returns focus to the row after a checking dialog is replaced by the destination dialog', async () => {
    let resolve!: (counts: TaskCounts) => void;
    renderWithClient(
      <StateManager
        taskCounts={readyCounts()}
        refreshTaskCounts={() =>
          new Promise<TaskCounts>(done => {
            resolve = done;
          })
        }
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for To do');
    const deleteButton = screen.getByRole('button', { name: 'Delete To do' });
    deleteButton.focus();
    fireEvent.click(deleteButton);
    expect(
      await screen.findByRole('alertdialog', { name: 'Delete workflow state' })
    ).toBeInTheDocument();

    const archivedInTodo: Task = {
      ...archivedAssignedTask,
      stateId: todo.id,
      state: todo,
    };
    await act(async () => {
      resolve(readyCounts([], [archivedInTodo]));
    });
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveFocus();
    expect(box).toHaveTextContent(
      'Move 1 archived task(s) before deleting “To do”'
    );
    expect(box).toHaveAccessibleDescription(
      'This state has no active tasks; its archived tasks move to the destination state.'
    );

    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
    expect(deleteButton).toHaveFocus();
  });

  it('returns focus to the row after a destination dialog is replaced by the empty confirmation', async () => {
    let resolve!: (counts: TaskCounts) => void;
    renderWithClient(
      <StateManager
        taskCounts={readyCounts([assignedTask])}
        refreshTaskCounts={() =>
          new Promise<TaskCounts>(done => {
            resolve = done;
          })
        }
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for To do');
    const deleteButton = screen.getByRole('button', { name: 'Delete To do' });
    deleteButton.focus();
    fireEvent.click(deleteButton);
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveFocus();

    await act(async () => {
      resolve(readyCounts());
    });
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    expect(dialog).toHaveTextContent('Delete the empty “To do” state?');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
    expect(deleteButton).toHaveFocus();
  });

  it('finishes a confirm click that lands just as the check completes', async () => {
    let resolve!: (counts: TaskCounts) => void;
    renderWithClient(
      <StateManager
        taskCounts={readyCounts()}
        refreshTaskCounts={() =>
          new Promise<TaskCounts>(done => {
            resolve = done;
          })
        }
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Empty One');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete workflow state',
    });

    // Let the check settle and queue its render without flushing React, then
    // confirm from the still-rendered checking dialog.
    resolve(readyCounts());
    for (let turn = 0; turn < 10; turn += 1) {
      await Promise.resolve();
    }
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Delete state' })
    );

    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('e1', undefined)
    );
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
  });
});
/**
 * BL-19: the Move left and Move right buttons had no test at all. These cover
 * the order the request sends, the order the rows show afterwards (both ends of
 * the list included), and that cancelling a destination choice sends no delete.
 */
describe('StateManager column order (BL-19)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.states.mockResolvedValue([todo, emptyOne, done]);
    apiMocks.reorderStates.mockResolvedValue([]);
    apiMocks.deleteState.mockResolvedValue(undefined);
  });

  afterEach(cleanup);

  function moveButton(name: string, direction: 'left' | 'right') {
    return screen.getByRole('button', { name: `Move ${name} ${direction}` });
  }

  /** Column names in row order, read from the row name inputs. */
  function rowOrder(): string[] {
    return screen
      .queryAllByLabelText(/^Name for /)
      .map(input =>
        (input.getAttribute('aria-label') ?? '').replace('Name for ', '')
      );
  }

  it('sends the swapped column order for a right move and for the move back left', async () => {
    let server: WorkflowState[] = [todo, emptyOne, done];
    apiMocks.states.mockImplementation(async () =>
      server.map(state => ({ ...state }))
    );
    apiMocks.reorderStates.mockImplementation(async (stateIds: string[]) => {
      const reordered: WorkflowState[] = [];
      for (const [index, id] of stateIds.entries()) {
        const state = server.find(item => item.id === id);
        if (!state) throw new Error(`Unknown state ${id}`);
        reordered.push({ ...state, position: index });
      }
      server = reordered;
      return server;
    });
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Done');
    expect(rowOrder()).toEqual(['To do', 'Empty One', 'Done']);

    fireEvent.click(moveButton('To do', 'right'));
    // TanStack Query passes a mutation context as the second argument.
    await waitFor(() =>
      expect(apiMocks.reorderStates.mock.calls[0]?.[0]).toEqual([
        'e1',
        'todo',
        'done',
      ])
    );
    await waitFor(() =>
      expect(rowOrder()).toEqual(['Empty One', 'To do', 'Done'])
    );

    fireEvent.click(moveButton('To do', 'left'));
    await waitFor(() => {
      const calls = apiMocks.reorderStates.mock.calls;
      expect(calls[calls.length - 1]?.[0]).toEqual(['todo', 'e1', 'done']);
    });
    await waitFor(() =>
      expect(rowOrder()).toEqual(['To do', 'Empty One', 'Done'])
    );
    expect(apiMocks.reorderStates).toHaveBeenCalledTimes(2);
  });

  it('keeps the first column from moving left and the last from moving right', async () => {
    renderWithClient(<StateManager {...countsProps()} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Done');

    expect(moveButton('To do', 'left')).toBeDisabled();
    expect(moveButton('Done', 'right')).toBeDisabled();
    expect(moveButton('To do', 'right')).toBeEnabled();
    expect(moveButton('Empty One', 'left')).toBeEnabled();
    expect(moveButton('Empty One', 'right')).toBeEnabled();
    expect(moveButton('Done', 'left')).toBeEnabled();
  });

  it('sends no delete request when the destination choice is cancelled', async () => {
    renderWithClient(
      <StateManager {...countsProps([assignedTask])} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for To do');

    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    const box = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    fireEvent.change(
      within(box).getByRole('combobox', { name: 'Destination state' }),
      { target: { value: 'done' } }
    );
    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    );
    expect(apiMocks.deleteState).not.toHaveBeenCalled();

    // The same dialog deletes when it is confirmed, so the assertion above is
    // about the cancelled path and not about a dialog that never worked.
    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    const second = await screen.findByRole('alertdialog', {
      name: 'Choose task destination',
    });
    fireEvent.change(
      within(second).getByRole('combobox', { name: 'Destination state' }),
      { target: { value: 'done' } }
    );
    fireEvent.click(
      within(second).getByRole('button', { name: 'Move tasks & delete' })
    );
    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('todo', 'done')
    );
  });
});
