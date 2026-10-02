import { describe, expect, it } from 'vitest';
import {
  projectTasks,
  resolveDropTarget,
  rollbackTaskOrder,
  sameTaskOrder,
} from './dragAndDrop';
import type { Task, WorkflowState } from './types';

const todo = {
  id: 'todo',
  name: 'To do',
  position: 0,
  isCompletionState: false,
} as WorkflowState;
const done = {
  id: 'done',
  name: 'Done',
  position: 1,
  isCompletionState: true,
} as WorkflowState;

function task(id: string, state: WorkflowState, position: number): Task {
  return {
    id,
    title: id,
    description: '',
    stateId: state.id,
    state,
    assigneeId: null,
    assignee: null,
    priority: 'MEDIUM',
    dueDate: null,
    position,
    archivedAt: null,
  } as Task;
}

const tasks = [
  task('a', todo, 0),
  task('b', todo, 1),
  task('c', done, 0),
  task('d', done, 1),
];

describe('resolveDropTarget', () => {
  it('places a task before the card whose upper half is targeted', () => {
    expect(
      resolveDropTarget(tasks, {
        activeId: 'a',
        overId: 'd',
        activeRect: { top: 100, height: 40 },
        overRect: { top: 100, height: 100 },
      })
    ).toEqual({ stateId: 'done', targetIndex: 1 });
  });

  it('places a task after the card whose lower half is targeted', () => {
    expect(
      resolveDropTarget(tasks, {
        activeId: 'a',
        overId: 'c',
        activeRect: { top: 170, height: 40 },
        overRect: { top: 100, height: 100 },
      })
    ).toEqual({ stateId: 'done', targetIndex: 1 });
  });

  it('appends to a column background and supports empty columns', () => {
    expect(
      resolveDropTarget(tasks, { activeId: 'a', overId: 'column:done' })
    ).toEqual({ stateId: 'done', targetIndex: 2 });
    expect(
      resolveDropTarget(tasks, { activeId: 'a', overId: 'column:review' })
    ).toEqual({ stateId: 'review', targetIndex: 0 });
  });

  it('keeps the current index when the projected placeholder is detected as over', () => {
    expect(resolveDropTarget(tasks, { activeId: 'b', overId: 'b' })).toEqual({
      stateId: 'todo',
      targetIndex: 1,
    });
  });

  it('uses the pointer position when the card was picked up away from its centre', () => {
    expect(
      resolveDropTarget(tasks, {
        activeId: 'a',
        overId: 'd',
        pointerY: 105,
        activeRect: { top: 100, height: 200 },
        overRect: { top: 100, height: 100 },
      })
    ).toEqual({ stateId: 'done', targetIndex: 1 });
  });
});

describe('projectTasks', () => {
  it('moves the active card into the target list as a single projected placeholder', () => {
    const projected = projectTasks(
      tasks,
      'a',
      { stateId: 'done', targetIndex: 1 },
      done
    );
    expect(
      projected
        .filter(item => item.stateId === 'todo')
        .sort((a, b) => a.position - b.position)
        .map(item => item.id)
    ).toEqual(['b']);
    expect(
      projected
        .filter(item => item.stateId === 'done')
        .sort((a, b) => a.position - b.position)
        .map(item => item.id)
    ).toEqual(['c', 'a', 'd']);
    expect(projected.find(item => item.id === 'a')).toMatchObject({
      stateId: 'done',
      state: done,
      position: 1,
    });
  });

  it('reorders inside one column without duplicating the active task', () => {
    const projected = projectTasks(
      tasks,
      'a',
      { stateId: 'todo', targetIndex: 1 },
      todo
    );
    expect(
      projected
        .filter(item => item.stateId === 'todo')
        .sort((a, b) => a.position - b.position)
        .map(item => item.id)
    ).toEqual(['b', 'a']);
    expect(projected.filter(item => item.id === 'a')).toHaveLength(1);
  });

  it('does not mutate input and resolves the next hover against the projected order', () => {
    const original = structuredClone(tasks);
    const projected = projectTasks(
      tasks,
      'a',
      { stateId: 'done', targetIndex: 1 },
      done
    );
    expect(tasks).toEqual(original);
    expect(
      resolveDropTarget(projected, { activeId: 'a', overId: 'a' })
    ).toEqual({ stateId: 'done', targetIndex: 1 });
    expect(sameTaskOrder(tasks, projected)).toBe(false);
    expect(
      sameTaskOrder(
        tasks,
        tasks.map(task => ({ ...task, title: 'Edited' }))
      )
    ).toBe(true);
  });

  it('rolls back order without erasing concurrent metadata edits or resurrecting removed tasks', () => {
    const projected = projectTasks(
      tasks,
      'a',
      { stateId: 'done', targetIndex: 1 },
      done
    )
      .filter(task => task.id !== 'b')
      .map(task => ({ ...task, title: 'Updated' }));
    const restored = rollbackTaskOrder(projected, tasks, ['todo', 'done']);
    expect(restored.find(task => task.id === 'a')).toMatchObject({
      stateId: 'todo',
      position: 0,
      title: 'Updated',
    });
    expect(restored.some(task => task.id === 'b')).toBe(false);
  });
});
