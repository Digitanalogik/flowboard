import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { X } from 'lucide-react';

/**
 * Shared dialog keyboard model for `Modal` and `ConfirmDialog`.
 *
 * Every open dialog registers a token on a document-wide stack so that:
 * - Escape dismisses only the topmost dialog (a `ConfirmDialog` opened from a
 *   `Modal` never closes its parent by accident), and
 * - Tab / Shift+Tab are trapped by the topmost dialog only.
 */
const FOCUSABLE_SELECTOR =
  'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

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
 * Wraps Tab / Shift+Tab between the first and last focusable element of
 * `container`. Focus that somehow landed outside the dialog is pulled back in
 * on the next Tab press instead of escaping to the page behind it.
 */
export function trapTabKey(
  event: ReactKeyboardEvent<HTMLElement>,
  container: HTMLElement | null
): void {
  if (event.key !== 'Tab' || !container) return;
  const focusable = getFocusableElements(container);
  if (!focusable.length) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const index = focusable.findIndex(
    element => element === document.activeElement
  );
  if (event.shiftKey) {
    if (index <= 0) {
      event.preventDefault();
      last.focus();
    }
    return;
  }
  if (index === -1 || index === focusable.length - 1) {
    event.preventDefault();
    first.focus();
  }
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

/** Restores focus only when the original element is still in the document. */
function restoreFocus(target: HTMLElement | null): void {
  if (!target || !target.isConnected) return;
  target.focus();
}

/**
 * Captures the element that opened a dialog and returns focus to it when the
 * dialog unmounts. The capture happens during the first render on purpose:
 * child effects (for example `TaskForm` focusing its title field) run before
 * the dialog's own effects and would otherwise hide the real focus origin.
 */
export function useDialogFocusOrigin(): void {
  const originRef = useRef<HTMLElement | null>(null);
  const capturedRef = useRef(false);
  if (!capturedRef.current) {
    capturedRef.current = true;
    originRef.current = captureFocusOrigin();
  }
  useEffect(() => {
    const origin = originRef;
    return () => restoreFocus(origin.current);
  }, []);
}

export function Modal({
  title,
  describedBy,
  onClose,
  children,
  wide = false,
  initialFocusRef,
}: {
  title: string;
  describedBy?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const tokenRef = useRef<symbol>(Symbol('modal'));
  const onCloseRef = useRef(onClose);
  useDialogFocusOrigin();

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
      if (event.key !== 'Escape') return;
      if (!isTopmostDialog(tokenRef.current)) return;
      onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleDialogKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (!isTopmostDialog(tokenRef.current)) return;
      trapTabKey(event, dialogRef.current);
    },
    []
  );

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={event => event.target === event.currentTarget && onClose()}
    >
      <section
        ref={dialogRef}
        className={`modal ${wide ? 'modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
      >
        <header className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={20} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  );
}
