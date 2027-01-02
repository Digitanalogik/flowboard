import { useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../api';
import { fromFile, MAX_FILE_BYTES, toFile, type BoardRows } from '../boardFile';
import { t, tCount } from '../i18n';
import type { BoardFile } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

/** Hands the board to the browser as a file. Nobody can tell if it was saved. */
function download(board: BoardRows, product: string) {
  const { name, text } = toFile(board, product);
  const file = new Blob([text], { type: 'application/json' });
  const address = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  link.click();
  // Later, because a phone can start reading the file after this task.
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
  return { name, tooLarge: file.size > MAX_FILE_BYTES };
}

/** The board as it is now. */
export interface CurrentBoard {
  board: BoardRows;
  /** Lets a server see that the board is still this one. */
  revision: string;
}

/** A board that waits for a yes. */
export interface NextBoard {
  /** For example "The file has 3 tasks, 4 columns and 1 person." */
  summary: string;
  /** Puts it in place of the current board, or throws and changes nothing. */
  replace: (revision: string) => void | Promise<void>;
}

/** Counts the rows of a board in words. */
export function amounts(states: number, assignees: number, tasks: number) {
  return {
    tasks: tCount(tasks, '{count} task', '{count} tasks'),
    columns: tCount(states, '{count} column', '{count} columns'),
    people: tCount(assignees, '{count} person', '{count} people'),
  };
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
  more,
}: {
  /** The start of the file's name. */
  product: string;
  languageSwitch: ReactNode;
  canImport?: boolean;
  /** One more sentence in the question before a board is replaced. */
  importNote?: string;
  read: () => CurrentBoard | Promise<CurrentBoard>;
  /** Puts the file in place of the board, or throws and changes nothing. */
  replace: (file: BoardFile, revision: string) => void | Promise<void>;
  onClose: () => void;
  /** More rows. `ask` opens the question for a board from another place. */
  more?: (ask: (next: NextBoard) => void, busy: boolean) => ReactNode;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [question, setQuestion] = useState<{
    next: NextBoard;
    /** Tasks on the board that goes away. */
    amount: number;
    revision: string;
    /** The board was another one when the person said yes. */
    again: boolean;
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
      const { name, tooLarge } = download((await read()).board, product);
      setNote({
        text: tooLarge
          ? t(
              'Exported {name}. It is larger than 10 MB, so no board can import it.',
              { name }
            )
          : t('Exported {name}.', { name }),
        failed: tooLarge,
      });
    }, t('The export failed.'));

  async function ask(next: NextBoard, again = false) {
    const { board, revision } = await read();
    setQuestion({ next, amount: board.tasks.length, revision, again });
  }

  const open = (picked: File) =>
    run(async () => {
      if (picked.size > MAX_FILE_BYTES)
        throw new Error(t('The file is too large.'));
      const file = fromFile(await picked.text());
      const { states, assignees, tasks } = file;
      await ask({
        summary: t(
          'The file has {tasks}, {columns} and {people}.',
          amounts(states.length, assignees.length, tasks.length)
        ),
        replace: revision => replace(file, revision),
      });
    }, t('Nothing was imported.'));

  const confirm = (next: NextBoard, revision: string) => {
    setQuestion(null);
    return run(async () => {
      try {
        await next.replace(revision);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 412) throw error;
        // Somebody changed the board, so the yes was about another one.
        await ask(next, true);
      }
    }, t('Nothing was imported.'));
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
        {more?.(
          next => void run(() => ask(next), t('Nothing was imported.')),
          busy
        )}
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
        open={question !== null}
        title={
          question?.again
            ? t('The board has changed. Replace it anyway?')
            : t('Replace this board?')
        }
        message={
          question
            ? [
                question.next.summary,
                question.amount
                  ? t(
                      'What is on this board now is deleted, also its {tasks}.',
                      {
                        tasks: amounts(0, 0, question.amount).tasks,
                      }
                    )
                  : t('What is on this board now is deleted.'),
                ...(importNote ? [importNote] : []),
              ].join(' ')
            : ''
        }
        confirmLabel={t('Replace')}
        cancelLabel={t('Keep this board')}
        danger={(question?.amount ?? 0) > 0}
        onCancel={() => setQuestion(null)}
        onConfirm={() =>
          question && void confirm(question.next, question.revision)
        }
      />
    </Modal>
  );
}
