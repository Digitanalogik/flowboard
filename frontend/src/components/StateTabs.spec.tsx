import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowState } from '../types';
import { StateTabs } from './StateTabs';

const columns = ['To do', 'Done'].map((name, position) => ({
  state: {
    id: name,
    name,
    color: '#2563eb',
    position,
    isCompletionState: name === 'Done',
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
  } satisfies WorkflowState,
  count: position + 1,
}));

describe('StateTabs', () => {
  afterEach(cleanup);

  it('names every state with its count and marks the one on screen', () => {
    render(<StateTabs columns={columns} currentId="Done" onSelect={vi.fn()} />);
    expect(
      screen.getByRole('button', { name: 'To do, 1 task' })
    ).not.toHaveAttribute('aria-current');
    expect(
      screen.getByRole('button', { name: 'Done, 2 tasks' })
    ).toHaveAttribute('aria-current', 'true');
  });

  it('asks for the tapped state', () => {
    const onSelect = vi.fn();
    render(
      <StateTabs columns={columns} currentId="To do" onSelect={onSelect} />
    );
    fireEvent.click(screen.getByRole('button', { name: /^Done/ }));
    expect(onSelect).toHaveBeenCalledWith('Done');
  });
});
