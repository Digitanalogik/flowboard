import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { useRef, useState } from 'react';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';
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

function ConfirmHarness({ onConfirm }: { onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Delete task
      </button>
      <ConfirmDialog
        open={open}
        title="Delete task"
        message="Permanently delete this task? This cannot be undone."
        confirmLabel="Delete permanently"
        cancelLabel="Cancel"
        danger
        onConfirm={onConfirm}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}

function NestedHarness() {
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setModalOpen(true)}>
        Edit Task A
      </button>
      {modalOpen && (
        <Modal title="Edit task" onClose={() => setModalOpen(false)}>
          <button type="button" onClick={() => setConfirmOpen(true)}>
            Archive
          </button>
          <ConfirmDialog
            open={confirmOpen}
            title="Archive task"
            message="Archive this task? You can restore it later."
            confirmLabel="Archive task"
            cancelLabel="Cancel"
            onConfirm={() => setConfirmOpen(false)}
            onCancel={() => setConfirmOpen(false)}
          />
        </Modal>
      )}
    </>
  );
}

describe('ConfirmDialog accessibility and confirmation semantics (BL-16)', () => {
  afterEach(cleanup);

  it('focuses cancel on open, cancels on Escape, and restores focus to the trigger', () => {
    const onConfirm = vi.fn();
    render(<ConfirmHarness onConfirm={onConfirm} />);
    const trigger = screen.getByRole('button', { name: 'Delete task' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('alertdialog', { name: 'Delete task' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription(
      'Permanently delete this task? This cannot be undone.'
    );
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' })
    ).toHaveFocus();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('fires onConfirm exactly once for one Enter press on the confirm button', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Archive task"
        message="Archive this task? You can restore it later."
        confirmLabel="Archive task"
        cancelLabel="Cancel"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const dialog = screen.getByRole('alertdialog', { name: 'Archive task' });
    const confirmButton = within(dialog).getByRole('button', {
      name: 'Archive task',
    });
    confirmButton.focus();
    fireEvent.keyDown(confirmButton, { key: 'Enter' });
    // A held or repeated Enter must not confirm twice.
    fireEvent.keyDown(confirmButton, { key: 'Enter' });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(confirmButton).toBeDisabled();
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' })
    ).toBeDisabled();
  });

  it('confirms once on an explicit click of the confirm button', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete archived task"
        message="Permanently delete this task? This cannot be undone."
        confirmLabel="Delete forever"
        cancelLabel="Cancel"
        danger
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />
    );

    const dialog = screen.getByRole('alertdialog', {
      name: 'Delete archived task',
    });
    const confirmButton = within(dialog).getByRole('button', {
      name: 'Delete forever',
    });
    expect(confirmButton).toHaveClass('button danger');
    fireEvent.click(confirmButton);
    fireEvent.click(confirmButton);

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels on a backdrop click without confirming', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete task"
        message="Permanently delete this task? This cannot be undone."
        confirmLabel="Delete permanently"
        cancelLabel="Cancel"
        danger
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const dialog = screen.getByRole('alertdialog', { name: 'Delete task' });
    const backdrop = dialog.parentElement;
    if (!backdrop) {
      throw new Error('Expected the confirm dialog to render a backdrop');
    }
    fireEvent.mouseDown(dialog);
    expect(onCancel).not.toHaveBeenCalled();
    // The default mousedown action would move focus to <body> before the dialog
    // unmounts, which would defeat focus restoration to the trigger.
    expect(fireEvent.mouseDown(backdrop)).toBe(false);

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('pulls focus back into the confirm dialog after it drops to the body', () => {
    render(
      <ConfirmDialog
        open
        title="Archive task"
        message="Archive this task? You can restore it later."
        confirmLabel="Archive task"
        cancelLabel="Cancel"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const dialog = screen.getByRole('alertdialog', { name: 'Archive task' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    const confirm = within(dialog).getByRole('button', {
      name: 'Archive task',
    });

    cancel.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(cancel).toHaveFocus();

    cancel.blur();
    fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true });
    expect(confirm).toHaveFocus();
  });

  it('traps Tab and Shift+Tab between cancel and confirm', () => {
    render(
      <ConfirmDialog
        open
        title="Archive task"
        message="Archive this task? You can restore it later."
        confirmLabel="Archive task"
        cancelLabel="Cancel"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const dialog = screen.getByRole('alertdialog', { name: 'Archive task' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    const confirm = within(dialog).getByRole('button', {
      name: 'Archive task',
    });

    cancel.focus();
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(confirm).toHaveFocus();

    fireEvent.keyDown(confirm, { key: 'Tab' });
    expect(cancel).toHaveFocus();
  });
});

describe('ConfirmDialog nested inside an open Modal (BL-16)', () => {
  afterEach(cleanup);

  it('closes only the confirm dialog on Escape and returns focus to the parent-modal trigger', () => {
    render(<NestedHarness />);
    const pageTrigger = screen.getByRole('button', { name: 'Edit Task A' });
    pageTrigger.focus();
    fireEvent.click(pageTrigger);

    const modal = screen.getByRole('dialog', { name: 'Edit task' });
    const archive = within(modal).getByRole('button', { name: 'Archive' });
    archive.focus();
    fireEvent.click(archive);

    const confirm = screen.getByRole('alertdialog', { name: 'Archive task' });
    expect(
      within(confirm).getByRole('button', { name: 'Cancel' })
    ).toHaveFocus();

    // Escape dismisses the topmost dialog only.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(
      screen.getByRole('dialog', { name: 'Edit task' })
    ).toBeInTheDocument();
    expect(archive).toHaveFocus();

    // The parent modal still closes on the next Escape and restores page focus.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(pageTrigger).toHaveFocus();
  });

  it('confirms the nested dialog once and keeps the parent modal open', () => {
    const onConfirm = vi.fn();
    render(
      <Modal title="Edit task" onClose={vi.fn()}>
        <ConfirmDialog
          open
          title="Archive task"
          message="Archive this task? You can restore it later."
          confirmLabel="Archive task"
          cancelLabel="Cancel"
          onConfirm={onConfirm}
          onCancel={vi.fn()}
        />
      </Modal>
    );

    const confirm = screen.getByRole('alertdialog', { name: 'Archive task' });
    const confirmButton = within(confirm).getByRole('button', {
      name: 'Archive task',
    });
    confirmButton.focus();
    fireEvent.keyDown(confirmButton, { key: 'Enter' });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('dialog', { name: 'Edit task' })
    ).toBeInTheDocument();
  });

  it('traps Tab for the confirmation when focus was dropped to the body', () => {
    render(<NestedHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Task A' }));
    const modal = screen.getByRole('dialog', { name: 'Edit task' });
    fireEvent.click(within(modal).getByRole('button', { name: 'Archive' }));

    const confirm = screen.getByRole('alertdialog', { name: 'Archive task' });
    const cancel = within(confirm).getByRole('button', { name: 'Cancel' });
    cancel.blur();
    expect(document.activeElement).toBe(document.body);

    // The topmost dialog owns the trap, not the modal underneath.
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(cancel).toHaveFocus();

    // Shift+Tab from the first control wraps to the confirm button.
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(
      within(confirm).getByRole('button', { name: 'Archive task' })
    ).toHaveFocus();
  });
});

describe('ConfirmDialog returnFocusRef fallback (BL-17)', () => {
  afterEach(cleanup);

  it('falls back to returnFocusRef when the opening trigger was removed', () => {
    function SwappingHarness() {
      const [open, setOpen] = useState(false);
      const [showTrigger, setShowTrigger] = useState(true);
      const fallbackRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          {showTrigger && (
            <button
              type="button"
              onClick={() => {
                setOpen(true);
                setShowTrigger(false);
              }}
            >
              Transient trigger
            </button>
          )}
          <button type="button" ref={fallbackRef}>
            Row delete
          </button>
          <ConfirmDialog
            open={open}
            returnFocusRef={fallbackRef}
            title="Delete task"
            message="Permanently delete this task? This cannot be undone."
            confirmLabel="Delete permanently"
            cancelLabel="Cancel"
            danger
            onConfirm={() => undefined}
            onCancel={() => setOpen(false)}
          />
        </>
      );
    }
    render(<SwappingHarness />);
    const trigger = screen.getByRole('button', { name: 'Transient trigger' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(
      screen.getByRole('alertdialog', { name: 'Delete task' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Transient trigger' })
    ).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Row delete' })).toHaveFocus();
  });
});
