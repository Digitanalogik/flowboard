import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Modal } from './Modal';

// jsdom has no layout engine, so `offsetParent` is always `null`. The focus
// trap keeps only laid-out candidates, so pretend every attached element is
// rendered for these tests.
const originalOffsetParent = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'offsetParent'
);

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get() {
      return this.parentElement;
    },
  });
});

afterAll(() => {
  if (originalOffsetParent) {
    Object.defineProperty(
      HTMLElement.prototype,
      'offsetParent',
      originalOffsetParent
    );
  }
});

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open editor
      </button>
      {open && (
        <Modal title="Edit task" onClose={() => setOpen(false)}>
          <button type="button">Middle action</button>
          <button type="button">Last action</button>
        </Modal>
      )}
    </>
  );
}

function AutofocusField() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <input ref={ref} aria-label="Task title" />;
}

function RemovedTriggerHarness({
  withFallback = false,
}: {
  withFallback?: boolean;
}) {
  const fallbackRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [showTrigger, setShowTrigger] = useState(true);
  return (
    <>
      {showTrigger && (
        <button
          type="button"
          onClick={() => {
            setShowTrigger(false);
            setOpen(true);
          }}
        >
          Open and remove
        </button>
      )}
      {open && (
        <Modal
          title="Orphaned trigger"
          onClose={() => setOpen(false)}
          restoreFocusFallbackRef={withFallback ? fallbackRef : undefined}
        >
          <p>Body</p>
        </Modal>
      )}
      <main ref={fallbackRef} tabIndex={-1} aria-label="Board region" />
    </>
  );
}

describe('Modal keyboard and screen-reader accessibility (BL-16)', () => {
  afterEach(cleanup);

  it('moves initial focus into the dialog and restores it to the trigger on close', () => {
    render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: 'Open editor' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Edit task' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(document.activeElement).not.toBe(document.body);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(
      within(dialog).getByRole('button', { name: 'Close dialog' })
    ).toHaveFocus();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('wraps Tab from the last focusable element to the first and Shift+Tab back', () => {
    render(
      <Modal title="Focus trap" onClose={vi.fn()}>
        <button type="button">Middle action</button>
        <button type="button">Last action</button>
      </Modal>
    );
    const dialog = screen.getByRole('dialog', { name: 'Focus trap' });
    const close = within(dialog).getByRole('button', { name: 'Close dialog' });
    const middle = within(dialog).getByRole('button', {
      name: 'Middle action',
    });
    const last = within(dialog).getByRole('button', { name: 'Last action' });

    // The close button is first, the body actions follow it.
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(close).toHaveFocus();

    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();

    // Tabbing between inner elements stays native; the trap only wraps the ends.
    close.focus();
    expect(fireEvent.keyDown(close, { key: 'Tab' })).toBe(true);
    middle.focus();
    expect(fireEvent.keyDown(middle, { key: 'Tab' })).toBe(true);
    expect(fireEvent.keyDown(middle, { key: 'Tab', shiftKey: true })).toBe(
      true
    );
  });
});

describe('Modal labelling, child focus, and close affordances (BL-16)', () => {
  afterEach(cleanup);

  it('gives concurrently rendered modals distinct aria-labelledby targets', () => {
    render(
      <>
        <Modal title="First dialog" onClose={vi.fn()}>
          <p>First body</p>
        </Modal>
        <Modal title="Second dialog" onClose={vi.fn()}>
          <p>Second body</p>
        </Modal>
      </>
    );

    const headingIds = screen
      .getAllByRole('heading', { level: 2 })
      .map(heading => heading.id);
    expect(headingIds.every(id => id.length > 0)).toBe(true);
    expect(new Set(headingIds).size).toBe(2);

    const labelledBy = screen
      .getAllByRole('dialog')
      .map(dialog => dialog.getAttribute('aria-labelledby'));
    expect(labelledBy).toEqual(headingIds);
    for (const id of labelledBy) {
      expect(document.getElementById(id ?? '')).not.toBeNull();
    }
  });

  it('wires aria-describedby when a description id is provided', () => {
    render(
      <>
        <p id="modal-description">Restores the previous view on close.</p>
        <Modal
          title="Described dialog"
          describedBy="modal-description"
          onClose={vi.fn()}
        >
          <p>Body</p>
        </Modal>
      </>
    );

    const dialog = screen.getByRole('dialog', { name: 'Described dialog' });
    expect(dialog).toHaveAttribute('aria-describedby', 'modal-description');
    expect(dialog).toHaveAccessibleDescription(
      'Restores the previous view on close.'
    );
  });

  it('keeps focus that a child field already claimed on mount', () => {
    render(
      <Modal title="Editor" onClose={vi.fn()}>
        <AutofocusField />
      </Modal>
    );

    expect(screen.getByLabelText('Task title')).toHaveFocus();
  });

  it('closes on a backdrop click but not on a click inside the dialog', () => {
    const onClose = vi.fn();
    render(
      <Modal title="Backdrop dialog" onClose={onClose}>
        <p>Body</p>
      </Modal>
    );

    const dialog = screen.getByRole('dialog', { name: 'Backdrop dialog' });
    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();

    const backdrop = dialog.parentElement;
    if (!backdrop) throw new Error('Expected the modal to render a backdrop');
    // The default mousedown action would move focus to <body> before the modal
    // unmounts, which would defeat focus restoration to the trigger.
    expect(fireEvent.mouseDown(backdrop)).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('skips focus restoration silently when the trigger was removed', () => {
    render(<RemovedTriggerHarness />);
    const trigger = screen.getByRole('button', { name: 'Open and remove' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
  });

  it('falls back to the region ref when the trigger was removed', () => {
    render(<RemovedTriggerHarness withFallback />);
    const trigger = screen.getByRole('button', { name: 'Open and remove' });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.getByRole('main', { name: 'Board region' })).toHaveFocus();
  });

  it('keeps a details summary in the tab order instead of looping on it', () => {
    render(
      <Modal title="Conflict" onClose={vi.fn()}>
        <details>
          <summary>View full server description</summary>
          <p>Server text</p>
        </details>
        <button type="button">Keep my edits</button>
      </Modal>
    );
    const dialog = screen.getByRole('dialog', { name: 'Conflict' });
    const close = within(dialog).getByRole('button', { name: 'Close dialog' });
    const summary = within(dialog).getByText('View full server description');
    const keep = within(dialog).getByRole('button', { name: 'Keep my edits' });

    // Tab off the first control is left to the browser so it reaches the
    // summary, which is not a button or an input.
    close.focus();
    expect(fireEvent.keyDown(close, { key: 'Tab' })).toBe(true);
    summary.focus();
    expect(fireEvent.keyDown(summary, { key: 'Tab' })).toBe(true);

    keep.focus();
    fireEvent.keyDown(keep, { key: 'Tab' });
    expect(close).toHaveFocus();
  });

  it('pulls focus back into the dialog after it drops to the page body', () => {
    render(
      <Modal title="Recovery" onClose={vi.fn()}>
        <button type="button">First action</button>
        <button type="button">Last action</button>
      </Modal>
    );
    const dialog = screen.getByRole('dialog', { name: 'Recovery' });
    const close = within(dialog).getByRole('button', { name: 'Close dialog' });
    const last = within(dialog).getByRole('button', { name: 'Last action' });

    // A button disabled while focused (pending save) or a removed row leaves
    // focus on <body> without any keypress inside the dialog.
    close.blur();
    expect(document.activeElement).toBe(document.body);

    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(close).toHaveFocus();

    close.blur();
    fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });

  it('ignores browser-level Tab shortcuts such as Ctrl+Tab', () => {
    render(
      <Modal title="Shortcuts" onClose={vi.fn()}>
        <button type="button">Last action</button>
      </Modal>
    );
    const dialog = screen.getByRole('dialog', { name: 'Shortcuts' });
    const close = within(dialog).getByRole('button', { name: 'Close dialog' });
    const last = within(dialog).getByRole('button', { name: 'Last action' });

    last.focus();
    expect(fireEvent.keyDown(last, { key: 'Tab', ctrlKey: true })).toBe(true);
    expect(last).toHaveFocus();
    expect(close).not.toHaveFocus();
  });
});
