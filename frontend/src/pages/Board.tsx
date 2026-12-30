import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import {
  projectTasks,
  resolveDropTarget,
  rollbackTaskOrder,
  sameTaskOrder,
  taskIndex,
  type DropTarget,
} from '../dragAndDrop';
import {
  boardCollisionDetection,
  boardKeyboardCoordinates,
  BoardKeyboardSensor,
} from '../dragSensors';
import { filterTasks } from '../filterTasks';
import type {
  Assignee,
  Filters,
  Task,
  UpdateTaskInput,
  WorkflowState,
} from '../types';
import { KanbanColumn } from '../components/KanbanColumn';
import { Modal } from '../components/Modal';
import { TaskCardPreview } from '../components/TaskCard';
import { TaskForm } from '../components/TaskForm';

interface SettlingDrop {
  id: string;
  target: DropTarget;
  tasks: Task[];
}

function findTaskDragHandle(
  board: HTMLElement | null,
  taskId: string,
  stateId?: string
): HTMLButtonElement | null {
  return (
    Array.from(
      board?.querySelectorAll<HTMLButtonElement>(
        '[data-task-id] .drag-handle'
      ) ?? []
    ).find(
      element =>
        element.closest('[data-task-id]')?.getAttribute('data-task-id') ===
          taskId &&
        (!stateId ||
          element.closest('[data-state-id]')?.getAttribute('data-state-id') ===
            stateId)
    ) ?? null
  );
}

export function Board({
  notify,
}: {
  notify: (message: string, error?: boolean) => void;
}) {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [editor, setEditor] = useState<{ task?: Task; stateId: string } | null>(
    null
  );
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [settlingDrop, setSettlingDrop] = useState<SettlingDrop | null>(null);
  const [dragSnapshot, setDragSnapshot] = useState<Task[] | null>(null);
  const [pendingAssignIds, setPendingAssignIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const session = useRef<{
    id: string;
    tasks: Task[];
    keyboard: boolean;
  } | null>(null);
  const targetRef = useRef<DropTarget | null>(null);
  const pointerY = useRef<number | null>(null);
  const moveLocked = useRef(false);
  const announcement = useRef('');
  const boardRef = useRef<HTMLElement>(null);
  const keyboardFocusRestoreId = useRef<string | null>(null);
  const [focusAfterRollback, setFocusAfterRollback] = useState<{
    id: string;
    stateId: string;
    from: Element;
  } | null>(null);
  const statesQuery = useQuery({ queryKey: ['states'], queryFn: api.states });
  const assigneesQuery = useQuery({
    queryKey: ['assignees'],
    queryFn: api.assignees,
  });
  const tasksQuery = useQuery({
    queryKey: ['tasks', false],
    queryFn: ({ signal }) => api.tasks(false, signal),
  });
  const states = useMemo(() => statesQuery.data ?? [], [statesQuery.data]);
  const assignees = assigneesQuery.data ?? [];
  const tasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const filters = useMemo<Filters>(
    () => ({
      search: params.get('q') ?? '',
      stateId: params.get('state') ?? '',
      assigneeId: params.get('assignee') ?? '',
      priority: params.get('priority') ?? '',
    }),
    [params]
  );
  const visibleTasks = useMemo(
    () => filterTasks(tasks, filters),
    [tasks, filters]
  );
  const filtered = Object.values(filters).some(Boolean);
  const setTarget = useCallback(
    (target: DropTarget | null) => {
      targetRef.current = target;
      announcement.current = target
        ? `${states.find(state => state.id === target.stateId)?.name ?? 'Column'}, position ${target.targetIndex + 1}.`
        : 'Outside a drop target. Release to cancel.';
      setDropTarget(current =>
        current?.stateId === target?.stateId &&
        current?.targetIndex === target?.targetIndex
          ? current
          : target
      );
    },
    [states]
  );
  const handleKeyboardTarget = useCallback(
    (target: DropTarget) => {
      if (!session.current?.keyboard) return;
      if (!states.some(state => state.id === target.stateId)) return;
      setTarget(target);
    },
    [states, setTarget]
  );
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 6 },
    }),
    useSensor(BoardKeyboardSensor, {
      coordinateGetter: boardKeyboardCoordinates,
      scrollBehavior: 'auto',
      onTargetChange: handleKeyboardTarget,
    })
  );
  const collisionDetection = useCallback<CollisionDetection>(args => {
    pointerY.current = args.pointerCoordinates?.y ?? null;
    return boardCollisionDetection(args);
  }, []);
  const activeTask = activeTaskId
    ? (dragSnapshot?.find(task => task.id === activeTaskId) ?? null)
    : null;
  const projectionTaskId = activeTaskId ?? settlingDrop?.id ?? null;
  const projectionTarget = activeTaskId
    ? dropTarget
    : (settlingDrop?.target ?? null);
  const destinationState = projectionTarget
    ? states.find(state => state.id === projectionTarget.stateId)
    : undefined;
  const boardTasks = useMemo(
    () =>
      projectTasks(
        dragSnapshot ?? settlingDrop?.tasks ?? visibleTasks,
        projectionTaskId,
        projectionTarget,
        destinationState
      ),
    [
      dragSnapshot,
      settlingDrop,
      visibleTasks,
      projectionTaskId,
      projectionTarget,
      destinationState,
    ]
  );
  const busy = Boolean(settlingDrop) || moveLocked.current;

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next, { replace: true });
  }
  const refresh = () => client.invalidateQueries({ queryKey: ['tasks'] });
  const move = useMutation({
    mutationFn: ({
      id,
      stateId,
      targetIndex,
    }: {
      id: string;
      stateId: string;
      targetIndex: number;
      keyboard: boolean;
    }) => api.moveTask(id, stateId, targetIndex),
    onMutate: async ({ id, stateId, targetIndex }) => {
      await client.cancelQueries({ queryKey: ['tasks', false] });
      const previous = client.getQueryData<Task[]>(['tasks', false]) ?? [];
      const moving = previous.find(task => task.id === id);
      const destinationState = states.find(state => state.id === stateId);
      if (!moving || !destinationState)
        throw new Error('The board changed. Please try moving the task again.');
      client.setQueryData<Task[]>(
        ['tasks', false],
        projectTasks(previous, id, { stateId, targetIndex }, destinationState)
      );
      return { previous, sourceStateId: moving.stateId };
    },
    onSuccess: saved => {
      client.setQueryData<Task[]>(['tasks', false], (current = []) =>
        projectTasks(
          current.map(task => (task.id === saved.id ? saved : task)),
          saved.id,
          { stateId: saved.stateId, targetIndex: saved.position },
          saved.state
        )
      );
    },
    onError: (error, variables, context) => {
      const focused = document.activeElement;
      if (
        variables.keyboard &&
        context &&
        focused?.matches('.drag-handle') &&
        focused.closest('[data-task-id]')?.getAttribute('data-task-id') ===
          variables.id
      ) {
        setFocusAfterRollback({
          id: variables.id,
          stateId: context.sourceStateId,
          from: focused,
        });
      }
      if (context)
        client.setQueryData<Task[]>(['tasks', false], (current = []) =>
          rollbackTaskOrder(current, context.previous, [
            context.sourceStateId,
            variables.stateId,
          ])
        );
      setSettlingDrop(null);
      notify(error instanceof Error ? error.message : 'Move failed', true);
    },
    onSettled: async () => {
      try {
        await refresh();
      } finally {
        moveLocked.current = false;
        setSettlingDrop(null);
      }
    },
  });
  const create = useMutation({
    mutationFn: api.createTask,
    onSuccess: async () => {
      await refresh();
      setEditor(null);
      notify('Task created.');
    },
  });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTaskInput }) =>
      api.updateTask(id, input),
    onSuccess: async () => {
      await refresh();
      setEditor(null);
      notify('Task updated.');
    },
  });
  const archive = useMutation({
    mutationFn: api.archiveTask,
    onSuccess: async () => {
      await refresh();
      setEditor(null);
      notify('Task moved to Archive.');
    },
  });
  const remove = useMutation({
    mutationFn: api.deleteTask,
    onSuccess: async () => {
      await refresh();
      setEditor(null);
      notify('Task permanently deleted.');
    },
  });
  const assign = useMutation({
    mutationFn: ({
      task,
      assigneeId,
    }: {
      task: Task;
      assigneeId: string | null;
    }) => api.updateTask(task.id, { assigneeId }),
    onMutate: ({ task }) => {
      setPendingAssignIds(current => {
        const next = new Set(current);
        next.add(task.id);
        return next;
      });
    },
    onSuccess: refresh,
    onError: e =>
      notify(e instanceof Error ? e.message : 'Assignment failed', true),
    onSettled: (_data, _error, variables) => {
      setPendingAssignIds(current => {
        if (!current.has(variables.task.id)) return current;
        const next = new Set(current);
        next.delete(variables.task.id);
        return next;
      });
    },
  });

  // Cross-column projection unmounts TaskCard from the source column and mounts
  // a new instance in the destination column, which would otherwise drop focus
  // to document.body mid-drag (or for a frame on Escape cancel).
  useLayoutEffect(() => {
    const activeKeyboardId =
      activeTaskId && session.current?.keyboard ? activeTaskId : null;
    const targetId = activeKeyboardId ?? keyboardFocusRestoreId.current;
    if (!targetId) return;
    if (!activeKeyboardId) keyboardFocusRestoreId.current = null;
    const handle = findTaskDragHandle(
      boardRef.current,
      targetId,
      activeKeyboardId ? dropTarget?.stateId : undefined
    );
    if (!handle) return;
    if (activeKeyboardId) {
      if (document.activeElement !== handle) {
        handle.focus({ preventScroll: true });
      }
      return;
    }
    if (document.activeElement !== handle) {
      handle.focus();
    }
    if (typeof handle.scrollIntoView === 'function') {
      handle.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [activeTaskId, dropTarget?.stateId, boardTasks]);

  // Cross-column rollback remounts the card after dnd-kit's own end-of-drag
  // focus restoration has already run. Restore only if focus was still on it.
  useLayoutEffect(() => {
    if (!focusAfterRollback) return;
    if (
      document.activeElement !== document.body &&
      document.activeElement !== focusAfterRollback.from
    ) {
      setFocusAfterRollback(null);
      return;
    }
    const handle = findTaskDragHandle(
      boardRef.current,
      focusAfterRollback.id,
      focusAfterRollback.stateId
    );
    if (handle) {
      handle.focus();
      setFocusAfterRollback(null);
    } else if (!move.isPending) setFocusAfterRollback(null);
  }, [focusAfterRollback, boardTasks, move.isPending]);

  function dragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    const task = tasks.find(candidate => candidate.id === id);
    const sourceIndex = taskIndex(tasks, id);
    if (
      !task ||
      sourceIndex < 0 ||
      filtered ||
      moveLocked.current ||
      session.current
    )
      return;
    session.current = {
      id,
      tasks,
      keyboard: event.activatorEvent instanceof KeyboardEvent,
    };
    setDragSnapshot(tasks);
    setActiveTaskId(id);
    setTarget({ stateId: task.stateId, targetIndex: sourceIndex });
  }

  function targetFromEvent(event: DragMoveEvent): DropTarget | null {
    if (!event.over) return null;
    return resolveDropTarget(boardTasks, {
      activeId: String(event.active.id),
      overId: String(event.over.id),
      activeRect: session.current?.keyboard
        ? null
        : event.active.rect.current.translated,
      overRect: session.current?.keyboard ? null : event.over.rect,
      pointerY: session.current?.keyboard ? null : pointerY.current,
    });
  }

  function dragMove(event: DragMoveEvent) {
    if (!session.current || session.current.keyboard) return;
    if (!event.over) {
      setTarget(null);
      return;
    }
    if (String(event.over.id) === String(event.active.id)) return;
    const target = targetFromEvent(event);
    const validTarget =
      target && states.some(state => state.id === target.stateId)
        ? target
        : null;
    setTarget(validTarget);
  }

  function clearDrag() {
    if (session.current?.keyboard) {
      keyboardFocusRestoreId.current = session.current.id;
    }
    session.current = null;
    pointerY.current = null;
    setDragSnapshot(null);
    setActiveTaskId(null);
    targetRef.current = null;
    setDropTarget(null);
  }

  function dragEnd(event: DragEndEvent) {
    const id = String(event.active.id);
    // Persist the slot already displayed, not a second calculation against the
    // layout that the placeholder itself has just changed.
    const target = targetRef.current;
    const currentSession = session.current;
    if (!currentSession || currentSession.id !== id || moveLocked.current)
      return;
    if (
      (!currentSession.keyboard && !event.over) ||
      !target ||
      filtered ||
      !states.some(state => state.id === target.stateId)
    ) {
      announcement.current = 'Move canceled. The task was not moved.';
      clearDrag();
      return;
    }
    if (!sameTaskOrder(currentSession.tasks, tasks)) {
      announcement.current = 'The board changed. Move canceled.';
      clearDrag();
      notify(
        'The board changed while dragging. Please try moving the task again.',
        true
      );
      return;
    }
    const task = tasks.find(item => item.id === id);
    const sourceIndex = taskIndex(tasks, id);
    if (
      !task ||
      sourceIndex < 0 ||
      (target.stateId === task.stateId && target.targetIndex === sourceIndex)
    ) {
      clearDrag();
      return;
    }
    moveLocked.current = true;
    setSettlingDrop({ id, target, tasks });
    clearDrag();
    move.mutate({
      id,
      stateId: target.stateId,
      targetIndex: target.targetIndex,
      keyboard: currentSession.keyboard,
    });
  }

  if (statesQuery.isLoading || assigneesQuery.isLoading || tasksQuery.isLoading)
    return (
      <div className="loading-panel">
        <span className="spinner" />
        Loading workspace…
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
        <strong>Could not load the board.</strong>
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
          Try again
        </button>
      </div>
    );

  const shownStates = filters.stateId
    ? states.filter(state => state.id === filters.stateId)
    : states;
  return (
    <>
      <fieldset
        className="filter-bar"
        aria-label="Task filters"
        disabled={busy || Boolean(activeTaskId)}
      >
        <div className="search-field">
          <Search size={18} />
          <input
            aria-label="Search title and description"
            placeholder="Search tasks…"
            value={filters.search}
            onChange={e => setFilter('q', e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by state"
          value={filters.stateId}
          onChange={e => setFilter('state', e.target.value)}
        >
          <option value="">All states</option>
          {states.map(state => (
            <option key={state.id} value={state.id}>
              {state.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by assignee"
          value={filters.assigneeId}
          onChange={e => setFilter('assignee', e.target.value)}
        >
          <option value="">All assignees</option>
          <option value="unassigned">Unassigned</option>
          {assignees.map(person => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by priority"
          value={filters.priority}
          onChange={e => setFilter('priority', e.target.value)}
        >
          <option value="">All priorities</option>
          {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(priority => (
            <option key={priority}>{priority}</option>
          ))}
        </select>
        {filtered && (
          <button
            className="button ghost compact-button"
            onClick={() => setParams({}, { replace: true })}
          >
            <X size={16} />
            Clear filters
          </button>
        )}
        <span className="filter-result">
          <SlidersHorizontal size={15} />
          {visibleTasks.length} shown
        </span>
      </fieldset>
      {queryError && (
        <p className="filter-note" role="status">
          Could not refresh the board. Showing the last loaded tasks.{' '}
          <button className="link-button" onClick={() => void refresh()}>
            Retry
          </button>
        </p>
      )}
      {filtered && (
        <p className="filter-note">
          Active filters are stored in the URL. Dragging is paused until filters
          are cleared to keep persistent ordering unambiguous.
        </p>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              'Press Space or Enter to pick up a task. Use Up and Down to reorder, Left and Right to change column. Press Space or Enter to drop, or Escape to cancel.',
          },
          announcements: {
            onDragStart: ({ active }) =>
              `Picked up ${active.data.current?.task.title ?? 'task'}.`,
            onDragMove: () => announcement.current,
            onDragOver: () => announcement.current,
            onDragEnd: ({ over }) =>
              over ||
              (announcement.current &&
                !announcement.current.includes('canceled'))
                ? `Drag ended. ${announcement.current}`
                : 'Move canceled. The task was not moved.',
            onDragCancel: () => 'Move canceled. The task was not moved.',
          },
        }}
        onDragStart={dragStart}
        onDragMove={dragMove}
        onDragOver={dragMove}
        onDragCancel={clearDrag}
        onDragEnd={dragEnd}
      >
        <main
          ref={boardRef}
          className="board"
          aria-label="Kanban board"
          aria-busy={busy}
        >
          {shownStates.map(state => (
            <KanbanColumn
              key={state.id}
              state={state}
              tasks={boardTasks
                .filter(task => task.stateId === state.id)
                .sort((a, b) => a.position - b.position)}
              assignees={assignees}
              dragDisabled={filtered || busy || move.isPending}
              busy={busy || Boolean(activeTaskId)}
              pendingAssignIds={pendingAssignIds}
              activeTaskId={activeTaskId}
              isDropTarget={projectionTarget?.stateId === state.id}
              onAdd={() => setEditor({ stateId: state.id })}
              onEdit={task => setEditor({ task, stateId: task.stateId })}
              onAssign={(task, assigneeId) => {
                if (pendingAssignIds.has(task.id)) return;
                assign.mutate({ task, assigneeId });
              }}
            />
          ))}
        </main>
        <DragOverlay
          className="task-drag-overlay"
          dropAnimation={null}
          zIndex={1000}
        >
          {activeTask ? <TaskCardPreview task={activeTask} /> : null}
        </DragOverlay>
      </DndContext>
      {editor && (
        <Modal
          title={editor.task ? 'Edit task' : 'Create task'}
          onClose={() => setEditor(null)}
          wide
        >
          {editor.task ? (
            <TaskForm
              task={editor.task}
              defaultStateId={editor.stateId}
              states={states}
              assignees={assignees}
              busy={
                create.isPending ||
                update.isPending ||
                archive.isPending ||
                remove.isPending
              }
              onCancel={() => setEditor(null)}
              onSubmit={async input => {
                const taskId = editor.task?.id;
                if (taskId) await update.mutateAsync({ id: taskId, input });
              }}
              onConflictDetected={latestTask => {
                if (latestTask.state) {
                  client.setQueryData<WorkflowState[]>(
                    ['states'],
                    (current = []) =>
                      current.some(state => state.id === latestTask.state.id)
                        ? current
                        : [...current, latestTask.state].sort(
                            (a, b) => a.position - b.position
                          )
                  );
                }
                if (latestTask.assignee) {
                  const latestAssignee = latestTask.assignee;
                  client.setQueryData<Assignee[]>(
                    ['assignees'],
                    (current = []) =>
                      current.some(person => person.id === latestAssignee.id)
                        ? current
                        : [...current, latestAssignee].sort((a, b) =>
                            a.name.localeCompare(b.name)
                          )
                  );
                }
                client.setQueryData<Task[]>(['tasks', false], (current = []) =>
                  latestTask.archivedAt
                    ? current.filter(item => item.id !== latestTask.id)
                    : current.map(item =>
                        item.id === latestTask.id ? latestTask : item
                      )
                );
                void Promise.all([
                  client.invalidateQueries({ queryKey: ['states'] }),
                  client.invalidateQueries({ queryKey: ['assignees'] }),
                  refresh(),
                ]);
              }}
              onArchive={async () => {
                const taskId = editor.task?.id;
                if (
                  taskId &&
                  window.confirm('Archive this task? You can restore it later.')
                )
                  await archive.mutateAsync(taskId);
              }}
              onDelete={async () => {
                const taskId = editor.task?.id;
                if (taskId) await remove.mutateAsync(taskId);
              }}
            />
          ) : (
            <TaskForm
              defaultStateId={editor.stateId}
              states={states}
              assignees={assignees}
              busy={
                create.isPending ||
                update.isPending ||
                archive.isPending ||
                remove.isPending
              }
              onCancel={() => setEditor(null)}
              onSubmit={async input => {
                await create.mutateAsync(input);
              }}
            />
          )}
        </Modal>
      )}
    </>
  );
}
