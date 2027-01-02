import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Trash2 } from 'lucide-react';
import { t, tCount } from '../i18n';
import { api } from '../api';
import type { Assignee, Task, WorkflowState } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import {
  focusInitialElement,
  isTopmostDialog,
  registerDialog,
  trapTabKey,
  unregisterDialog,
  useDialogFocusOrigin,
} from './Modal';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : t('Operation failed');
}

/**
 * Loads the counts a deletion warning is computed from. The loader rejects
 * only on unexpected failures; a failed or pending task query is reported as
 * `error`/`loading` so `0` is never shown for unknown numbers.
 */
async function loadTaskCounts(
  refreshTaskCounts: () => Promise<TaskCounts>
): Promise<TaskCounts> {
  try {
    return await refreshTaskCounts();
  } catch {
    return { status: 'error', active: [], archived: [] };
  }
}

/**
 * Refreshes the counts for a deletion warning. Without an explicit refresher
 * (isolated component tests), the cached snapshot is returned as-is.
 */
function resolveTaskCounts(
  taskCounts: TaskCounts,
  refreshTaskCounts?: () => Promise<TaskCounts>
): Promise<TaskCounts> {
  return loadTaskCounts(
    refreshTaskCounts ?? (() => Promise.resolve(taskCounts))
  );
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
        aria-label={t('Name for {name}', { name: person.name })}
        value={name}
        onChange={e => setName(e.target.value)}
        maxLength={120}
      />
      <input
        aria-label={t('Color for {name}', { name: person.name })}
        type="color"
        value={color}
        onChange={e => setColor(e.target.value)}
      />
      <button
        className="button small"
        onClick={() => {
          // The server trims names; normalise the draft first so the row is
          // clean after the save instead of keeping trailing whitespace that a
          // later save would send over another client's rename.
          setName(name.trim());
          onSave(name.trim(), color);
        }}
        disabled={!name.trim()}
      >
        {t('Save')}
      </button>
      <button
        className="icon-button danger-icon"
        aria-label={t('Delete {name}', { name: person.name })}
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
 * says plainly when they are not known yet. `null` means both task lists are
 * still being refreshed for this dialog, so no number is asserted.
 */
function assigneeDeleteMessage(
  person: Assignee,
  taskCounts: TaskCounts | null
) {
  const question = t('Delete {name}?', { name: person.name });
  if (taskCounts === null) {
    return `${question} ${t('Checking active and archived task counts…')}`;
  }
  if (taskCounts.status === 'loading') {
    return `${question} ${t('Task counts are still loading, so the number of affected active and archived tasks is not known yet.')}`;
  }
  if (taskCounts.status === 'error') {
    return `${question} ${t('Task counts could not be loaded, so the number of affected active and archived tasks is unknown.')}`;
  }
  const active = taskCounts.active.filter(
    task => task.assigneeId === person.id
  ).length;
  const archived = taskCounts.archived.filter(
    task => task.assigneeId === person.id
  ).length;
  const archivedImpact =
    archived === 0
      ? t('No archived tasks are assigned to them.')
      : tCount(
          archived,
          '{count} archived task will also become Unassigned.',
          '{count} archived tasks will also become Unassigned.'
        );
  const activeImpact = tCount(
    active,
    '{count} assigned task will become Unassigned.',
    '{count} assigned tasks will become Unassigned.'
  );
  return `${question} ${activeImpact} ${archivedImpact}`;
}

export function AssigneeManager({
  taskCounts,
  refreshTaskCounts,
  notify,
}: {
  taskCounts: TaskCounts;
  refreshTaskCounts?: () => Promise<TaskCounts>;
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
    personId: string;
    /** `null` while both task lists are being refreshed for this dialog. */
    counts: TaskCounts | null;
  } | null>(null);
  const deleteRequestRef = useRef(0);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);
  // A row deleted elsewhere (background refetch) closes its pending dialog
  // instead of leaving a confirmation for an assignee that no longer exists.
  const pendingPerson =
    pendingDelete === null
      ? null
      : (assignees.find(person => person.id === pendingDelete.personId) ??
        null);
  useEffect(() => {
    if (pendingDelete !== null && pendingPerson === null) {
      deleteRequestRef.current += 1;
      setPendingDelete(null);
    }
  }, [pendingDelete, pendingPerson]);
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
      notify(t('Assignee created.'));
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
      notify(t('Assignee updated.'));
    },
    onError: e => notify(errorText(e), true),
  });
  const remove = useMutation({
    mutationFn: api.deleteAssignee,
    onSuccess: async () => {
      await refresh();
      notify(t('Assignee deleted; their tasks are now unassigned.'));
    },
    onError: e => notify(errorText(e), true),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) create.mutate({ name: name.trim(), avatarColor: color });
  }
  function closeDelete() {
    deleteRequestRef.current += 1;
    setPendingDelete(null);
  }
  async function askDelete(person: Assignee) {
    const request = deleteRequestRef.current + 1;
    deleteRequestRef.current = request;
    deleteTriggerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // BL-17 / AUD-15: open the warning at once in a neutral checking state and
    // re-confirm both task lists, so an archive or restore done by another
    // client is counted instead of a stale snapshot reading as zero.
    setPendingDelete({ personId: person.id, counts: null });
    const counts = await resolveTaskCounts(taskCounts, refreshTaskCounts);
    if (deleteRequestRef.current !== request) return;
    setPendingDelete({ personId: person.id, counts });
  }
  return (
    <div className="manager-stack">
      <p className="muted">
        {t(
          'People can own one or more tasks. Removing a person safely leaves their tasks unassigned.'
        )}
      </p>
      <form className="create-row" onSubmit={submit}>
        <input
          aria-label={t('New assignee name')}
          placeholder={t('Full name')}
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={120}
          required
        />
        <input
          aria-label={t('Avatar color')}
          type="color"
          value={color}
          onChange={e => setColor(e.target.value)}
        />
        <button className="button primary" disabled={create.isPending}>
          {t('Add person')}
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
            onDelete={() => void askDelete(person)}
          />
        ))}
        {!assignees.length && (
          <div className="empty-state compact">{t('No assignees yet.')}</div>
        )}
      </div>
      <ConfirmDialog
        open={pendingDelete !== null && pendingPerson !== null}
        returnFocusRef={deleteTriggerRef}
        title={t('Delete assignee')}
        message={
          pendingDelete && pendingPerson
            ? assigneeDeleteMessage(pendingPerson, pendingDelete.counts)
            : ''
        }
        confirmLabel={t('Delete assignee')}
        cancelLabel={t('Cancel')}
        danger
        onConfirm={() => {
          if (!pendingDelete || !pendingPerson) return;
          const target = pendingPerson;
          closeDelete();
          remove.mutate(target.id);
        }}
        onCancel={closeDelete}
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
        aria-label={t('Name for {name}', { name: state.name })}
        value={name}
        onChange={e => setName(e.target.value)}
        maxLength={100}
      />
      <input
        aria-label={t('Color for {name}', { name: state.name })}
        type="color"
        value={color}
        onChange={e => setColor(e.target.value)}
      />
      <button
        className="icon-button"
        aria-label={t('Move {name} left', { name: state.name })}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <ArrowLeft size={17} />
      </button>
      <button
        className="icon-button"
        aria-label={t('Move {name} right', { name: state.name })}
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
          {t('Completion column')}
        </label>
        <button
          className="button small"
          onClick={() => {
            // Normalise the trimmed name the server stores, so the row is clean
            // after the save and later refetches follow the server again.
            setName(name.trim());
            onSave(name.trim(), color, completion);
          }}
          disabled={!name.trim()}
        >
          {t('Save')}
        </button>
      </div>
      <button
        className="icon-button danger-icon"
        aria-label={t('Delete {name}', { name: state.name })}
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
  const { name } = state;
  if (!counts) return t('Move tasks before deleting “{name}”', { name });
  if (counts.active > 0) {
    return t('Move {count} active task(s) before deleting “{name}”', {
      count: counts.active,
      name,
    });
  }
  return t('Move {count} archived task(s) before deleting “{name}”', {
    count: counts.archived,
    name,
  });
}

function migrationCountsDetail(
  status: TaskCounts['status'],
  counts: StateTaskCounts | null
): string {
  if (!counts) {
    return status === 'loading'
      ? t(
          'Task counts are still loading, so this state cannot be confirmed empty yet.'
        )
      : t(
          'Task counts could not be loaded, so this state cannot be confirmed empty.'
        );
  }
  if (counts.active > 0) {
    return counts.archived === 0
      ? t('No archived tasks are affected.')
      : t(
          '{count} archived task(s) will also be moved to the destination state.',
          { count: counts.archived }
        );
  }
  return t(
    'This state has no active tasks; its archived tasks move to the destination state.'
  );
}

/**
 * Destination picker shown before a column that holds (or might hold) tasks is
 * deleted. BL-17 / `AUD-15`: it is a real `alertdialog` registered in the
 * `Modal` dialog stack, focuses itself (and scrolls the manager modal to it)
 * when it opens after the top row of a long column list, traps Tab, cancels on
 * Escape and returns focus to the row's delete button on close.
 */
function StateMigrationDialog({
  heading,
  detail,
  destinationId,
  options,
  onDestinationChange,
  onCancel,
  onConfirm,
  confirmDisabled,
  returnFocusRef,
}: {
  heading: string;
  detail: string;
  destinationId: string;
  options: WorkflowState[];
  onDestinationChange: (id: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  confirmDisabled: boolean;
  /** Row control to focus when the dialog that opened this one is gone. */
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const detailId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const tokenRef = useRef<symbol>(Symbol('state-migration-dialog'));
  const onCancelRef = useRef(onCancel);
  useDialogFocusOrigin(returnFocusRef);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const token = tokenRef.current;
    registerDialog(token);
    return () => unregisterDialog(token);
  }, []);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return;
    focusInitialElement(node, node);
    if (typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostDialog(tokenRef.current)) return;
      if (event.key === 'Escape') onCancelRef.current();
      else trapTabKey(event, dialogRef.current);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div
      ref={dialogRef}
      className="migration-box"
      role="alertdialog"
      aria-modal="true"
      aria-label={t('Choose task destination')}
      aria-describedby={detailId}
      tabIndex={-1}
    >
      <strong>{heading}</strong>
      <span id={detailId} className="muted">
        {detail}
      </span>
      <label>
        {t('Destination state')}
        <select
          value={destinationId}
          onChange={event => onDestinationChange(event.target.value)}
        >
          {!destinationId && (
            <option value="" disabled>
              {t('Choose a destination…')}
            </option>
          )}
          {options.map(state => (
            <option key={state.id} value={state.id}>
              {state.name}
            </option>
          ))}
        </select>
      </label>
      <div className="row-actions">
        <button className="button ghost" onClick={onCancel}>
          {t('Cancel')}
        </button>
        <button
          className="button danger"
          disabled={confirmDisabled}
          onClick={onConfirm}
        >
          {t('Move tasks & delete')}
        </button>
      </div>
    </div>
  );
}

export function StateManager({
  taskCounts,
  refreshTaskCounts,
  notify,
}: {
  taskCounts: TaskCounts;
  refreshTaskCounts?: () => Promise<TaskCounts>;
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
  const [pendingDelete, setPendingDelete] = useState<{
    stateId: string;
    /** `null` while both task lists are being refreshed for this dialog. */
    counts: TaskCounts | null;
  } | null>(null);
  const [destination, setDestination] = useState('');
  const deleteRequestRef = useRef(0);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);
  const confirmAfterCheckRef = useRef<string | null>(null);
  // The dialog currently on screen. Updated synchronously wherever the dialog
  // opens or closes, so an in-flight count refresh can never reopen a closed
  // dialog or keep checking for a column that was already deleted.
  const activeDeleteRef = useRef<{ stateId: string; request: number } | null>(
    null
  );
  // A state deleted elsewhere (background refetch) closes its pending dialog
  // instead of leaving a destination flow for a column that no longer exists.
  const pendingTarget =
    pendingDelete === null
      ? null
      : (states.find(state => state.id === pendingDelete.stateId) ?? null);
  useEffect(() => {
    if (pendingDelete !== null && pendingTarget === null) {
      activeDeleteRef.current = null;
      confirmAfterCheckRef.current = null;
      setPendingDelete(null);
    }
  }, [pendingDelete, pendingTarget]);
  const otherStates = pendingTarget
    ? states.filter(state => state.id !== pendingTarget.id)
    : [];
  // Never silently substitute another column for a destination the user chose:
  // a stale or defaulted id must not move committed tasks into a column nobody
  // picked. An unavailable destination clears the selection and disables the
  // confirm button until the user chooses from the remaining columns.
  const destinationId = otherStates.some(state => state.id === destination)
    ? destination
    : '';
  // The cached counts pick the dialog that opens immediately; the refreshed
  // counts replace them once they arrive. `checking` covers the window before
  // both task lists confirm, where no dialog may claim the column is empty or
  // holds tasks from an unverified snapshot.
  const displayedCounts = pendingDelete?.counts ?? taskCounts;
  const checking = pendingDelete !== null && pendingDelete.counts === null;
  const pendingCounts =
    pendingDelete && displayedCounts.status === 'ready'
      ? stateTaskCounts(pendingDelete.stateId, displayedCounts)
      : null;
  // Only a state with no active and no archived tasks may be called empty. A
  // pending or failed count keeps the destination flow, so the warning never
  // reads as "0 tasks" when the numbers are actually unknown.
  const emptyDelete =
    pendingTarget !== null &&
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
      notify(t('Workflow state created.'));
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
      notify(t('Workflow state updated.'));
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
    onSuccess: async (_data, { id }) => {
      // Close only the dialog for the column that actually finished; a second
      // confirmation opened while this request was pending must stay open.
      if (activeDeleteRef.current?.stateId === id) {
        activeDeleteRef.current = null;
        confirmAfterCheckRef.current = null;
        setPendingDelete(null);
      }
      await refresh();
      notify(t('Workflow state deleted safely.'));
    },
    onError: e => notify(errorText(e), true),
  });

  // A confirm clicked while the counts are still checking is held until the
  // refreshed counts have rendered: that closes the race where the click lands
  // just as the check finishes, which would otherwise leave ConfirmDialog's
  // buttons disabled with no request in flight.
  useEffect(() => {
    const id = pendingDelete?.counts ? pendingDelete.stateId : null;
    if (id === null || confirmAfterCheckRef.current !== id) return;
    confirmAfterCheckRef.current = null;
    if (!emptyDelete) return;
    activeDeleteRef.current = null;
    setPendingDelete(null);
    remove.mutate({ id });
  }, [pendingDelete, emptyDelete, remove]);

  function closeDelete() {
    activeDeleteRef.current = null;
    confirmAfterCheckRef.current = null;
    setPendingDelete(null);
  }

  async function askDelete(state: WorkflowState) {
    if (states.length === 1) {
      notify(t('The final workflow state cannot be deleted.'), true);
      return;
    }
    const latestStates = client.getQueryData<WorkflowState[]>(['states']) ?? [];
    const remaining = latestStates.filter(item => item.id !== state.id);
    if (remaining.length === 0) {
      notify(t('The final workflow state cannot be deleted.'), true);
      return;
    }
    const request = deleteRequestRef.current + 1;
    deleteRequestRef.current = request;
    activeDeleteRef.current = { stateId: state.id, request };
    confirmAfterCheckRef.current = null;
    deleteTriggerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // BL-17 / AUD-15: open the warning at once from the cached counts in a
    // neutral checking state, then re-confirm both task lists. A column is only
    // called empty (or deleted without a destination) once the refreshed lists
    // agree, so a task archived or restored elsewhere is never skipped.
    setPendingDelete({ stateId: state.id, counts: null });
    setDestination(remaining[0].id);
    const counts = await resolveTaskCounts(taskCounts, refreshTaskCounts);
    const active = activeDeleteRef.current;
    if (active?.stateId !== state.id || active.request !== request) return;
    setPendingDelete({ stateId: state.id, counts });
  }
  function move(index: number, delta: number) {
    const ids = states.map(state => state.id);
    [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
    reorder.mutate(ids);
  }
  return (
    <div className="manager-stack">
      <p className="muted">
        {t(
          'Columns keep this order after refresh. Tasks are never silently deleted with a column.'
        )}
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
          aria-label={t('New workflow state name')}
          placeholder={t('State name')}
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={100}
          required
        />
        <input
          aria-label={t('State color')}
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
          {t('Mark as completion column')}
        </label>
        <button className="button primary" disabled={create.isPending}>
          {t('Add state')}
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
            onDelete={() => void askDelete(state)}
          />
        ))}
      </div>
      {pendingDelete && pendingTarget && !emptyDelete && (
        <StateMigrationDialog
          key={pendingDelete.stateId}
          returnFocusRef={deleteTriggerRef}
          heading={migrationHeading(pendingTarget, pendingCounts)}
          detail={[
            migrationCountsDetail(displayedCounts.status, pendingCounts),
            checking && displayedCounts.status === 'ready'
              ? t('Refreshing active and archived task counts…')
              : '',
            otherStates.length === 0
              ? t(
                  'This is the only remaining workflow state, so it cannot be deleted.'
                )
              : destinationId === ''
                ? t('Choose a destination column before deleting.')
                : '',
          ]
            .filter(Boolean)
            .join(' ')}
          destinationId={destinationId}
          options={otherStates}
          onDestinationChange={setDestination}
          onCancel={closeDelete}
          onConfirm={() =>
            remove.mutate({ id: pendingTarget.id, destinationId })
          }
          confirmDisabled={
            !destinationId || otherStates.length === 0 || remove.isPending
          }
        />
      )}
      <ConfirmDialog
        open={emptyDelete}
        returnFocusRef={deleteTriggerRef}
        title={t('Delete workflow state')}
        message={
          emptyDelete && pendingTarget
            ? checking
              ? t(
                  'Checking active and archived task counts before deleting “{name}”…',
                  { name: pendingTarget.name }
                )
              : t('Delete the empty “{name}” state?', {
                  name: pendingTarget.name,
                })
            : ''
        }
        confirmLabel={t('Delete state')}
        cancelLabel={t('Cancel')}
        danger
        onConfirm={() => {
          if (!pendingTarget) return;
          if (checking) {
            // A confirm clicked before the refreshed counts land is held until
            // both lists confirm the column really has no active or archived
            // tasks; otherwise the destination dialog replaces this one.
            confirmAfterCheckRef.current = pendingTarget.id;
            return;
          }
          const target = pendingTarget;
          closeDelete();
          remove.mutate({ id: target.id });
        }}
        onCancel={closeDelete}
      />
    </div>
  );
}
