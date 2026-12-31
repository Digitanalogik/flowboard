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
import { AssigneeManager, StateManager } from './Managers';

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

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function renderWithClient(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>
  );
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
      <AssigneeManager tasks={[assignedTask]} notify={vi.fn()} />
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
    renderWithClient(<AssigneeManager tasks={[]} notify={vi.fn()} />);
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
    renderWithClient(<StateManager tasks={[]} notify={vi.fn()} />);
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
    renderWithClient(<StateManager tasks={[]} notify={vi.fn()} />);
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
    renderWithClient(<StateManager tasks={[assignedTask]} notify={vi.fn()} />);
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
    renderWithClient(<StateManager tasks={[]} notify={vi.fn()} />);
    await screen.findByLabelText('Name for Done');

    expect(rowCheckbox('Done')).toBeChecked();
    expect(rowCheckbox('To do')).not.toBeChecked();
    expect(rowCheckbox('Empty One')).not.toBeChecked();
  });

  it('sends the toggled completion flag in both directions when saving a row', async () => {
    renderWithClient(<StateManager tasks={[]} notify={vi.fn()} />);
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
    renderWithClient(<StateManager tasks={[]} notify={vi.fn()} />);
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
    renderWithClient(<StateManager tasks={[]} notify={vi.fn()} />);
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
