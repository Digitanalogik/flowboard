import { useEffect, useState, type FormEvent } from 'react';
import type {
  Assignee,
  Priority,
  Task,
  TaskInput,
  WorkflowState,
} from '../types';

const priorities: Priority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export function TaskForm({
  task,
  defaultStateId,
  states,
  assignees,
  busy,
  onSubmit,
  onCancel,
  onArchive,
  onDelete,
}: {
  task?: Task;
  defaultStateId: string;
  states: WorkflowState[];
  assignees: Assignee[];
  busy: boolean;
  onSubmit: (input: TaskInput) => Promise<void>;
  onCancel: () => void;
  onArchive?: () => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [stateId, setStateId] = useState(task?.stateId ?? defaultStateId);
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? '');
  const [priority, setPriority] = useState<Priority>(
    task?.priority ?? 'MEDIUM'
  );
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [error, setError] = useState('');

  useEffect(() => document.getElementById('task-title')?.focus(), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError('Title is required.');
      return;
    }
    setError('');
    try {
      await onSubmit({
        title: title.trim(),
        description,
        stateId,
        assigneeId: assigneeId || null,
        priority,
        dueDate: dueDate || null,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Saving failed');
    }
  }

  return (
    <form onSubmit={submit} className="form-stack">
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      <label>
        Title <span aria-hidden="true">*</span>
        <input
          id="task-title"
          value={title}
          onChange={e => setTitle(e.target.value)}
          maxLength={200}
          required
        />
      </label>
      <label>
        Description
        <textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          maxLength={20_000}
          rows={5}
        />
      </label>
      <div className="form-grid">
        <label>
          Workflow state <span aria-hidden="true">*</span>
          <select
            value={stateId}
            onChange={e => setStateId(e.target.value)}
            required
          >
            {states.map(state => (
              <option key={state.id} value={state.id}>
                {state.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Assignee
          <select
            value={assigneeId}
            onChange={e => setAssigneeId(e.target.value)}
          >
            <option value="">Unassigned</option>
            {assignees.map(person => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Priority <span aria-hidden="true">*</span>
          <select
            value={priority}
            onChange={e => setPriority(e.target.value as Priority)}
          >
            {priorities.map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          Due date
          <input
            type="date"
            value={dueDate}
            onChange={e => setDueDate(e.target.value)}
          />
        </label>
      </div>
      <footer className="form-actions">
        {task && (
          <div className="danger-actions">
            <button
              type="button"
              className="button subtle-danger"
              disabled={busy}
              onClick={() => onArchive?.()}
            >
              Archive
            </button>
            <button
              type="button"
              className="button danger"
              disabled={busy}
              onClick={() =>
                window.confirm(
                  'Permanently delete this task? This cannot be undone.'
                ) && onDelete?.()
              }
            >
              Delete permanently
            </button>
          </div>
        )}
        <span className="spacer" />
        <button
          type="button"
          className="button ghost"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
        <button className="button primary" disabled={busy}>
          {busy ? 'Saving…' : task ? 'Save changes' : 'Create task'}
        </button>
      </footer>
    </form>
  );
}
