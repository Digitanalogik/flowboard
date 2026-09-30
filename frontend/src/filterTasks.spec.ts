import { describe, expect, it } from 'vitest';
import { filterTasks, filtersActive } from './filterTasks';
import type { Task } from './types';

const base = { state: { id: 's1', name: 'ToDo' }, assignee: null, position: 0, archivedAt: null } as unknown as Task;
const tasks: Task[] = [
  { ...base, id: '1', title: 'Database migration', description: 'PostgreSQL indexes', stateId: 's1', assigneeId: 'a1', priority: 'HIGH' },
  { ...base, id: '2', title: 'UI polish', description: 'DATABASE status view', stateId: 's2', assigneeId: null, priority: 'LOW' },
];

describe('filterTasks', () => {
  it('searches title and description case-insensitively', () => {
    expect(filterTasks(tasks, { search: 'database', stateId: '', assigneeId: '', priority: '' })).toHaveLength(2);
  });
  it('combines filters with AND semantics including Unassigned', () => {
    expect(filterTasks(tasks, { search: 'status', stateId: 's2', assigneeId: 'unassigned', priority: 'LOW' }).map((task) => task.id)).toEqual(['2']);
  });
  it('reports whether any filter field is active', () => {
    expect(filtersActive({ search: '', stateId: '', assigneeId: '', priority: '' })).toBe(false);
    expect(filtersActive({ search: 'ui', stateId: '', assigneeId: '', priority: '' })).toBe(true);
    expect(filtersActive({ search: '', stateId: 's2', assigneeId: 'unassigned', priority: '' })).toBe(true);
    expect(filtersActive({ search: '', stateId: '', assigneeId: '', priority: 'HIGH' })).toBe(true);
  });
});
