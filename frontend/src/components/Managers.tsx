import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { Assignee, Task, WorkflowState } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Operation failed';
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
  const [name, setName] = useState(person.name);
  const [color, setColor] = useState(person.avatarColor);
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

export function AssigneeManager({
  tasks,
  notify,
}: {
  tasks: Task[];
  notify: (message: string, error?: boolean) => void;
}) {
  const client = useQueryClient();
  const { data: assignees = [] } = useQuery({
    queryKey: ['assignees'],
    queryFn: api.assignees,
  });
  const [name, setName] = useState('');
  const [color, setColor] = useState('#6366f1');
  const [pendingDelete, setPendingDelete] = useState<{
    person: Assignee;
    count: number;
  } | null>(null);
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
            onDelete={() => {
              const count = tasks.filter(
                task => task.assigneeId === person.id
              ).length;
              setPendingDelete({ person, count });
            }}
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
          pendingDelete
            ? `Delete ${pendingDelete.person.name}? ${pendingDelete.count} assigned task${pendingDelete.count === 1 ? '' : 's'} will become Unassigned.`
            : ''
        }
        confirmLabel="Delete assignee"
        cancelLabel="Cancel"
        danger
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          remove.mutate(target.person.id);
        }}
        onCancel={() => setPendingDelete(null)}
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
  const [name, setName] = useState(state.name);
  const [color, setColor] = useState(state.color);
  const [completion, setCompletion] = useState(state.isCompletionState);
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

export function StateManager({
  tasks,
  notify,
}: {
  tasks: Task[];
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
  const [deleting, setDeleting] = useState<WorkflowState | null>(null);
  const [destination, setDestination] = useState('');
  const [emptyDelete, setEmptyDelete] = useState<WorkflowState | null>(null);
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
      setDeleting(null);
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
    const activeCount = tasks.filter(task => task.stateId === state.id).length;
    if (activeCount > 0) {
      setDeleting(state);
      setDestination(states.find(item => item.id !== state.id)?.id ?? '');
    } else {
      setEmptyDelete(state);
    }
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
      {deleting && (
        <div
          className="migration-box"
          role="alertdialog"
          aria-label="Choose task destination"
        >
          <strong>
            Move {tasks.filter(task => task.stateId === deleting.id).length}{' '}
            active task(s) before deleting “{deleting.name}”
          </strong>
          <label>
            Destination state
            <select
              value={destination}
              onChange={e => setDestination(e.target.value)}
            >
              {states
                .filter(state => state.id !== deleting.id)
                .map(state => (
                  <option key={state.id} value={state.id}>
                    {state.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="row-actions">
            <button className="button ghost" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button
              className="button danger"
              disabled={!destination || remove.isPending}
              onClick={() =>
                remove.mutate({ id: deleting.id, destinationId: destination })
              }
            >
              Move tasks & delete
            </button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={emptyDelete !== null}
        title="Delete workflow state"
        message={
          emptyDelete ? `Delete the empty “${emptyDelete.name}” state?` : ''
        }
        confirmLabel="Delete state"
        cancelLabel="Cancel"
        danger
        onConfirm={() => {
          if (!emptyDelete) return;
          const target = emptyDelete;
          setEmptyDelete(null);
          remove.mutate({ id: target.id });
        }}
        onCancel={() => setEmptyDelete(null)}
      />
    </div>
  );
}
