import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  focusInitialElement,
  isTopmostDialog,
  registerDialog,
  trapTabKey,
  unregisterDialog,
  useDialogFocusOrigin,
} from './Modal';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  danger?: boolean;
  /**
   * Focus target used when the element that opened the dialog is gone by the
   * time it closes (for example a row whose dialog was swapped for another).
   */
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Accessible replacement for the browser's blocking native confirm prompt.
 *
 * Rendered in a portal above `.modal-backdrop`, so it can be opened from inside
 * an already open `Modal`. Cancel is the safe default: it receives initial
 * focus, Escape cancels, and a backdrop click cancels. Confirming requires an
 * explicit activation of the confirm button, which fires `onConfirm` once.
 */
export function ConfirmDialog({ open, ...surfaceProps }: ConfirmDialogProps) {
  if (!open) return null;
  return <ConfirmDialogSurface {...surfaceProps} />;
}

function ConfirmDialogSurface({
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  danger = false,
  returnFocusRef,
}: Omit<ConfirmDialogProps, 'open'>) {
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const tokenRef = useRef<symbol>(Symbol('confirm-dialog'));
  const onCancelRef = useRef(onCancel);
  const submittedRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  useDialogFocusOrigin(returnFocusRef);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const token = tokenRef.current;
    registerDialog(token);
    return () => unregisterDialog(token);
  }, []);

  // A destructive confirmation starts on the safe choice: the cancel button.
  useEffect(() => {
    focusInitialElement(dialogRef.current, cancelRef.current);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostDialog(tokenRef.current)) return;
      if (event.key === 'Escape') onCancelRef.current();
      else trapTabKey(event, dialogRef.current);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const cancel = useCallback(() => {
    onCancelRef.current();
  }, []);

  const confirm = useCallback(() => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    onConfirm();
  }, [onConfirm]);

  const handleConfirmKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== 'Enter') return;
      // Enter on the confirm button is an explicit confirmation: handle it here
      // and suppress the native click so `onConfirm` runs exactly once.
      event.preventDefault();
      event.stopPropagation();
      confirm();
    },
    [confirm]
  );

  return createPortal(
    <div
      className="confirm-backdrop"
      role="presentation"
      onMouseDown={event => {
        if (event.target !== event.currentTarget) return;
        // Keep the browser from moving focus to <body> before the dialog
        // unmounts, so focus restoration lands on the trigger.
        event.preventDefault();
        cancel();
      }}
    >
      <div
        ref={dialogRef}
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        tabIndex={-1}
      >
        <h2 id={titleId} className="confirm-title">
          {title}
        </h2>
        <p id={messageId} className="confirm-message">
          {message}
        </p>
        <div className="confirm-actions">
          <button
            ref={cancelRef}
            type="button"
            className="button ghost"
            onClick={cancel}
            disabled={submitting}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? 'button danger' : 'button primary'}
            onClick={confirm}
            onKeyDown={handleConfirmKeyDown}
            disabled={submitting}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
