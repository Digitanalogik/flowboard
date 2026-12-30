import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { filterTasks } from '../filterTasks';
import type { Filters, Task, WorkflowState } from '../types';

export type BoardFilterKey = 'q' | 'state' | 'assignee' | 'priority';

interface UseBoardFiltersOptions {
  tasks: Task[];
  states: WorkflowState[];
}

export function useBoardFilters({ tasks, states }: UseBoardFiltersOptions) {
  const [params, setParams] = useSearchParams();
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
