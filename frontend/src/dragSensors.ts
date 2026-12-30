import {
  defaultCoordinates,
  defaultKeyboardCoordinateGetter,
  KeyboardCode,
  KeyboardSensor,
  pointerWithin,
  type CollisionDetection,
  type DroppableContainer,
  type KeyboardCodes,
  type KeyboardCoordinateGetter,
  type KeyboardSensorOptions,
  type KeyboardSensorProps,
  type SensorInstance,
  type SensorProps,
} from '@dnd-kit/core';
import type { DropTarget } from './dragAndDrop';
import type { Task } from './types';

export interface BoardKeyboardSensorOptions extends KeyboardSensorOptions {
  onTargetChange?: (target: DropTarget) => void;
}

export type BoardKeyboardSensorProps = SensorProps<BoardKeyboardSensorOptions>;

const defaultKeyboardCodes: KeyboardCodes = {
  start: [KeyboardCode.Space, KeyboardCode.Enter],
  cancel: [KeyboardCode.Esc],
  end: [KeyboardCode.Space, KeyboardCode.Enter, KeyboardCode.Tab],
};

function taskPosition(entry: DroppableContainer): number {
  return (entry.data.current?.task as Task | undefined)?.position ?? 0;
}

// @dnd-kit/core's built-in KeyboardSensor defers attaching its document keydown
// listener with setTimeout(..., 0) to skip the activating Space/Enter event.
// Immediate follow-up Arrow/Enter/Tab/Escape keys can arrive before that
// macrotask and be dropped. Attach synchronously, skip only the activating
// event, and track logical board targets directly so rapid consecutive arrows
// and narrow-viewport scrolling never lose or double-apply movements.
export class BoardKeyboardSensor implements SensorInstance {
  static activators = KeyboardSensor.activators;
  public autoScrollEnabled = false;
  private referenceCoordinates: { x: number; y: number } | undefined;
  private currentTarget: DropTarget | null = null;
  private readonly ownerDocument: Document;
  private readonly ownerWindow: Window;

  constructor(private readonly props: BoardKeyboardSensorProps) {
    const target = props.event.target;
    this.ownerDocument =
      target instanceof Node && target.ownerDocument
        ? target.ownerDocument
        : document;
    this.ownerWindow = this.ownerDocument.defaultView ?? window;
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleCancel = this.handleCancel.bind(this);
    this.attach();
  }

  private attach() {
    this.handleStart();
    this.ownerWindow.addEventListener('resize', this.handleCancel);
    this.ownerWindow.addEventListener('visibilitychange', this.handleCancel);
    this.ownerDocument.addEventListener('keydown', this.handleKeyDown);
  }

  private handleStart() {
    const node = this.props.activeNode.node.current;
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const task = this.props.activeNode.data.current?.task as Task | undefined;
    if (task) {
      const enabled =
        this.props.context.current.droppableContainers.getEnabled();
      const beforeCount = enabled.filter(
        entry =>
          entry.id !== this.props.active &&
          entry.data.current?.type === 'task' &&
          (entry.data.current.task as Task).stateId === task.stateId &&
          taskPosition(entry) < task.position
      ).length;
      this.currentTarget = {
        stateId: task.stateId,
        targetIndex: beforeCount,
      };
    }
    this.props.onStart(defaultCoordinates);
  }

  private resolveLogicalMove(code: string): {
    target: DropTarget;
    anchor: DroppableContainer;
  } | null {
    const { active, context } = this.props;
    const { droppableContainers, droppableRects } = context.current;
    const enabled = droppableContainers.getEnabled();

    if (!this.currentTarget) {
      const moving = droppableContainers.get(active)?.data.current?.task as
        Task | undefined;
      if (!moving) return null;
      const beforeCount = enabled.filter(
        entry =>
          entry.id !== active &&
          entry.data.current?.type === 'task' &&
          (entry.data.current.task as Task).stateId === moving.stateId &&
          taskPosition(entry) < moving.position
      ).length;
      this.currentTarget = {
        stateId: moving.stateId,
        targetIndex: beforeCount,
      };
    }

    const columns = enabled
      .filter(entry => entry.data.current?.type === 'column')
      .sort(
        (left, right) =>
          (droppableRects.get(left.id)?.left ?? 0) -
          (droppableRects.get(right.id)?.left ?? 0)
      );

    const otherCardsInState = (stateId: string) =>
      enabled
        .filter(
          entry =>
            entry.id !== active &&
            entry.data.current?.type === 'task' &&
            (entry.data.current.task as Task).stateId === stateId
        )
        .sort((left, right) => taskPosition(left) - taskPosition(right));

    if (code === KeyboardCode.Left || code === KeyboardCode.Right) {
      const columnIndex = columns.findIndex(
        entry => entry.data.current?.stateId === this.currentTarget?.stateId
      );
      if (columnIndex < 0) return null;
      const nextColumn =
        columns[columnIndex + (code === KeyboardCode.Left ? -1 : 1)];
      const nextStateId = nextColumn?.data.current?.stateId as
        string | undefined;
      if (!nextColumn || !nextStateId) return null;
      const cards = otherCardsInState(nextStateId);
      return {
        target: { stateId: nextStateId, targetIndex: 0 },
        anchor: cards[0] ?? nextColumn,
      };
    }

    if (code === KeyboardCode.Up || code === KeyboardCode.Down) {
      const stateId = this.currentTarget.stateId;
      const cards = otherCardsInState(stateId);
      const nextIndex =
        this.currentTarget.targetIndex + (code === KeyboardCode.Up ? -1 : 1);
      if (nextIndex < 0 || nextIndex > cards.length) return null;
      const column = columns.find(
        entry => entry.data.current?.stateId === stateId
      );
      const anchor =
        cards[Math.min(nextIndex, cards.length - 1)] ?? column ?? null;
      if (!anchor) return null;
      return {
        target: { stateId, targetIndex: nextIndex },
        anchor,
      };
    }

    return null;
  }

  private handleKeyDown(event: KeyboardEvent) {
    // Skip the activating keydown event as it bubbles from React's root to document.
    if (event === this.props.event) return;

    const { active, activeNode, context, options } = this.props;
    const {
      keyboardCodes = defaultKeyboardCodes,
      coordinateGetter = defaultKeyboardCoordinateGetter,
      scrollBehavior = 'auto',
      onTargetChange,
    } = options;
    const { code } = event;

    if (keyboardCodes.end.includes(code)) {
      this.handleEnd(event);
      return;
    }

    if (keyboardCodes.cancel.includes(code)) {
      this.handleCancel(event);
      return;
    }

    const { collisionRect, droppableRects } = context.current;
    const fallbackRect = activeNode.node.current?.getBoundingClientRect();
    const activeRect = collisionRect ?? fallbackRect;
    const currentCoordinates = activeRect
      ? { x: activeRect.left, y: activeRect.top }
      : defaultCoordinates;

    if (!this.referenceCoordinates) {
      this.referenceCoordinates = currentCoordinates;
    }

    if (onTargetChange) {
      if (
        ![
          KeyboardCode.Up,
          KeyboardCode.Down,
          KeyboardCode.Left,
          KeyboardCode.Right,
        ].includes(code as KeyboardCode)
      ) {
        return;
      }
      event.preventDefault();
      const move = this.resolveLogicalMove(code);
      if (!move) return;
      this.currentTarget = move.target;
      onTargetChange(move.target);

      const anchorNode = move.anchor.node.current;
      if (anchorNode && typeof anchorNode.scrollIntoView === 'function') {
        anchorNode.scrollIntoView({
          block: 'nearest',
          inline: 'nearest',
          behavior: scrollBehavior,
        });
      }
      const anchorRect =
        anchorNode?.getBoundingClientRect() ??
        droppableRects.get(move.anchor.id);
      if (anchorRect) {
        this.handleMove(event, {
          x: anchorRect.left - this.referenceCoordinates.x,
          y: anchorRect.top - this.referenceCoordinates.y,
        });
      }
      return;
    }

    const newCoordinates = coordinateGetter(event, {
      active,
      context: context.current,
      currentCoordinates,
    });
    if (!newCoordinates) return;

    this.handleMove(event, {
      x: newCoordinates.x - this.referenceCoordinates.x,
      y: newCoordinates.y - this.referenceCoordinates.y,
    });
  }

  private handleMove(
    event: KeyboardEvent,
    coordinates: { x: number; y: number }
  ) {
    event.preventDefault();
    this.props.onMove(coordinates);
  }

  private handleEnd(event: KeyboardEvent) {
    event.preventDefault();
    this.detach();
    this.props.onEnd();
  }

  private handleCancel(event: Event) {
    event.preventDefault();
    this.detach();
    this.props.onCancel();
  }

  private detach() {
    this.ownerDocument.removeEventListener('keydown', this.handleKeyDown);
    this.ownerWindow.removeEventListener('resize', this.handleCancel);
    this.ownerWindow.removeEventListener('visibilitychange', this.handleCancel);
  }
}

export type { KeyboardSensorProps };

// Require the pointer (or keyboard landing point) to enter a column. A nearest-
// neighbour detector alone also accepts releases outside the board.
export const boardCollisionDetection: CollisionDetection = args => {
  // The keyboard getter aligns the card's top edge with its intended target.
  // Largest rectangle overlap can select a later, taller card instead.
  const coordinates = args.pointerCoordinates ?? {
    x: args.collisionRect.left + args.collisionRect.width / 2,
    y: args.collisionRect.top + 1,
  };
  const hitArgs = { ...args, pointerCoordinates: coordinates };
  const columns = args.droppableContainers.filter(
    entry => entry.data.current?.type === 'column'
  );
  const columnHits = pointerWithin({
    ...hitArgs,
    droppableContainers: columns,
  });
  const column = columns.find(entry => entry.id === columnHits[0]?.id);
  if (!column) return [];

  const cards = args.droppableContainers.filter(
    entry =>
      entry.data.current?.type === 'task' &&
      entry.data.current.task.stateId === column.data.current?.stateId
  );
  const cardHits = pointerWithin({ ...hitArgs, droppableContainers: cards });
  if (cardHits.length) return cardHits;
  // Between cards, keep the nearest vertical anchor in this column. Include the
  // placeholder: entering it must preserve its slot, not cause an oscillation.
  if (args.pointerCoordinates && cards.length) {
    const y = args.pointerCoordinates.y;
    return cards
      .flatMap(entry => {
        const rect = args.droppableRects.get(entry.id);
        return rect
          ? [
              {
                id: entry.id,
                data: {
                  droppableContainer: entry,
                  value: Math.abs(y - rect.top - rect.height / 2),
                },
              },
            ]
          : [];
      })
      .sort((left, right) => left.data.value - right.data.value);
  }
  return columnHits;
};

// Up/down traverses cards in the current column. Left/right enters the adjacent
// column at its first card, including a column that has no cards at all.
export const boardKeyboardCoordinates: KeyboardCoordinateGetter = (
  event,
  { context }
) => {
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code))
    return;
  event.preventDefault();
  const { active, droppableContainers, droppableRects } = context;
  if (!active) return;
  const moving = droppableContainers.get(active.id)?.data.current?.task as
    Task | undefined;
  if (!moving) return;
  const enabled = droppableContainers.getEnabled();
  const taskPosition = (entry: (typeof enabled)[number]) =>
    (entry.data.current?.task as Task | undefined)?.position ?? 0;
  let target;
  if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    const columns = enabled
      .filter(entry => entry.data.current?.type === 'column')
      .sort(
        (left, right) =>
          (droppableRects.get(left.id)?.left ?? 0) -
          (droppableRects.get(right.id)?.left ?? 0)
      );
    const index = columns.findIndex(
      entry => entry.data.current?.stateId === moving.stateId
    );
    const column = columns[index + (event.code === 'ArrowLeft' ? -1 : 1)];
    if (!column) return;
    target =
      enabled
        .filter(
          entry =>
            entry.data.current?.type === 'task' &&
            entry.data.current.task.stateId === column.data.current?.stateId
        )
        .sort((left, right) => taskPosition(left) - taskPosition(right))[0] ??
      column;
  } else {
    const cards = enabled
      .filter(
        entry =>
          entry.data.current?.type === 'task' &&
          entry.data.current.task.stateId === moving.stateId
      )
      .sort((left, right) => taskPosition(left) - taskPosition(right));
    const index = cards.findIndex(entry => entry.id === active.id);
    target = cards[index + (event.code === 'ArrowUp' ? -1 : 1)];
  }
  const rect = target && droppableRects.get(target.id);
  if (!rect) return;
  return { x: rect.left, y: rect.top };
};
