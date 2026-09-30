import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Plus } from 'lucide-react';
import type { Assignee, Task, WorkflowState } from '../types';
import { TaskCard } from './TaskCard';

export function KanbanColumn({ state, tasks, assignees, dragDisabled, activeTaskId, isDropTarget, onAdd, onEdit, onAssign }: {
  state: WorkflowState;
  tasks: Task[];
  assignees: Assignee[];
  dragDisabled: boolean;
  activeTaskId: string | null;
  isDropTarget: boolean;
  onAdd: () => void;
  onEdit: (task: Task) => void;
  onAssign: (task: Task, assigneeId: string | null) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `column:${state.id}`, data: { type: 'column', stateId: state.id } });
  return <section className={`kanban-column ${isOver || isDropTarget ? 'column-over' : ''}`} ref={setNodeRef} data-state-id={state.id}>
    <header className="column-header">
      <span className="state-dot" style={{ backgroundColor: state.color }} />
      <h2>{state.name}</h2><span className="count-badge">{tasks.length}</span>
      <button className="icon-button" onClick={onAdd} aria-label={`Add task to ${state.name}`}><Plus size={18} /></button>
    </header>
    <SortableContext items={tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
      <div className="task-list">
        {tasks.map((task) => <TaskCard key={task.id} task={task} assignees={assignees} dragDisabled={dragDisabled} dragPlaceholder={task.id === activeTaskId} onEdit={() => onEdit(task)} onAssign={(id) => onAssign(task, id)} />)}
        {!tasks.length && <div className="column-empty">Drop work here or create a task.</div>}
      </div>
    </SortableContext>
  </section>;
}
