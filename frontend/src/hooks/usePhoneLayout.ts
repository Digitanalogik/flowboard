import { useSyncExternalStore } from 'react';

/**
 * A phone held upright. The first part keeps the layout while the on-screen
 * keyboard leaves less height than width, which some browsers then report as
 * landscape. A phone on its side is at least 568 px wide.
 *
 * `board.css`, `card.css`, `toast.css` and `demo.css` use the same condition,
 * so change them together.
 */
export const PHONE_LAYOUT =
  '(max-width: 500px), (max-width: 640px) and (orientation: portrait)';

// jsdom has no `matchMedia`, so the unit tests see the wide layout.
const media = (): MediaQueryList | undefined =>
  window.matchMedia?.(PHONE_LAYOUT);

function subscribe(onChange: () => void): () => void {
  const query = media();
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

/** The answer right now, also before React has drawn a turned phone again. */
export const isPhoneLayout = (): boolean => media()?.matches ?? false;

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, isPhoneLayout);
}
