import { useRef, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { t, tCount } from '../i18n';
import { fromFile, toFile, type BoardFile } from './boardFile';
import { inThisLanguage } from './columns';
import { deleteTasks, load, save } from './storage';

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

/** Language, export, import and reset for the board that this browser keeps. */
export function ManageBoard({
  languageSwitch,
  onClose,
  onReplaced,
}: {
  languageSwitch: ReactNode;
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
    setNote({ text: t('Exported {name}.', { name }), failed: false });
  }

  async function open(file: File) {
    try {
      // A browser keeps about 5 MB, and a video picked by mistake is larger.
      if (file.size > 10_000_000) throw new Error(t('The file is too large.'));
      setIncoming(fromFile(await file.text()));
      setNote(undefined);
    } catch (error) {
      fail(error);
    }
  }

  function fail(error: unknown) {
    const reason = error instanceof Error ? error.message : '';
    setNote({ text: `${t('Nothing was imported.')} ${reason}`, failed: true });
  }

  function importBoard({ states, assignees, tasks }: BoardFile) {
    setIncoming(null);
    try {
      save({ version: 1, states: inThisLanguage(states), assignees, tasks });
      onReplaced();
    } catch {
      fail(new Error(t('This browser has no room for the board.')));
    }
  }

  const tasks = tCount(amount, '{count} task', '{count} tasks');
  return (
    <Modal title={t('Manage board')} onClose={onClose}>
      <div className="manage-board">
        <div className="language-row">
          <p>{t('Language')}</p>
          {languageSwitch}
        </div>
        <div>
          <p>{t('Every task, person and column in one file.')}</p>
          <button type="button" className="button" onClick={exportBoard}>
            {t('Export JSON')}
          </button>
        </div>
        <div>
          <p>{t('Replaces this board with the one in a file.')}</p>
          <button
            type="button"
            className="button"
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
        <div>
          <p>
            {t(
              'Deletes every task, also from the archive. Columns and people stay.'
            )}
          </p>
          <button
            type="button"
            className="button subtle-danger"
            disabled={amount === 0}
            onClick={() => setResetting(true)}
          >
            {t('Reset')}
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
        title={t('Delete {tasks}?', { tasks })}
        message={t(
          'The board and the archive become empty. Export the board first if you may need the tasks again.'
        )}
        confirmLabel={t('Delete tasks')}
        cancelLabel={t('Keep my tasks')}
        danger
        onCancel={() => setResetting(false)}
        onConfirm={() => {
          deleteTasks();
          onReplaced();
        }}
      />
      <ConfirmDialog
        open={incoming !== null}
        title={t('Replace this board?')}
        message={
          incoming
            ? `${t('The file has {tasks}, {columns} and {people}.', {
                tasks: tCount(
                  incoming.tasks.length,
                  '{count} task',
                  '{count} tasks'
                ),
                columns: tCount(
                  incoming.states.length,
                  '{count} column',
                  '{count} columns'
                ),
                people: tCount(
                  incoming.assignees.length,
                  '{count} person',
                  '{count} people'
                ),
              })} ${
                amount
                  ? t(
                      'What is on this board now is deleted, also its {tasks}.',
                      {
                        tasks,
                      }
                    )
                  : t('What is on this board now is deleted.')
              }`
            : ''
        }
        confirmLabel={t('Replace')}
        cancelLabel={t('Keep this board')}
        danger={amount > 0}
        onCancel={() => setIncoming(null)}
        onConfirm={() => incoming && importBoard(incoming)}
      />
    </Modal>
  );
}
