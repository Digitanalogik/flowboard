import { useSortable } from '@dnd-kit/sortable';
import { Calendar, GripVertical, UserRound } from 'lucide-react';
import { isTaskOverdue } from '../isTaskOverdue';
import type { ButtonHTMLAttributes, Ref } from 'react';
import type { Assignee, Task } from '../types';

function initials(name: string) {
  return name
    .split(/\s+/)
    .map(part => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function TaskCardContents({
  task,
  assignees,
  dragDisabled,
  busy,
  dragHandleRef,
  dragHandleProps,
  preview,
  onEdit,
  onAssign,
}: {
  task: Task;
  assignees: Assignee[];
  dragDisabled?: boolean;
  busy?: boolean;
  dragHandleRef?: Ref<HTMLButtonElement>;
  dragHandleProps?: ButtonHTMLAttributes<HTMLButtonElement>;
  preview?: boolean;
  onEdit?: () => void;
  onAssign?: (assigneeId: string | null) => void;
}) {
  const overdue = isTaskOverdue(
    task.dueDate,
    task.state.isCompletionState,
    new Date()
  );
  return (
    <>
      <div className="card-topline">
        {preview ? (
          <span className="drag-handle preview-drag-handle">
            <GripVertical size={17} />
          </span>
        ) : (
          <button
            ref={dragHandleRef}
            className="drag-handle"
            aria-label={`Drag ${task.title}`}
            {...dragHandleProps}
            aria-disabled={dragDisabled}
          >
            <GripVertical size={17} />
          </button>
        )}
        <span className={`priority priority-${task.priority.toLowerCase()}`}>
          {task.priority}
        </span>
        {preview ? (
          <span className="card-title">{task.title}</span>
        ) : (
          <button
            className="link-button card-title"
            disabled={busy}
            onClick={onEdit}
          >
            {task.title}
          </button>
        )}
      </div>
      {task.description && (
        <p className="description-preview">{task.description}</p>
      )}
      <div className="card-meta">
        <div
          className="quick-assignee"
          title={preview ? undefined : 'Change assignee'}
        >
          {task.assignee ? (
            <span
              className="avatar"
              style={{ backgroundColor: task.assignee.avatarColor }}
            >
              {initials(task.assignee.name)}
            </span>
          ) : (
            <UserRound size={17} />
          )}
          {preview ? (
            <span className="preview-assignee">
              {task.assignee?.name ?? 'Unassigned'}
            </span>
          ) : (
            <select
              disabled={busy}
              aria-label={`Assignee for ${task.title}`}
              value={task.assigneeId ?? ''}
              onChange={event => onAssign?.(event.target.value || null)}
            >
              <option value="">Unassigned</option>
              {assignees.map(person => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {task.dueDate && (
          <span className={`due-date ${overdue ? 'overdue' : ''}`}>
            <Calendar size={14} />
            {new Date(`${task.dueDate}T00:00:00`).toLocaleDateString()}
          </span>
        )}
      </div>
    </>
  );
}

export function TaskCard({
  task,
  assignees,
  dragDisabled,
  busy,
  dragPlaceholder = false,
  onEdit,
  onAssign,
}: {
  task: Task;
  assignees: Assignee[];
  dragDisabled: boolean;
  busy: boolean;
  dragPlaceholder?: boolean;
  onEdit: () => void;
  onAssign: (assigneeId: string | null) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } =
    useSortable({
      id: task.id,
      data: { type: 'task', task },
      disabled: dragDisabled,
      animateLayoutChanges: () => false,
      transition: null,
    });
  const dragHandleProps = {
    ...attributes,
    ...listeners,
  } as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <article
      ref={setNodeRef}
      data-task-id={task.id}
      className={`task-card ${isDragging || dragPlaceholder ? 'drag-placeholder' : ''}`}
    >
      <TaskCardContents
        task={task}
        assignees={assignees}
        dragDisabled={dragDisabled}
        busy={busy}
        dragHandleRef={setActivatorNodeRef}
        dragHandleProps={dragHandleProps}
        onEdit={onEdit}
        onAssign={onAssign}
      />
    </article>
  );
}

export function TaskCardPreview({ task }: { task: Task }) {
  return (
    <article className="task-card drag-overlay-card" aria-hidden="true">
      <TaskCardContents task={task} assignees={[]} preview />
    </article>
  );
}
