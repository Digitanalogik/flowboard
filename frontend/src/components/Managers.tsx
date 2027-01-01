import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { Assignee, Task, WorkflowState } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Operation failed';
}

/**
 * BL-17 · Task counts behind the manager deletion warnings (`AUD-15`,
 * `AUD-23`).
 *
 * `App.tsx` loads `['tasks', false]` and `['tasks', true]` on demand and folds
 * both query states into a single status. A pending or failed query must never
 * collapse into an empty array that reads as "0 tasks" in a deletion warning,
 * so `active` and `archived` are only presented when `status` is `ready`.
 */
export interface TaskCounts {
  status: 'loading' | 'error' | 'ready';
  active: Task[];
  archived: Task[];
}

export function combineTaskCounts(sources: {
  active: { data?: Task[]; isPending: boolean; isError: boolean };
  archived: { data?: Task[]; isPending: boolean; isError: boolean };
}): TaskCounts {
  const pending = sources.active.isPending || sources.archived.isPending;
  const failed = sources.active.isError || sources.archived.isError;
  return {
    status: pending ? 'loading' : failed ? 'error' : 'ready',
    active: sources.active.data ?? [],
    archived: sources.archived.data ?? [],
  };
}

/**
 * Row-local draft that follows server updates only while the user has not
 * touched the field. `BL-50` polls `['states']` and `['assignees']` every 10 s
 * and `refetchOnWindowFocus` refetches on tab return, so a clean row has to
 * show the fresh server value while an unsaved edit has to survive the
 * refetch. Saving, reverting, or discarding the draft (the row unmounts with
 * its modal or a delete) reconciles the row with the current server state.
 */
function useRowDraft<T>(serverValue: T): [T, (next: T) => void] {
  const [draft, setDraft] = useState<{ value: T } | null>(null);
  const matches = draft !== null && Object.is(draft.value, serverValue);
  if (matches) {
    // Another client, or our own save, moved the server value onto the draft.
    // Drop the draft during render (a guarded reset that converges in one
    // re-render) so the row is clean and follows later refetches again.
    setDraft(null);
  }
  return [
    draft === null || matches ? serverValue : draft.value,
    (next: T) =>
      setDraft(Object.is(next, serverValue) ? null : { value: next }),
  ];
}

function AssigneeRow({
  person,
  onSave,
  onDelete,
}: {
  person: Assignee;
  onSave: (name: string, color: string) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useRowDraft(person.name);
  const [color, setColor] = useRowDraft(person.avatarColor);
  return (
    <div className="manager-row">
      <input
        aria-label={`Name for ${person.name}`}
        value={name}
        onChange={e => setName(e.target.value)}
        maxLength={120}
      />
      <input
        aria-label={`Color for ${person.name}`}
        type="color"
        value={color}
        onChange={e => setColor(e.target.value)}
      />
      <button
        className="button small"
        onClick={() => onSave(name.trim(), color)}
        disabled={!name.trim()}
      >
        Save
      </button>
      <button
        className="icon-button danger-icon"
        aria-label={`Delete ${person.name}`}
        onClick={onDelete}
      >
        <Trash2 size={17} />
      </button>
    </div>
  );
}

/**
 * Deleting an assignee clears `tasks.assignee_id` on every task the person
 * owns, archived ones included, so the confirmation reports both counts and
 * says plainly when they are not known yet.
 */
function assigneeDeleteMessage(person: Assignee, taskCounts: TaskCounts) {
  if (taskCounts.status === 'loading') {
    return `Delete ${person.name}? Task counts are still loading, so the number of affected active and archived tasks is not known yet.`;
  }
  if (taskCounts.status === 'error') {
    return `Delete ${person.name}? Task counts could not be loaded, so the number of affected active and archived tasks is unknown.`;
  }
  const active = taskCounts.active.filter(
    task => task.assigneeId === person.id
  ).length;
  const archived = taskCounts.archived.filter(
    task => task.assigneeId === person.id
  ).length;
  const archivedImpact =
    archived === 0
      ? 'No archived tasks are assigned to them.'
      : `${archived} archived task${archived === 1 ? '' : 's'} will also become Unassigned.`;
  return `Delete ${person.name}? ${active} assigned task${active === 1 ? '' : 's'} will become Unassigned. ${archivedImpact}`;
}

export function AssigneeManager({
  taskCounts,
  notify,
}: {
  taskCounts: TaskCounts;
  notify: (message: string, error?: boolean) => void;
}) {
  const client = useQueryClient();
  const { data: assignees = [] } = useQuery({
    queryKey: ['assignees'],
    queryFn: api.assignees,
  });
  const [name, setName] = useState('');
  const [color, setColor] = useState('#6366f1');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  // A row deleted elsewhere (background refetch) closes its pending dialog
  // instead of leaving a confirmation for an assignee that no longer exists.
  const pendingDelete =
    pendingDeleteId === null
      ? null
      : (assignees.find(person => person.id === pendingDeleteId) ?? null);
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['assignees'] }),
      client.invalidateQueries({ queryKey: ['tasks'] }),
    ]);
  };
  const create = useMutation({
    mutationFn: api.createAssignee,
    onSuccess: async () => {
      setName('');
      await refresh();
      notify('Assignee created.');
    },
    onError: e => notify(errorText(e), true),
  });
  const update = useMutation({
    mutationFn: ({
      id,
      name,
      avatarColor,
    }: {
      id: string;
      name: string;
      avatarColor: string;
    }) => api.updateAssignee(id, { name, avatarColor }),
    onSuccess: async () => {
      await refresh();
      notify('Assignee updated.');
    },
    onError: e => notify(errorText(e), true),
  });
  const remove = useMutation({
    mutationFn: api.deleteAssignee,
    onSuccess: async () => {
      await refresh();
      notify('Assignee deleted; their tasks are now unassigned.');
    },
    onError: e => notify(errorText(e), true),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) create.mutate({ name: name.trim(), avatarColor: color });
  }
  return (
    <div className="manager-stack">
      <p className="muted">
        People can own one or more tasks. Removing a person safely leaves their
        tasks unassigned.
      </p>
      <form className="create-row" onSubmit={submit}>
        <input
          aria-label="New assignee name"
          placeholder="Full name"
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={120}
          required
        />
        <input
          aria-label="Avatar color"
          type="color"
          value={color}
          onChange={e => setColor(e.target.value)}
        />
        <button className="button primary" disabled={create.isPending}>
          Add person
        </button>
      </form>
      <div className="manager-list">
        {assignees.map(person => (
          <AssigneeRow
            key={person.id}
            person={person}
            onSave={(nextName, avatarColor) =>
              update.mutate({ id: person.id, name: nextName, avatarColor })
            }
            onDelete={() => setPendingDeleteId(person.id)}
          />
        ))}
        {!assignees.length && (
          <div className="empty-state compact">No assignees yet.</div>
        )}
      </div>
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete assignee"
        message={
          pendingDelete ? assigneeDeleteMessage(pendingDelete, taskCounts) : ''
        }
        confirmLabel="Delete assignee"
        cancelLabel="Cancel"
        danger
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDeleteId(null);
          remove.mutate(target.id);
        }}
        onCancel={() => setPendingDeleteId(null)}
      />
    </div>
  );
}

function StateRow({
  state,
  index,
  total,
  onSave,
  onMove,
  onDelete,
}: {
  state: WorkflowState;
  index: number;
  total: number;
  onSave: (name: string, color: string, completion: boolean) => void;
  onMove: (delta: number) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useRowDraft(state.name);
  const [color, setColor] = useRowDraft(state.color);
  const [completion, setCompletion] = useRowDraft(state.isCompletionState);
  return (
    <div className="manager-row state-row">
      <span className="position-number">{index + 1}</span>
      <input
        aria-label={`Name for ${state.name}`}
        value={name}
        onChange={e => setName(e.target.value)}
        maxLength={100}
      />
      <input
        aria-label={`Color for ${state.name}`}
        type="color"
        value={color}
        onChange={e => setColor(e.target.value)}
      />
      <button
        className="icon-button"
        aria-label={`Move ${state.name} left`}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <ArrowLeft size={17} />
      </button>
      <button
        className="icon-button"
        aria-label={`Move ${state.name} right`}
        disabled={index === total - 1}
        onClick={() => onMove(1)}
      >
        <ArrowRight size={17} />
      </button>
      {/* styles.css belongs to BL-41, so the layout-only overrides below are
          inline: the global `label { flex-direction: column }` and
          `input { width: 100% }` rules would otherwise render this checkbox as
          a full-width box stacked above its own text, growing the row 60->94px. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <label style={{ flexDirection: 'row', alignItems: 'center' }}>
          <input
            type="checkbox"
            style={{ width: 'auto' }}
            checked={completion}
            onChange={e => setCompletion(e.target.checked)}
          />
          Completion column
        </label>
        <button
          className="button small"
          onClick={() => onSave(name.trim(), color, completion)}
          disabled={!name.trim()}
        >
          Save
        </button>
      </div>
      <button
        className="icon-button danger-icon"
        aria-label={`Delete ${state.name}`}
        onClick={onDelete}
      >
        <Trash2 size={17} />
      </button>
    </div>
  );
}

interface StateTaskCounts {
  active: number;
  archived: number;
}

function stateTaskCounts(
  stateId: string,
  taskCounts: TaskCounts
): StateTaskCounts {
  return {
    active: taskCounts.active.filter(task => task.stateId === stateId).length,
    archived: taskCounts.archived.filter(task => task.stateId === stateId)
      .length,
  };
}

function migrationHeading(
  state: WorkflowState,
  counts: StateTaskCounts | null
): string {
  if (!counts) return `Move tasks before deleting “${state.name}”`;
  if (counts.active > 0) {
    return `Move ${counts.active} active task(s) before deleting “${state.name}”`;
  }
  return `Move ${counts.archived} archived task(s) before deleting “${state.name}”`;
}

function migrationDetail(
  status: TaskCounts['status'],
  counts: StateTaskCounts | null
): string {
  if (!counts) {
    return status === 'loading'
      ? 'Task counts are still loading, so this state cannot be confirmed empty yet. Choose a destination for any active or archived tasks it holds.'
      : 'Task counts could not be loaded, so this state cannot be confirmed empty. Choose a destination for any active or archived tasks it holds.';
  }
  if (counts.active > 0) {
    return counts.archived === 0
      ? 'No archived tasks are affected.'
      : `${counts.archived} archived task(s) will also be moved to the destination state.`;
  }
  return 'This state has no active tasks; its archived tasks move to the destination state.';
}

export function StateManager({
  taskCounts,
  notify,
}: {
  taskCounts: TaskCounts;
  notify: (message: string, error?: boolean) => void;
}) {
  const client = useQueryClient();
  const { data: states = [] } = useQuery({
    queryKey: ['states'],
    queryFn: api.states,
  });
  const [name, setName] = useState('');
  const [color, setColor] = useState('#f59e0b');
  const [completion, setCompletion] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [destination, setDestination] = useState('');
  // A state deleted elsewhere (background refetch) closes its pending dialog
  // instead of leaving a destination flow for a column that no longer exists.
  const pendingDelete =
    pendingDeleteId === null
      ? null
      : (states.find(state => state.id === pendingDeleteId) ?? null);
  const otherStates = pendingDelete
    ? states.filter(state => state.id !== pendingDelete.id)
    : [];
  const destinationId = otherStates.some(state => state.id === destination)
    ? destination
    : (otherStates[0]?.id ?? '');
  const pendingCounts =
    pendingDelete && taskCounts.status === 'ready'
      ? stateTaskCounts(pendingDelete.id, taskCounts)
      : null;
  // Only a state with no active and no archived tasks may be called empty. A
  // pending or failed count keeps the destination flow, so the warning never
  // reads as "0 tasks" when the numbers are actually unknown.
  const emptyDelete =
    pendingDelete !== null &&
    pendingCounts !== null &&
    pendingCounts.active === 0 &&
    pendingCounts.archived === 0;
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['states'] }),
      client.invalidateQueries({ queryKey: ['tasks'] }),
    ]);
  };
  const create = useMutation({
    mutationFn: api.createState,
    onSuccess: async () => {
      setName('');
      setCompletion(false);
      await refresh();
      notify('Workflow state created.');
    },
    onError: e => notify(errorText(e), true),
  });
  const update = useMutation({
    mutationFn: ({
      id,
      name,
      color,
      isCompletionState,
    }: {
      id: string;
      name: string;
      color: string;
      isCompletionState: boolean;
    }) => api.updateState(id, { name, color, isCompletionState }),
    onSuccess: async () => {
      await refresh();
      notify('Workflow state updated.');
    },
    onError: e => notify(errorText(e), true),
  });
  const reorder = useMutation({
    mutationFn: api.reorderStates,
    onSuccess: refresh,
    onError: e => notify(errorText(e), true),
  });
  const remove = useMutation({
    mutationFn: ({
      id,
      destinationId,
    }: {
      id: string;
      destinationId?: string;
    }) => api.deleteState(id, destinationId),
    onSuccess: async () => {
      setPendingDeleteId(null);
      setDestination('');
      await refresh();
      notify('Workflow state deleted safely.');
    },
    onError: e => notify(errorText(e), true),
  });

  function askDelete(state: WorkflowState) {
    if (states.length === 1) {
      notify('The final workflow state cannot be deleted.', true);
      return;
    }
    setPendingDeleteId(state.id);
    setDestination(states.find(item => item.id !== state.id)?.id ?? '');
  }
  function move(index: number, delta: number) {
    const ids = states.map(state => state.id);
    [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
    reorder.mutate(ids);
  }
  return (
    <div className="manager-stack">
      <p className="muted">
        Columns keep this order after refresh. Tasks are never silently deleted
        with a column.
      </p>
      <form
        className="create-row"
        onSubmit={e => {
          e.preventDefault();
          if (name.trim())
            create.mutate({
              name: name.trim(),
              color,
              isCompletionState: completion,
            });
        }}
      >
        <input
          aria-label="New workflow state name"
          placeholder="State name"
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={100}
          required
        />
        <input
          aria-label="State color"
          type="color"
          value={color}
          onChange={e => setColor(e.target.value)}
        />
        {/* Same inline layout bridge as the state rows above. */}
        <label style={{ flexDirection: 'row', alignItems: 'center' }}>
          <input
            type="checkbox"
            style={{ width: 'auto' }}
            checked={completion}
            onChange={e => setCompletion(e.target.checked)}
          />
          Mark as completion column
        </label>
        <button className="button primary" disabled={create.isPending}>
          Add state
        </button>
      </form>
      <div className="manager-list">
        {states.map((state, index) => (
          <StateRow
            key={state.id}
            state={state}
            index={index}
            total={states.length}
            onSave={(nextName, nextColor, nextCompletion) =>
              update.mutate({
                id: state.id,
                name: nextName,
                color: nextColor,
                isCompletionState: nextCompletion,
              })
            }
            onMove={delta => move(index, delta)}
            onDelete={() => askDelete(state)}
          />
        ))}
      </div>
      {pendingDelete && !emptyDelete && (
        <div
          className="migration-box"
          role="alertdialog"
          aria-label="Choose task destination"
        >
          <strong>{migrationHeading(pendingDelete, pendingCounts)}</strong>
          <span className="muted">
            {migrationDetail(taskCounts.status, pendingCounts)}
          </span>
          <label>
            Destination state
            <select
              value={destinationId}
              onChange={e => setDestination(e.target.value)}
            >
              {otherStates.map(state => (
                <option key={state.id} value={state.id}>
                  {state.name}
                </option>
              ))}
            </select>
          </label>
          <div className="row-actions">
            <button
              className="button ghost"
              onClick={() => setPendingDeleteId(null)}
            >
              Cancel
            </button>
            <button
              className="button danger"
              disabled={!destinationId || remove.isPending}
              onClick={() =>
                remove.mutate({ id: pendingDelete.id, destinationId })
              }
            >
              Move tasks & delete
            </button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={emptyDelete}
        title="Delete workflow state"
        message={
          emptyDelete && pendingDelete
            ? `Delete the empty “${pendingDelete.name}” state?`
            : ''
        }
        confirmLabel="Delete state"
        cancelLabel="Cancel"
        danger
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDeleteId(null);
          setDestination('');
          remove.mutate({ id: target.id });
        }}
        onCancel={() => setPendingDeleteId(null)}
      />
    </div>
  );
}
