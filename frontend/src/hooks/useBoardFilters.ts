import { useSearchParams } from 'react-router-dom';
import { filtersActive } from '../filterTasks';
import type { Filters } from '../types';

const FILTER_PARAMS = {
  search: 'q',
  stateId: 'state',
  assigneeId: 'assignee',
  priority: 'priority',
} as const;

function filtersFromParams(params: URLSearchParams): Filters {
  return {
    search: params.get(FILTER_PARAMS.search) ?? '',
    stateId: params.get(FILTER_PARAMS.stateId) ?? '',
    assigneeId: params.get(FILTER_PARAMS.assigneeId) ?? '',
    priority: params.get(FILTER_PARAMS.priority) ?? '',
  };
}

export function useBoardFilters() {
  const [params, setParams] = useSearchParams();
  const filters = filtersFromParams(params);
  const filtered = filtersActive(filters);

  function applyFilter(field: keyof Filters, value: string) {
    const key = FILTER_PARAMS[field];
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next, { replace: true });
  }

  function clearFilters() {
    setParams({}, { replace: true });
  }

  return { filters, filtered, applyFilter, clearFilters };
}
