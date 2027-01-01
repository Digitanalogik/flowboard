import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useStateTabs } from './useStateTabs';

let upright: boolean;

beforeEach(() => {
  upright = true;
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return upright;
    },
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

/** Three states on a board that is 400 px wide, as the browser lays it out. */
function tabs() {
  const board = document.createElement('div');
  Object.defineProperty(board, 'clientWidth', { value: 400 });
  const { result } = renderHook(() =>
    useStateTabs({
      boardRef: { current: board },
      stateIds: ['todo', 'doing', 'done'],
      enabled: true,
    })
  );
  return { board, result };
}

it('follows a swipe and remembers the state for the next visit', () => {
  const { board, result } = tabs();
  expect(result.current.currentId).toBe('todo');
  board.scrollLeft = 390;
  act(() => result.current.followScroll());
  expect(result.current.currentId).toBe('doing');

  const next = tabs();
  expect(next.result.current.currentId).toBe('doing');
  expect(next.board.scrollLeft).toBe(400);
});

it('opens the first state when the remembered one is gone', () => {
  localStorage.setItem('flowboard-phone-state', 'removed');
  const { board, result } = tabs();
  expect(result.current.currentId).toBe('todo');
  expect(board.scrollLeft).toBe(0);
});

it('ignores the scrolling of a phone that was turned during a swipe', () => {
  const { board, result } = tabs();
  act(() => result.current.show('done'));
  // The phone is on its side, but React has not drawn that yet.
  upright = false;
  board.scrollLeft = 60;
  act(() => result.current.followScroll());
  expect(result.current.currentId).toBe('done');
});
