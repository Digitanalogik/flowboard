import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { filterTasks } from '../filterTasks';
import type { Assignee, Filters, Task, WorkflowState } from '../types';

export type BoardFilterKey = 'q' | 'state' | 'assignee' | 'priority';

interface UseBoardFiltersOptions {
  tasks: Task[];
  states: WorkflowState[];
  assignees: Assignee[];
}

/** The id, if it still names something. */
const known = (id: string | null, rows: { id: string }[]) =>
  rows.some(row => row.id === id) ? (id ?? '') : '';

/**
 * The address can name a column or a person that somebody has deleted, or that
 * went away with an import. Such a filter counts as none, because its control
 * cannot show it.
 */
export function useBoardFilters({
  tasks,
  states,
  assignees,
}: UseBoardFiltersOptions) {
  const [params, setParams] = useSearchParams();
  const filters = useMemo<Filters>(
    () => ({
      search: params.get('q') ?? '',
      stateId: known(params.get('state'), states),
      assigneeId: known(params.get('assignee'), [
        { id: 'unassigned' },
        ...assignees,
      ]),
      priority: params.get('priority') ?? '',
    }),
    [params, states, assignees]
  );
  const visibleTasks = useMemo(
    () => filterTasks(tasks, filters),
    [tasks, filters]
  );
  const filtered = Object.values(filters).some(Boolean);
  const shownStates = useMemo(
    () =>
      filters.stateId
        ? states.filter(state => state.id === filters.stateId)
        : states,
    [states, filters.stateId]
  );

  function setFilter(key: BoardFilterKey, value: string) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next, { replace: true });
  }

  function clearFilters() {
    setParams({}, { replace: true });
  }

  return {
    filters,
    filtered,
    visibleTasks,
    shownStates,
    setFilter,
    clearFilters,
  };
}
