import type {
  DroppableContainer,
  DroppableContainers,
  SensorContext,
} from '@dnd-kit/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BoardKeyboardSensor,
  type BoardKeyboardSensorProps,
} from './dragSensors';
import type { Task } from './types';

function makeRect(left: number, top: number, width = 200, height = 80) {
  return {
    top,
    left,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function makeContainer(
  id: string,
  data: Record<string, unknown>,
  rect: DOMRect
): DroppableContainer {
  const el = document.createElement('div');
  el.getBoundingClientRect = () => rect;
  document.body.appendChild(el);
  return {
    id,
    key: id,
    disabled: false,
    node: { current: el },
    rect: { current: rect },
    data: { current: data },
  };
}

function createSensorProps(
  overrides: Partial<BoardKeyboardSensorProps> = {},
  contextOverrides: Partial<SensorContext> = {}
) {
  const taskA = {
    id: 'task-a',
    stateId: 'todo',
    position: 0,
  } as Task;
  const taskC = {
    id: 'task-c',
    stateId: 'doing',
    position: 0,
  } as Task;
  const taskD = {
    id: 'task-d',
    stateId: 'doing',
    position: 1,
  } as Task;

  const colTodo = makeContainer(
    'column:todo',
    { type: 'column', stateId: 'todo' },
    makeRect(0, 100, 300, 500)
  );
  const colDoing = makeContainer(
    'column:doing',
    { type: 'column', stateId: 'doing' },
    makeRect(320, 100, 300, 500)
  );
  const colDone = makeContainer(
    'column:done',
    { type: 'column', stateId: 'done' },
    makeRect(640, 100, 300, 500)
  );
  const cardA = makeContainer(
    'task-a',
    { type: 'task', task: taskA },
    makeRect(20, 160)
  );
  const cardC = makeContainer(
    'task-c',
    { type: 'task', task: taskC },
    makeRect(340, 160)
  );
  const cardD = makeContainer(
    'task-d',
    { type: 'task', task: taskD },
    makeRect(340, 260)
  );

  const entries = [colTodo, colDoing, colDone, cardA, cardC, cardD];
  const map = new Map(entries.map(entry => [entry.id, entry]));
  const droppableContainers = {
    get: (id: string) => map.get(id),
    getEnabled: () => entries,
  } as unknown as DroppableContainers;
  const droppableRects = new Map(
    entries.map(entry => [entry.id, entry.rect.current])
  ) as SensorContext['droppableRects'];

  const activeElement = cardA.node.current as HTMLElement;
  const activatorEvent = new KeyboardEvent('keydown', {
    code: 'Space',
    bubbles: true,
    cancelable: true,
  });

  const context = {
    current: {
      activatorEvent,
      active: {
        id: 'task-a',
        data: { current: { type: 'task', task: taskA } },
        rect: { current: { initial: null, translated: null } },
      },
      activeNode: activeElement,
      collisionRect: {
        top: 160,
        left: 20,
        right: 220,
        bottom: 240,
        width: 200,
        height: 80,
      },
      collisions: null,
      draggableNodes: new Map(),
      draggingNode: activeElement,
      draggingNodeRect: null,
      droppableRects,
      droppableContainers,
      over: null,
      scrollableAncestors: [],
      scrollAdjustedTranslate: null,
      ...contextOverrides,
    },
  };

  const onStart = vi.fn();
  const onMove = vi.fn();
  const onEnd = vi.fn();
  const onCancel = vi.fn();
  const coordinateGetter = vi.fn(() => ({ x: 340, y: 160 }));

  const props: BoardKeyboardSensorProps = {
    active: 'task-a',
    activeNode: {
      id: 'task-a',
      key: 'task-a',
      node: { current: activeElement },
      activatorNode: { current: activeElement },
      data: { current: { type: 'task', task: taskA } },
    },
    event: activatorEvent,
    context,
    options: { coordinateGetter },
    onAbort: vi.fn(),
    onPending: vi.fn(),
    onStart,
    onMove,
    onEnd,
    onCancel,
    ...overrides,
  };

  return {
    props,
    activatorEvent,
    activeElement,
    onStart,
    onMove,
    onEnd,
    onCancel,
    coordinateGetter,
  };
}

describe('BoardKeyboardSensor', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('ignores the activating Space event and handles immediate ArrowRight + Enter synchronously', () => {
    vi.useFakeTimers();
    const { props, activatorEvent, onStart, onMove, onEnd, coordinateGetter } =
      createSensorProps();

    new BoardKeyboardSensor(props);
    expect(onStart).toHaveBeenCalledWith({ x: 0, y: 0 });

    // The activating Space event bubbling up to document must not end the drag.
    document.dispatchEvent(activatorEvent);
    expect(onEnd).not.toHaveBeenCalled();

    // Immediate ArrowRight before any timer fires must move the drag.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'ArrowRight', cancelable: true })
    );
    expect(coordinateGetter).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith({ x: 320, y: 0 });

    // Immediate Enter ends the drag and detaches listeners.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Enter', cancelable: true })
    );
    expect(onEnd).toHaveBeenCalledTimes(1);

    // Further key events after detach are ignored.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'ArrowRight', cancelable: true })
    );
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it('completes keyboard dragging on Tab and detaches listeners', () => {
    const { props, onEnd } = createSensorProps();
    new BoardKeyboardSensor(props);

    const tabEvent = new KeyboardEvent('keydown', {
      code: 'Tab',
      cancelable: true,
    });
    document.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(true);
    expect(onEnd).toHaveBeenCalledTimes(1);

    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Tab', cancelable: true })
    );
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('tracks rapid consecutive arrow presses synchronously without waiting for re-renders', () => {
    const onTargetChange = vi.fn();
    const { props, onEnd } = createSensorProps({
      options: { onTargetChange },
    });

    new BoardKeyboardSensor(props);

    // Rapid ArrowRight -> ArrowRight -> ArrowLeft -> ArrowDown before any DOM update.
    for (const code of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowDown']) {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code, cancelable: true })
      );
    }

    expect(onTargetChange.mock.calls.map(([target]) => target)).toEqual([
      { stateId: 'doing', targetIndex: 0 },
      { stateId: 'done', targetIndex: 0 },
      { stateId: 'doing', targetIndex: 0 },
      { stateId: 'doing', targetIndex: 1 },
    ]);

    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Enter', cancelable: true })
    );
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('handles immediate Escape cancellation and falls back to activeNode rect when collisionRect is null', () => {
    const { props, onMove, onCancel } = createSensorProps(
      {},
      { collisionRect: null }
    );

    new BoardKeyboardSensor(props);

    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'ArrowRight', cancelable: true })
    );
    expect(onMove).toHaveBeenCalledWith({ x: 320, y: 0 });

    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Escape', cancelable: true })
    );
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Detached after cancel.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Escape', cancelable: true })
    );
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
