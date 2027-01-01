import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { isPhoneLayout } from './usePhoneLayout';

const STORAGE_KEY = 'flowboard-phone-state';

/**
 * Which state a phone has on screen. Every state is a full-width column in one
 * sideways scroller, so a swipe is the browser's own scrolling and the tabs
 * only follow it. The state is remembered in this browser, so the archive, an
 * edit or a reload brings the person back to it.
 */
export function useStateTabs({
  boardRef,
  stateIds,
  enabled,
}: {
  boardRef: RefObject<HTMLElement | null>;
  stateIds: string[];
  /** False while the board is loading, shows search hits or is not a phone. */
  enabled: boolean;
}) {
  const [savedId, setSavedId] = useState(() =>
    localStorage.getItem(STORAGE_KEY)
  );
  const currentIndex = Math.max(0, stateIds.indexOf(savedId ?? ''));
  const currentId = stateIds[currentIndex];
  const latestIndex = useRef(currentIndex);
  latestIndex.current = currentIndex;

  // Only when the tabs appear or the columns change. Following `currentIndex`
  // here would stop a swipe halfway.
  const order = stateIds.join();
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (enabled && board)
      board.scrollLeft = latestIndex.current * board.clientWidth;
  }, [boardRef, enabled, order]);

  function remember(id: string) {
    localStorage.setItem(STORAGE_KEY, id);
    setSavedId(id);
  }

  function show(id: string) {
    const board = boardRef.current;
    remember(id);
    if (board) board.scrollLeft = stateIds.indexOf(id) * board.clientWidth;
  }

  function followScroll() {
    const board = boardRef.current;
    // A phone that is turned during a swipe still scrolls, but its columns no
    // longer fill the screen, so the position would name the wrong state.
    if (!enabled || !isPhoneLayout() || !board?.clientWidth) return;
    const id = stateIds[Math.round(board.scrollLeft / board.clientWidth)];
    if (id && id !== currentId) remember(id);
  }

  return { currentId, show, followScroll };
}
