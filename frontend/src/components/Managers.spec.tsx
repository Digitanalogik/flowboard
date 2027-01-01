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
import { AssigneeManager, StateManager, type TaskCounts } from './Managers';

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

  function confirmAssigneeDelete(name: string) {
    fireEvent.click(screen.getByRole('button', { name: `Delete ${name}` }));
    fireEvent.click(
      within(
        screen.getByRole('alertdialog', { name: 'Delete assignee' })
      ).getByRole('button', { name: 'Delete assignee' })
    );
  }

  it('deletes an assignee only after the confirmation, keeping the original wording', async () => {
    renderWithClient(
      <AssigneeManager
        taskCounts={readyCounts([assignedTask])}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Ada');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete assignee',
    });
    expect(dialog).toHaveTextContent(
      'Delete Ada? 1 assigned task will become Unassigned.'
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(apiMocks.deleteAssignee).not.toHaveBeenCalled();

    confirmAssigneeDelete('Ada');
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
    renderWithClient(
      <AssigneeManager taskCounts={readyCounts()} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Ada');

    confirmAssigneeDelete('Ada');
    await waitFor(() =>
      expect(apiMocks.deleteAssignee).toHaveBeenCalledTimes(1)
    );
    expect(apiMocks.deleteAssignee.mock.calls[0][0]).toBe('p1');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // The first request is still in flight; the second confirmation must still
    // send its request and must not leave a dead dialog behind.
    confirmAssigneeDelete('Bea');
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
    renderWithClient(
      <StateManager taskCounts={readyCounts()} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Empty One');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete workflow state',
    });
    expect(dialog).toHaveTextContent('Delete the empty “Empty One” state?');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(apiMocks.deleteState).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Empty One' }));
    fireEvent.click(
      within(
        screen.getByRole('alertdialog', { name: 'Delete workflow state' })
      ).getByRole('button', { name: 'Delete state' })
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
    renderWithClient(
      <StateManager taskCounts={readyCounts()} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Empty Two');

    const confirmDelete = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Delete ${name}` }));
      fireEvent.click(
        within(
          screen.getByRole('alertdialog', { name: 'Delete workflow state' })
        ).getByRole('button', { name: 'Delete state' })
      );
    };

    confirmDelete('Empty One');
    await waitFor(() =>
      expect(apiMocks.deleteState).toHaveBeenCalledWith('e1', undefined)
    );
    confirmDelete('Empty Two');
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
      <StateManager taskCounts={readyCounts([assignedTask])} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for To do');

    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    const box = screen.getByRole('alertdialog', {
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
    renderWithClient(
      <StateManager taskCounts={readyCounts()} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Done');

    expect(rowCheckbox('Done')).toBeChecked();
    expect(rowCheckbox('To do')).not.toBeChecked();
    expect(rowCheckbox('Empty One')).not.toBeChecked();
  });

  it('sends the toggled completion flag in both directions when saving a row', async () => {
    renderWithClient(
      <StateManager taskCounts={readyCounts()} notify={vi.fn()} />
    );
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
    renderWithClient(
      <StateManager taskCounts={readyCounts()} notify={vi.fn()} />
    );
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
    renderWithClient(
      <StateManager taskCounts={readyCounts()} notify={vi.fn()} />
    );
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

describe('AssigneeManager task counts (BL-17)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.assignees.mockResolvedValue([ada, bea]);
  });

  afterEach(cleanup);

  it('surfaces archived task counts alongside active ones in the delete warning', async () => {
    renderWithClient(
      <AssigneeManager
        taskCounts={readyCounts(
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
    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete assignee',
    });
    expect(dialog).toHaveTextContent(
      'Delete Ada? 1 assigned task will become Unassigned. 2 archived tasks will also become Unassigned.'
    );
  });

  it('reports unknown counts instead of zero while task counts are loading or failed', async () => {
    const { unmount } = renderWithClient(
      <AssigneeManager
        taskCounts={{ status: 'loading', active: [], archived: [] }}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    let dialog = screen.getByRole('alertdialog', { name: 'Delete assignee' });
    expect(dialog).toHaveTextContent('Task counts are still loading');
    expect(dialog).not.toHaveTextContent('0 assigned');
    unmount();

    renderWithClient(
      <AssigneeManager
        taskCounts={{ status: 'error', active: [], archived: [] }}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    dialog = screen.getByRole('alertdialog', { name: 'Delete assignee' });
    expect(dialog).toHaveTextContent('Task counts could not be loaded');
    expect(dialog).not.toHaveTextContent('0 assigned');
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
      <StateManager
        taskCounts={readyCounts([], [archivedInTodo])}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for To do');

    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    const box = screen.getByRole('alertdialog', {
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
      <StateManager
        taskCounts={{ status: 'error', active: [], archived: [] }}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for To do');
    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    let box = screen.getByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent('Task counts could not be loaded');
    expect(
      screen.queryByRole('alertdialog', { name: 'Delete workflow state' })
    ).not.toBeInTheDocument();
    unmount();

    renderWithClient(
      <StateManager
        taskCounts={{ status: 'loading', active: [], archived: [] }}
        notify={vi.fn()}
      />
    );
    await screen.findByLabelText('Name for To do');
    fireEvent.click(screen.getByRole('button', { name: 'Delete To do' }));
    box = screen.getByRole('alertdialog', {
      name: 'Choose task destination',
    });
    expect(box).toHaveTextContent('Task counts are still loading');
    expect(
      screen.queryByRole('alertdialog', { name: 'Delete workflow state' })
    ).not.toBeInTheDocument();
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
      <AssigneeManager taskCounts={readyCounts()} notify={vi.fn()} />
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
      <AssigneeManager taskCounts={readyCounts()} notify={vi.fn()} />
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
      <AssigneeManager taskCounts={readyCounts()} notify={vi.fn()} />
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
      <AssigneeManager taskCounts={readyCounts()} notify={vi.fn()} />
    );
    await screen.findByLabelText('Name for Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Ada' }));
    expect(
      screen.getByRole('alertdialog', { name: 'Delete assignee' })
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
      <StateManager taskCounts={readyCounts()} notify={vi.fn()} />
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
      <StateManager taskCounts={readyCounts()} notify={vi.fn()} />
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
