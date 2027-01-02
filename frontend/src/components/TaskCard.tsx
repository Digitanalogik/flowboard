import { useSortable } from '@dnd-kit/sortable';
import {
  ArrowRightLeft,
  Calendar,
  GripVertical,
  UserRound,
} from 'lucide-react';
import { locale, t } from '../i18n';
import { isTaskOverdue } from '../isTaskOverdue';
import type { ButtonHTMLAttributes, Ref } from 'react';
import type { Assignee, Task } from '../types';

function linearizeChannel(value: number): number {
  const srgb = value / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hexColor: string): number | null {
  const hex = hexColor.trim().replace(/^#/, '');
  const expanded =
    hex.length === 3
      ? hex
          .split('')
          .map(ch => ch + ch)
          .join('')
      : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return null;
  const r = parseInt(expanded.slice(0, 2), 16);
  const g = parseInt(expanded.slice(2, 4), 16);
  const b = parseInt(expanded.slice(4, 6), 16);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  if (lumA === null || lumB === null) return 0;
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function avatarTextColor(
  backgroundHex: string
): '#111827' | '#000000' | '#ffffff' {
  const luminance = relativeLuminance(backgroundHex);
  if (luminance === null) return '#ffffff';
  const whiteContrast = contrastRatio(backgroundHex, '#ffffff');
  const darkContrast = contrastRatio(backgroundHex, '#111827');
  if (Math.max(whiteContrast, darkContrast) >= 4.5) {
    return darkContrast > whiteContrast ? '#111827' : '#ffffff';
  }
  return '#000000';
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map(part => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

// The narrow lane shows day and short month, and the year only when it is not
// the current one. The full date stays in the accessible text.
function dueDateLabels(dueDate: string, today: Date) {
  const date = new Date(`${dueDate}T00:00:00`);
  const sameYear = date.getFullYear() === today.getFullYear();
  return {
    short: date.toLocaleDateString(locale(), {
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' }),
    }),
    full: date.toLocaleDateString(locale()),
  };
}

function TaskCardContents({
  task,
  assignees,
  dragDisabled,
  busy,
  assignPending,
  dragHandleRef,
  dragHandleProps,
  preview,
  onEdit,
  onAssign,
  onMove,
}: {
  task: Task;
  assignees: Assignee[];
  dragDisabled?: boolean;
  busy?: boolean;
  assignPending?: boolean;
  dragHandleRef?: Ref<HTMLButtonElement>;
  dragHandleProps?: ButtonHTMLAttributes<HTMLButtonElement>;
  preview?: boolean;
  onEdit?: () => void;
  onAssign?: (assigneeId: string | null) => void;
  onMove?: () => void;
}) {
  const now = new Date();
  const overdue = isTaskOverdue(
    task.dueDate,
    task.state.isCompletionState,
    now
  );
  const due = task.dueDate ? dueDateLabels(task.dueDate, now) : null;
  return (
    <>
      <div className="card-topline">
        {preview ? (
          <span className="drag-handle preview-drag-handle">
            <GripVertical size={17} />
          </span>
        ) : (
          !onMove && (
            <button
              ref={dragHandleRef}
              className="drag-handle"
              aria-label={t('Drag {title}', { title: task.title })}
              {...dragHandleProps}
              aria-disabled={dragDisabled}
            >
              <GripVertical size={17} />
            </button>
          )
        )}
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
        <span className={`priority priority-${task.priority.toLowerCase()}`}>
          {t(task.priority)}
        </span>
      </div>
      {task.description && (
        <p className="description-preview">{task.description}</p>
      )}
      <div className="card-meta">
        <div
          className="quick-assignee"
          title={preview ? undefined : t('Change assignee')}
        >
          {task.assignee ? (
            <span
              className="avatar"
              style={{
                backgroundColor: task.assignee.avatarColor,
                color: avatarTextColor(task.assignee.avatarColor),
              }}
            >
              {initials(task.assignee.name)}
            </span>
          ) : (
            <UserRound size={17} />
          )}
          {preview ? (
            <span className="preview-assignee">
              {task.assignee?.name ?? t('Unassigned')}
            </span>
          ) : (
            <select
              disabled={busy || assignPending}
              aria-label={t('Assignee for {title}', { title: task.title })}
              value={task.assigneeId ?? ''}
              onChange={event => onAssign?.(event.target.value || null)}
            >
              <option value="">{t('Unassigned')}</option>
              {assignees.map(person => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {due && (
          <span className={`due-date ${overdue ? 'overdue' : ''}`}>
            <Calendar size={14} aria-hidden="true" />
            <span aria-hidden="true">{due.short}</span>
            <span className="visually-hidden">{due.full}</span>
          </span>
        )}
        {onMove && (
          <button
            type="button"
            className="button move-button"
            aria-label={t('Move {title}', { title: task.title })}
            disabled={busy}
            onClick={onMove}
          >
            <ArrowRightLeft size={17} aria-hidden="true" />
            <span>{t('Move')}</span>
          </button>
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
  assignPending = false,
  dragPlaceholder = false,
  onEdit,
  onAssign,
  onMove,
}: {
  task: Task;
  assignees: Assignee[];
  dragDisabled: boolean;
  busy: boolean;
  assignPending?: boolean;
  dragPlaceholder?: boolean;
  onEdit: () => void;
  onAssign: (assigneeId: string | null) => void;
  /** Given on a phone held upright: a Move button takes the handle's place. */
  onMove?: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } =
    useSortable({
      id: task.id,
      data: { type: 'task', task },
      attributes: { roleDescription: t('sortable') },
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
      className={`task-card ${onMove ? 'without-handle' : ''} ${isDragging || dragPlaceholder ? 'drag-placeholder' : ''}`}
    >
      <TaskCardContents
        task={task}
        assignees={assignees}
        dragDisabled={dragDisabled}
        busy={busy}
        assignPending={assignPending}
        dragHandleRef={setActivatorNodeRef}
        dragHandleProps={dragHandleProps}
        onEdit={onEdit}
        onAssign={onAssign}
        onMove={onMove}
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
