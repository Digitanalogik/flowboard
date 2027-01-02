import { useSyncExternalStore } from 'react';

/** Chrome and Edge send it when the page can be installed. Others do not. */
interface InstallOffer extends Event {
  prompt: () => Promise<unknown>;
}

let offer: InstallOffer | null = null;
const listeners = new Set<() => void>();

function setOffer(next: InstallOffer | null): void {
  offer = next;
  for (const listener of listeners) listener();
}

// From the first moment, because the offer can come before React has drawn.
window.addEventListener('beforeinstallprompt', event => {
  // The button replaces the browser's own banner.
  event.preventDefault();
  setOffer(event as InstallOffer);
});
window.addEventListener('appinstalled', () => setOffer(null));

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Asks to install the page, or null while the browser offers no way to. */
export function useInstallOffer(): (() => void) | null {
  const current = useSyncExternalStore(subscribe, () => offer);
  if (!current) return null;
  return () => {
    // One offer can be used once. The browser sends a new one after a no.
    setOffer(null);
    void current.prompt();
  };
}
