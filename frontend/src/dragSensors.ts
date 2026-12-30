import {
  pointerWithin,
  type CollisionDetection,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import type { Task } from './types';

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
