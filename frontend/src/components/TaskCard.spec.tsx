import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task, WorkflowState } from '../types';
import { avatarTextColor, contrastRatio, TaskCard } from './TaskCard';

vi.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    isDragging: false,
    listeners: {},
    setNodeRef: vi.fn(),
    setActivatorNodeRef: vi.fn(),
    transform: null,
    transition: undefined,
  }),
}));

const todo: WorkflowState = {
  id: 'todo',
  name: 'To do',
  position: 0,
  color: '#2563eb',
  isCompletionState: false,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

function makeTask(avatarColor: string): Task {
  return {
    id: 'task-1',
    title: 'Sample task',
    description: '',
    stateId: todo.id,
    state: todo,
    assigneeId: 'person-1',
    assignee: {
      id: 'person-1',
      name: 'Ada Lovelace',
      avatarColor,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
    priority: 'MEDIUM',
    dueDate: null,
    position: 0,
    version: 1,
    archivedAt: null,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
  };
}

describe('avatarTextColor', () => {
  afterEach(cleanup);

  it('chooses white text for dark avatar backgrounds', () => {
    expect(avatarTextColor('#1d4ed8')).toBe('#ffffff'); // dark blue
    expect(avatarTextColor('#166534')).toBe('#ffffff'); // dark green
    expect(avatarTextColor('#111827')).toBe('#ffffff');
    expect(avatarTextColor('#000')).toBe('#ffffff');
  });

  it('chooses dark text for light avatar backgrounds', () => {
    expect(avatarTextColor('#facc15')).toBe('#111827'); // bright yellow
    expect(avatarTextColor('#67e8f9')).toBe('#111827'); // light cyan
    expect(avatarTextColor('#fbcfe8')).toBe('#111827'); // pale pink
    expect(avatarTextColor('#fff')).toBe('#111827');
  });

  it('falls back to black for intermediate backgrounds where white and #111827 both fail WCAG AA', () => {
    expect(contrastRatio('#777777', '#ffffff')).toBeLessThan(4.5);
    expect(contrastRatio('#777777', '#111827')).toBeLessThan(4.5);
    expect(avatarTextColor('#777777')).toBe('#000000');
    expect(
      contrastRatio('#777777', avatarTextColor('#777777'))
    ).toBeGreaterThanOrEqual(4.5);

    const boundaryColors = [
      '#757575',
      '#767676',
      '#777777',
      '#787878',
      '#7a7a7a',
      '#808080',
      '#d97706',
      '#16a34a',
      '#2563eb',
      '#facc15',
      '#67e8f9',
      '#fbcfe8',
    ];
    for (const bg of boundaryColors) {
      const fg = avatarTextColor(bg);
      expect(contrastRatio(bg, fg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('falls back to white on invalid color input', () => {
    expect(avatarTextColor('not-a-color')).toBe('#ffffff');
  });

  it('applies computed foreground color to the rendered avatar', () => {
    const { container } = render(
      <TaskCard
        task={makeTask('#facc15')}
        assignees={[]}
        dragDisabled={false}
        busy={false}
        onEdit={vi.fn()}
        onAssign={vi.fn()}
      />
    );
    const avatar = container.querySelector<HTMLElement>('.avatar');
    expect(avatar).not.toBeNull();
    expect(avatar?.style.backgroundColor).toBe('rgb(250, 204, 21)');
    expect(avatar?.style.color).toBe('rgb(17, 24, 39)');
  });
});

describe('card due dates', () => {
  afterEach(cleanup);

  const currentYear = new Date().getFullYear();

  function renderDueDate(dueDate: string) {
    return render(
      <TaskCard
        task={{ ...makeTask('#1d4ed8'), dueDate }}
        assignees={[]}
        dragDisabled={false}
        busy={false}
        onEdit={vi.fn()}
        onAssign={vi.fn()}
      />
    );
  }

  function localized(dueDate: string, options: Intl.DateTimeFormatOptions) {
    return new Date(`${dueDate}T00:00:00`).toLocaleDateString(
      undefined,
      options
    );
  }

  function renderedTexts(container: HTMLElement) {
    return {
      visible: container.querySelector('.due-date > span[aria-hidden="true"]')
        ?.textContent,
      full: container.querySelector('.due-date .visually-hidden')?.textContent,
    };
  }

  it('shows day and short month without the year for a date in the current year', () => {
    const dueDate = `${currentYear}-06-15`;
    const texts = renderedTexts(renderDueDate(dueDate).container);
    expect(texts.visible).toBe(
      localized(dueDate, { day: 'numeric', month: 'short' })
    );
    expect(texts.visible).not.toContain(String(currentYear));
    expect(texts.full).toBe(
      new Date(`${dueDate}T00:00:00`).toLocaleDateString()
    );
  });

  it('adds the year in another year and keeps the full date for assistive technology', () => {
    const dueDate = `${currentYear + 1}-01-09`;
    const texts = renderedTexts(renderDueDate(dueDate).container);
    expect(texts.visible).toBe(
      localized(dueDate, { day: 'numeric', month: 'short', year: 'numeric' })
    );
    expect(texts.visible).toContain(String(currentYear + 1));
    expect(texts.full).toBe(
      new Date(`${dueDate}T00:00:00`).toLocaleDateString()
    );
  });
});

describe('moving a card', () => {
  afterEach(cleanup);

  const show = (onMove?: () => void) =>
    render(
      <TaskCard
        task={makeTask('#1d4ed8')}
        assignees={[]}
        dragDisabled={false}
        busy={false}
        onEdit={vi.fn()}
        onAssign={vi.fn()}
        onMove={onMove}
      />
    );

  it('has a drag handle and no Move button by default', () => {
    show();
    expect(
      screen.getByRole('button', { name: 'Drag Sample task' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Move/ })).toBeNull();
  });

  it('has a Move button instead of the handle on a phone held upright', () => {
    const onMove = vi.fn();
    show(onMove);
    expect(screen.queryByRole('button', { name: /^Drag/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Move Sample task' }));
    expect(onMove).toHaveBeenCalledOnce();
  });
});
