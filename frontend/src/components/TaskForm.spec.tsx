import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import type { Assignee, Task, WorkflowState } from '../types';
import {
  buildDirtyTaskPatch,
  mergeDraftWithLatest,
  TaskForm,
} from './TaskForm';

const todo: WorkflowState = {
  id: 'state-todo',
  name: 'To do',
  color: '#2563eb',
  position: 0,
  isCompletionState: false,
  createdAt: '2026-09-29T12:00:00.000Z',
  updatedAt: '2026-09-29T12:00:00.000Z',
};
const doing: WorkflowState = {
  id: 'state-doing',
  name: 'Doing',
  color: '#d97706',
  position: 1,
  isCompletionState: false,
  createdAt: '2026-09-29T12:00:00.000Z',
  updatedAt: '2026-09-29T12:00:00.000Z',
};
const alice: Assignee = {
  id: 'assignee-alice',
  name: 'Alice',
  avatarColor: '#2563eb',
  createdAt: '2026-09-29T12:00:00.000Z',
  updatedAt: '2026-09-29T12:00:00.000Z',
};
const bob: Assignee = {
  id: 'assignee-bob',
  name: 'Bob',
  avatarColor: '#16a34a',
  createdAt: '2026-09-29T12:00:00.000Z',
  updatedAt: '2026-09-29T12:00:00.000Z',
};

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Original title',
    description: 'Original description',
    stateId: todo.id,
    state: todo,
    assigneeId: alice.id,
    assignee: alice,
    priority: 'MEDIUM',
    dueDate: '2026-10-15',
    position: 0,
    version: 1,
    archivedAt: null,
    createdAt: '2026-09-29T12:00:00.000Z',
    updatedAt: '2026-09-29T12:00:00.000Z',
    ...overrides,
  };
}

describe('TaskForm dirty-field patch and 409 conflict UX (BL-36)', () => {
  afterEach(cleanup);

  it('computes only dirty fields and merges untouched fields from latest server task', () => {
    const baseline = makeTask();
    const draft = {
      title: 'Original title',
      description: 'My updated notes',
      stateId: todo.id,
      assigneeId: '',
      priority: 'MEDIUM' as const,
      dueDate: '2026-10-15',
    };

    expect(buildDirtyTaskPatch(baseline, draft)).toEqual({
      description: 'My updated notes',
      assigneeId: null,
    });

    const latest = makeTask({
      title: 'Server renamed title',
      priority: 'CRITICAL',
      version: 2,
    });
    expect(mergeDraftWithLatest(baseline, latest, draft)).toEqual({
      title: 'Server renamed title',
      description: 'My updated notes',
      stateId: todo.id,
      assigneeId: '',
      priority: 'CRITICAL',
      dueDate: '2026-10-15',
    });
  });

  it('sends full TaskInput when creating a task', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <TaskForm
        defaultStateId={todo.id}
        states={[todo, doing]}
        assignees={[alice, bob]}
        busy={false}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: '  New task  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      title: 'New task',
      description: '',
      stateId: todo.id,
      assigneeId: null,
      priority: 'MEDIUM',
      dueDate: null,
    });
  });

  it('sends only dirty fields plus expectedVersion on edit and closes without PATCH when unchanged', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();
    render(
      <TaskForm
        task={makeTask({ version: 4 })}
        defaultStateId={todo.id}
        states={[todo, doing]}
        assignees={[alice, bob]}
        busy={false}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );

    // Submitting with no edits closes without calling onSubmit
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();

    // Modifying only description sends only description + expectedVersion
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'Only description changed' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      description: 'Only description changed',
      expectedVersion: 4,
    });
  });

  it('preserves draft on 409 conflict, allows merging on top of latest version, and retries cleanly', async () => {
    const latestServerTask = makeTask({
      title: 'Updated by teammate',
      priority: 'HIGH',
      version: 2,
    });
    const onConflictDetected = vi.fn();
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(
          'This task was updated by another session.',
          409,
          latestServerTask
        )
      )
      .mockResolvedValueOnce(undefined);

    render(
      <TaskForm
        task={makeTask({ version: 1 })}
        defaultStateId={todo.id}
        states={[todo, doing]}
        assignees={[alice, bob]}
        busy={false}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
        onConflictDetected={onConflictDetected}
      />
    );

    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'My preserved draft description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This task was updated elsewhere');
    expect(alert).toHaveTextContent('Updated by teammate');
    expect(alert).toHaveTextContent('HIGH');
    expect(onConflictDetected).toHaveBeenCalledWith(latestServerTask);

    // Draft is preserved and Save button is disabled until conflict is resolved
    expect(screen.getByLabelText('Description')).toHaveValue(
      'My preserved draft description'
    );
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    // Keeping edits adopts server title & priority, preserves draft description, and advances expectedVersion
    fireEvent.click(screen.getByRole('button', { name: 'Keep my edits' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Title/)).toHaveValue('Updated by teammate');
    expect(screen.getByLabelText(/Priority/)).toHaveValue('HIGH');
    expect(screen.getByLabelText('Description')).toHaveValue(
      'My preserved draft description'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit).toHaveBeenLastCalledWith({
      description: 'My preserved draft description',
      expectedVersion: 2,
    });
  });

  it('supports discarding local draft via Load latest version and warns when server task was archived', async () => {
    const archivedServerTask = makeTask({
      title: 'Archived on server',
      description: 'Server description',
      archivedAt: '2026-10-02T10:00:00.000Z',
      version: 3,
    });
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('Conflict', 409, archivedServerTask));

    render(
      <TaskForm
        task={makeTask({ version: 1 })}
        defaultStateId={todo.id}
        states={[todo, doing]}
        assignees={[alice, bob]}
        busy={false}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: 'My conflicting title' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'This task was archived in another session.'
    );
    expect(alert).toHaveTextContent('(also edited in your draft)');

    fireEvent.click(
      screen.getByRole('button', { name: 'Load latest version' })
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Title/)).toHaveValue('Archived on server');
    expect(screen.getByLabelText('Description')).toHaveValue(
      'Server description'
    );
  });

  it('focuses the conflict banner, exposes full overlapping server description, and keeps new server relations selectable', async () => {
    const newState: WorkflowState = {
      id: 'state-review',
      name: 'Review',
      color: '#7c3aed',
      position: 2,
      isCompletionState: false,
      createdAt: '2026-09-29T12:00:00.000Z',
      updatedAt: '2026-09-29T12:00:00.000Z',
    };
    const newAssignee: Assignee = {
      id: 'assignee-cara',
      name: 'Cara',
      avatarColor: '#db2777',
      createdAt: '2026-09-29T12:00:00.000Z',
      updatedAt: '2026-09-29T12:00:00.000Z',
    };
    const longServerDescription =
      'Prefix text that is intentionally longer than eighty characters so the preview truncates before the TAIL_MARKER_999.';
    const latestServerTask = makeTask({
      description: longServerDescription,
      stateId: newState.id,
      state: newState,
      assigneeId: newAssignee.id,
      assignee: newAssignee,
      version: 2,
    });
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('Conflict', 409, latestServerTask));

    render(
      <TaskForm
        task={makeTask({ version: 1 })}
        defaultStateId={todo.id}
        states={[todo, doing]}
        assignees={[alice, bob]}
        busy={false}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'My overlapping draft description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    const alert = await screen.findByRole('alert');
    // The banner takes the focus a moment after it appears.
    await waitFor(() => expect(alert).toHaveFocus());
    expect(alert).toHaveTextContent('View full server description');
    expect(alert).toHaveTextContent('TAIL_MARKER_999');
    expect(screen.getByLabelText('Description')).toHaveValue(
      'My overlapping draft description'
    );

    // Rebase onto latest: newly created state and assignee remain selectable even before parent props refresh
    fireEvent.click(screen.getByRole('button', { name: 'Keep my edits' }));
    expect(screen.getByLabelText(/Workflow state/)).toHaveValue(newState.id);
    expect(screen.getByLabelText('Assignee')).toHaveValue(newAssignee.id);
    expect(screen.getByLabelText('Description')).toHaveValue(
      'My overlapping draft description'
    );
  });
});

type RejectionEvents = {
  on: (
    event: 'unhandledRejection',
    listener: (reason: unknown) => void
  ) => void;
  off: (
    event: 'unhandledRejection',
    listener: (reason: unknown) => void
  ) => void;
};

// `frontend/tsconfig.app.json` excludes Node ambient types, so specs reach the
// Vitest runner's process through a narrowly typed global instead of `process`.
const rejectionEvents = (globalThis as unknown as { process: RejectionEvents })
  .process;

describe('TaskForm archive and delete action error handling (BL-08)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function renderTaskForm(
    handlers: {
      onArchive?: () => Promise<void>;
      onDelete?: () => Promise<void>;
    } = {}
  ) {
    return render(
      <TaskForm
        task={makeTask()}
        defaultStateId={todo.id}
        states={[todo, doing]}
        assignees={[alice, bob]}
        busy={false}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
        onArchive={handlers.onArchive}
        onDelete={handlers.onDelete}
      />
    );
  }

  async function settleFormActions() {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }

  // Archiving opens an accessible ConfirmDialog instead of the browser's
  // blocking native confirm prompt (BL-16); this helper drives the same path a
  // keyboard user takes.
  function confirmArchive() {
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Archive task' });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Archive task' })
    );
  }

  // Vitest spies attach a settle handler to every returned promise (for
  // `settledResults`), which marks rejections as handled. Plain async handlers
  // mirror Board's real async wrappers so a discarded rejection actually
  // surfaces as an unhandled rejection on the pre-fix code path.
  function failOnceThenSucceed(error: ApiError) {
    const calls = vi.fn();
    let attempt = 0;
    const handler = async () => {
      calls();
      attempt += 1;
      if (attempt === 1) throw error;
    };
    return { handler, calls };
  }

  it('surfaces one inline error with zero unhandled rejections when archive fails, keeping the draft intact and the button re-clickable', async () => {
    const archive = failOnceThenSucceed(new ApiError('Archive failed', 500));
    const leaks: unknown[] = [];
    const onLeak = (reason: unknown) => leaks.push(reason);
    rejectionEvents.on('unhandledRejection', onLeak);

    try {
      renderTaskForm({ onArchive: archive.handler });
      fireEvent.change(screen.getByLabelText(/Title/), {
        target: { value: 'Draft title survives archive failure' },
      });
      confirmArchive();

      await settleFormActions();
    } finally {
      rejectionEvents.off('unhandledRejection', onLeak);
    }

    expect(leaks).toEqual([]);
    expect(archive.calls).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Archive failed');
    expect(screen.getByLabelText(/Title/)).toHaveValue(
      'Draft title survives archive failure'
    );
    expect(screen.getByRole('button', { name: 'Archive' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  });

  it('surfaces one inline error with zero unhandled rejections when delete fails after confirmation, keeping the draft intact and the button re-clickable', async () => {
    const deletion = failOnceThenSucceed(new ApiError('Delete failed', 500));
    const leaks: unknown[] = [];
    const onLeak = (reason: unknown) => leaks.push(reason);
    rejectionEvents.on('unhandledRejection', onLeak);

    try {
      renderTaskForm({ onDelete: deletion.handler });
      fireEvent.change(screen.getByLabelText(/Title/), {
        target: { value: 'Draft title survives delete failure' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Delete permanently' })
      );
      const dialog = screen.getByRole('alertdialog', {
        name: 'Delete task permanently',
      });
      expect(dialog).toHaveTextContent(
        'Permanently delete this task? This cannot be undone.'
      );
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Delete permanently' })
      );

      await settleFormActions();
    } finally {
      rejectionEvents.off('unhandledRejection', onLeak);
    }

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(leaks).toEqual([]);
    expect(deletion.calls).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Delete failed');
    expect(screen.getByLabelText(/Title/)).toHaveValue(
      'Draft title survives delete failure'
    );
    expect(
      screen.getByRole('button', { name: 'Delete permanently' })
    ).toBeEnabled();
  });

  it('clears the previous error and succeeds when archive is retried', async () => {
    const archive = failOnceThenSucceed(new ApiError('Archive failed', 500));
    const leaks: unknown[] = [];
    const onLeak = (reason: unknown) => leaks.push(reason);
    rejectionEvents.on('unhandledRejection', onLeak);

    try {
      renderTaskForm({ onArchive: archive.handler });
      confirmArchive();

      await settleFormActions();
      expect(leaks).toEqual([]);
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent('Archive failed');

      confirmArchive();

      await settleFormActions();
    } finally {
      rejectionEvents.off('unhandledRejection', onLeak);
    }

    expect(archive.calls).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(leaks).toEqual([]);
  });

  it('skips delete without an error when the confirmation is cancelled', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const leaks: unknown[] = [];
    const onLeak = (reason: unknown) => leaks.push(reason);
    rejectionEvents.on('unhandledRejection', onLeak);

    try {
      renderTaskForm({ onDelete });
      fireEvent.click(
        screen.getByRole('button', { name: 'Delete permanently' })
      );
      const dialog = screen.getByRole('alertdialog', {
        name: 'Delete task permanently',
      });
      expect(dialog).toHaveTextContent(
        'Permanently delete this task? This cannot be undone.'
      );
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await settleFormActions();
    } finally {
      rejectionEvents.off('unhandledRejection', onLeak);
    }

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(leaks).toEqual([]);
  });
});

describe('TaskForm readable form (BL-57)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  /** Reports a coarse primary pointer the way a phone or tablet does. */
  function stubPointer(coarse: boolean) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: coarse && query === '(pointer: coarse)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    }));
  }

  function renderCreateForm() {
    return render(
      <TaskForm
        defaultStateId={todo.id}
        states={[todo, doing]}
        assignees={[alice, bob]}
        busy={false}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
      />
    );
  }

  function renderEditForm() {
    return render(
      <TaskForm
        task={makeTask()}
        defaultStateId={todo.id}
        states={[todo, doing]}
        assignees={[alice, bob]}
        busy={false}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn()}
      />
    );
  }

  it('keeps the required mark on the label line and still marks the field required', () => {
    renderEditForm();

    const title = screen.getByLabelText(/Title/);
    expect(title).toBeRequired();
    const label = title.closest('label');
    expect(label).not.toBeNull();
    if (!label) return;
    const caption = label.querySelector<HTMLElement>('.field-label');
    expect(caption).not.toBeNull();
    if (!caption) return;
    expect(caption).toHaveTextContent('Title');
    const mark = within(caption).getByText('*');
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(caption.firstElementChild).toBe(mark);
    expect(screen.getByLabelText(/Workflow state/)).toBeRequired();
    expect(screen.getByLabelText(/Priority/)).toBeRequired();
  });

  it('leaves the title unfocused when an existing task opens on a touch device', () => {
    stubPointer(true);
    renderEditForm();

    expect(screen.getByLabelText(/Title/)).not.toHaveFocus();
  });

  it('still focuses the title of a new task on a touch device, and of any task on a desktop', () => {
    stubPointer(true);
    renderCreateForm();
    expect(screen.getByLabelText(/Title/)).toHaveFocus();

    cleanup();
    stubPointer(false);
    renderEditForm();
    expect(screen.getByLabelText(/Title/)).toHaveFocus();
  });

  it('offers a quiet text-style permanent delete beside the archive button', () => {
    renderEditForm();

    const archive = screen.getByRole('button', { name: 'Archive' });
    const remove = screen.getByRole('button', { name: 'Delete permanently' });
    expect(archive).toHaveClass('button');
    expect(archive).not.toHaveClass('text-danger');
    expect(remove).toHaveClass('button', 'text-danger');
    expect(remove).not.toHaveClass('danger');
  });
});
