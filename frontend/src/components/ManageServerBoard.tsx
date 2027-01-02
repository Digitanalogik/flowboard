import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { locale, t } from '../i18n';
import type { BoardBackup } from '../types';
import { amounts, ManageBoard, type NextBoard } from './ManageBoard';

/** Export and import for the board that everybody on this server shares. */
export function ManageServerBoard({
  languageSwitch,
  canImport,
  onClose,
  notify,
}: {
  languageSwitch: ReactNode;
  canImport: boolean;
  onClose: () => void;
  notify: (message: string, error?: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const backups = useQuery({
    queryKey: ['board-backups'],
    queryFn: api.boardBackups,
    enabled: canImport,
    // Another admin can change the list, so every opening reads it again.
    gcTime: 0,
  });

  async function replace(send: () => Promise<void>) {
    let done = true;
    try {
      await send();
    } catch (error) {
      // A refusal changed nothing. Without an answer nobody here knows.
      if (error instanceof ApiError && error.status < 500) throw error;
      done = false;
    }
    onClose();
    // A filter in the address can name a column that no longer exists.
    void navigate('/board');
    void queryClient.resetQueries({
      predicate: query => query.queryKey[0] !== 'session',
    });
    if (done) notify(t('The board was replaced.'));
    else
      notify(
        t(
          'The server did not confirm the import. Check the board before you try again.'
        ),
        true
      );
  }

  return (
    <ManageBoard
      product="flowboard"
      languageSwitch={languageSwitch}
      canImport={canImport}
      importNote={t(
        'This changes the board for everybody. The server keeps a copy until 10 more boards have been replaced, and you can bring it back here.'
      )}
      read={api.exportBoard}
      replace={(file, revision) =>
        replace(() => api.importBoard(file, revision))
      }
      onClose={onClose}
      more={(ask, busy) =>
        backups.data && !backups.error ? (
          backups.data.length > 0 && (
            <ReplacedBoards
              backups={backups.data}
              busy={busy}
              ask={backup =>
                ask({
                  summary: t(
                    'Board {number}, replaced {time}, has {tasks}, {columns} and {people}.',
                    {
                      number: backup.number,
                      time: moment(backup),
                      ...amounts(backup.states, backup.assignees, backup.tasks),
                    }
                  ),
                  replace: revision =>
                    replace(() => api.restoreBoard(backup.id, revision)),
                } satisfies NextBoard)
              }
            />
          )
        ) : canImport ? (
          <div>
            {backups.error ? (
              <p className="inline-error" role="alert">
                {t('The replaced boards could not be loaded.')}{' '}
                {backups.error.message}
              </p>
            ) : (
              <p>{t('Loading the replaced boards…')}</p>
            )}
            <button
              type="button"
              className="button"
              disabled={backups.isFetching}
              onClick={() => void backups.refetch()}
            >
              {t('Try again')}
            </button>
          </div>
        ) : null
      }
    />
  );
}

/** To the second, because two boards can be replaced in one minute. */
const moment = ({ createdAt }: BoardBackup) =>
  new Date(createdAt).toLocaleString(locale(), {
    dateStyle: 'short',
    timeStyle: 'medium',
  });

function ReplacedBoards({
  backups,
  busy,
  ask,
}: {
  backups: BoardBackup[];
  busy: boolean;
  ask: (backup: BoardBackup) => void;
}) {
  const [chosen, setChosen] = useState('');
  const backup = backups.find(({ id }) => id === chosen) ?? backups[0];
  return (
    <div>
      <label>
        {t(
          'Brings back a board that was replaced. The server keeps the 10 latest, so a task deleted since can still be in one.'
        )}
        <select
          value={backup.id}
          onChange={event => setChosen(event.target.value)}
        >
          {backups.map(row => (
            <option key={row.id} value={row.id}>
              {[
                row.number,
                moment(row),
                amounts(row.states, row.assignees, row.tasks).tasks,
              ].join(' · ')}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() => ask(backup)}
      >
        {t('Bring back')}
      </button>
    </div>
  );
}
