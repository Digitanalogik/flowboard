import type { RefObject } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
} from 'lucide-react';
import { t } from '../i18n';
import type { Task, WorkflowState } from '../types';
import { Modal } from './Modal';

/**
 * Moves one task without dragging. The board renders a single menu for all of
 * its cards, so the number of controls does not grow with the tasks.
 */
export function MoveMenu({
  task,
  states,
  order,
  busy,
  onMoveToState,
  onMoveToIndex,
  onClose,
  restoreFocusFallbackRef,
}: {
  task: Task;
  states: WorkflowState[];
  /** Null while a filter is active, because a partial list has no safe order. */
  order: { index: number; count: number } | null;
  busy: boolean;
  onMoveToState: (state: WorkflowState) => void;
  onMoveToIndex: (index: number) => void;
  onClose: () => void;
  restoreFocusFallbackRef: RefObject<HTMLElement | null>;
}) {
  const last = order ? order.count - 1 : 0;
  const steps = order
    ? ([
        [t('Top'), 0, ArrowUpToLine, order.index === 0],
        [t('Up'), order.index - 1, ArrowUp, order.index === 0],
        [t('Down'), order.index + 1, ArrowDown, order.index === last],
        [t('Bottom'), last, ArrowDownToLine, order.index === last],
      ] as const)
    : [];
  return (
    <Modal
      title={t('Move task')}
      onClose={onClose}
      restoreFocusFallbackRef={restoreFocusFallbackRef}
    >
      <div className="move-menu">
        <p className="move-menu-task">{task.title}</p>
        <div role="group" aria-label={t('Move to another state')}>
          {states
            .filter(state => state.id !== task.stateId)
            .map(state => (
              <button
                key={state.id}
                type="button"
                className="button move-menu-state"
                disabled={busy}
                onClick={() => onMoveToState(state)}
              >
                <span
                  className="state-dot"
                  style={{ backgroundColor: state.color }}
                />
                {state.name}
              </button>
            ))}
        </div>
        {order && order.count > 1 && (
          <>
            <p className="move-menu-order" aria-live="polite">
              {t('Place {index} of {count} in {state}', {
                index: order.index + 1,
                count: order.count,
                state: task.state.name,
              })}
            </p>
            <div
              className="move-menu-steps"
              role="group"
              aria-label={t('Change the order')}
            >
              {steps.map(([name, index, Icon, atEnd]) => (
                <button
                  key={name}
                  type="button"
                  className="button"
                  disabled={busy || atEnd}
                  onClick={() => onMoveToIndex(index)}
                >
                  <Icon size={17} aria-hidden="true" />
                  {name}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
