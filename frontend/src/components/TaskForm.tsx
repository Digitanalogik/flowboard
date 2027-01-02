import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { t } from '../i18n';
import { ApiError } from '../api';
import { ConfirmDialog } from './ConfirmDialog';
import type {
  Assignee,
  Priority,
  Task,
  TaskInput,
  UpdateTaskInput,
  WorkflowState,
} from '../types';

const priorities: Priority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

/**
 * Phones and tablets report a coarse primary pointer. Opening an existing task
 * on one of them must not focus the title: the on-screen keyboard would cover
 * half the form before the user picked a field. Focus still lands inside the
 * dialog through `Modal`, and a new task keeps focusing the title, because the
 * user opened it to type. A touchscreen laptop with a mouse or trackpad keeps
 * a fine primary pointer, so it still focuses the title. Requiring no hover as
 * well would drop the Android browsers that claim to hover.
 */
function hasCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

export interface TaskDraft {
  title: string;
  description: string;
  stateId: string;
  assigneeId: string;
  priority: Priority;
  dueDate: string;
}

export interface ConflictChangeSummary {
  field: string;
  label: string;
  serverValue: string;
  fullServerValue?: string;
  overlapsDraft: boolean;
}

export function buildDirtyTaskPatch(
  baseline: Task,
  draft: TaskDraft
): Partial<TaskInput> {
  const patch: Partial<TaskInput> = {};
  const trimmedTitle = draft.title.trim();
  if (trimmedTitle !== baseline.title) patch.title = trimmedTitle;
  if (draft.description !== baseline.description)
    patch.description = draft.description;
  if (draft.stateId !== baseline.stateId) patch.stateId = draft.stateId;
  const normalizedAssigneeId = draft.assigneeId || null;
  if (normalizedAssigneeId !== baseline.assigneeId)
    patch.assigneeId = normalizedAssigneeId;
  if (draft.priority !== baseline.priority) patch.priority = draft.priority;
  const normalizedDueDate = draft.dueDate || null;
  if (normalizedDueDate !== baseline.dueDate) patch.dueDate = normalizedDueDate;
  return patch;
}

export function mergeDraftWithLatest(
  baseline: Task,
  latest: Task,
  draft: TaskDraft
): TaskDraft {
  const dirty = buildDirtyTaskPatch(baseline, draft);
  return {
    title: 'title' in dirty ? draft.title : latest.title,
    description:
      'description' in dirty ? draft.description : latest.description,
    stateId: 'stateId' in dirty ? draft.stateId : latest.stateId,
    assigneeId:
      'assigneeId' in dirty ? draft.assigneeId : (latest.assigneeId ?? ''),
    priority: 'priority' in dirty ? draft.priority : latest.priority,
    dueDate: 'dueDate' in dirty ? draft.dueDate : (latest.dueDate ?? ''),
  };
}

function summarizeDescription(description: string): string {
  const trimmed = description.trim();
  if (!trimmed) return t('(empty)');
  return trimmed.length > 80 ? `${trimmed.slice(0, 77)}…` : trimmed;
}

function describeServerChanges(
  baseline: Task,
  latest: Task,
  dirty: Partial<TaskInput>,
  states: WorkflowState[],
  assignees: Assignee[]
): ConflictChangeSummary[] {
  const changes: ConflictChangeSummary[] = [];
  if (latest.title !== baseline.title) {
    changes.push({
      field: 'title',
      label: t('Title'),
      serverValue: latest.title,
      overlapsDraft: 'title' in dirty,
    });
  }
  if (latest.description !== baseline.description) {
    const trimmed = latest.description.trim();
    changes.push({
      field: 'description',
      label: t('Description'),
      serverValue: summarizeDescription(latest.description),
      fullServerValue: trimmed.length > 80 ? latest.description : undefined,
      overlapsDraft: 'description' in dirty,
    });
  }
  if (latest.stateId !== baseline.stateId) {
    const stateName =
      states.find(state => state.id === latest.stateId)?.name ??
      latest.state?.name ??
      t('Unknown state');
    changes.push({
      field: 'stateId',
      label: t('Workflow state'),
      serverValue: stateName,
      overlapsDraft: 'stateId' in dirty,
    });
  }
  if (latest.assigneeId !== baseline.assigneeId) {
    const assigneeName = latest.assigneeId
      ? (assignees.find(person => person.id === latest.assigneeId)?.name ??
        latest.assignee?.name ??
        t('Assigned'))
      : t('Unassigned');
    changes.push({
      field: 'assigneeId',
      label: t('Assignee'),
      serverValue: assigneeName,
      overlapsDraft: 'assigneeId' in dirty,
    });
  }
  if (latest.priority !== baseline.priority) {
    changes.push({
      field: 'priority',
      label: t('Priority'),
      serverValue: t(latest.priority),
      overlapsDraft: 'priority' in dirty,
    });
  }
  if (latest.dueDate !== baseline.dueDate) {
    changes.push({
      field: 'dueDate',
      label: t('Due date'),
      serverValue: latest.dueDate ?? t('None'),
      overlapsDraft: 'dueDate' in dirty,
    });
  }
  if (Boolean(latest.archivedAt) !== Boolean(baseline.archivedAt)) {
    changes.push({
      field: 'archivedAt',
      label: t('Status'),
      serverValue: latest.archivedAt ? t('Archived') : t('Active'),
      overlapsDraft: false,
    });
  }
  return changes;
}

type TaskFormProps = {
  defaultStateId: string;
  states: WorkflowState[];
  assignees: Assignee[];
  busy: boolean;
  onCancel: () => void;
  onConflictDetected?: (latestTask: Task) => void;
} & (
  | {
      task?: undefined;
      onSubmit: (input: TaskInput) => Promise<void>;
      onArchive?: undefined;
      onDelete?: undefined;
    }
  | {
      task: Task;
      onSubmit: (input: UpdateTaskInput) => Promise<void>;
      onArchive?: () => Promise<void>;
      onDelete?: () => Promise<void>;
    }
);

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
  onConflictDetected,
}: TaskFormProps) {
  const [baseline, setBaseline] = useState<Task | undefined>(task);
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [stateId, setStateId] = useState(task?.stateId ?? defaultStateId);
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? '');
  const [priority, setPriority] = useState<Priority>(
    task?.priority ?? 'MEDIUM'
  );
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<{
    message: string;
    latestTask: Task;
  } | null>(null);
  const [confirmingAction, setConfirmingAction] = useState<
    'archive' | 'delete' | null
  >(null);
  const conflictBannerRef = useRef<HTMLDivElement>(null);
  const [focusTitleOnOpen] = useState(() => !task || !hasCoarsePointer());

  useEffect(() => {
    if (!focusTitleOnOpen) return;
    document.getElementById('task-title')?.focus();
  }, [focusTitleOnOpen]);

  useEffect(() => {
    if (!conflict) return;
    const banner = conflictBannerRef.current;
    if (!banner) return;
    if (typeof banner.scrollIntoView === 'function') {
      banner.scrollIntoView({ block: 'start', inline: 'nearest' });
    }
    banner.focus({ preventScroll: true });
  }, [conflict]);

  const availableStates = useMemo(() => {
    const list = [...states];
    const extras = [baseline?.state, conflict?.latestTask.state];
    for (const extra of extras) {
      if (extra && !list.some(item => item.id === extra.id)) {
        list.push(extra);
      }
    }
    return list;
  }, [states, baseline?.state, conflict?.latestTask.state]);

  const availableAssignees = useMemo(() => {
    const list = [...assignees];
    const extras = [baseline?.assignee, conflict?.latestTask.assignee];
    for (const extra of extras) {
      if (extra && !list.some(item => item.id === extra.id)) {
        list.push(extra);
      }
    }
    return list;
  }, [assignees, baseline?.assignee, conflict?.latestTask.assignee]);

  const currentDraft: TaskDraft = {
    title,
    description,
    stateId,
    assigneeId,
    priority,
    dueDate,
  };

  function applyDraft(next: TaskDraft) {
    setTitle(next.title);
    setDescription(next.description);
    setStateId(next.stateId);
    setAssigneeId(next.assigneeId);
    setPriority(next.priority);
    setDueDate(next.dueDate);
  }

  function handleKeepMyEdits() {
    if (!baseline || !conflict) return;
    const merged = mergeDraftWithLatest(
      baseline,
      conflict.latestTask,
      currentDraft
    );
    applyDraft(merged);
    setBaseline(conflict.latestTask);
    setConflict(null);
    setError('');
  }

  function handleLoadLatest() {
    if (!conflict) return;
    const latest = conflict.latestTask;
    applyDraft({
      title: latest.title,
      description: latest.description,
      stateId: latest.stateId,
      assigneeId: latest.assigneeId ?? '',
      priority: latest.priority,
      dueDate: latest.dueDate ?? '',
    });
    setBaseline(latest);
    setConflict(null);
    setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (conflict) return;
    if (!title.trim()) {
      setError(t('Title is required.'));
      return;
    }
    setError('');
    try {
      if (baseline) {
        const dirtyPatch = buildDirtyTaskPatch(baseline, currentDraft);
        if (Object.keys(dirtyPatch).length === 0) {
          onCancel();
          return;
        }
        await (onSubmit as (input: UpdateTaskInput) => Promise<void>)({
          ...dirtyPatch,
          expectedVersion: baseline.version,
        });
      } else {
        await (onSubmit as (input: TaskInput) => Promise<void>)({
          title: title.trim(),
          description,
          stateId,
          assigneeId: assigneeId || null,
          priority,
          dueDate: dueDate || null,
        });
      }
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        caught.status === 409 &&
        caught.currentTask
      ) {
        setConflict({
          message: caught.message,
          latestTask: caught.currentTask,
        });
        onConflictDetected?.(caught.currentTask);
        return;
      }
      setError(caught instanceof Error ? caught.message : t('Saving failed'));
    }
  }

  async function runFormAction(action: (() => Promise<void>) | undefined) {
    if (!action) return;
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('Action failed'));
    }
  }

  const serverChanges =
    baseline && conflict
      ? describeServerChanges(
          baseline,
          conflict.latestTask,
          buildDirtyTaskPatch(baseline, currentDraft),
          availableStates,
          availableAssignees
        )
      : [];

  return (
    <form onSubmit={submit} className="form-stack">
      {conflict && baseline && (
        <div
          ref={conflictBannerRef}
          className="conflict-banner"
          role="alert"
          tabIndex={-1}
        >
          <div className="conflict-banner-header">
            <strong>{t('This task was updated elsewhere')}</strong>
            <span>
              {t('Latest v{latest} · Your draft is based on v{base}', {
                latest: conflict.latestTask.version,
                base: baseline.version,
              })}
            </span>
          </div>
          <p className="conflict-banner-copy">
            {t(
              'Your draft has been preserved. Review the latest changes below, then keep your edits on top of the latest version or load the latest version.'
            )}
          </p>
          {conflict.latestTask.archivedAt && (
            <p className="conflict-warning">
              {t('This task was archived in another session.')}
            </p>
          )}
          {serverChanges.length > 0 && (
            <ul className="conflict-diff-list">
              {serverChanges.map(change => (
                <li key={change.field}>
                  <strong>{change.label}:</strong> {change.serverValue}
                  {change.overlapsDraft && (
                    <span className="conflict-overlap">
                      {' '}
                      {t('(also edited in your draft)')}
                    </span>
                  )}
                  {change.fullServerValue && (
                    <details className="conflict-full-description">
                      <summary>{t('View full server description')}</summary>
                      <div className="conflict-full-description-body">
                        {change.fullServerValue}
                      </div>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="conflict-actions">
            <button
              type="button"
              className="button small primary"
              disabled={busy}
              onClick={handleKeepMyEdits}
            >
              {t('Keep my edits')}
            </button>
            <button
              type="button"
              className="button small"
              disabled={busy}
              onClick={handleLoadLatest}
            >
              {t('Load latest version')}
            </button>
          </div>
        </div>
      )}
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      <label>
        <span className="field-label">
          {t('Title')} <span aria-hidden="true">*</span>
        </span>
        <input
          id="task-title"
          value={title}
          onChange={e => setTitle(e.target.value)}
          maxLength={200}
          required
        />
      </label>
      <label>
        <span className="field-label">{t('Description')}</span>
        <textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          maxLength={20_000}
          rows={5}
        />
      </label>
      <div className="form-grid">
        <label>
          <span className="field-label">
            {t('Workflow state')} <span aria-hidden="true">*</span>
          </span>
          <select
            value={stateId}
            onChange={e => setStateId(e.target.value)}
            required
          >
            {availableStates.map(state => (
              <option key={state.id} value={state.id}>
                {state.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="field-label">{t('Assignee')}</span>
          <select
            value={assigneeId}
            onChange={e => setAssigneeId(e.target.value)}
          >
            <option value="">{t('Unassigned')}</option>
            {availableAssignees.map(person => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="field-label">
            {t('Priority')} <span aria-hidden="true">*</span>
          </span>
          <select
            value={priority}
            onChange={e => setPriority(e.target.value as Priority)}
            required
          >
            {priorities.map(value => (
              <option key={value} value={value}>
                {t(value)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="field-label">{t('Due date')}</span>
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
              onClick={() => setConfirmingAction('archive')}
            >
              {t('Archive|verb')}
            </button>
            <button
              type="button"
              className="button text-danger"
              disabled={busy}
              onClick={() => setConfirmingAction('delete')}
            >
              {t('Delete permanently')}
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
          {t('Cancel')}
        </button>
        <button className="button primary" disabled={busy || Boolean(conflict)}>
          {busy ? t('Saving…') : task ? t('Save changes') : t('Create task')}
        </button>
      </footer>
      {task && (
        <>
          <ConfirmDialog
            open={confirmingAction === 'archive'}
            title={t('Archive task')}
            message={t('Archive this task? You can restore it later.')}
            confirmLabel={t('Archive task')}
            cancelLabel={t('Cancel')}
            onConfirm={() => {
              setConfirmingAction(null);
              void runFormAction(onArchive);
            }}
            onCancel={() => setConfirmingAction(null)}
          />
          <ConfirmDialog
            open={confirmingAction === 'delete'}
            title={t('Delete task permanently')}
            message={t('Permanently delete this task? This cannot be undone.')}
            confirmLabel={t('Delete permanently')}
            cancelLabel={t('Cancel')}
            danger
            onConfirm={() => {
              setConfirmingAction(null);
              void runFormAction(onDelete);
            }}
            onCancel={() => setConfirmingAction(null)}
          />
        </>
      )}
    </form>
  );
}
