import { useState } from 'react';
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

/**
 * BL-58 · The filter controls behind one disclosure below 1,100 px.
 *
 * A phone in either orientation, a tablet and a half-screen desktop window all
 * get the same row: the search field and one `Filters` button that carries the
 * number of active filters. The three selects, the shown count and Clear open
 * below it in a panel, so the first card starts near the top of the screen.
 * From 1,100 px the button is hidden and both panel wrappers use
 * `display: contents`, which leaves the original single row untouched.
 *
 * The URL stays the only source of truth — every control still calls
 * `onFilterChange` or `onClear`, and dragging stays paused while a filter is
 * active — and this component keeps no filter state of its own beyond whether
 * the panel is open. Changing a select never closes the panel, so several
 * filters can be set in a row, and a closed panel still shows the count on the
 * button, which is how a shared link reports that filters are on.
 */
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
  const [panelOpen, setPanelOpen] = useState(false);
  const activeCount = [
    filters.search,
    filters.stateId,
    filters.assigneeId,
    filters.priority,
  ].filter(value => value !== '').length;

  return (
    <fieldset
      className={panelOpen ? 'filter-bar is-open' : 'filter-bar'}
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
      <button
        type="button"
        className="button filter-toggle"
        aria-controls="task-filter-panel"
        aria-expanded={panelOpen}
        aria-label={
          activeCount > 0 ? `Filters, ${activeCount} active` : 'Filters'
        }
        onClick={() => setPanelOpen(open => !open)}
      >
        <SlidersHorizontal size={16} />
        <span>Filters</span>
        {activeCount > 0 && <span className="filter-count">{activeCount}</span>}
      </button>
      <div className="filter-panel" id="task-filter-panel">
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
        <div className="filter-panel-actions">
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
        </div>
      </div>
    </fieldset>
  );
}
