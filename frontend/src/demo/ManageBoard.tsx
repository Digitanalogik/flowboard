import { useRef, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { fromFile, toFile, type BoardFile } from './boardFile';
import { deleteTasks, load, save } from './storage';

const count = (amount: number, one: string, many = `${one}s`) =>
  `${amount} ${amount === 1 ? one : many}`;

function download(name: string, text: string): void {
  const address = URL.createObjectURL(
    new Blob([text], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  link.click();
  // Later, because a phone can start reading the file after this task.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

/** Export, import and reset for the board that this browser keeps. */
export function ManageBoard({
  onClose,
  onReplaced,
}: {
  onClose: () => void;
  /** The saved board is another one now, so the page has to read it again. */
  onReplaced: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [amount] = useState(() => load().tasks.length);
  const [incoming, setIncoming] = useState<BoardFile | null>(null);
  const [resetting, setResetting] = useState(false);
  const [note, setNote] = useState<{ text: string; failed: boolean }>();

  function exportBoard() {
    const { name, text } = toFile(load());
    download(name, text);
    setNote({ text: `Exported ${name}.`, failed: false });
  }

  async function open(file: File) {
    try {
      // A browser keeps about 5 MB, and a video picked by mistake is larger.
      if (file.size > 10_000_000) throw new Error('The file is too large.');
      setIncoming(fromFile(await file.text()));
      setNote(undefined);
    } catch (error) {
      fail(error);
    }
  }

  function fail(error: unknown) {
    const reason = error instanceof Error ? error.message : '';
    setNote({ text: `Nothing was imported. ${reason}`, failed: true });
  }

  function importBoard({ states, assignees, tasks }: BoardFile) {
    setIncoming(null);
    try {
      save({ version: 1, states, assignees, tasks });
      onReplaced();
    } catch {
      fail(new Error('This browser has no room for the board.'));
    }
  }

  return (
    <Modal title="Manage board" onClose={onClose}>
      <div className="manage-board">
        <div>
          <p>Every task, person and column in one file.</p>
          <button type="button" className="button" onClick={exportBoard}>
            Export JSON
          </button>
        </div>
        <div>
          <p>Replaces this board with the one in a file.</p>
          <button
            type="button"
            className="button"
            onClick={() => picker.current?.click()}
          >
            Import JSON
          </button>
          <input
            ref={picker}
            type="file"
            accept=".json,application/json"
            aria-label="Board file"
            hidden
            onChange={event => {
              const [file] = event.target.files ?? [];
              if (file) void open(file);
              // The same file can be picked again after a correction.
              event.target.value = '';
            }}
          />
        </div>
        <div>
          <p>
            Deletes every task, also from the archive. Columns and people stay.
          </p>
          <button
            type="button"
            className="button subtle-danger"
            disabled={amount === 0}
            onClick={() => setResetting(true)}
          >
            Reset
          </button>
        </div>
        {note && (
          <p
            className={note.failed ? 'inline-error' : undefined}
            role={note.failed ? 'alert' : 'status'}
          >
            {note.text}
          </p>
        )}
      </div>
      <ConfirmDialog
        open={resetting}
        title={`Delete ${count(amount, 'task')}?`}
        message="The board and the archive become empty. Export the board first if you may need the tasks again."
        confirmLabel="Delete tasks"
        cancelLabel="Keep my tasks"
        danger
        onCancel={() => setResetting(false)}
        onConfirm={() => {
          deleteTasks();
          onReplaced();
        }}
      />
      <ConfirmDialog
        open={incoming !== null}
        title="Replace this board?"
        message={
          incoming
            ? `The file has ${count(incoming.tasks.length, 'task')}, ${count(incoming.states.length, 'column')} and ${count(incoming.assignees.length, 'person', 'people')}. What is on this board now is deleted${amount ? `, also its ${count(amount, 'task')}` : ''}.`
            : ''
        }
        confirmLabel="Replace"
        cancelLabel="Keep this board"
        danger={amount > 0}
        onCancel={() => setIncoming(null)}
        onConfirm={() => incoming && importBoard(incoming)}
      />
    </Modal>
  );
}
