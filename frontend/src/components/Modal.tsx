import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { X } from 'lucide-react';
import { t } from '../i18n';

/**
 * Shared dialog keyboard model for `Modal` and `ConfirmDialog`.
 *
 * Every open dialog registers a token on a document-wide stack so that Escape
 * and Tab are handled by the topmost dialog only: a `ConfirmDialog` opened from
 * a `Modal` never dismisses or traps for its parent. `summary` is listed
 * because browsers make it keyboard focusable even though it is not a button
 * or an input.
 */
const FOCUSABLE_SELECTOR =
  'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

const dialogStack: symbol[] = [];

export function registerDialog(token: symbol): void {
  dialogStack.push(token);
}

export function unregisterDialog(token: symbol): void {
  const index = dialogStack.indexOf(token);
  if (index !== -1) dialogStack.splice(index, 1);
}

export function isTopmostDialog(token: symbol): boolean {
  return dialogStack[dialogStack.length - 1] === token;
}

/** Focusable descendants that are currently rendered (`offsetParent` check). */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter(
    element =>
      element.offsetParent !== null &&
      !element.hasAttribute('disabled') &&
      element.getAttribute('aria-hidden') !== 'true'
  );
}

/**
 * Traps Tab / Shift+Tab inside `container`.
 *
 * Runs from a window-level `keydown` listener instead of the dialog element,
 * because focus can leave a dialog without a keypress: disabling a focused
 * button (a pending save) or removing a focused row drops focus to `<body>`.
 * Listening at the window means the next Tab pulls focus back into the dialog
 * instead of walking through the page behind it. Tabs that stay inside the
 * dialog and are not at an edge are left to the browser.
 */
export function trapTabKey(
  event: KeyboardEvent,
  container: HTMLElement | null
): void {
  if (event.key !== 'Tab' || !container) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const focusable = getFocusableElements(container);
  if (!focusable.length) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  const outside = !container.contains(active);
  const atEdge = event.shiftKey
    ? active === first || active === container
    : active === last;
  if (!outside && !atEdge) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}

/**
 * Moves focus into `container`: the preferred target when there is one, the
 * element a child already focused, or the first focusable element. Falls back
 * to the dialog itself (which is focusable via `tabIndex={-1}`), never `<body>`.
 */
export function focusInitialElement(
  container: HTMLElement | null,
  preferred: HTMLElement | null
): void {
  if (!container) return;
  if (preferred && container.contains(preferred)) {
    preferred.focus();
    return;
  }
  const active = document.activeElement;
  if (active instanceof HTMLElement && container.contains(active)) return;
  const [first] = getFocusableElements(container);
  (first ?? container).focus();
}

/** Remembers the element that opened a dialog and returns focus on unmount. */
function captureFocusOrigin(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  if (active === document.body || active === document.documentElement) {
    return null;
  }
  return active;
}

/**
 * Restores focus to the origin, or to `fallback` when the origin was removed
 * from the document (an archived card, a task re-rendered in another column).
 */
function restoreFocus(
  target: HTMLElement | null,
  fallback: HTMLElement | null
): void {
  if (target?.isConnected) {
    target.focus();
    return;
  }
  if (target && fallback?.isConnected) fallback.focus();
}

/**
 * Captures the element that opened a dialog and returns focus to it when the
 * dialog unmounts. The capture happens during the first render on purpose:
 * child effects (for example `TaskForm` focusing its title field) run before
 * the dialog's own effects and would otherwise hide the real focus origin.
 *
 * `fallbackRef` must be a stable ref (the one a component already keeps for a
 * region such as the board) so the restoring effect never re-runs mid-dialog.
 */
export function useDialogFocusOrigin(
  fallbackRef?: RefObject<HTMLElement | null>
): void {
  const originRef = useRef<HTMLElement | null>(null);
  const capturedRef = useRef(false);
  if (!capturedRef.current) {
    capturedRef.current = true;
    originRef.current = captureFocusOrigin();
  }
  useEffect(() => {
    const fallback = fallbackRef;
    return () => restoreFocus(originRef.current, fallback?.current ?? null);
  }, [fallbackRef]);
}

export function Modal({
  title,
  describedBy,
  onClose,
  children,
  wide = false,
  initialFocusRef,
  restoreFocusFallbackRef,
}: {
  title: string;
  describedBy?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  restoreFocusFallbackRef?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const tokenRef = useRef<symbol>(Symbol('modal'));
  const onCloseRef = useRef(onClose);
  useDialogFocusOrigin(restoreFocusFallbackRef);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Register once per mounted dialog so Escape always targets the topmost one.
  useEffect(() => {
    const token = tokenRef.current;
    registerDialog(token);
    return () => unregisterDialog(token);
  }, []);

  useEffect(() => {
    focusInitialElement(dialogRef.current, initialFocusRef?.current ?? null);
  }, [initialFocusRef]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostDialog(tokenRef.current)) return;
      if (event.key === 'Escape') onCloseRef.current();
      else trapTabKey(event, dialogRef.current);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={event => {
        if (event.target !== event.currentTarget) return;
        // Keep the browser from moving focus to <body> before the dialog
        // unmounts, so focus restoration lands on the trigger.
        event.preventDefault();
        onClose();
      }}
    >
      <section
        ref={dialogRef}
        className={`modal ${wide ? 'modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
      >
        <header className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label={t('Close dialog')}
          >
            <X size={20} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  );
}
