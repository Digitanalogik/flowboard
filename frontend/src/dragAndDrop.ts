import type { Task, WorkflowState } from './types';

export interface DropTarget {
  stateId: string;
  targetIndex: number;
}

interface RectLike {
  top: number;
  height: number;
}

export interface DropGeometry {
  activeId: string;
  overId: string;
  activeRect?: RectLike | null;
  overRect?: RectLike | null;
  pointerY?: number | null;
}

function orderedTasks(tasks: Task[], stateId: string): Task[] {
  return tasks
    .filter(task => task.stateId === stateId)
    .sort((left, right) => left.position - right.position);
}

export function taskIndex(tasks: Task[], taskId: string): number {
  const task = tasks.find(candidate => candidate.id === taskId);
  return task
    ? orderedTasks(tasks, task.stateId).findIndex(
        candidate => candidate.id === taskId
      )
    : -1;
}

export function resolveDropTarget(
  tasks: Task[],
  geometry: DropGeometry
): DropTarget | null {
  const moving = tasks.find(task => task.id === geometry.activeId);
  if (!moving) return null;

  if (geometry.overId === geometry.activeId) {
    const currentIndex = taskIndex(tasks, moving.id);
    return currentIndex < 0
      ? null
      : { stateId: moving.stateId, targetIndex: currentIndex };
  }

  if (geometry.overId.startsWith('column:')) {
    const stateId = geometry.overId.slice('column:'.length);
    if (!stateId) return null;
    return {
      stateId,
      targetIndex: orderedTasks(tasks, stateId).filter(
        task => task.id !== moving.id
      ).length,
    };
  }

  const overTask = tasks.find(task => task.id === geometry.overId);
  if (!overTask) return null;

  const destination = orderedTasks(tasks, overTask.stateId).filter(
    task => task.id !== moving.id
  );
  const overIndex = destination.findIndex(task => task.id === overTask.id);
  if (overIndex < 0) return null;

  const hasMeasuredRects = Boolean(
    geometry.overRect && (geometry.pointerY != null || geometry.activeRect)
  );
  const movingAfterOver = hasMeasuredRects
    ? (geometry.pointerY ??
        geometry.activeRect!.top + geometry.activeRect!.height / 2) >
      geometry.overRect!.top + geometry.overRect!.height / 2
    : moving.stateId === overTask.stateId &&
      taskIndex(tasks, moving.id) < taskIndex(tasks, overTask.id);
  const targetIndex = Math.min(
    destination.length,
    overIndex + (movingAfterOver ? 1 : 0)
  );

  return { stateId: overTask.stateId, targetIndex };
}

export function projectTasks(
  tasks: Task[],
  activeId: string | null,
  target: DropTarget | null,
  destinationState?: WorkflowState
): Task[] {
  if (!activeId || !target) return tasks;
  const moving = tasks.find(task => task.id === activeId);
  if (!moving) return tasks;

  const projectedMoving: Task = {
    ...moving,
    stateId: target.stateId,
    state: destinationState ?? moving.state,
  };
  const projected = [
    ...tasks.filter(task => task.id !== activeId),
    projectedMoving,
  ];
  const affectedStateIds = new Set([moving.stateId, target.stateId]);
  const replacements = new Map<string, Task>();

  for (const stateId of affectedStateIds) {
    const inState = projected
      .filter(task => task.stateId === stateId && task.id !== activeId)
      .sort((left, right) => left.position - right.position);
    if (stateId === target.stateId) {
      inState.splice(
        Math.min(Math.max(target.targetIndex, 0), inState.length),
        0,
        projectedMoving
      );
    }
    inState.forEach((task, position) =>
      replacements.set(task.id, { ...task, position })
    );
  }

  return projected.map(task => replacements.get(task.id) ?? task);
}

export function sameTaskOrder(left: Task[], right: Task[]): boolean {
  if (left.length !== right.length) return false;
  const previous = new Map(left.map(task => [task.id, task]));
  return right.every(task => {
    const other = previous.get(task.id);
    return other?.stateId === task.stateId && other.position === task.position;
  });
}

// Preserve metadata edits and removals that arrived while the move was pending.
// The subsequent refetch reconciles any concurrently changed server order.
export function rollbackTaskOrder(
  current: Task[],
  previous: Task[],
  stateIds: string[]
): Task[] {
  const saved = new Map(
    previous
      .filter(task => stateIds.includes(task.stateId))
      .map(task => [task.id, task])
  );
  return current.map(task => {
    const before = saved.get(task.id);
    return before
      ? {
          ...task,
          stateId: before.stateId,
          state: before.state,
          position: before.position,
        }
      : task;
  });
}
