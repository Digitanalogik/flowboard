import type { Filters, Task } from './types';

export function filterTasks(tasks: Task[], filters: Filters): Task[] {
  const needle = filters.search.trim().toLocaleLowerCase();
  return tasks.filter((task) =>
    (!filters.stateId || task.stateId === filters.stateId) &&
    (!filters.assigneeId || (filters.assigneeId === 'unassigned' ? !task.assigneeId : task.assigneeId === filters.assigneeId)) &&
    (!filters.priority || task.priority === filters.priority) &&
    (!needle || task.title.toLocaleLowerCase().includes(needle) || task.description.toLocaleLowerCase().includes(needle))
  );
}

export function filtersActive(filters: Filters): boolean {
  return Object.values(filters).some(Boolean);
}
