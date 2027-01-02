import { useCallback, useMemo, useRef, useState } from 'react';
import { DndContext, DragOverlay } from '@dnd-kit/core';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { t } from '../i18n';
import { api } from '../api';
import { FilterBar } from '../components/FilterBar';
import { KanbanColumn } from '../components/KanbanColumn';
import { Modal } from '../components/Modal';
import { MoveMenu } from '../components/MoveMenu';
import { StateTabs } from '../components/StateTabs';
import { TaskCardPreview } from '../components/TaskCard';
import { TaskForm } from '../components/TaskForm';
import { useBoardDrag } from '../hooks/useBoardDrag';
import { useBoardFilters } from '../hooks/useBoardFilters';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import { useStateTabs } from '../hooks/useStateTabs';
import { useTaskMutations } from '../hooks/useTaskMutations';
import type { Task } from '../types';

/**
 * BL-50 · Two-client board convergence by adaptive polling (parent `BL-26`,
 * evidence `AUD-30`).
 *
 * Policy: `['states']`, `['assignees']`, and `['tasks', false]` poll every
 * `BOARD_CONVERGENCE_POLL_MS` while the tab is visible, and the poll is paused
 * for an active drag, a pending drop settlement, or an open `TaskForm` draft.
 * `main.tsx` adds `refetchOnWindowFocus` (the default, now explicit) for the
 * moment a client returns to the tab.
 *
 * Measurement (2026-12-31; two real Chromium 1260 contexts, `vite` dev proxy →
 * NestJS + PostgreSQL 19 on a disposable stack, pointer drag in client A,
 * `MutationObserver` in client B, commit time = A's `PATCH /api/tasks/:id/move`
 * response, poll phase randomised against the observer's timer):
 *
 * | Scenario (10 s poll)                        | Observed                              |
 * | ------------------------------------------- | ------------------------------------- |
 * | Idle visible B, 10 samples                  | 526/1463/2218/3171/4861/5006/5864/    |
 * |                                             | 6068/6425/8935 ms                     |
 * |                                             | (mean 4454 ms, median 4934 ms)        |
 * | Idle read volume per visible client, 60 s   | 18 GET/min (6× tasks, states,         |
 * |                                             | assignees)                            |
 * | Held drag, 30 s (3 intervals)               | 0 GETs; overlay + 1 placeholder stable |
 * | Open create-task draft, 30 s                | 0 GETs; typed draft intact            |
 * | Hidden tab, 25 s with a remote move         | 0 GETs; no convergence while hidden   |
 * | Tab becomes visible (`visibilitychange`)    | refetch starts in 1–2 ms; board       |
 * |                                             | converged 12 ms after the event       |
 * | 5 s poll comparison (6 samples, 30 s)       | 299/341/1929/2827/3886/4302 ms;       |
 * |                                             | 36 GET/min (2× cost)                  |
 *
 * Decision — **adopt polling; SSE streaming stays unjustified** (the planned
 * SSE slice was retired unimplemented by maintainer decision). Half of all
 * remote edits land on an idle client within ~5 s and every one within 9 s,
 * while a client that the user actually returns to converges in 12 ms. Buying
 * sub-second guarantees for a tab nobody is looking at is not worth a
 * long-lived `/api/events` stream, `proxy_buffering off` in `nginx.conf`,
 * reconnect-leak handling, and a second auth surface `BL-49` would have to
 * re-wrap once OIDC sessions land. 10 s rather than 5 s keeps the read cost at
 * 18 GET/min per visible client: `BL-42`'s throttler allows 300 reads/min per
 * client IP shared across controllers (`backend/src/common/throttler.guard.ts`),
 * so ~16 continuously visible pollers fit before `429`s — fewer behind the LAN
 * NodePort, whose default `Cluster` `externalTrafficPolicy` SNATs every browser
 * onto the node IP.
 *
 * Revisit SSE streaming (file a new `BL-*` row first) when either falsifier
 * fires: an always-visible board needs
 * sub-second freshness that focus-refetch cannot deliver, or concurrent visible
 * clients approach that read budget. Both are measurable with the same
 * two-client harness.
 *
 * Known limit: the gate pauses only `refetchInterval`. `refetchOnWindowFocus`
 * and `refetchOnReconnect` stay live, so a tab backgrounded mid-drag and
 * returned after `staleTime` can still refetch; if the board changed remotely in
 * that window the drop is canceled through `sameTaskOrder` (with a toast) rather
 * than reordered — the existing, intended stale-drag behavior.
 */
const BOARD_CONVERGENCE_POLL_MS = 10_000;

export function Board({
  notify,
}: {
  notify: (message: string, error?: boolean) => void;
}) {
  const [editor, setEditor] = useState<{ task?: Task; stateId: string } | null>(
    null
  );
  const closeEditor = useCallback(() => setEditor(null), []);
  // The pause gate is read through a ref because the three queries are declared
  // before `useBoardDrag` and the editor state exist, so the decision is only
  // known later in the same render.
  // A function-valued `refetchInterval` is evaluated by the query observer in an
  // effect after every render (`observer.setOptions`), so it always sees the
  // value assigned further down in the same render.
  const pollingPaused = useRef(false);
  const convergenceInterval = useCallback(
    () => (pollingPaused.current ? false : BOARD_CONVERGENCE_POLL_MS),
    []
  );
  const statesQuery = useQuery({
    queryKey: ['states'],
    queryFn: api.states,
    refetchInterval: convergenceInterval,
  });
  const assigneesQuery = useQuery({
    queryKey: ['assignees'],
    queryFn: api.assignees,
    refetchInterval: convergenceInterval,
  });
  const tasksQuery = useQuery({
    queryKey: ['tasks', false],
    queryFn: ({ signal }) => api.tasks(false, signal),
    refetchInterval: convergenceInterval,
  });
  const states = useMemo(() => statesQuery.data ?? [], [statesQuery.data]);
  const assignees = useMemo(
    () => assigneesQuery.data ?? [],
    [assigneesQuery.data]
  );
  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const {
    filters,
    filtered,
    visibleTasks,
    shownStates,
    setFilter,
    clearFilters,
  } = useBoardFilters({ tasks, states, assignees });
  const mutations = useTaskMutations({
    notify,
    onEditorSuccess: closeEditor,
  });
  const drag = useBoardDrag({
    tasks,
    visibleTasks,
    states,
    filtered,
    notify,
  });
  // A phone held upright shows one state at a time, and a search replaces the
  // tabs with one list of the hits in every state.
  const phone = usePhoneLayout();
  const listingHits = phone && filters.search.trim() !== '';
  const tabs = useStateTabs({
    boardRef: drag.boardRef,
    stateIds: shownStates.map(state => state.id),
    enabled:
      phone &&
      !listingHits &&
      Boolean(statesQuery.data && assigneesQuery.data && tasksQuery.data),
  });
  const [movingId, setMovingId] = useState<string | null>(null);
  const closeMoveMenu = useCallback(() => setMovingId(null), []);
  const moving = tasks.find(task => task.id === movingId);
  // Pause convergence for the whole gesture lifetime: an active drag
  // (`activeTaskId` with the frozen `dragSnapshot`), the drop settlement window
  // (`settlingDrop` + synchronous `moveLocked`, surfaced as `drag.busy`), and
  // any open `TaskForm` draft. A refetch landing mid-gesture cannot reorder the
  // rendered board because the projection reads `dragSnapshot`, but it would
  // turn the end-of-drag `sameTaskOrder` check into a canceled move. An open
  // draft is safe from clobbering — `TaskForm` seeds its fields once and submits
  // dirty patches with `expectedVersion` — so pausing there is about not
  // spending reads and not moving cards behind the modal while the user types.
  pollingPaused.current =
    editor !== null ||
    moving !== undefined ||
    drag.activeTaskId !== null ||
    drag.busy;

  if (statesQuery.isLoading || assigneesQuery.isLoading || tasksQuery.isLoading)
    return (
      <div className="loading-panel">
        <span className="spinner" />
        {t('Loading workspace…')}
      </div>
    );
  const queryError =
    statesQuery.error ?? assigneesQuery.error ?? tasksQuery.error;
  if (
    queryError &&
    (!statesQuery.data || !assigneesQuery.data || !tasksQuery.data)
  )
    return (
      <div className="empty-state error-state">
        <strong>{t('Could not load the board.')}</strong>
        <span>{queryError.message}</span>
        <button
          className="button"
          onClick={() =>
            void Promise.all([
              statesQuery.refetch(),
              assigneesQuery.refetch(),
              tasksQuery.refetch(),
            ])
          }
        >
          {t('Try again')}
        </button>
      </div>
    );

  const columns = shownStates
    .map(state => ({
      state,
      tasks: drag.boardTasks
        .filter(task => task.stateId === state.id)
        .sort((a, b) => a.position - b.position),
    }))
    .filter(column => !listingHits || column.tasks.length > 0);
  return (
    <>
      <FilterBar
        filters={filters}
        states={states}
        assignees={assignees}
        filtered={filtered}
        disabled={drag.controlsDisabled}
        visibleCount={visibleTasks.length}
        onFilterChange={setFilter}
        onClear={clearFilters}
      />
      {queryError && (
        <p className="filter-note" role="status">
          {t('Could not refresh the board. Showing the last loaded tasks.')}{' '}
          <button
            className="link-button"
            onClick={() => void mutations.refreshTasks()}
          >
            {t('Retry')}
          </button>
        </p>
      )}
      {filtered && !phone && (
        <p className="filter-note">
          {t(
            'Active filters are stored in the URL. Dragging is paused until filters are cleared to keep persistent ordering unambiguous.'
          )}
        </p>
      )}
      {phone && !listingHits && (
        <StateTabs
          columns={columns.map(column => ({
            state: column.state,
            count: column.tasks.length,
          }))}
          currentId={tabs.currentId}
          onSelect={tabs.show}
        />
      )}
      <DndContext {...drag.dndContextProps}>
        <main
          ref={drag.boardRef}
          className={listingHits ? 'board board-hits' : 'board'}
          aria-label={t('Kanban board')}
          aria-busy={drag.busy}
          tabIndex={-1}
          onScroll={tabs.followScroll}
        >
          {columns.map(({ state, tasks: columnTasks }) => (
            <KanbanColumn
              key={state.id}
              state={state}
              tasks={columnTasks}
              assignees={assignees}
              dragDisabled={drag.dragDisabled}
              busy={drag.controlsDisabled}
              pendingAssignIds={mutations.pendingAssignIds}
              activeTaskId={drag.activeTaskId}
              isDropTarget={drag.projectionTarget?.stateId === state.id}
              showHeader={!phone || listingHits}
              onAdd={phone ? undefined : () => setEditor({ stateId: state.id })}
              onEdit={task => setEditor({ task, stateId: task.stateId })}
              onAssign={mutations.assignTask}
              onMove={phone ? task => setMovingId(task.id) : undefined}
            />
          ))}
          {listingHits && columns.length === 0 && (
            <p className="column-empty">{t('No task matches the search.')}</p>
          )}
        </main>
        <DragOverlay
          className="task-drag-overlay"
          dropAnimation={null}
          zIndex={1000}
        >
          {drag.activeTask ? <TaskCardPreview task={drag.activeTask} /> : null}
        </DragOverlay>
      </DndContext>
      {phone && shownStates.length > 0 && (
        <button
          type="button"
          className="add-button"
          aria-label={t('Add task')}
          disabled={drag.controlsDisabled}
          onClick={() => setEditor({ stateId: shownStates[0].id })}
        >
          <Plus size={26} aria-hidden="true" />
        </button>
      )}
      {moving && (
        <MoveMenu
          task={moving}
          states={states}
          order={
            filtered
              ? null
              : {
                  index: moving.position,
                  count: tasks.filter(task => task.stateId === moving.stateId)
                    .length,
                }
          }
          busy={mutations.moveBusy}
          onMoveToState={state =>
            void mutations.moveToState(moving, state).then(closeMoveMenu)
          }
          onMoveToIndex={index => mutations.moveToIndex(moving, index)}
          onClose={closeMoveMenu}
          // A card that changed state is mounted again in another column, so
          // its Move button is gone. Focus then goes to the board.
          restoreFocusFallbackRef={drag.boardRef}
        />
      )}
      {editor && (
        <Modal
          title={editor.task ? t('Edit task') : t('Create task')}
          onClose={closeEditor}
          wide
          // Archiving a task removes its card and moving it to another column
          // mounts a new card, so the trigger can be gone on close. Fall back to
          // the board region instead of losing focus to <body>.
          restoreFocusFallbackRef={drag.boardRef}
        >
          {editor.task ? (
            <TaskForm
              task={editor.task}
              defaultStateId={editor.stateId}
              states={states}
              assignees={assignees}
              busy={mutations.editorBusy}
              onCancel={closeEditor}
              onSubmit={async input => {
                const taskId = editor.task?.id;
                if (taskId) await mutations.updateTask(taskId, input);
              }}
              onConflictDetected={mutations.handleConflictDetected}
              onArchive={async () => {
                const taskId = editor.task?.id;
                if (taskId) await mutations.archiveTask(taskId);
              }}
              onDelete={async () => {
                const taskId = editor.task?.id;
                if (taskId) await mutations.deleteTask(taskId);
              }}
            />
          ) : (
            <TaskForm
              defaultStateId={editor.stateId}
              states={states}
              assignees={assignees}
              busy={mutations.editorBusy}
              onCancel={closeEditor}
              onSubmit={async input => {
                await mutations.createTask(input);
              }}
            />
          )}
        </Modal>
      )}
    </>
  );
}
