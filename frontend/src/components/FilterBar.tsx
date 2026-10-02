import { Search, SlidersHorizontal, X } from 'lucide-react';
import { filtersActive } from '../filterTasks';
import { PRIORITIES, type Filters } from '../types';

interface SelectOption {
  id: string;
  name: string;
}

interface FilterBarProps {
  filters: Filters;
  states: SelectOption[];
  assignees: SelectOption[];
  shownCount: number;
  onFilterChange: (field: keyof Filters, value: string) => void;
  onClear: () => void;
}

export function FilterBar({
  filters,
  states,
  assignees,
  shownCount,
  onFilterChange,
  onClear,
}: FilterBarProps) {
  const active = filtersActive(filters);
  return (
    <>
      <section className="filter-bar" aria-label="Task filters">
        <div className="search-field">
          <Search size={18} />
          <input
            aria-label="Search title and description"
            placeholder="Search tasks…"
            value={filters.search}
            onChange={e => onFilterChange('search', e.target.value)}
          />
        </div>
        <select
          aria-label="Filter by state"
          value={filters.stateId}
          onChange={e => onFilterChange('stateId', e.target.value)}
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
          onChange={e => onFilterChange('assigneeId', e.target.value)}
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
          {PRIORITIES.map(priority => (
            <option key={priority}>{priority}</option>
          ))}
        </select>
        {active && (
          <button className="button ghost compact-button" onClick={onClear}>
            <X size={16} />
            Clear filters
          </button>
        )}
        <span className="filter-result">
          <SlidersHorizontal size={15} />
          {shownCount} shown
        </span>
      </section>
      {active && (
        <p className="filter-note">
          Active filters are stored in the URL. Dragging is paused until filters
          are cleared to keep persistent ordering unambiguous.
        </p>
      )}
    </>
  );
}
