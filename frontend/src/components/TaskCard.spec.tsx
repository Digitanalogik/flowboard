import { cleanup, render } from '@testing-library/react';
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
