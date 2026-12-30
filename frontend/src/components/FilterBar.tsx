import { Search, SlidersHorizontal, X } from 'lucide-react';
import type { BoardFilterKey } from '../hooks/useBoardFilters';
import type { Assignee, Filters, WorkflowState } from '../types';

interface FilterBarProps {
  filters: Filters;
  states: WorkflowState[];
  assignees: Assignee[];
  filtered: boolean;
  disabled: boolean;
  visibleCount: number;
  onFilterChange: (key: BoardFilterKey, value: string) => void;
  onClear: () => void;
}

export function FilterBar({
  filters,
  states,
  assignees,
  filtered,
  disabled,
  visibleCount,
  onFilterChange,
  onClear,
}: FilterBarProps) {
  return (
    <fieldset
      className="filter-bar"
      aria-label="Task filters"
      disabled={disabled}
    >
      <div className="search-field">
        <Search size={18} />
        <input
          aria-label="Search title and description"
          placeholder="Search tasks…"
          value={filters.search}
          onChange={e => onFilterChange('q', e.target.value)}
        />
      </div>
      <select
        aria-label="Filter by state"
        value={filters.stateId}
        onChange={e => onFilterChange('state', e.target.value)}
      >
        <option value="">All states</option>
        {states.map(state => (
          <option key={state.id} value={state.id}>
            {state.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Filter by assignee"
        value={filters.assigneeId}
        onChange={e => onFilterChange('assignee', e.target.value)}
      >
        <option value="">All assignees</option>
        <option value="unassigned">Unassigned</option>
        {assignees.map(person => (
          <option key={person.id} value={person.id}>
            {person.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Filter by priority"
        value={filters.priority}
        onChange={e => onFilterChange('priority', e.target.value)}
      >
        <option value="">All priorities</option>
        {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(priority => (
          <option key={priority}>{priority}</option>
        ))}
      </select>
      {filtered && (
        <button className="button ghost compact-button" onClick={onClear}>
          <X size={16} />
          Clear filters
        </button>
      )}
      <span className="filter-result">
        <SlidersHorizontal size={15} />
        {visibleCount} shown
      </span>
    </fieldset>
  );
}
