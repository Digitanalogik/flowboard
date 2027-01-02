import { useLayoutEffect, useRef } from 'react';
import { t, tCount } from '../i18n';
import type { WorkflowState } from '../types';

/**
 * One button for each state above the one-state phone board. The columns next
 * to the current one stay in the page, so these are links between them and not
 * ARIA tabs, which would promise that the others are hidden.
 */
export function StateTabs({
  columns,
  currentId,
  onSelect,
}: {
  columns: { state: WorkflowState; count: number }[];
  currentId: string | undefined;
  onSelect: (stateId: string) => void;
}) {
  const current = useRef<HTMLButtonElement>(null);
  // With many states the row itself scrolls. In the middle, the current one
  // also shows that there are more on both sides.
  useLayoutEffect(() => {
    current.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [currentId]);
  return (
    <nav className="state-tabs" aria-label={t('Columns')}>
      {columns.map(({ state, count }) => (
        <button
          key={state.id}
          ref={state.id === currentId ? current : undefined}
          type="button"
          aria-label={`${state.name}, ${tCount(count, '{count} task', '{count} tasks')}`}
          aria-current={state.id === currentId ? 'true' : undefined}
          onClick={() => onSelect(state.id)}
        >
          <span
            className="state-dot"
            style={{ backgroundColor: state.color }}
          />
          <span className="state-tab-name">{state.name}</span>
          <b>{count}</b>
        </button>
      ))}
    </nav>
  );
}
