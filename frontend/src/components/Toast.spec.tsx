import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToasts } from './Toast';

function ToastTrigger() {
  const { push } = useToasts();
  return (
    <>
      <button onClick={() => push('error', 'Save failed')}>Push error</button>
      <button onClick={() => push('success', 'Saved')}>Push success</button>
      <button onClick={() => push('info', 'Notice')}>Push info</button>
    </>
  );
}

describe('ToastProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('announces error toasts with role="alert" and success toasts with role="status"', () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Push error'));
    fireEvent.click(screen.getByText('Push success'));

    expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });

  it('pauses auto-dismiss while hovered and resumes on mouse leave', () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Push error'));
    const alert = screen.getByRole('alert');

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.mouseEnter(alert);
    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.mouseLeave(alert);
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('pauses auto-dismiss while keyboard focus is inside and resumes on blur', () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>
    );

    fireEvent.click(screen.getByText('Push error'));
    const button = screen.getByRole('button', { name: 'Save failed' });

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    fireEvent.focus(button);
    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.blur(button);
    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('disposes evicted running and paused toast timers cleanly', () => {
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>
    );

    // Push an error toast and pause it via hover so it has no active timeout.
    fireEvent.click(screen.getByText('Push error'));
    const pausedAlert = screen.getByRole('alert');
    fireEvent.mouseEnter(pausedAlert);
    expect(vi.getTimerCount()).toBe(0);

    // Push 5 more toasts, evicting the paused error toast (max 5 visible).
    for (let i = 0; i < 5; i++) {
      fireEvent.click(screen.getByText('Push info'));
    }
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(5);
    expect(vi.getTimerCount()).toBe(5);

    // Push one more to evict a running toast; active timer count stays capped at 5.
    fireEvent.click(screen.getByText('Push success'));
    expect(screen.getAllByRole('status')).toHaveLength(5);
    expect(vi.getTimerCount()).toBe(5);

    // Advance past all remaining durations; no leaked timers remain.
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.queryAllByRole('status')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
