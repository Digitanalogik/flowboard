import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task, WorkflowState } from '../types';
import { MoveMenu } from './MoveMenu';

const stamps = {
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};
const states: WorkflowState[] = ['To do', 'Doing', 'Done'].map(
  (name, position) => ({
    id: name,
    name,
    color: '#2563eb',
    position,
    isCompletionState: name === 'Done',
    ...stamps,
  })
);
const task: Task = {
  id: 'task-1',
  title: 'Sample task',
  description: '',
  stateId: states[1].id,
  state: states[1],
  assigneeId: null,
  assignee: null,
  priority: 'MEDIUM',
  dueDate: null,
  position: 1,
  version: 1,
  archivedAt: null,
  ...stamps,
};

function open(overrides: Partial<ComponentProps<typeof MoveMenu>> = {}) {
  const props = {
    task,
    states,
    order: { index: 1, count: 4 },
    busy: false,
    onMoveToState: vi.fn(),
    onMoveToIndex: vi.fn(),
    onClose: vi.fn(),
    restoreFocusFallbackRef: createRef<HTMLElement>(),
    ...overrides,
  };
  render(<MoveMenu {...props} />);
  return props;
}

describe('MoveMenu', () => {
  afterEach(cleanup);

  it('offers every state except the current one', () => {
    const { onMoveToState } = open();
    expect(screen.queryByRole('button', { name: 'Doing' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onMoveToState).toHaveBeenCalledWith(states[2]);
  });

  it.each([
    ['Top', 0],
    ['Up', 0],
    ['Down', 2],
    ['Bottom', 3],
  ])('%s asks for place %i', (name, index) => {
    const { onMoveToIndex } = open();
    fireEvent.click(screen.getByRole('button', { name }));
    expect(onMoveToIndex).toHaveBeenCalledWith(index);
  });

  it('says the place and stops at both ends', () => {
    open({ order: { index: 0, count: 2 } });
    expect(screen.getByText('Place 1 of 2 in Doing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Top' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Down' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Bottom' })).toBeEnabled();
  });

  it.each([
    ['a filter is active', null],
    ['the task is alone', { index: 0, count: 1 }],
  ])('leaves the order out when %s', (_reason, order) => {
    open({ order });
    expect(screen.queryByRole('button', { name: 'Top' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled();
  });

  it('takes no second choice while the first is being saved', () => {
    open({ busy: true });
    for (const name of ['To do', 'Done', 'Up', 'Down'])
      expect(screen.getByRole('button', { name })).toBeDisabled();
  });
});
