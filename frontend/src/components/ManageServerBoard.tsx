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
  const { data: backups = [] } = useQuery({
    queryKey: ['board-backups'],
    queryFn: api.boardBackups,
    enabled: canImport,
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
        'This changes the board for everybody. The server keeps the current one, and you can bring it back here.'
      )}
      read={api.exportBoard}
      replace={(file, revision) =>
        replace(() => api.importBoard(file, revision))
      }
      onClose={onClose}
      more={(ask, busy) =>
        backups.length > 0 && (
          <ReplacedBoards
            backups={backups}
            busy={busy}
            ask={({ id, states, assignees, tasks }) =>
              ask({
                summary: t(
                  'The earlier board has {tasks}, {columns} and {people}.',
                  amounts(states, assignees, tasks)
                ),
                replace: revision =>
                  replace(() => api.restoreBoard(id, revision)),
              } satisfies NextBoard)
            }
          />
        )
      }
    />
  );
}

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
        {t('Brings back a board that was replaced.')}
        <select
          value={backup.id}
          onChange={event => setChosen(event.target.value)}
        >
          {backups.map(({ id, createdAt, states, assignees, tasks }) => (
            <option key={id} value={id}>
              {new Date(createdAt).toLocaleString(locale(), {
                dateStyle: 'short',
                timeStyle: 'short',
              })}
              {' · '}
              {amounts(states, assignees, tasks).tasks}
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
