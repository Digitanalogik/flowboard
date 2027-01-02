import type { CSSProperties } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, type SortingStrategy } from '@dnd-kit/sortable';
import { Plus } from 'lucide-react';
import { t } from '../i18n';
import type { Assignee, Task, WorkflowState } from '../types';
import { TaskCard } from './TaskCard';

// React already renders the projected order, including its placeholder. Applying
// the default displacement strategy as well would move neighbouring cards twice.
// TaskCard deliberately does not apply useSortable's transform either: the
// DragOverlay owns the moving visual while this list owns the stable layout.
const projectedOrderStrategy: SortingStrategy = () => null;

export function KanbanColumn({
  state,
  tasks,
  assignees,
  dragDisabled,
  busy,
  pendingAssignIds,
  activeTaskId,
  isDropTarget,
  showHeader = true,
  onAdd,
  onEdit,
  onAssign,
  onMove,
}: {
  state: WorkflowState;
  tasks: Task[];
  assignees: Assignee[];
  dragDisabled: boolean;
  busy: boolean;
  pendingAssignIds: ReadonlySet<string>;
  activeTaskId: string | null;
  isDropTarget: boolean;
  /** Off when a tab above the board already shows the name and the count. */
  showHeader?: boolean;
  onAdd?: () => void;
  onEdit: (task: Task) => void;
  onAssign: (task: Task, assigneeId: string | null) => void;
  onMove?: (task: Task) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `column:${state.id}`,
    data: { type: 'column', stateId: state.id },
  });
  return (
    <section
      className={`kanban-column ${isOver || isDropTarget ? 'column-over' : ''}`}
      ref={setNodeRef}
      data-state-id={state.id}
      aria-label={showHeader ? undefined : state.name}
      style={{ '--state-color': state.color } as CSSProperties}
    >
      {showHeader && (
        <header className="column-header">
          <span
            className="state-dot"
            style={{ backgroundColor: state.color }}
          />
          <h2>{state.name}</h2>
          <span className={`count-badge ${tasks.length ? '' : 'is-empty'}`}>
            {tasks.length}
          </span>
          {onAdd && (
            <button
              className="icon-button"
              disabled={busy}
              onClick={onAdd}
              aria-label={t('Add task to {state}', { state: state.name })}
            >
              <Plus size={18} />
            </button>
          )}
        </header>
      )}
      <SortableContext
        items={tasks.map(task => task.id)}
        strategy={projectedOrderStrategy}
      >
        <div className="task-list">
          {tasks.map(task => (
            <TaskCard
              key={task.id}
              task={task}
              assignees={assignees}
              dragDisabled={dragDisabled}
              busy={busy}
              assignPending={pendingAssignIds.has(task.id)}
              dragPlaceholder={task.id === activeTaskId}
              onEdit={() => onEdit(task)}
              onAssign={id => onAssign(task, id)}
              onMove={onMove && (() => onMove(task))}
            />
          ))}
          {!tasks.length && (
            <div className="column-empty">
              {onMove
                ? t('No tasks in this state.')
                : t('Drop work here or create a task.')}
            </div>
          )}
        </div>
      </SortableContext>
    </section>
  );
}
