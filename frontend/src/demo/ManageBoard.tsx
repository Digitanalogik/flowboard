import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ManageBoard as ManageAnyBoard } from '../components/ManageBoard';
import { t, tCount } from '../i18n';
import { inThisLanguage } from './columns';
import { deleteTasks, load, save } from './storage';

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
  const [amount] = useState(() => load().tasks.length);
  const [resetting, setResetting] = useState(false);
  return (
    <ManageAnyBoard
      product="todoviestin"
      languageSwitch={languageSwitch}
      read={() => ({ board: load(), revision: '' })}
      replace={({ states, assignees, tasks }) => {
        try {
          save({
            version: 1,
            states: inThisLanguage(states),
            assignees,
            tasks,
          });
        } catch {
          throw new Error(t('This browser has no room for the board.'));
        }
        onReplaced();
      }}
      onClose={onClose}
      more={() => (
        <>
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
          <ConfirmDialog
            open={resetting}
            title={t('Delete {tasks}?', {
              tasks: tCount(amount, '{count} task', '{count} tasks'),
            })}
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
        </>
      )}
    />
  );
}
