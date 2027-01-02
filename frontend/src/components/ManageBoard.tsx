import { useRef, useState, type ReactNode } from 'react';
import { fromFile, toFile, type BoardRows } from '../boardFile';
import { t, tCount } from '../i18n';
import type { BoardFile } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

/** Saves the board as a file on this device and returns the file's name. */
export function download(board: BoardRows, product: string): string {
  const { name, text } = toFile(board, product);
  const address = URL.createObjectURL(
    new Blob([text], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  link.click();
  // Later, because a phone can start reading the file after this task.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
  return name;
}

/** Language, export and import, for a board on a server or in this browser. */
export function ManageBoard({
  product,
  languageSwitch,
  canImport = true,
  importNote,
  read,
  replace,
  onClose,
  children,
}: {
  /** The start of the file's name. */
  product: string;
  languageSwitch: ReactNode;
  canImport?: boolean;
  /** One more sentence in the question before an import. */
  importNote?: string;
  read: () => BoardRows | Promise<BoardRows>;
  /** Puts the file in place of the board, or throws and changes nothing. */
  replace: (file: BoardFile) => void | Promise<void>;
  onClose: () => void;
  /** More rows. */
  children?: ReactNode;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [incoming, setIncoming] = useState<{
    file: BoardFile;
    /** Tasks on the board that the file replaces. */
    amount: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; failed: boolean }>();

  async function run(work: () => Promise<void>, failure: string) {
    setBusy(true);
    setNote(undefined);
    try {
      await work();
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      setNote({ text: `${failure} ${reason}`, failed: true });
    } finally {
      setBusy(false);
    }
  }

  const exportBoard = () =>
    run(async () => {
      const name = download(await read(), product);
      setNote({ text: t('Exported {name}.', { name }), failed: false });
    }, t('The export failed.'));

  const open = (picked: File) =>
    run(async () => {
      // The server takes 10 MB and a browser keeps about 5, and a video picked
      // by mistake is larger.
      if (picked.size > 10_000_000)
        throw new Error(t('The file is too large.'));
      const file = fromFile(await picked.text());
      setIncoming({ file, amount: (await read()).tasks.length });
    }, t('Nothing was imported.'));

  const importBoard = (file: BoardFile) => {
    setIncoming(null);
    return run(async () => replace(file), t('Nothing was imported.'));
  };

  return (
    <Modal title={t('Manage board')} onClose={onClose}>
      <div className="manage-board" aria-busy={busy}>
        <div className="language-row">
          <p>{t('Language')}</p>
          {languageSwitch}
        </div>
        <div>
          <p>{t('Every task, person and column in one file.')}</p>
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => void exportBoard()}
          >
            {t('Export JSON')}
          </button>
        </div>
        {canImport && (
          <div>
            <p>{t('Replaces this board with the one in a file.')}</p>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => picker.current?.click()}
            >
              {t('Import JSON')}
            </button>
            <input
              ref={picker}
              type="file"
              accept=".json,application/json"
              aria-label={t('Board file')}
              hidden
              onChange={event => {
                const [file] = event.target.files ?? [];
                if (file) void open(file);
                // The same file can be picked again after a correction.
                event.target.value = '';
              }}
            />
          </div>
        )}
        {children}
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
        open={incoming !== null}
        title={t('Replace this board?')}
        message={
          incoming ? question(incoming.file, incoming.amount, importNote) : ''
        }
        confirmLabel={t('Replace')}
        cancelLabel={t('Keep this board')}
        danger={(incoming?.amount ?? 0) > 0}
        onCancel={() => setIncoming(null)}
        onConfirm={() => incoming && void importBoard(incoming.file)}
      />
    </Modal>
  );
}

function question(file: BoardFile, amount: number, note?: string): string {
  const tasks = (count: number) =>
    tCount(count, '{count} task', '{count} tasks');
  return [
    t('The file has {tasks}, {columns} and {people}.', {
      tasks: tasks(file.tasks.length),
      columns: tCount(file.states.length, '{count} column', '{count} columns'),
      people: tCount(file.assignees.length, '{count} person', '{count} people'),
    }),
    amount
      ? t('What is on this board now is deleted, also its {tasks}.', {
          tasks: tasks(amount),
        })
      : t('What is on this board now is deleted.'),
    ...(note ? [note] : []),
  ].join(' ');
}
