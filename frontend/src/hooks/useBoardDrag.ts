import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DndContextProps,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { t } from '../i18n';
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
import type { Task, WorkflowState } from '../types';

interface SettlingDrop {
  id: string;
  target: DropTarget;
  tasks: Task[];
}

interface UseBoardDragOptions {
  tasks: Task[];
  visibleTasks: Task[];
  states: WorkflowState[];
  filtered: boolean;
  notify: (message: string, error?: boolean) => void;
}

type BoardDndContextProps = Pick<
  DndContextProps,
  | 'sensors'
  | 'collisionDetection'
  | 'measuring'
  | 'accessibility'
  | 'onDragStart'
  | 'onDragMove'
  | 'onDragOver'
  | 'onDragCancel'
  | 'onDragEnd'
>;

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

export function useBoardDrag({
  tasks,
  visibleTasks,
  states,
  filtered,
  notify,
}: UseBoardDragOptions) {
  const client = useQueryClient();
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [settlingDrop, setSettlingDrop] = useState<SettlingDrop | null>(null);
  const [dragSnapshot, setDragSnapshot] = useState<Task[] | null>(null);
  const session = useRef<{
    id: string;
    tasks: Task[];
    keyboard: boolean;
  } | null>(null);
  const targetRef = useRef<DropTarget | null>(null);
  const pointerY = useRef<number | null>(null);
  const moveLocked = useRef(false);
  const announcement = useRef('');
  const canceled = useRef(false);
  const boardRef = useRef<HTMLElement>(null);
  const keyboardFocusRestoreId = useRef<string | null>(null);
  const [focusAfterRollback, setFocusAfterRollback] = useState<{
    id: string;
    stateId: string;
    from: Element;
  } | null>(null);
  const setTarget = useCallback(
    (target: DropTarget | null) => {
      targetRef.current = target;
      canceled.current = false;
      announcement.current = target
        ? t('{state}, position {index}.', {
            state:
              states.find(state => state.id === target.stateId)?.name ??
              t('Column'),
            index: target.targetIndex + 1,
          })
        : t('Outside a drop target. Release to cancel.');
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
  const controlsDisabled = busy || Boolean(activeTaskId);
  const refreshTasks = useCallback(
    () => client.invalidateQueries({ queryKey: ['tasks'] }),
    [client]
  );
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
        throw new Error(
          t('The board changed. Please try moving the task again.')
        );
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
      notify(error instanceof Error ? error.message : t('Move failed'), true);
    },
    onSettled: async () => {
      try {
        await refreshTasks();
      } finally {
        moveLocked.current = false;
        setSettlingDrop(null);
      }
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
      canceled.current = true;
      announcement.current = t('Move canceled. The task was not moved.');
      clearDrag();
      return;
    }
    if (!sameTaskOrder(currentSession.tasks, tasks)) {
      canceled.current = true;
      announcement.current = t('The board changed. Move canceled.');
      clearDrag();
      notify(
        t(
          'The board changed while dragging. Please try moving the task again.'
        ),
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

  const dndContextProps: BoardDndContextProps = {
    sensors,
    collisionDetection,
    measuring: { droppable: { strategy: MeasuringStrategy.Always } },
    accessibility: {
      screenReaderInstructions: {
        draggable: t(
          'Press Space or Enter to pick up a task. Use Up and Down to reorder, Left and Right to change column. Press Space or Enter to drop, or Escape to cancel.'
        ),
      },
      announcements: {
        onDragStart: ({ active }) =>
          t('Picked up {title}.', {
            title: active.data.current?.task.title ?? t('task'),
          }),
        onDragMove: () => announcement.current,
        onDragOver: () => announcement.current,
        onDragEnd: ({ over }) =>
          over || (announcement.current && !canceled.current)
            ? `${t('Drag ended.')} ${announcement.current}`
            : t('Move canceled. The task was not moved.'),
        onDragCancel: () => t('Move canceled. The task was not moved.'),
      },
    },
    onDragStart: dragStart,
    onDragMove: dragMove,
    onDragOver: dragMove,
    onDragCancel: clearDrag,
    onDragEnd: dragEnd,
  };

  return {
    boardRef,
    boardTasks,
    activeTask,
    activeTaskId,
    projectionTarget,
    busy,
    controlsDisabled,
    dragDisabled: filtered || busy || move.isPending,
    dndContextProps,
  };
}
